import { useSkipSegments } from './useSkipSegments';
import { createScrobbleSession } from './scrobble';
import { isPlaybackCompleted } from './completion';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, View, Text, Pressable, StyleSheet } from 'react-native';
import { Video, ResizeMode, AVPlaybackStatus } from 'expo-av';
import { WebView } from 'react-native-webview';
import { parseSubtitles, proxyResourceUrl, refreshTraktResume, theiaStore, traktResumePosition, isTraktConnected, type SubtitleCue } from '@theia/core';
import { PlaybackWatchdog } from './recovery';
import { PlaybackRecovery } from './PlaybackRecovery';
import { VideoPlayerProps } from './types';

/** Native playback uses Expo's video engine; provider embeds use an isolated WebView. */
export const VideoPlayerNative: React.FC<VideoPlayerProps> = ({
  media, episode, stream, onBack, onNextEpisode, hasNextEpisode = false,
  autoPlay = true, initialTime, completionPolicy, onPlaybackFailure, onRetryPlayback,
  animeAudio, recoveryMessage,
}) => {
  const [audio, setAudio] = useState(() => ({
    volume: theiaStore.getState().settings.volume / 100,
    muted: theiaStore.getState().settings.muted,
  }));
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);
  const [caption, setCaption] = useState('');
  const preferences = theiaStore.getState().settings;
  const subtitle = media.anime && stream.audio === 'sub'
    ? preferences.preferredSubtitles.map(language => stream.subtitles?.find(track => track.language === language)).find(Boolean)
      ?? stream.subtitles?.find(track => track.isDefault)
      ?? stream.subtitles?.find(track => track.language === 'en')
    : undefined;
  useEffect(() => {
    setCaption('');
    setSubtitleCues([]);
    if (!subtitle) return;
    const controller = new AbortController();
    void (async () => {
      const referer = stream.headers?.Referer || new URL(stream.url).origin + '/';
      const url = proxyResourceUrl(subtitle.url, referer);
      const response = await fetch(url, { signal: controller.signal, headers: url === subtitle.url ? stream.headers : undefined });
      if (!response.ok) return;
      const cues = parseSubtitles(await response.text());
      if (!controller.signal.aborted) setSubtitleCues(cues);
    })().catch(() => {});
    return () => controller.abort();
  }, [subtitle, stream]);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const profileId = useRef(theiaStore.getState().activeProfileId).current;
  const saved = theiaStore.getState().getProgress(media.id, episode?.id, profileId);
  const start = useRef(initialTime ?? (theiaStore.getState().settings.autoResume && saved && !saved.completed
    ? saved.positionSeconds : 0));
  const video = useRef<Video>(null);
  const skipping = useSkipSegments(stream, episode?.id || media.id, async seconds => {
    if (!video.current) throw new Error('Video is not ready');
    await video.current.setPositionAsync(seconds * 1000);
  });
  const usesTrakt = isTraktConnected(profileId);
  const [resumeReady, setResumeReady] = useState(stream.format === 'embed' || initialTime !== undefined || (!saved?.resumeByPercentage && !usesTrakt));
  const preparing = useRef(false);
  const mounted = useRef(true);
  const scrobble = React.useMemo(() => createScrobbleSession(media, episode, profileId), [media.id, episode?.id, profileId]);
  const lastSaved = useRef(0);
  const latest = useRef<AVPlaybackStatus | null>(null);
  const failRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (stream.format === 'embed') return;
    const watchdog = new PlaybackWatchdog();
    const interval = setInterval(() => {
      const status = latest.current;
      if (watchdog.tick(Date.now(), status?.isLoaded ? status.positionMillis / 1000 : start.current,
        AppState.currentState !== 'background' && resumeReady && (status?.isLoaded ? status.shouldPlay && !status.didJustFinish : autoPlay))) failRef.current();
    }, 1000);
    return () => clearInterval(interval);
  }, [stream.url, resumeReady, autoPlay, attempt]);
  const failStream = () => {
    const status = latest.current;
    const position = status?.isLoaded ? status.positionMillis / 1000 : start.current;
    if (onPlaybackFailure?.(position, status?.isLoaded ? status.shouldPlay : autoPlay)) return;
    setError(media.anime ? 'This episode could not be played. Please try again.'
      : 'This stream could not be played. Try again or choose another server.');
  };
  failRef.current = failStream;
  const audioSelector = animeAudio && <View style={[styles.audioOptions, !error && styles.audioOverlay]}>
    {animeAudio.options.map(option => <Pressable key={option} accessibilityRole="button"
      accessibilityState={{ selected: option === stream.audio }} style={styles.audioOption}
      onPress={() => {
        const status = latest.current;
        animeAudio.onChange(option, status?.isLoaded ? status.positionMillis / 1000 : start.current,
          status?.isLoaded && !error ? status.shouldPlay : autoPlay);
      }}>
      <Text style={[styles.text, option === stream.audio && styles.selectedAudio]}>{option === 'sub' ? 'Subbed' : 'Dubbed'}</Text>
    </Pressable>)}
  </View>;
  const save = (status: AVPlaybackStatus, force = false) => {
    if (!status.isLoaded) return;
    // Native controls report audio changes through playback status, even before duration is known.
    if (Number.isFinite(status.volume) && status.volume >= 0 && status.volume <= 1) {
      const settings = theiaStore.getState().settings;
      if (settings.volume !== status.volume * 100 || settings.muted !== status.isMuted) {
        theiaStore.getState().updateSettings({ volume: status.volume * 100, muted: status.isMuted });
        setAudio({ volume: status.volume, muted: status.isMuted });
      }
    }
    latest.current = status;
    if (!status.durationMillis) return;
    if (!resumeReady) {
      if (!preparing.current) {
        preparing.current = true;
        const instance = video.current;
        void (async () => {
          if (initialTime === undefined && theiaStore.getState().settings.autoResume) {
            await refreshTraktResume(profileId);
            if (!mounted.current || !instance || instance !== video.current) return;
            const progress = theiaStore.getState().getProgress(media.id, episode?.id, profileId);
            const position = traktResumePosition(progress, status.durationMillis! / 1000);
            start.current = Math.min(position, Math.max(0, status.durationMillis! / 1000 - 0.001));
            await instance.setPositionAsync(start.current * 1000);
          }
        })().catch(() => {}).finally(() => { if (mounted.current) setResumeReady(true); });
      }
      return;
    }
    latest.current = status;
    const position = status.positionMillis / 1000;
    const duration = status.durationMillis / 1000;
    if (!force) skipping.tick(position, duration, status.isPlaying && !status.isBuffering);
    if (subtitleCues.length) {
      const time = position - preferences.subtitleOffset / 1000;
      setCaption(subtitleCues.filter(cue => time >= cue.start && time < cue.end)
        .map(cue => cue.text.replace(/<[^>]*>/g, '')).join('\n'));
    }
    if (force) scrobble('stop', position, duration);
    else if (status.didJustFinish) scrobble('end', position, duration);
    else if (status.isPlaying) {
      scrobble('playing', position, duration);
      scrobble('progress', position, duration);
    } else if (!status.isBuffering) scrobble('pause', position, duration);
    if (!force && !status.didJustFinish && status.isPlaying && Date.now() - lastSaved.current < 5000) return;
    lastSaved.current = Date.now();
    const percentage = status.positionMillis / status.durationMillis * 100;
    theiaStore.getState().updateProgress({
      mediaId: media.id, episodeId: episode?.id, season: episode?.season, episode: episode?.episode,
      positionSeconds: status.positionMillis / 1000, durationSeconds: status.durationMillis / 1000,
      percentage, completed: isPlaybackCompleted(status.positionMillis / 1000, status.durationMillis / 1000, status.didJustFinish, media.type === 'series', stream.creditsStartSeconds, completionPolicy), updatedAt: Date.now(),
    }, media, profileId);
    if (!force && status.didJustFinish && hasNextEpisode && theiaStore.getState().settings.autoPlayNext) onNextEpisode?.();
  };
  useEffect(() => {
    mounted.current = true;
    const flush = () => { if (latest.current) save(latest.current, true); };
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') flush(); });
    return () => { mounted.current = false; flush(); latest.current = null; subscription.remove(); };
  }, [media, episode, stream, completionPolicy, profileId]);
  return (
    <View style={styles.container}>
      {stream.format === 'embed' ? (
        <WebView key={`${stream.url}-${attempt}`} source={{ uri: stream.url, headers: stream.headers }}
          style={styles.video} allowsFullscreenVideo allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={!autoPlay} javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows onError={() => setError('This server could not be loaded.')}
          onShouldStartLoadWithRequest={(request) => /^https?:\/\//.test(request.url)} />
      ) : (
        <Video ref={video} key={`${episode?.id || media.id}-${stream.url}-${attempt}`}
          source={{ uri: stream.url, headers: stream.headers,
            overrideFileExtensionAndroid: stream.format === 'hls' ? 'm3u8' : undefined }}
          style={styles.video} useNativeControls resizeMode={ResizeMode.CONTAIN}
          volume={audio.volume} isMuted={audio.muted}
          shouldPlay={autoPlay && resumeReady} positionMillis={Math.max(0, start.current) * 1000}
          onPlaybackStatusUpdate={status => save(status)} onError={failStream} />
      )}
      {stream.format !== 'embed' && !error && (skipping.active || skipping.notice) && <View style={styles.skip}>
        {skipping.notice ? <>
          <Text accessibilityLiveRegion="polite" style={styles.text}>{skipping.notice.segment.type === 'intro' ? 'Intro' : 'Recap'} skipped</Text>
          <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void skipping.undo()}>
            <Text style={styles.text}>Undo skip</Text>
          </Pressable>
        </> : skipping.active && <Pressable accessibilityRole="button" style={styles.retry}
          onPress={() => skipping.skip(latest.current?.isLoaded ? latest.current.positionMillis / 1000 : 0)}>
          <Text style={styles.text}>Skip {skipping.active.type}</Text>
        </Pressable>}
      </View>}
      {caption ? <View pointerEvents="none" style={styles.captions}>
        <Text style={styles.caption}>{caption}</Text>
      </View> : null}
      {onBack && <Pressable accessibilityRole="button" accessibilityLabel="Back to details"
        style={styles.back} onPress={onBack}><Text style={styles.text}>‹ Back</Text></Pressable>}
      {!error && audioSelector}
      {recoveryMessage && !error && !latest.current?.isLoaded && <Text style={styles.text}>{recoveryMessage}</Text>}
      {error ? <View style={styles.error} accessibilityRole="alert">
        <Text style={styles.text}>{error}</Text>
        {audioSelector}
        <Pressable accessibilityRole="button" style={styles.retry} onPress={onRetryPlayback ?? (() => { setError(''); setAttempt(attempt + 1); })}>
          <Text style={styles.text}>{media.anime ? 'Try again' : 'Retry'}</Text>
        </Pressable>
      </View> : null}
    </View>
  );
};

export const VideoPlayer: React.FC<VideoPlayerProps> = props => <PlaybackRecovery key={props.episode?.id || props.media.id} Player={VideoPlayerNative} {...props} />;
export default VideoPlayerNative;
const styles = StyleSheet.create({
  skip: { position: 'absolute', right: 24, bottom: '24%', flexDirection: 'row', alignItems: 'center', gap: 12 },
  container: { flex: 1, backgroundColor: '#000' },
  video: { flex: 1, width: '100%', height: '100%', backgroundColor: '#000' },
  captions: { position: 'absolute', bottom: '12%', left: '8%', right: '8%', alignItems: 'center' },
  caption: { color: '#fff', backgroundColor: '#000c', paddingHorizontal: 8, paddingVertical: 4,
    fontSize: 18, textAlign: 'center' },
  back: { position: 'absolute', top: 16, left: 16, padding: 14, borderRadius: 14, backgroundColor: '#18181bcc' },
  audioOptions: { flexDirection: 'row', borderRadius: 14, backgroundColor: '#18181bcc' },
  audioOverlay: { position: 'absolute', top: 16, right: 16 },
  audioOption: { padding: 14 },
  selectedAudio: { color: '#67e8f9', fontWeight: '700' },
  text: { color: '#fff', fontSize: 16 },
  error: { position: 'absolute', top: '30%', left: '15%', right: '15%', padding: 24, borderRadius: 16, backgroundColor: '#18181b', gap: 16 },
  retry: { padding: 12, backgroundColor: '#0e7490', borderRadius: 12, alignItems: 'center' },
});

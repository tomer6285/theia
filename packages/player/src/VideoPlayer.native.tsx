import { createScrobbleSession } from './scrobble';
import { isPlaybackCompleted } from './completion';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, View, Text, Pressable, StyleSheet } from 'react-native';
import { Video, ResizeMode, AVPlaybackStatus } from 'expo-av';
import { WebView } from 'react-native-webview';
import { refreshTraktResume, theiaStore, traktResumePosition, traktStatus, DEFAULT_PROFILE_ID } from '@theia/core';
import { VideoPlayerProps } from './types';

/** Native playback uses Expo's video engine; provider embeds use an isolated WebView. */
export const VideoPlayerNative: React.FC<VideoPlayerProps> = ({
  media, episode, stream, onBack, onNextEpisode, hasNextEpisode = false,
  autoPlay = true, initialTime, completionPolicy,
}) => {
  const [audio, setAudio] = useState(() => ({
    volume: theiaStore.getState().settings.volume / 100,
    muted: theiaStore.getState().settings.muted,
  }));
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const profileId = useRef(theiaStore.getState().activeProfileId).current;
  const saved = theiaStore.getState().getProgress(media.id, episode?.id, profileId);
  const start = useRef(initialTime ?? (theiaStore.getState().settings.autoResume && saved && !saved.completed
    ? saved.positionSeconds : 0));
  const video = useRef<Video>(null);
  const usesTrakt = profileId === DEFAULT_PROFILE_ID && traktStatus.getState().connected;
  const [resumeReady, setResumeReady] = useState(stream.format === 'embed' || (!saved?.resumeByPercentage && !usesTrakt));
  const preparing = useRef(false);
  const mounted = useRef(true);
  const scrobble = React.useMemo(() => createScrobbleSession(media, episode, profileId), [media.id, episode?.id, profileId]);
  const lastSaved = useRef(0);
  const latest = useRef<AVPlaybackStatus | null>(null);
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
        <Video ref={resumeReady ? undefined : video} key={`${episode?.id || media.id}-${stream.url}-${attempt}`}
          source={{ uri: stream.url, headers: stream.headers,
            overrideFileExtensionAndroid: stream.format === 'hls' ? 'm3u8' : undefined }}
          style={styles.video} useNativeControls resizeMode={ResizeMode.CONTAIN}
          volume={audio.volume} isMuted={audio.muted}
          shouldPlay={autoPlay && resumeReady} positionMillis={Math.max(0, start.current) * 1000}
          onPlaybackStatusUpdate={status => save(status)} onError={() => setError('This stream could not be played. Try again or choose another server.')} />
      )}
      {onBack && <Pressable accessibilityRole="button" accessibilityLabel="Back to details"
        style={styles.back} onPress={onBack}><Text style={styles.backText}>‹ Back</Text></Pressable>}
      {error ? <View style={styles.error} accessibilityRole="alert">
        <Text style={styles.text}>{error}</Text>
        <Pressable accessibilityRole="button" style={styles.retry} onPress={() => { setError(''); setAttempt(attempt + 1); }}>
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      </View> : null}
    </View>
  );
};

export const VideoPlayer = VideoPlayerNative;
export default VideoPlayerNative;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  video: { flex: 1, width: '100%', height: '100%', backgroundColor: '#000' },
  back: { position: 'absolute', top: 16, left: 16, padding: 14, borderRadius: 14, backgroundColor: '#211731ed' },
  text: { color: '#fff7e8', fontSize: 16 },
  backText: { color: '#ffd739', fontSize: 16 },
  retryText: { color: '#130e20', fontSize: 16, fontWeight: '700' },
  error: { position: 'absolute', top: '30%', left: '15%', right: '15%', padding: 24, borderRadius: 16, backgroundColor: '#211731', gap: 16 },
  retry: { padding: 12, backgroundColor: '#ffd739', borderRadius: 12, alignItems: 'center' },
});

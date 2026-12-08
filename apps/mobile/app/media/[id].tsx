import { AddToWatchlist } from '../../src/watchlists';
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Modal,
  Pressable,
  Text,
  Image,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useWatchState } from '@theia/ui';
import { theiaStore, MediaItem, currentAnimeCollection, getMediaDetails, providerManager, StreamSource, Episode } from '@theia/core';

export default function MediaDetailScreen() {
  const params = useLocalSearchParams<{ id: string; item?: string; episodeId?: string }>();
  let item: MediaItem = { id: params.id, title: '', type: 'movie' };
  try { if (params.item) item = JSON.parse(params.item); } catch { /* use route fallback */ }
  return <MediaParts key={item.id} item={currentAnimeCollection(item)} episodeId={params.episodeId} />;
}

function MediaParts({ item, episodeId }: { item: MediaItem; episodeId?: string }) {
  const [partId, setPartId] = useState<string>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const parts = item.animeParts;
  const part = parts?.find(entry => entry.media.id === partId) ?? parts?.[0];
  return <MediaDetail key={part?.media.id ?? item.id} initialItem={part?.media ?? item}
    libraryItem={part ? item : undefined} episodeId={part ? undefined : episodeId}
    partsPicker={part && <>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Parts, ${part.label}`}
        accessibilityState={{ expanded: pickerOpen }} style={styles.partsButton} onPress={() => setPickerOpen(true)}>
        <Text style={styles.partsLabel}>Parts</Text>
        <Text style={styles.partsText}>{part.label} ▾</Text>
      </TouchableOpacity>
      <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
        <View style={styles.partsOverlay}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Close parts"
            onPress={() => setPickerOpen(false)} />
          <View style={styles.partsMenu} accessibilityViewIsModal>
            <Text style={styles.partsHeading}>Parts</Text>
            <ScrollView>
              {parts?.map(entry => <TouchableOpacity key={entry.media.id} accessibilityRole="button"
                accessibilityState={{ selected: entry.media.id === part.media.id }}
                style={styles.partOption} onPress={() => { setPartId(entry.media.id); setPickerOpen(false); }}>
                <Text style={styles.partsText}>{entry.label}</Text>
              </TouchableOpacity>)}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>} />;
}

function MediaDetail({ initialItem, libraryItem, episodeId, partsPicker }: {
  initialItem: MediaItem; libraryItem?: MediaItem; episodeId?: string; partsPicker?: React.ReactNode;
}) {
  const router = useRouter();
  const { favorites } = useWatchState();
  const [media, setMedia] = useState<MediaItem>(initialItem);
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [hasResolved, setHasResolved] = useState(false);
  const [pendingPlay, setPendingPlay] = useState(false);
  const [audioChoice, setAudioChoice] = useState<StreamSource['audio']>();
  const [animeEpisode, setAnimeEpisode] = useState<Episode>();
  const [animeResult, setAnimeResult] = useState<{ episodeId?: string; streams: StreamSource[] }>();
  const [animeRetry, setAnimeRetry] = useState(0);
  const [streams, setStreams] = useState<StreamSource[]>([]);
  const resolveController = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getMediaDetails(initialItem, controller.signal).catch(() => null).then(details => {
      if (!controller.signal.aborted) { if (details) setMedia(details); setLoading(false); }
    });
    return () => { controller.abort(); resolveController.current?.abort(); };
  }, [initialItem.id, initialItem.type]);

  const resumeEpisodeId = episodeId ?? (media.anime ? theiaStore.getState().getProgress(media.id)?.episodeId : undefined);
  const selectedEpisode = animeEpisode || media.episodes?.find(episode => episode.id === resumeEpisodeId);
  const defaultEpisode = media.episodes?.find(item => item.season >= 1) || media.episodes?.[0];
  const activeEpisode = selectedEpisode || defaultEpisode;
  const animeStreams = animeResult && animeResult.episodeId === activeEpisode?.id ? animeResult.streams : undefined;
  const audio = audioChoice ?? (animeStreams?.some(source => source.audio === 'sub') ? 'sub' : animeStreams?.[0]?.audio) ?? 'sub';
  const animeCandidates = animeStreams?.filter(source => source.audio === audio);

  useEffect(() => {
    if (!media.anime || loading || (media.type === 'series' && !activeEpisode)) return;
    const controller = new AbortController();
    setAnimeResult(undefined);
    const finish = (streams: StreamSource[]) => {
      if (!controller.signal.aborted) setAnimeResult({ episodeId: activeEpisode?.id, streams });
    };
    void providerManager.resolveStreams({
      anime: media.anime, imdbId: media.imdbId || media.id, type: media.type, title: media.title,
      season: activeEpisode?.season, episode: activeEpisode?.episode, signal: controller.signal,
    }).then(finish, () => finish([]));
    return () => controller.abort();
  }, [media, activeEpisode, loading, animeRetry]);

  const play = (candidates: StreamSource[], episode?: Episode) => {
    if (!candidates[0]) return;
    router.push({ pathname: '/player', params: {
      media: JSON.stringify(media), stream: JSON.stringify(candidates[0]),
      sources: media.anime ? JSON.stringify(candidates.slice(1)) : undefined,
      episode: episode ? JSON.stringify(episode) : undefined,
    } });
  };

  const handlePlay = async (episode?: Episode) => {
    if (resolving || loading) return;
    if (media.anime) {
      if (animeCandidates?.length) play(animeCandidates, activeEpisode);
      else if (animeStreams?.length === 0) setAnimeRetry(count => count + 1);
      return;
    }
    const ep = episode || (media.type === 'series' ? defaultEpisode : undefined);
    if (media.type === 'series' && !ep) return;
    resolveController.current?.abort();
    const controller = new AbortController();
    resolveController.current = controller;
    setResolving(true);
    setPendingPlay(true);
    setHasResolved(false);
    try {
      const result = await providerManager.resolveStreams({
        imdbId: media.imdbId || media.id, tmdbId: media.tmdbId, type: media.type, title: media.title,
        season: ep?.season, episode: ep?.episode, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setStreams(result);
      setHasResolved(true);
      play(result, ep);
    } finally {
      if (!controller.signal.aborted) { setResolving(false); setPendingPlay(false); }
    }
  };

  const libraryMedia = libraryItem ?? media;
  const favorite = favorites.some(item => item.id === libraryMedia.id);
  const isNoStreams = media.anime ? animeStreams?.length === 0 : hasResolved && streams.length === 0;
  const audioUnavailable = Boolean(animeStreams?.length && !animeCandidates?.length);

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Image
          source={{ uri: media.background || media.poster }}
          style={styles.backdrop}
        />
        <TouchableOpacity style={styles.closeBtn} onPress={() => router.back()}>
          <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700' }}>✕</Text>
        </TouchableOpacity>

        <View style={styles.info}>
          <Text style={styles.subtext}>
            {media.year} • {media.rating ? `★ ${media.rating}` : ''} • {media.type.toUpperCase()}
          </Text>
          <View style={styles.titleRow}>
            <Text style={styles.title}>{libraryMedia.title}</Text>
            {media.anime && <View style={styles.audioOptions} accessibilityLabel="Audio">
              {(['sub', 'dub'] as const).map(option => {
                const label = option === 'sub' ? 'Subbed' : 'Dubbed';
                const unavailable = Boolean(animeStreams?.length && !animeStreams.some(source => source.audio === option));
                return <TouchableOpacity key={option} accessibilityRole="button"
                  accessibilityState={{ selected: audio === option, disabled: !animeStreams || unavailable }}
                  disabled={!animeStreams || unavailable} style={[styles.audioOption, audio === option && styles.audioSelected]}
                  onPress={() => setAudioChoice(option)}>
                  <Text style={{ color: unavailable ? '#71717a' : audio === option ? '#f4f4f5' : '#a1a1aa' }}>
                    {unavailable ? `${label} unavailable` : label}
                  </Text>
                </TouchableOpacity>;
              })}
            </View>}
          </View>
          {partsPicker}
          <TouchableOpacity
            style={[
              styles.playBtn,
              isNoStreams && { backgroundColor: '#27272a' },
            ]}
            disabled={resolving || loading || (media.type === 'series' && !media.episodes?.length)
              || Boolean(media.anime && (!animeStreams || audioUnavailable))}
            onPress={() => handlePlay(selectedEpisode)}
          >
            {pendingPlay || (media.anime && !animeStreams && !loading && (media.type === 'movie' || activeEpisode)) ? (
              <ActivityIndicator color="#000" />
            ) : isNoStreams ? (
              <Text style={[styles.playText, { color: '#71717a' }]}>{media.anime ? 'Try again' : 'No servers found — retry'}</Text>
            ) : audioUnavailable ? (
              <Text style={styles.playText}>Audio unavailable</Text>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.playText}>
                  {activeEpisode && (media.anime || selectedEpisode)
                    ? `Play S${activeEpisode.season} E${activeEpisode.episode} ▶` : 'Watch Now ▶'}
                </Text>
                {resolving && (
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: 'rgba(0,0,0,0.4)',
                    }}
                  />
                )}
              </View>
            )}
          </TouchableOpacity>

          {!loading && media.anime && media.type === 'series' && !media.episodes?.length &&
            <Text style={styles.description}>Episode information is unavailable for this series.</Text>}
          {isNoStreams && !media.anime && <TouchableOpacity accessibilityRole="button"
            onPress={() => router.dismissTo({ pathname: '/', params: { animeQuery: media.title } })}>
            <Text style={styles.epPlayIcon}>Try Anime</Text>
          </TouchableOpacity>}
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: favorite }}
            onPress={() => theiaStore.getState().toggleFavorite(libraryMedia)} style={{ paddingVertical: 12 }}>
            <Text style={styles.epPlayIcon}>{favorite ? 'Remove from favorites' : 'Add to favorites'}</Text>
          </TouchableOpacity>

          <AddToWatchlist key={libraryMedia.id} media={libraryMedia} />

          {media.description && (
            <Text style={styles.description}>{media.description}</Text>
          )}

          {/* Episodes if series */}
          {media.type === 'series' && media.episodes && (
            <View style={{ marginTop: 20 }}>
              <Text style={styles.episodesHeader}>Episodes</Text>
              {media.episodes.map((ep) => (
                <TouchableOpacity
                  key={ep.id}
                  style={styles.epRow}
                  disabled={resolving}
                  accessibilityRole="button"
                  onPress={() => media.anime ? setAnimeEpisode(ep) : handlePlay(ep)}
                  accessibilityState={{ selected: media.anime ? ep.id === activeEpisode?.id : undefined }}
                >
                  <View style={styles.epInfo}>
                    <Text style={styles.epTitle}>
                      {ep.season}x{ep.episode}. {ep.title}
                    </Text>
                    {media.anime && ep.overview && <Text style={styles.epOverview}>{ep.overview}</Text>}
                  </View>
                  <Text style={styles.epPlayIcon}>▶</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#09090b',
  },
  scroll: {
    paddingBottom: 40,
  },
  backdrop: {
    width: '100%',
    height: 250,
    backgroundColor: '#18181b',
  },
  closeBtn: {
    position: 'absolute',
    top: 20,
    right: 20,
    backgroundColor: 'rgba(0,0,0,0.6)',
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: {
    padding: 20,
  },
  partsButton: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 12,
    padding: 12, borderRadius: 8, borderWidth: 1, borderColor: '#3f3f46', backgroundColor: '#1c1c22' },
  partsLabel: { color: '#a1a1aa', fontWeight: '600' },
  partsText: { color: '#f4f4f5' },
  partsOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#09090ba0' },
  partsMenu: { width: '100%', maxWidth: 440, maxHeight: '75%', padding: 16, borderRadius: 14, borderWidth: 1,
    borderColor: '#3f3f46', backgroundColor: '#1c1c22' },
  partsHeading: { color: '#f4f4f5', fontSize: 18, fontWeight: '700', marginBottom: 8 },
  partOption: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  audioOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, padding: 3, borderRadius: 10,
    borderWidth: 1, borderColor: '#27272a', backgroundColor: '#18181b' },
  audioOption: { minHeight: 38, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 7, borderWidth: 1,
    borderColor: 'transparent' },
  audioSelected: { backgroundColor: '#25252c', borderColor: '#3f3f46' },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: '#fff',
  },
  subtext: {
    fontSize: 14,
    color: '#06b6d4',
    marginTop: 4,
    fontWeight: '600',
  },
  playBtn: {
    marginTop: 18,
    backgroundColor: '#06b6d4',
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playText: {
    color: '#000',
    fontWeight: '700',
    fontSize: 16,
  },
  description: {
    color: '#a1a1aa',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 16,
  },
  episodesHeader: {
    fontSize: 18,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 12,
  },
  epRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
  },
  epInfo: {
    flex: 1,
    marginRight: 12,
  },
  epTitle: {
    color: '#e4e4e7',
    fontSize: 14,
  },
  epOverview: {
    color: '#a1a1aa',
    fontSize: 13,
    lineHeight: 18,
    marginTop: 4,
  },
  epPlayIcon: {
    color: '#06b6d4',
    fontSize: 14,
  },
});

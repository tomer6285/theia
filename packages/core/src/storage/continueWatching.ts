import { getAnimeCollectionPart } from '../metadata/animeCollections';
import { Episode, MediaItem, WatchHistoryItem, WatchProgress } from '../types';

export interface ContinueWatchingItem extends WatchHistoryItem {
  nextEpisode?: Episode;
  collection?: { media: MediaItem; partLabel: string };
}

export const CONTINUE_WATCHING_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

/** Latest activity wins, including completed episodes, so old episodes never resurface. */
export function getContinueWatching(
  history: WatchHistoryItem[],
  now = Date.now(),
  progressById: Record<string, WatchProgress> = {},
): ContinueWatchingItem[] {
  const seen = new Set<string>();
  const recent = [...history].sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);
  const checkpoints = new Map(Object.entries(progressById));
  // Older backups can contain history entries without a corresponding progress record.
  for (const { progress } of recent) {
    const key = progress.episodeId || progress.mediaId;
    if (!checkpoints.has(key)) checkpoints.set(key, progress);
  }
  const canResume = (progress: WatchProgress) => progress.positionSeconds > 0
    || (progress.resumeByPercentage && progress.percentage > 0);

  const eligible: ContinueWatchingItem[] = recent.flatMap((item): ContinueWatchingItem[] => {
    if (seen.has(item.media.id)) return [];
    seen.add(item.media.id);
    if (item.dismissedFromContinueWatching || item.lastWatchedAt < now - CONTINUE_WATCHING_MAX_AGE_MS) return [];
    const progress = checkpoints.get(item.progress.episodeId || item.media.id)!;
    if (!progress.completed) return canResume(progress) ? [{ ...item, progress }] : [];
    if (item.media.type !== 'series') return [];
    const episodes = [...(item.media.episodes || [])].filter(e => e.season > 0)
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
    const index = episodes.findIndex(e => e.id === progress.episodeId);
    if (index < 0) return [];
    const next = episodes[index + 1];
    if (!next || (next.released && Date.parse(next.released) > now)) return [];
    const saved = checkpoints.get(next.id);
    if (saved && !saved.completed && canResume(saved)) return [{ ...item, progress: saved }];
    return [{ ...item, progress, nextEpisode: next }];
  });

  const seenCollections = new Set<string>();
  return eligible.flatMap(item => {
    const part = getAnimeCollectionPart(item.media);
    if (!part) return [item];
    if (seenCollections.has(part.id)) return [];
    seenCollections.add(part.id);
    return [{
      ...item,
      collection: {
        media: part.buildCollection([{ label: part.label, media: item.media }]),
        partLabel: part.label,
      },
    }];
  });
}

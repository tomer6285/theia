export type MediaType = 'movie' | 'series';

export interface Episode {
  id: string; // e.g., 'tt0903747:1:1'
  title: string;
  season: number;
  episode: number;
  overview?: string;
  thumbnail?: string;
  released?: string;
  rating?: string;
}

export interface SeasonInfo {
  season: number;
  episodes: Episode[];
}

export interface AnimeIdentity {
  aniListId?: string;
  miruroId?: string;
}

export interface MediaItem {
  anime?: AnimeIdentity;
  animeParts?: { label: string; media: Omit<MediaItem, 'animeParts'> }[];
  id: string; // Stable catalog ID, such as an IMDb ID or namespaced anime ID
  imdbId?: string;
  tmdbId?: string;
  type: MediaType;
  title: string;
  year?: string;
  poster?: string;
  catalogPoster?: string;
  background?: string;
  description?: string;
  genres?: string[];
  rating?: string;
  runtime?: string;
  cast?: string[];
  director?: string[];
  writer?: string[];
  status?: string;
  episodes?: Episode[];
  seasons?: SeasonInfo[];
}

export interface SubtitleTrack {
  id: string;
  language: string; // e.g. "en", "es", "fr"
  label: string;
  url: string;
  format: 'vtt' | 'srt';
  isDefault?: boolean;
}

export type StreamFormat = 'hls' | 'mp4' | 'embed';

export interface SkipSegment {
  type: 'intro' | 'recap';
  startSeconds: number;
  endSeconds: number;
  /** Provider or verified metadata source for this stream's timeline. */
  source: string;
}

export interface StreamSource {
  skipSegments?: SkipSegment[];
  id: string;
  provider: 'vidlink' | 'vixsrc' | 'vidora' | string;
  name: string;
  audio?: 'sub' | 'dub';
  quality: 'auto' | '1080p' | '720p' | '480p' | '360p' | string;
  url: string;
  format: StreamFormat;
  headers?: Record<string, string>;
  subtitles?: SubtitleTrack[];
  /** Credits start in seconds on this specific stream timeline. */
  creditsStartSeconds?: number;
  requiresProxy?: boolean;
  priority?: number;
}

export interface ProviderQuery {
  anime?: AnimeIdentity;
  imdbId: string;
  tmdbId?: string;
  type: MediaType;
  season?: number;
  episode?: number;
  title?: string;
  signal?: AbortSignal;
}

export interface IProvider {
  name: string;
  id: string;
  priority: number;
  resolveStreams(query: ProviderQuery): Promise<StreamSource[]>;
}

export interface WatchProgress {
  mediaId: string;
  episodeId?: string;
  season?: number;
  episode?: number;
  positionSeconds: number;
  durationSeconds: number;
  percentage: number;
  completed: boolean;
  resumeByPercentage?: boolean;
  updatedAt: number;
}

export interface WatchHistoryItem {
  dismissedFromContinueWatching?: boolean;
  media: MediaItem;
  progress: WatchProgress;
  lastWatchedAt: number;
}

export interface UserSettings {
  offlineMode: boolean;
  defaultPlayer: 'native' | 'hls';
  preferredLanguages: string[];
  preferredSubtitles: string[];
  serverPriority: string[];
  proxyUrl: string;
  autoPlayNext: boolean;
  showSkipButtons: boolean;
  autoSkipIntroRecap: boolean;
  hideResultsWithoutPosters: boolean;
  experimentalLiveTv: boolean;
  experimentalSports: boolean;
  volume: number; // player volume, 0–100
  muted: boolean;
  subtitleOffset: number; // in milliseconds
  aspectRatio: 'fit' | 'fill' | '16:9';
}

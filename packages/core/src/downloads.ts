import type { Episode, MediaItem, StreamSource } from './types';

export interface DownloadOptions {
  /** Maximum height; use the nearest lower quality when the exact height is unavailable. */
  quality?: 'best' | '1080p' | '720p' | '480p' | '360p';
  audioLanguages?: string[];
  subtitleLanguages?: string[];
}

export interface DownloadItem {
  options?: DownloadOptions;
  bytesPerSecond?: number;
  transferPhase?: 'video' | 'audio' | 'subtitles' | 'artwork';
  id: string;
  media: MediaItem;
  episode?: Episode;
  source: StreamSource;
  status: 'queued' | 'downloading' | 'completed' | 'failed' | 'paused';
  bytes: number;
  error?: string;
  directory: string;
  entry?: string;
  posterFile?: string;
}
export interface DownloadSnapshot { directory: string; offline: boolean; items: DownloadItem[]; }
export interface DownloadsApi {
  state(): Promise<DownloadSnapshot>;
  chooseDirectory(): Promise<void>;
  enqueue(media: MediaItem, episode: Episode | undefined, source: StreamSource, options?: DownloadOptions): Promise<void>;
  pause(id: string): Promise<void>;
  retry(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  offline(value: boolean): Promise<void>;
  playback(id: string): Promise<StreamSource>;
  subscribe(listener: () => void): () => void;
}

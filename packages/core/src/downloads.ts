import type { Episode, MediaItem, StreamSource } from './types';

export interface DownloadItem {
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
export interface DownloadSnapshot { directory: string; offline: boolean; savedOffline?: boolean; items: DownloadItem[]; }
export interface DownloadsApi {
  readonly initialOffline?: boolean;
  state(): Promise<DownloadSnapshot>;
  chooseDirectory(): Promise<void>;
  enqueue(media: MediaItem, episode: Episode | undefined, source: StreamSource): Promise<void>;
  pause(id: string): Promise<void>;
  retry(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  offline(value: boolean): Promise<void>;
  playback(id: string): Promise<StreamSource>;
  subscribe(listener: () => void): () => void;
}

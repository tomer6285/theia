import { StreamSource, MediaItem, Episode, SubtitleTrack } from '@theia/core';
import type { RefObject } from 'react';

export type AspectRatioMode = 'fit' | 'fill' | '16:9';
export type AnimeAudio = NonNullable<StreamSource['audio']>;

export interface CompletionPolicy {
  minimumPercentage: number;
  movieRemainingSeconds: number;
  episodeRemainingSeconds: number;
}

export interface VideoPlayerProps {
  tvMode?: boolean;
  /** Optional web fullscreen target that can outlive an individual episode player. */
  fullscreenTargetRef?: RefObject<HTMLDivElement>;
  completionPolicy?: Partial<CompletionPolicy>;
  stream: StreamSource;
  availableStreams?: StreamSource[];
  media: MediaItem;
  episode?: Episode;
  onBack?: () => void;
  onNextEpisode?: () => void;
  hasNextEpisode?: boolean;
  playbackChoices?: React.MutableRefObject<import('./recovery').PlaybackChoices>;
  recoveryMessage?: string;
  onPlaybackFailure?: (positionSeconds: number, autoPlay?: boolean) => boolean;
  onRetryPlayback?: () => void;
  onSelectStream?: (stream: StreamSource, position?: number, autoPlay?: boolean) => void;
  animeAudio?: {
    options: AnimeAudio[];
    onChange: (audio: AnimeAudio, position: number | undefined, autoPlay: boolean) => void;
  };
  autoPlay?: boolean;
  initialTime?: number;
}

export interface PlayerGestureState {
  isLocked: boolean;
  isHUDVisible: boolean;
  brightness: number; // 0 to 100
  volume: number;     // 0 to 100
  showBrightnessBadge: boolean;
  showVolumeBadge: boolean;
  scrubOffsetSeconds: number | null;
  targetScrubTime: number | null;
  doubleTapSeek: {
    direction: 'forward' | 'backward';
    timestamp: number;
  } | null;
  aspectRatio: AspectRatioMode;
  showAspectToast: boolean;
}

import { useWatchState } from '@theia/ui';
import React, { useEffect, useState } from 'react';
import { MediaItem, getContinueWatching, CONTINUE_WATCHING_MAX_AGE_MS } from '@theia/core';
import { Play } from 'lucide-react';
import { CatalogRail } from './CatalogView';

import { ContinueWatchingActions } from './ContinueWatchingActions';
import { useHistoryArtwork } from './HistoryMediaCard';

function ResumeImage({ media, thumbnail }: { media: MediaItem; thumbnail?: string }) {
  const artwork = useHistoryArtwork(media, true);
  const [broken, setBroken] = useState<string[]>([]);
  const src = [media.background, artwork, media.poster, thumbnail].find(url => url && !broken.includes(url));
  return src ? <img src={src} loading="lazy" alt="" onError={() => setBroken(urls => [...urls, src])} /> : null;
}

interface ContinueWatchingRailProps {
  onSelectMedia: (media: MediaItem, episodeId?: string) => void;
  onQuickPlay?: (media: MediaItem, episodeId?: string) => void;
}

export const ContinueWatchingRail: React.FC<ContinueWatchingRailProps> = ({ onSelectMedia, onQuickPlay }) => {
  const { history, progress } = useWatchState();
  const [now, setNow] = useState(Date.now);
  const inProgress = getContinueWatching(history, Math.max(now, Date.now()), progress);

  useEffect(() => {
    const refresh = () => setNow(Date.now());
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    // Schedule the nearest expiry; cap delays to the browser's signed 32-bit limit.
    const expiresAt = history.map(item => item.lastWatchedAt + CONTINUE_WATCHING_MAX_AGE_MS + 1)
      .filter(time => time > now).sort((a, b) => a - b)[0];
    const timer = expiresAt === undefined ? undefined
      : window.setTimeout(refresh, Math.min(Math.max(1, expiresAt - Date.now()), 2_147_483_647));
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [history, now]);

  const formatRemaining = (durationSecs: number, posSecs: number) => {
    const remaining = Math.max(0, durationSecs - posSecs);
    const mins = Math.round(remaining / 60);
    if (mins >= 60) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return `${h}h ${m}m left`;
    }
    return `${mins}m left`;
  };

  if (!inProgress.length) return null;
  return <CatalogRail label="Continue watching">
    {inProgress.map(({ media, progress, nextEpisode, collection }) => {
      const card = collection?.media ?? media;
      const episodeId = nextEpisode?.id || progress.episodeId;
      const episode = nextEpisode ?? media.episodes?.find(item => item.id === episodeId);
      const { season, episode: number } = nextEpisode ?? progress;
      const code = season != null && number != null ? `S${season} E${number}` : '';
      const percentage = nextEpisode ? 0 : Math.min(100, Math.max(0, progress.percentage));
      const action = nextEpisode ? 'Play' : 'Resume';
      return <ContinueWatchingActions key={card.id} media={media} dismissId={card.id}>
        <div className="resume">
          <button className="resume-details" aria-label={`View ${card.title}`}
            onClick={() => onSelectMedia(media, episodeId)}>
            <span className="resume-art">
              <ResumeImage media={card} thumbnail={episode?.thumbnail} />
              <span role="progressbar" aria-label={`${card.title} playback progress`}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percentage)}>
                <span style={{ width: `${percentage}%` }} />
              </span>
            </span>
            <b>{card.title}</b>
          </button>
          <button className="resume-play"
            aria-label={[action, card.title, collection?.partLabel, code].filter(Boolean).join(' ')}
            onClick={() => (onQuickPlay || onSelectMedia)(media, episodeId)}>
            <Play size={17} fill="currentColor" />{nextEpisode ? 'Up next' : action} {code}
          </button>
          {collection && <span>{collection.partLabel}</span>}
          <div className="resume-meta">
            <span>{episode?.title || (nextEpisode ? 'Up next' : 'In progress')}</span>
            {!nextEpisode && progress.durationSeconds > 0 &&
              <span>{formatRemaining(progress.durationSeconds, progress.positionSeconds)}</span>}
          </div>
        </div>
      </ContinueWatchingActions>;
    })}
  </CatalogRail>;
};

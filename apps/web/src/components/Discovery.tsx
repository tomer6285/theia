import React, { useEffect, useState } from 'react';
import { Heart, Info, Play, Star } from 'lucide-react';
import { cinemeta, filterScreenCatalog, getContinueWatching, MediaItem } from '@theia/core';
import { MediaCard, useWatchState } from '@theia/ui';
import { useHistoryArtwork } from './HistoryMediaCard';
import { CatalogRail } from './CatalogView';

interface DiscoveryProps {
  onSelect: (item: MediaItem) => void;
  onResume: (item: MediaItem, episodeId?: string) => void;
}

function ResumeImage({ media, thumbnail }: { media: MediaItem; thumbnail?: string }) {
  const artwork = useHistoryArtwork(media);
  const [broken, setBroken] = useState<string[]>([]);
  const src = [thumbnail, media.background, artwork].find(url => url && !broken.includes(url));
  return src ? <img src={src} loading="lazy" alt="" onError={() => setBroken(urls => [...urls, src])} /> : null;
}

function Feature({ items, onSelect }: Pick<DiscoveryProps, 'onSelect'> & { items: MediaItem[] }) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const { isFavorite, toggleFavorite } = useWatchState();
  const frames = items.filter(item => item.background && !failed.includes(item.id)).slice(0, 4);
  const item = frames[index] ?? frames[0];
  if (!item) return null;
  const saved = isFavorite(item.id);
  return <section className="feature" aria-label="Featured titles">
    <img className="still" src={item.background} key={item.id} alt=""
      onError={() => setFailed(ids => [...ids, item.id])} />
    <div className="feature-copy" aria-live="polite">
      <div className="credits">
        {item.rating && <strong><Star size={15} fill="currentColor" />{item.rating}</strong>}
        {item.year && <span>{item.year}</span>}
        {item.runtime && <span>{item.runtime}</span>}
        <span>{item.genres?.slice(0, 2).join(', ')}</span>
      </div>
      <h2>{item.title}</h2>
      {item.description && <p>{item.description}</p>}
      <div className="feature-actions">
        <button onClick={() => onSelect(item)}><Info size={18} />View details</button>
        <button aria-label={saved ? 'Remove from favorites' : 'Save to favorites'}
          aria-pressed={saved} onClick={() => toggleFavorite(item)}>
          <Heart size={21} fill={saved ? 'currentColor' : 'none'} />
        </button>
      </div>
    </div>
    {frames.length > 1 && <div className="frames">
      {frames.map((frame, i) => <button key={frame.id} aria-label={frame.title}
        aria-pressed={item.id === frame.id} onClick={() => setIndex(i)}>
        <img src={frame.background} alt="" onError={() => setFailed(ids => [...ids, frame.id])} />
      </button>)}
    </div>}
  </section>;
}

export function Discovery({ onSelect, onResume }: DiscoveryProps) {
  const state = useWatchState();
  const watching = getContinueWatching(state.history, Date.now(), state.progress);
  const [groups, setGroups] = useState<MediaItem[][]>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const load = async (type: 'movie' | 'series') =>
      filterScreenCatalog((await cinemeta.getPopular(type)).slice(0, 24));
    void Promise.all([load('movie'), load('series')]).then(result => {
      if (active) setGroups(result);
    });
    return () => { active = false; };
  }, [attempt]);

  const [movies, shows] = groups ?? [[], []];
  const titles = Array.from({ length: Math.max(movies.length, shows.length) }, (_, i) =>
    [movies[i], shows[i]]).flat().filter(Boolean);
  return <>
    <Feature items={titles} onSelect={onSelect} />
    {watching.length > 0 && <CatalogRail label="Continue watching">
      {watching.slice(0, 12).map(({ media, progress, nextEpisode, collection }) => {
        const title = collection?.media ?? media;
        const episode = nextEpisode ?? progress;
        return <button className="resume" key={title.id}
          onClick={() => onResume(media, nextEpisode?.id ?? progress.episodeId)}>
          <span className="resume-art">
            <ResumeImage media={media} thumbnail={nextEpisode?.thumbnail} />
            <Play size={25} fill="currentColor" />
            {!nextEpisode && <progress max={100} value={progress.percentage} />}
          </span>
          <b>{title.title}</b>
          <span>{nextEpisode ? 'Up next' : 'Resume'} {episode.season != null && episode.episode != null
            ? `S${episode.season} E${episode.episode}` : `at ${Math.round(progress.percentage)}%`}</span>
        </button>;
      })}
    </CatalogRail>}
    {!groups ? <div className="loading-state" role="status"><span className="loading-spinner" />Loading titles…</div>
      : !titles.length && <div className="empty-state"><h3>Couldn’t load popular titles</h3>
        <button className="retry" onClick={() => { setGroups(undefined); setAttempt(attempt + 1); }}>Try again</button>
      </div>}
    {groups?.map((items, i) => items.length > 0 &&
      <CatalogRail key={i} label={i ? 'Popular shows' : 'Popular movies'}>
        {items.map(item => <MediaCard key={item.id} media={item} width={168}
          onPress={onSelect} onQuickPlay={media => onResume(media)}
          progress={state.getProgress(item.id)} isFavorite={state.isFavorite(item.id)}
          onToggleFavorite={state.toggleFavorite} />)}
      </CatalogRail>)}
  </>;
}

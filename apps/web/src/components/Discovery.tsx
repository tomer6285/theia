import React, { useEffect, useState } from 'react';
import { cinemeta, filterScreenCatalog, MediaItem } from '@theia/core';
import { MediaCard, useWatchState } from '@theia/ui';
import { ContinueWatchingRail } from './ContinueWatchingRail';
import { CatalogRail } from './CatalogView';

interface DiscoveryProps {
  onSelect: (item: MediaItem, episodeId?: string) => void;
  onResume: (item: MediaItem, episodeId?: string) => void;
}

export function Discovery({ onSelect, onResume }: DiscoveryProps) {
  const state = useWatchState();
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

  return <>
    <ContinueWatchingRail onSelectMedia={onSelect} onQuickPlay={onResume} />
    {!groups ? <div className="loading-state" role="status"><span className="loading-spinner" />Loading titles…</div>
      : groups.every(items => !items.length) && <div className="empty-state"><h3>Couldn’t load popular titles</h3>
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

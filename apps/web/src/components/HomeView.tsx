import { useWatchState } from '@theia/ui';
import React, { useState, useEffect } from 'react';
import { MediaItem, cinemeta, theiaStore } from '@theia/core';
import { SearchBar, MediaCard } from '@theia/ui';
import type { TabType } from './BottomNav';
import './HomeView.css';

const shortcuts = [
  { tab: 'movies', title: 'Movies', description: 'Find a film for tonight', icon: 'film' },
  { tab: 'shows', title: 'Shows', description: 'Find your next series', icon: 'screen' },
  { tab: 'continue', title: 'Continue watching', description: 'Pick up where you left off', icon: 'play' },
] as const;

interface HomeViewProps {
  onNavigate: (tab: TabType) => void;
  onSelectMedia?: (media: MediaItem) => void;
  onQuickPlay?: (media: MediaItem) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({ onNavigate, onSelectMedia, onQuickPlay }) => {
  useWatchState();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    let isMounted = true;
    async function performSearch() {
      const q = searchQuery.trim();
      if (!q) {
        setSearchResults([]);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      const results = await cinemeta.search(q);
      if (isMounted) {
        setSearchResults(results);
        setIsLoading(false);
      }
    }
    performSearch();
    return () => {
      isMounted = false;
    };
  }, [searchQuery]);

  const hasSearch = searchQuery.trim().length > 0;

  return (
    <div className={`home-view${hasSearch ? ' has-search' : ''}`}>
      <section className="broadcast-hero" aria-labelledby="broadcast-title">
        <div className="broadcast-copy">
          <p className="broadcast-brand"><span aria-hidden="true" /> THEIA</p>
          <h1 id="broadcast-title">Midnight<br /><em>Channel</em></h1>
          <p>Find a film. Start a series. See what’s on tonight.</p>
          <SearchBar
            initialValue={searchQuery}
            onSearch={setSearchQuery}
            placeholder="Search movies, series, titles..."
          />
        </div>
        <div className="broadcast-art" aria-hidden="true">
          <div className="broadcast-orbit" />
          <div className="broadcast-tv">
            <div className="broadcast-antenna" />
            <div className="broadcast-cabinet">
              <div className="broadcast-screen"><span /></div>
              <div className="broadcast-controls"><i /><i /><b /></div>
            </div>
          </div>
        </div>
      </section>

      {!hasSearch && (
        <section className="channel-guide" aria-labelledby="channel-guide-title">
          <h2 id="channel-guide-title">Browse Theia</h2>
          <div className="channel-grid">
            {shortcuts.map(({ tab, title, description, icon }) => (
              <button key={tab} type="button" className={`channel-card channel-${tab}`}
                onClick={() => onNavigate(tab)}>
                <span className={`channel-icon channel-icon-${icon}`} aria-hidden="true" />
                <span><strong>{title}</strong><small>{description}</small></span>
                <span className="channel-arrow" aria-hidden="true">↗</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {isLoading && (
        <div className="loading-state" role="status"><span className="loading-spinner" /> Searching…</div>
      )}

      {hasSearch && !isLoading && (
        <section className="channel-guide" aria-live="polite">
          <h2>Results <span className="result-count">({searchResults.length})</span></h2>
          {searchResults.length === 0 ? (
            <div className="empty-state">No media found matching &ldquo;{searchQuery}&rdquo;.</div>
          ) : (
            <div className="media-grid">
              {searchResults.map((item) => (
                <MediaCard
                  key={item.id}
                  media={item}
                  width="100%"
                  onPress={() => onSelectMedia?.(item)}
                  onQuickPlay={onQuickPlay}
                  progress={theiaStore.getState().getProgress(item.id)}
                  isFavorite={theiaStore.getState().isFavorite(item.id)}
                  onToggleFavorite={() => theiaStore.getState().toggleFavorite(item)}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

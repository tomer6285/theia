import { useWatchState } from '@theia/ui';
import React, { useState, useEffect } from 'react';
import { MediaItem, cinemeta, theiaStore } from '@theia/core';
import { SearchBar, MediaCard } from '@theia/ui';
import './HomeView.css';

interface HomeViewProps {
  onSelectMedia?: (media: MediaItem) => void;
  onQuickPlay?: (media: MediaItem) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({ onSelectMedia, onQuickPlay }) => {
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
    <div className="home-view">
      <section className="broadcast-hero" aria-labelledby="broadcast-title">
        <div className="broadcast-copy">
          <h1 id="broadcast-title">Find something to watch</h1>
          <SearchBar
            initialValue={searchQuery}
            onSearch={setSearchQuery}
            placeholder="Search movies and shows"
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

      {hasSearch && (
        <section className="home-results" aria-labelledby="home-results-title" aria-live="polite">
          <h2 id="home-results-title">
            Search results {!isLoading && <span className="result-count">({searchResults.length})</span>}
          </h2>
          {isLoading ? (
            <div className="loading-state" role="status"><span className="loading-spinner" /> Searching…</div>
          ) : searchResults.length === 0 ? (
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

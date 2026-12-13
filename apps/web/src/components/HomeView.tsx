import { Discovery } from './Discovery';
import { usePosterFilter, useWatchState } from '@theia/ui';
import React, { useState, useEffect } from 'react';
import { MediaItem, searchCatalog, SearchCatalog, theiaStore } from '@theia/core';
import { SearchBar, MediaCard } from '@theia/ui';

interface HomeViewProps {
  animeQuery?: string;
  onSelectMedia: (media: MediaItem, episodeId?: string) => void;
  onResume: (media: MediaItem, episodeId?: string) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({ animeQuery, onSelectMedia, onResume }) => {
  const input = React.useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented || event.isComposing ||
          event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.closest('input, textarea, select, [role="textbox"]'))) return;
      if (document.querySelector('[aria-modal="true"], dialog[open], [role="menu"]')) return;
      event.preventDefault();
      input.current?.focus({ preventScroll: true });
      input.current?.select();
      if (window.scrollY) window.scrollTo(0, 0);
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);

  const { settings } = useWatchState();
  const [searchQuery, setSearchQuery] = useState(animeQuery ?? '');
  const [catalog, setCatalog] = useState<SearchCatalog>(animeQuery ? 'anime' : 'screen');
  const [result, setResult] = useState<{
    query: string; catalog: SearchCatalog; items: MediaItem[]; error?: boolean;
  }>();
  const current = result?.query === searchQuery && result.catalog === catalog ? result : undefined;
  const { items: searchResults, onArtworkUnavailable } = usePosterFilter(
    current?.items, settings.hideResultsWithoutPosters,
  );
  const isLoading = Boolean(searchQuery.trim() && !current);

  useEffect(() => {
    if (!searchQuery.trim()) return;
    const controller = new AbortController();
    void searchCatalog(searchQuery, catalog, undefined, controller.signal).then(found => {
      if (!controller.signal.aborted) setResult({ query: searchQuery, catalog, ...found });
    }, () => {
      if (!controller.signal.aborted) setResult({ query: searchQuery, catalog, items: [], error: true });
    });
    return () => controller.abort();
  }, [searchQuery, catalog]);

  const hasSearch = searchQuery.trim().length > 0;

  return (
    <div className="catalog-view">
      <header className="home-search">
        <h1 className="visually-hidden">Search and discover</h1>
        <SearchBar
          inputRef={input}
          initialValue={searchQuery}
          onSearch={(q) => { if (q !== searchQuery) setResult(undefined); setSearchQuery(q); }}
          placeholder={catalog === 'anime' ? 'Search anime…' : 'Search titles…'}
          trailingControl={<>
            <kbd aria-hidden="true">/</kbd>
            <div className="search-catalog">
              <select aria-label="Search catalog" value={catalog}
                onChange={event => { setResult(undefined); setCatalog(event.target.value as SearchCatalog); }}>
                <option value="screen">Movies &amp; TV</option>
                <option value="anime">Anime</option>
              </select>
            </div>
          </>}
        />
      </header>
      {!hasSearch && <Discovery onSelect={onSelectMedia} onResume={onResume} />}
      {isLoading && <div role="status" className="loading-state">
        <span className="loading-spinner" />Searching…
      </div>}

      {/* Search results grid */}
      {hasSearch && !isLoading && (
        <div aria-live="polite" style={{ width: '100%', zIndex: 1 }}>
          <h2 style={{ fontSize: '18px', fontWeight: 800, margin: '0 0 16px 0', color: '#fff' }}>
            Results ({searchResults.length})
          </h2>

          {searchResults.length === 0 ? (
            <div className="empty-state">
              {current?.error ? "Couldn’t reach the catalog. Try again shortly." : current?.items.length ? "No results with posters." : <>No media found matching &ldquo;{searchQuery}&rdquo;.</>}
            </div>
          ) : (
            <div className="media-grid">
              {searchResults.map((item) => (
                <MediaCard
                  key={item.id}
                  media={item}
                  onArtworkUnavailable={onArtworkUnavailable}
                  width="100%"
                  onPress={() => onSelectMedia(item)}
                  onQuickPlay={onResume}
                  progress={theiaStore.getState().getProgress(item.id)}
                  isFavorite={theiaStore.getState().isFavorite(item.id)}
                  onToggleFavorite={() => theiaStore.getState().toggleFavorite(item)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

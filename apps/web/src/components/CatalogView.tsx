import React, { useEffect, useId, useRef, useState } from 'react';
import { cinemeta, filterScreenCatalog, searchCatalog, MediaItem, MediaType, theiaStore } from '@theia/core';
import { MediaCard, SearchBar, TouchPill, usePosterFilter, useWatchState } from '@theia/ui';

interface CatalogViewProps {
  type: MediaType;
  onSelectMedia: (media: MediaItem) => void;
  onQuickPlay?: (media: MediaItem) => void;
}

function CatalogRail({ label, children }: { label: string; children: React.ReactNode[] }) {
  const railRef = useRef<HTMLDivElement>(null);
  const railId = useId();
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;

    const updateArrows = () => {
      setCanScrollLeft(rail.scrollLeft > 1);
      setCanScrollRight(rail.scrollWidth - rail.clientWidth - rail.scrollLeft > 1);
    };

    updateArrows();
    rail.addEventListener('scroll', updateArrows, { passive: true });
    const observer = new ResizeObserver(updateArrows);
    observer.observe(rail);
    return () => {
      rail.removeEventListener('scroll', updateArrows);
      observer.disconnect();
    };
  }, [children.length]);

  const scroll = (direction: -1 | 1) => {
    const rail = railRef.current;
    if (!rail) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.scrollBy({ left: direction * rail.clientWidth, behavior: reducedMotion ? 'auto' : 'smooth' });
  };

  return <section className="catalog-section">
    <div className="catalog-rail-heading">
      <h2>{label}</h2>
      <div className="catalog-rail-controls">
        <button type="button" aria-label={`Scroll ${label.toLowerCase()} left`} aria-controls={railId}
          disabled={!canScrollLeft} onClick={() => scroll(-1)}>
          <span className="catalog-rail-chevron left" aria-hidden="true" />
        </button>
        <button type="button" aria-label={`Scroll ${label.toLowerCase()} right`} aria-controls={railId}
          disabled={!canScrollRight} onClick={() => scroll(1)}>
          <span className="catalog-rail-chevron" aria-hidden="true" />
        </button>
      </div>
    </div>
    <div id={railId} ref={railRef} className="touch-scroll-row catalog-rail">{children}</div>
  </section>;
}

export function CatalogView({ type, onSelectMedia, onQuickPlay }: CatalogViewProps) {
  const { settings } = useWatchState();
  const [query, setQuery] = useState('');
  const [popular, setPopular] = useState<MediaItem[]>([]);
  const [more, setMore] = useState<MediaItem[]>([]);
  const [matches, setResults] = useState<MediaItem[]>([]);
  const { items: results, onArtworkUnavailable } = usePosterFilter(matches, settings.hideResultsWithoutPosters);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [searchLoading, setSearchLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const title = type === 'movie' ? 'Movies' : 'Shows';
  const searching = Boolean(query.trim());

  useEffect(() => {
    let active = true;
    setCatalogLoading(true);
    void Promise.all([cinemeta.getPopular(type), cinemeta.getPopular(type, 20)]).then(groups => Promise.all(groups.map(filterScreenCatalog))).then(([first, second]) => {
      if (!active) return;
      setPopular(first);
      const ids = new Set(first.map((item) => item.id));
      setMore(second.filter((item) => !ids.has(item.id)));
      setCatalogLoading(false);
    });
    return () => { active = false; };
  }, [type, attempt]);

  useEffect(() => {
    let active = true;
    setSearchLoading(searching);
    setResults([]);
    if (searching) void searchCatalog(query, 'screen', type).then(({ items }) => {
      if (active) { setResults(items); setSearchLoading(false); }
    });
    return () => { active = false; };
  }, [query, type, attempt]);

  const card = (item: MediaItem, rail = false) => <MediaCard key={item.id} media={item}
    onArtworkUnavailable={rail ? undefined : onArtworkUnavailable}
    width={rail ? 160 : '100%'} onPress={() => onSelectMedia(item)} onQuickPlay={onQuickPlay}
    progress={theiaStore.getState().getProgress(item.id)}
    isFavorite={theiaStore.getState().isFavorite(item.id)}
    onToggleFavorite={() => theiaStore.getState().toggleFavorite(item)} />;
  const rail = (label: string, items: MediaItem[]) => items.length > 0 &&
    <CatalogRail label={label}>{items.map((item) => card(item, true))}</CatalogRail>;
  const loading = searching ? searchLoading : catalogLoading;

  return <div className="catalog-view">
    <header><p className="eyebrow">EXPLORE THEIA</p><h1>{title}</h1>
      <p className="view-description">{type === 'movie' ? 'A new favorite is waiting to be found.' : 'Discover your next great series.'}</p>
    </header>
    <SearchBar initialValue={query} onSearch={setQuery} placeholder={`Search ${title.toLowerCase()}…`} />
    <div aria-live="polite" aria-busy={loading}>
      {loading ? <div className="loading-state" role="status"><span className="loading-spinner" />Loading {searching ? 'results' : title.toLowerCase()}…</div>
        : searching ? <section className="catalog-section"><h2>Results <span className="result-count">{results.length}</span></h2>
          {results.length ? <div className="media-grid">{results.map((item) => card(item))}</div>
            : <div className="empty-state"><h3>{matches.length ? "No results with posters" : "No matches found"}</h3><p>{matches.length ? "Try another title or turn off the poster filter in Settings." : "Try another title or check your connection."}</p>
              <TouchPill label="Try again" onClick={() => setAttempt(attempt + 1)} /></div>}
        </section>
        : popular.length || more.length ? <>{rail(`Popular ${title.toLowerCase()}`, popular)}{rail('More to explore', more)}</>
          : <div className="empty-state"><h3>Couldn’t load the catalog</h3><p>Check your connection and try again.</p>
            <TouchPill label="Reload catalog" onClick={() => setAttempt(attempt + 1)} /></div>}
    </div>
  </div>;
}

import React, { useEffect, useState } from 'react';
import { Play, Trophy, X } from 'lucide-react';
import { SearchBar, TouchPill, useModal } from '@theia/ui';
import { loadReplayCatalog, loadReplaySources, sportsLeagues, sportsProviders, type SportsLeague, type SportsReplay, type ReplaySource } from '../sports/replays';
import './SportsView.css';

function ReplayDialog({ replay, onClose }: { replay: SportsReplay; onClose: () => void }) {
  const ref = useModal(true, onClose);
  const [sources, setSources] = useState<ReplaySource[]>([]);
  const [selected, setSelected] = useState<ReplaySource>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    loadReplaySources(replay, controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setSources(items);
      if (!items.length) setError('No replay sources are available for this game yet. Try again later.');
    }).catch(() => {
      if (!controller.signal.aborted) setError('Couldn’t load this replay. Check your connection or playback proxy and try again.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [replay, attempt]);
  return <div className="sports-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={ref} className="sports-dialog" role="dialog" aria-modal="true" aria-labelledby="sports-replay-title" tabIndex={-1}>
      <header><div><p className="sports-meta">{replay.league} replay</p><h2 id="sports-replay-title">{replay.title}</h2></div>
        <button type="button" className="sports-close" onClick={onClose} aria-label="Close replay"><X size={22} /></button></header>
      {loading ? <div role="status" className="loading-state"><span className="loading-spinner" />Loading replay sources…</div>
        : error ? <div className="empty-state"><p role="alert">{error}</p><TouchPill label="Try again" onClick={() => setAttempt(a => a + 1)} /></div>
        : <>
          <div className="sports-source-list" aria-label="Replay sources">{sources.map((source, i) => <button type="button" key={source.url}
            aria-pressed={selected?.url === source.url} onClick={() => setSelected(source)}>{source.label || `Replay ${i + 1}`}</button>)}</div>
          {selected ? <iframe key={selected.url} className="sports-player" src={selected.url} title={`${replay.title}: ${selected.label}`}
            sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="origin" />
            : <div className="sports-player-placeholder"><Play size={36} aria-hidden="true" /><p>Choose a source to watch the full replay.</p></div>}
          <p className="sports-playback-note">If a player doesn’t load, try another source. Replays aren’t saved to your watch history or synced with Trakt.</p>
        </>}
    </div>
  </div>;
}

export function SportsView() {
  const [league, setLeague] = useState<SportsLeague>('NBA');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SportsReplay[]>([]);
  const [next, setNext] = useState<string>();
  const [page, setPage] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<SportsReplay>();
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    loadReplayCatalog(league, query, controller.signal, page).then(result => {
      if (controller.signal.aborted) return;
      setItems(current => page ? [...new Map([...current, ...result.items].map(item => [item.id, item])).values()] : result.items);
      setNext(result.next);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Couldn’t load sports replays. Check your connection or playback proxy and try again.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [league, query, page, attempt]);
  function reset() { setItems([]); setPage(undefined); setNext(undefined); }
  return <div className="catalog-view sports-view">
    <header><h1>Sports</h1><SearchBar initialValue={query} onSearch={value => { if (value !== query) { reset(); setQuery(value); } }} placeholder="Search teams and games…" /></header>
    <div className="sports-intro"><span className="sports-experimental">Experimental</span><p>Full-game replays from {sportsProviders[league].name}. Pick a game, then choose a source.</p></div>
    <div className="sports-leagues" role="group" aria-label="Filter by league">{sportsLeagues.map(value => <button key={value} type="button"
      aria-pressed={league === value} onClick={() => { if (value !== league) { reset(); setLeague(value); } }}>{value}</button>)}</div>
    <section aria-label="Game replays" aria-busy={loading}>
      {error && <div className="empty-state"><h2>Replays couldn’t load</h2><p role="alert">{error}</p><TouchPill label="Try again" onClick={() => setAttempt(a => a + 1)} /></div>}
      <div className="sports-grid">{items.map(item => <button className="sports-card" type="button" key={item.id} onClick={() => setSelected(item)} aria-label={`Watch ${item.title}`}>
        <div className="sports-art">{item.image ? <img src={item.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = 'none'; }} /> : null}
          <Trophy className="sports-art-fallback" size={42} aria-hidden="true" /><span className="sports-card-league">{item.league}</span><span className="sports-card-play"><Play size={20} fill="currentColor" aria-hidden="true" /></span></div>
        <div className="sports-card-copy"><h2>{item.title}</h2><time dateTime={item.date}>{formatReplayDate(item.date)}</time></div>
      </button>)}</div>
      {loading && <div className="loading-state" role="status"><span className="loading-spinner" />Loading replays…</div>}
      {!loading && !error && !items.length && <div className="empty-state"><Trophy size={36} aria-hidden="true" /><h2>No replays found</h2><p>Try another team or league. Some games may not have a replay yet.</p></div>}
      {next && !error && <div className="sports-more"><TouchPill label={loading ? 'Loading…' : 'Load more games'} disabled={loading} onClick={() => setPage(next)} /></div>}
    </section>
    {selected && <ReplayDialog key={selected.id} replay={selected} onClose={() => setSelected(undefined)} />}
  </div>;
}
function formatReplayDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Full-game replay';
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? 'Full-game replay' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

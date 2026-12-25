import React, { useEffect, useState } from 'react';
import { Play, Trophy } from 'lucide-react';
import { SearchBar, TouchPill } from '@theia/ui';
import { loadReplayCatalog, sportsLeagues, sportsProviders, type SportsLeague, type SportsReplay } from '../sports/replays';
import './SportsView.css';
import { SportsPlayer } from './SportsPlayer';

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
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Couldn’t load sports replays. Try again.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [league, query, page, attempt]);
  function reset() { setItems([]); setPage(undefined); setNext(undefined); }
  return <div className="catalog-view sports-view">
    <header><h1>Sports Replays</h1><SearchBar initialValue={query} onSearch={value => { if (value !== query) { reset(); setQuery(value); } }} placeholder="Search teams and games…" /></header>
    <div className="sports-intro"><span className="sports-experimental">Experimental</span><p>Full-game replays from {sportsProviders[league].name}. Pick a game to start watching.</p></div>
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
    {selected && <SportsPlayer key={selected.id} replay={selected} onBack={() => setSelected(undefined)} />}
  </div>;
}
function formatReplayDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Full-game replay';
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? 'Full-game replay' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

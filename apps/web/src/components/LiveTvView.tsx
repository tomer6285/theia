import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe2, Play, RadioTower, Search, X } from 'lucide-react';
import { LiveVideo } from '@theia/player';
import './LiveTvView.css';

type Country = { code: string; country: string; channelCount: number };
type Station = { nanoid: string; name: string; isGeoBlocked: boolean; sources: { streams?: string[]; youtube?: string[] } };
type Channel = Station & { urls: string[] };
const directory = 'https://data.famelack.com/tv/';
const initial = { code: 'US', country: 'United States', channelCount: 0 };

function useDirectory<T>(file: string, parse: (json: any) => T[]) {
  const [items, setItems] = useState<T[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    let disposed = false;
    setFailed(false);
    fetch(directory + file + '.json', { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error();
        return response.json();
      }).then(parse).then(data => { if (!disposed) setItems(data); })
      .catch(() => { if (!disposed) setFailed(true); })
      .finally(() => window.clearTimeout(timeout));
    return () => { disposed = true; window.clearTimeout(timeout); controller.abort(); };
  }, [file, parse, attempt]);
  const status = failed ? <div role="alert">Couldn’t load the Famelack directory.
    <button onClick={() => retry(attempt + 1)}>Try again</button></div>
    : !items ? <p role="status">Loading…</p> : null;
  return { items, status };
}

function countries(data: Record<string, Omit<Country, 'code'>>) {
  return Object.entries(data).filter(([code, item]) => /^[A-Z]{2}$/.test(code) && item.channelCount > 0)
    .map(([code, item]) => ({ ...item, code }))
    .sort((a, b) => Number(b.code === 'US') - Number(a.code === 'US') || a.country.localeCompare(b.country));
}
function channels(data: Station[]) {
  return data.map(item => ({ ...item, urls: [
    ...(item.sources.streams ?? []).filter(url => /^https:\/\//i.test(url)),
    ...(item.sources.youtube ?? []).filter(url => /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]+$/.test(url)),
  ] })).filter(item => item.urls.length);
}
function flag(code: string) {
  return String.fromCodePoint(...Array.from(code, letter => letter.charCodeAt(0) + 127397));
}

export default function LiveTvView() {
  const [country, select] = useState(initial);
  const [query, search] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const { items, status } = useDirectory('countries_metadata', countries);
  const matches = items?.filter(item => (item.country + ' ' + item.code + (item.code === 'US' ? ' USA' : '')).toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="catalog-view live-tv">
    <header><h1>Live TV</h1>
      <button className="tv-country" aria-haspopup="dialog" onClick={() => {
        dialog.current?.showModal();
        dialog.current?.querySelector('input')?.focus();
        dialog.current?.querySelector('.tv-countries')?.scrollTo?.(0, 0);
      }}>
        <span aria-hidden="true">{flag(country.code)}</span>{country.country}<ChevronDown size={18} /></button>
    </header>
    <dialog ref={dialog} aria-labelledby="country-title" onClose={() => search('')}>
      <header><Globe2 /><h2 id="country-title">Choose a country</h2><button aria-label="Close" onClick={() => dialog.current?.close()}><X /></button></header>
      <label><Search size={18} /><input type="search" aria-label="Search countries" placeholder="Search countries" value={query} onChange={e => search(e.target.value)} /></label>
      <div className="tv-countries">
        {status}
        {matches?.map(item => <button key={item.code} aria-pressed={country.code === item.code}
          onClick={() => { select(item); dialog.current?.close(); }}>
          <span aria-hidden="true">{flag(item.code)}</span>{item.country}
          {item.code === country.code && <Check size={16} />}<small>{item.channelCount.toLocaleString()}</small>
        </button>)}
        {!matches?.length && !status && <p>No countries found. Try another name.</p>}
      </div>
    </dialog>
    <Lineup key={country.code} country={country} />
  </div>;
}

function Lineup({ country }: { country: Country }) {
  const { items, status } = useDirectory('countries/' + country.code.toLowerCase(), channels);
  const [query, search] = useState('');
  const [selected, tune] = useState<Channel>();
  const matches = items?.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="tv-layout">
    <section aria-label="Channels" className="tv-guide">
      <label><Search size={18} /><input type="search" aria-label="Search channels" placeholder="Search channels" value={query} onChange={e => search(e.target.value)} /></label>
      <div className="tv-list" key={query}>
        {status}
        {matches?.map(item => <button key={item.nanoid} aria-pressed={selected === item} onClick={() => tune(item)}>
          {selected === item ? <RadioTower size={18} /> : <Play size={15} />}
          <bdi>{item.name}</bdi>{item.isGeoBlocked && <small>Regional</small>}
        </button>)}
        {!matches?.length && !status && <p>{query ? 'No matches. Try another channel name.' : 'No channels available. Choose another country.'}</p>}
      </div>
    </section>
    <section className="tv-monitor" aria-label="Live player">
      <div className="tv-screen">
        {selected ? <LiveVideo key={selected.nanoid} sources={selected.urls} title={selected.name} />
          : <div className="tv-idle"><div className="tv-pattern" aria-hidden="true"><RadioTower size={42} /></div>
            <h2>{country.country}</h2><p>Select a channel to watch</p></div>}
      </div>
      <footer>{selected ? <><RadioTower size={18} /><bdi>{selected.name}</bdi></> : items && <span>{items.length.toLocaleString()} channels</span>}
        <small>TV listings by Famelack</small></footer>
    </section>
  </div>;
}

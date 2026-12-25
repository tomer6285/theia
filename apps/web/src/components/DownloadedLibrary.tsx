import React, { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { theiaStore, type DownloadItem, type Episode, type MediaItem, type StreamSource } from '@theia/core';
import { useModal, useWatchState } from '@theia/ui';
import { Check, Film, Play, Pause, RotateCcw, Trash2, X, Download } from 'lucide-react';
import { downloadStatus, DownloadTransferProgress } from './DownloadTransfer';
import { HistoryConfirmation } from './HistoryConfirmation';
import styles from './DownloadedLibrary.module.css';

type Group = { key: string; media: MediaItem; items: DownloadItem[] };
const episodeOrder = (a: DownloadItem, b: DownloadItem) => (a.episode?.season ?? 0) - (b.episode?.season ?? 0) || (a.episode?.episode ?? 0) - (b.episode?.episode ?? 0);
export function groupSavedDownloads(items: DownloadItem[]): Group[] {
  const groups = new Map<string, Group>();
  for (const item of items.filter(item => item.status === 'completed')) {
    const key = item.media.type + ':' + item.media.id;
    const group = groups.get(key);
    if (group) {
      group.items.push(item);
      group.media = { ...group.media, poster: group.media.poster || item.media.poster, background: group.media.background || item.media.background };
    } else groups.set(key, { key, media: item.media, items: [item] });
  }
  for (const group of groups.values()) group.items.sort(episodeOrder);
  return [...groups.values()];
}
const savedProgress = (item: DownloadItem) => theiaStore.getState().getProgress(item.media.id, item.episode?.id);
function recommended(group: Group) {
  const partial = group.items.filter(item => { const progress = savedProgress(item); return progress && !progress.completed && progress.percentage > 0; })
    .sort((a, b) => (savedProgress(b)?.updatedAt ?? 0) - (savedProgress(a)?.updatedAt ?? 0));
  return partial[0] ?? group.items.find(item => !savedProgress(item)?.completed) ?? group.items[0];
}
const episodeLabel = (item: DownloadItem) => item.episode ? 'S' + item.episode.season + ' E' + item.episode.episode : '';
function Artwork({ urls }: { urls: (string | undefined)[] }) {
  const [broken, setBroken] = useState<string[]>([]);
  const url = urls.find(url => url && !broken.includes(url));
  return url ? <img src={url} alt="" loading="lazy" decoding="async" onError={() => setBroken(values => [...values, url])} />
    : <span className={styles.artFallback}><Film size={36} strokeWidth={1.2} aria-hidden="true" /></span>;
}
function PlaybackProgress({ item }: { item: DownloadItem }) {
  const progress = savedProgress(item);
  return progress && progress.percentage > 0 ? <progress className={styles.watchProgress} max={100}
    value={Math.max(0, Math.min(100, progress.percentage))} aria-label={item.media.title + ' ' + episodeLabel(item) + ' playback progress'} /> : null;
}
function SaveCard({ group, onOpen, onPlay, busy }: { group: Group; onOpen: () => void; onPlay: (item: DownloadItem) => void; busy: boolean }) {
  const item = recommended(group), progress = savedProgress(item);
  const action = progress && !progress.completed && progress.percentage > 0 ? 'Resume' : 'Play';
  return <article className={styles.card}>
    <div className={styles.cardArt}>
      <button type="button" className={styles.openCard} aria-label={'View ' + group.media.title + ' downloads'} onClick={onOpen}>
        <Artwork urls={[group.media.background, item.episode?.thumbnail, group.media.poster]} />
      </button>
      <button type="button" disabled={busy} className={styles.playOverlay}
        aria-label={action + ' offline: ' + group.media.title + ' ' + episodeLabel(item)} onClick={() => onPlay(item)}>
        <Play size={16} fill="currentColor" aria-hidden="true" />{action} {episodeLabel(item)}
      </button>
      <PlaybackProgress item={item} />
    </div>
    <button type="button" className={styles.cardTitle} onClick={onOpen}>{group.media.title}</button>
    <div className={styles.cardMeta}><span>{group.media.type === 'series' ? group.items.length + (group.items.length === 1 ? ' episode saved' : ' episodes saved') : group.media.year || 'Movie'}</span>
      {item.episode && <span>{item.episode.title}</span>}</div>
  </article>;
}
function ShowDialog({ group, onClose, onPlay, onRemove, onRetry, busy, error }: {
  group: Group; onClose: () => void; onPlay: (item: DownloadItem) => void; onRemove: (item: DownloadItem) => void; onRetry: (item: DownloadItem) => void; busy: string | undefined; error: string;
}) {
  const ref = useModal(true, onClose), titleId = useId();
  const next = recommended(group);
  const seasons = [...new Set(group.items.filter(item => item.episode).map(item => item.episode!.season))].sort((a, b) => a - b);
  const [selectedSeason, setSelectedSeason] = useState(next.episode?.season ?? seasons[0]);
  const season = seasons.includes(selectedSeason) ? selectedSeason : seasons[0];
  const [query, setQuery] = useState('');
  const [removal, setRemoval] = useState<DownloadItem>();
  const shown = group.items.filter(item => (!item.episode || item.episode.season === season) &&
    (!query || [item.episode?.title, String(item.episode?.episode), episodeLabel(item)].some(value => value?.toLowerCase().includes(query.toLowerCase()))));
  return createPortal(<div className={styles.backdrop} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={ref}>
      <header className={styles.hero}>
        <Artwork urls={[group.media.background, next.episode?.thumbnail, group.media.poster]} />
        <button type="button" className={styles.close} aria-label="Close downloaded title" onClick={onClose}><X size={20} /></button>
        <div className={styles.heroTitle}><h2 id={titleId}>{group.media.title}</h2>
          <p>{group.media.type === 'series' ? group.items.length + (group.items.length === 1 ? ' episode available offline' : ' episodes available offline') : 'Available offline'}</p>
          <button type="button" className={styles.heroPlay} disabled={Boolean(busy)} onClick={() => onPlay(next)}
            aria-label={(savedProgress(next)?.percentage && !savedProgress(next)?.completed ? 'Resume' : 'Play') + ' offline: ' + group.media.title + ' ' + episodeLabel(next)}>
            <Play size={17} fill="currentColor" aria-hidden="true" />{savedProgress(next)?.percentage && !savedProgress(next)?.completed ? 'Resume' : 'Play'} {episodeLabel(next)}
          </button>
        </div>
      </header>
      <div className={styles.detailBody}>
        {group.media.description && <p className={styles.description}>{group.media.description}</p>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        {seasons.length > 0 && <div className={styles.pickerBar}>
          <label>Season<select value={season} onChange={event => setSelectedSeason(Number(event.target.value))}>
            {seasons.map(number => <option key={number} value={number}>{number === 0 ? 'Specials' : 'Season ' + number}</option>)}
          </select></label>
          <input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Find a saved episode" placeholder="Find an episode…" />
        </div>}
        <section aria-label={seasons.length ? 'Saved episodes' : 'Saved movie'} className={styles.episodes}>
          {shown.map(item => {
            const progress = savedProgress(item), resume = progress && progress.percentage > 0 && !progress.completed;
            return <article className={styles.episodeRow} key={item.id}>
              <button className={styles.episodeArt} type="button" onClick={() => onPlay(item)} disabled={Boolean(busy)}
                aria-label={(resume ? 'Resume' : 'Play') + ' ' + (item.episode?.title || item.media.title) + ' offline'}>
                <Artwork urls={[item.episode?.thumbnail, item.media.background, item.media.poster]} />
                <span className={styles.artPlay}><Play size={20} fill="currentColor" aria-hidden="true" /></span>
                <PlaybackProgress item={item} />
              </button>
              <div className={styles.episodeInfo}>
                {item.episode && <span className={styles.episodeCode}>{episodeLabel(item)}</span>}
                <button className={styles.episodeTitle} type="button" disabled={Boolean(busy)} onClick={() => onPlay(item)}>{item.episode?.title || item.media.title}</button>
                {item.episode?.overview && <p>{item.episode.overview}</p>}
                <span className={styles.episodeState}>{progress?.completed ? <><Check size={13} aria-hidden="true" />Watched</> : resume ? 'Continue watching' : 'Ready to watch'}
                  {item.source.quality !== 'auto' && item.source.quality ? ' · ' + item.source.quality : ''}</span>
                {item.error && <p className={styles.error}>{item.error}</p>}
                {item.error && !item.file && <button type="button" disabled={Boolean(busy)} onClick={() => onRetry(item)}>Retry saving</button>}
              </div>
              <button type="button" className={styles.iconButton} aria-label={'Delete download: ' + (item.episode?.title || item.media.title)}
                disabled={Boolean(busy)} onClick={() => setRemoval(item)}><Trash2 size={17} aria-hidden="true" /></button>
            </article>;
          })}
          {!shown.length && <p className={styles.noMatches}>No saved episodes match your search.</p>}
        </section>
      </div>
    </div>
    {removal && <HistoryConfirmation title="Delete download?" action="Delete download" onCancel={() => setRemoval(undefined)}
      onConfirm={() => { onRemove(removal); setRemoval(undefined); }}>This deletes <strong>{removal.episode?.title || removal.media.title}</strong> from this device. Your watch progress stays saved.</HistoryConfirmation>}
  </div>, document.body);
}

export function DownloadedLibrary({ items, offline, onPlay, onPause, onRetry, onRemove }: {
  items: DownloadItem[]; offline: boolean; onPlay: (media: MediaItem, stream: StreamSource, episode?: Episode) => void;
  onPause: (id: string) => Promise<void>; onRetry: (id: string) => Promise<void>; onRemove: (id: string) => Promise<void>;
}) {
  useWatchState();
  const [openKey, setOpenKey] = useState<string>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  const groups = groupSavedDownloads(items);
  const open = groups.find(group => group.key === openKey);
  const transfers = items.filter(item => item.status !== 'completed');
  const run = async (id: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(id); setError('');
    try { await work(); } catch (error) { setError(error instanceof Error ? error.message : 'Could not update this download. Try again.'); }
    finally { setBusy(undefined); }
  };
  const play = (group: Group, item: DownloadItem) => void run(item.id, async () => {
    const stream = await window.theiaElectron!.downloads!.playback(item.id);
    const episodes = group.items.flatMap(item => item.episode ? [item.episode] : []);
    const media = group.media.type === 'series' ? { ...item.media, episodes, seasons: [...new Set(episodes.map(episode => episode.season))].map(season => ({ season, episodes: episodes.filter(episode => episode.season === season) })) } : item.media;
    onPlay(media, stream, item.episode);
  });
  return <div className={styles.viewer}>
    {error && !open && <p className={styles.error} role="alert">{error}</p>}
    {groups.length > 0 && <>
      <div className={styles.collectionHeading}><h3>Available offline</h3>
        <input type="search" aria-label="Search saved titles" placeholder="Search saved titles…" value={query} onChange={event => setQuery(event.target.value)} /></div>
      <div className={styles.grid}>
        {groups.filter(group => group.media.title.toLowerCase().includes(query.toLowerCase())).map(group =>
          <SaveCard key={group.key} group={group} onOpen={() => { setError(''); setOpenKey(group.key); }} onPlay={item => play(group, item)} busy={Boolean(busy)} />)}
      </div>
      {!groups.some(group => group.media.title.toLowerCase().includes(query.toLowerCase())) && <p className={styles.noMatches}>No saved titles match your search.</p>}
    </>}
    {transfers.length > 0 && <details className={styles.transfers} open>
      <summary><Download size={17} aria-hidden="true" />Transfers <span>{transfers.length}</span></summary>
      {transfers.map(item => <article className={styles.transfer} key={item.id}>
        <div className={styles.transferInfo}><strong>{item.media.title}</strong>
          <p>{episodeLabel(item)}{item.episode ? ' · ' + item.episode.title : ''}</p>
          <span>{downloadStatus(item)}</span><DownloadTransferProgress item={item} />
          {item.error && <p className={styles.error}>{item.error}</p>}</div>
        <div className={styles.transferActions}>
          {['downloading', 'queued'].includes(item.status) && <button type="button" className={styles.iconButton} disabled={Boolean(busy)}
            aria-label={'Pause download: ' + (item.episode?.title || item.media.title)} onClick={() => void run(item.id, () => onPause(item.id))}><Pause size={17} /></button>}
          {['failed', 'paused'].includes(item.status) && <button type="button" className={styles.iconButton} disabled={offline || Boolean(busy)}
            aria-label={(item.status === 'paused' ? 'Resume' : 'Retry') + ' download: ' + (item.episode?.title || item.media.title)}
            onClick={() => void run(item.id, () => onRetry(item.id))}><RotateCcw size={17} /></button>}
          <button type="button" className={styles.iconButton} disabled={item.status === 'downloading' || Boolean(busy)}
            aria-label={'Delete download: ' + (item.episode?.title || item.media.title)} onClick={() => void run(item.id, () => onRemove(item.id))}><Trash2 size={17} /></button>
        </div>
      </article>)}
    </details>}
    {open && <ShowDialog key={open.key} group={open} busy={busy} error={error} onClose={() => setOpenKey(undefined)}
      onRetry={item => void run(item.id, () => onRetry(item.id))} onPlay={item => play(open, item)} onRemove={item => void run(item.id, () => onRemove(item.id))} />}
  </div>;
}

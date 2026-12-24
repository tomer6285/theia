import React, { useEffect, useState } from 'react';
import { providerManager, theiaStore, type DownloadSnapshot, type Episode, type MediaItem, type StreamSource } from '@theia/core';
import { TouchPill } from '@theia/ui';

const api = () => window.theiaElectron?.downloads;
export function useDownloads() {
  const [state, setState] = useState<DownloadSnapshot>();
  useEffect(() => {
    const bridge = api();
    if (!bridge) return;
    let live = true;
    const refresh = () => { void bridge.state().then(value => {
      if (live) { setState(value); if (theiaStore.getState().settings.offlineMode !== value.offline) theiaStore.getState().updateSettings({ offlineMode: value.offline }); }
    }).catch(() => {}); };
    refresh();
    const unsubscribe = bridge.subscribe(refresh);
    return () => { live = false; unsubscribe(); };
  }, []);
  return state;
}
const message = (error: unknown) => error instanceof Error ? error.message : 'Download operation failed';
export function DownloadSettings() {
  const state = useDownloads();
  const [error, setError] = useState('');
  if (!api()) return null;
  return <section className="download-settings">
    <h3>Downloads</h3>
    <p>Download folder: {state?.directory || 'Loading…'}</p>
    <TouchPill label="Choose download folder" onClick={() => { void api()!.chooseDirectory().catch(e => setError(message(e))); }} />
    <p>Changing the folder affects new downloads. Existing files stay in their current folder.</p>
    <label><input type="checkbox" checked={state?.offline ?? false} disabled={!state}
      onChange={event => { void api()!.offline(event.target.checked).catch(e => setError(message(e))); }} /> Offline mode</label>
    <p>Browse saved episodes and play without online requests. Active downloads pause; resume them from Downloads after turning offline mode off.</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
export function DownloadButtons({ media, episode, source }: { media: MediaItem; episode?: Episode; source?: StreamSource }) {
  const state = useDownloads();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  if (!api()) return null;
  const enqueue = async (season: boolean) => {
    setBusy(true); setStatus('');
    try {
      const episodes = season ? media.episodes?.filter(e => e.season === episode?.season) || [] : [episode];
      let added = 0;
      const failures: string[] = [];
      for (const item of episodes) {
        if (state?.items.some(d => d.media.id === media.id && d.episode?.id === item?.id)) continue;
        try {
        const sources = !season && source ? [source] : await providerManager.resolveStreams({
          anime: media.anime, imdbId: media.imdbId || media.id, tmdbId: media.tmdbId, type: media.type,
          season: item?.season, episode: item?.episode, title: media.title,
        });
        const downloadable = sources.filter(s => s.format !== 'embed' && (!source?.audio || s.audio === source.audio));
        const selected = downloadable.find(s => s.provider === source?.provider && s.quality === source?.quality)
          || downloadable.find(s => s.provider === source?.provider) || downloadable[0];
        if (!selected) throw new Error(`No downloadable source for ${item?.title || media.title}`);
        await api()!.enqueue(media, item, selected); added++;
        } catch (error) { failures.push(`${item?.title || media.title}: ${message(error)}`); }
      }
      setStatus([added ? `${added} download${added === 1 ? '' : 's'} queued.` : failures.length ? '' : 'Already in Downloads.', ...failures].filter(Boolean).join(' '));
    } catch (error) { setStatus(message(error)); }
    finally { setBusy(false); }
  };
  return <div className="download-actions">
    <button type="button" disabled={busy || state?.offline || !source || source.format === 'embed'} onClick={() => void enqueue(false)}>Download {episode ? 'episode' : 'movie'}</button>
    {episode && <button type="button" disabled={busy || state?.offline} onClick={() => void enqueue(true)}>Download season {episode.season}</button>}
    {status && <p role="status">{status}</p>}
  </div>;
}
export function DownloadsView({ onPlay }: { onPlay: (media: MediaItem, stream: StreamSource, episode?: Episode) => void }) {
  const state = useDownloads();
  const [error, setError] = useState('');
  const action = (work: () => Promise<unknown>) => { setError(''); void work().catch(e => setError(message(e))); };
  return <section className="downloads-view"><h1>Downloads</h1>
    {state?.offline && <p role="status">Offline mode is on. Only downloaded episodes are available.</p>}
    {!state?.items.length && <p>No downloads yet. Open a show to download an episode or season.</p>}
    {error && <p role="alert">{error}</p>}
    {state?.items.map(item => <article key={item.id} style={{ padding: 16, borderBottom: '1px solid var(--line, #555)' }}>
      {item.media.poster && <img src={item.media.poster} alt="" width={72} loading="lazy" />}
      <h3>{item.media.title}{item.episode ? ` — S${item.episode.season} E${item.episode.episode}: ${item.episode.title}` : ''}</h3>
      <p>{item.status} · {(item.bytes / 1024 / 1024).toFixed(1)} MB{item.error ? ` — ${item.error}` : ''}</p>
      {item.status === 'completed' && <button type="button" onClick={() => action(async () => onPlay(item.media, await api()!.playback(item.id), item.episode))}>Play offline</button>}
      {['downloading', 'queued'].includes(item.status) && <button type="button" onClick={() => action(() => api()!.pause(item.id))}>Pause</button>}
      {['failed', 'paused'].includes(item.status) && <button type="button" disabled={state.offline} onClick={() => action(() => api()!.retry(item.id))}>Retry</button>}
      <button type="button" disabled={item.status === 'downloading'} onClick={() => action(() => api()!.remove(item.id))}>Delete download</button>
    </article>)}
  </section>;
}

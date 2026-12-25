import React, { useEffect, useState } from 'react';
import { providerManager, theiaStore, type DownloadItem, type DownloadOptions, type DownloadSnapshot, type Episode, type MediaItem, type StreamSource } from '@theia/core';
import { TouchSwitch } from '@theia/ui';
import { Download, FolderOpen, HardDriveDownload, Pause, Play, RotateCcw, Trash2, WifiOff, Film } from 'lucide-react';
import styles from './Downloads.module.css';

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
export function DownloadSettings({ embedded = false }: { embedded?: boolean } = {}) {
  const state = useDownloads();
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'directory' | 'offline' | 'concurrency'>();
  if (!api()) return null;
  const run = async (action: 'directory' | 'offline' | 'concurrency', work: () => Promise<void>) => {
    setError('');
    setPending(action);
    try { await work(); }
    catch (error) { setError(message(error)); }
    finally { setPending(undefined); }
  };
  const FolderHeading = embedded ? 'h3' : 'h4';
  return <section className={`${styles.settingsCard}${embedded ? ` ${styles.embedded}` : ''}`} aria-label={embedded ? 'Download settings' : undefined} aria-labelledby={embedded ? undefined : 'download-settings-heading'}>
    {!embedded && <h3 id="download-settings-heading">Downloads</h3>}
    <div className={styles.folderSetting}>
      <FolderHeading className={styles.folderLabel} id="download-folder-label">Download folder</FolderHeading>
      <div className={styles.folderRow}>
        <div className={styles.folderPath} aria-labelledby="download-folder-label">
          <FolderOpen size={18} aria-hidden="true" />
          <span>{state?.directory || 'Loading…'}</span>
        </div>
        <button type="button" className={styles.button} aria-label="Choose download folder" disabled={!state || Boolean(pending)}
          onClick={() => void run('directory', () => api()!.chooseDirectory())}>
          {pending === 'directory' ? 'Choosing…' : 'Change'}
        </button>
      </div>
      <p className={styles.help}>Finished videos are organized here by title and season. Partial downloads stay in app storage. Folder changes apply to future downloads.</p>
    </div>
    <div className={styles.concurrencySetting}>
      <label className={styles.qualitySetting}>
        <span>Concurrent requests</span>
        <select value={state?.concurrency ?? 8} disabled={!state || Boolean(pending)}
          onChange={event => void run('concurrency', () => api()!.setConcurrency(Number(event.target.value) as 8 | 12 | 16 | 24 | 36))}>
          <option value={8}>8 (default)</option>
          <option value={12}>12</option>
          <option value={16}>16 (experimental)</option>
          <option value={24}>24 (experimental)</option>
          <option value={36}>36 (experimental)</option>
        </select>
      </label>
      <p className={styles.help}>Connections per HLS download. Applies to the next download.</p>
    </div>
    <div className={styles.offlineSetting}>
      <TouchSwitch label="Offline mode" description="Play saved episodes without connecting. Active downloads pause."
        checked={state?.offline ?? false} disabled={!state || Boolean(pending)}
        onChange={checked => void run('offline', () => api()!.offline(checked))} />
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
  </section>;
}
export function DownloadButtons({ media, episode, source }: { media: MediaItem; episode?: Episode; source?: StreamSource }) {
  const state = useDownloads();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [quality, setQuality] = useState<NonNullable<DownloadOptions['quality']>>('720p');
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
          const settings = theiaStore.getState().settings;
          await api()!.enqueue(media, item, selected, {
            ...(selected.format === 'hls' ? { quality } : {}),
            audioLanguages: [...settings.preferredLanguages],
            subtitleLanguages: [...settings.preferredSubtitles],
          }); added++;
        } catch (error) { failures.push(`${item?.title || media.title}: ${message(error)}`); }
      }
      setStatus([added ? `${added} download${added === 1 ? '' : 's'} queued.` : failures.length ? '' : 'Already in Downloads.', ...failures].filter(Boolean).join(' '));
    } catch (error) { setStatus(message(error)); }
    finally { setBusy(false); }
  };
  return <div className={styles.episodeDownloads}>
    <div className={styles.actions}>
    {(!source || source.format === 'hls') && <label className={styles.qualitySetting}>
      <span>Download quality</span>
      <select value={quality} disabled={busy || state?.offline}
        onChange={event => setQuality(event.target.value as NonNullable<DownloadOptions['quality']>)}>
        <option value="720p">Up to 720p</option>
        <option value="1080p">Up to 1080p</option>
        <option value="480p">Up to 480p</option>
        <option value="360p">Up to 360p</option>
        <option value="best">Best available</option>
      </select>
    </label>}
    <button type="button" className={styles.button} disabled={busy || state?.offline || !source || source.format === 'embed'} onClick={() => void enqueue(false)}>
      <Download size={16} aria-hidden="true" />Download {episode ? 'episode' : 'movie'}
    </button>
    {episode && <button type="button" className={styles.button} disabled={busy || state?.offline} onClick={() => void enqueue(true)}>
      <HardDriveDownload size={16} aria-hidden="true" />Download season {episode.season}
    </button>}
    </div>
    {source?.format === 'hls' && <p className={styles.help}>Uses the highest quality within your limit, or the lowest offered. Audio and subtitles follow your language preferences.</p>}
    {busy && <p className={styles.help} role="status">Finding downloads…</p>}
    {status && <p className={styles.help} role="status">{status}</p>}
  </div>;
}
export const downloadSize = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
export const downloadSpeed = (bytesPerSecond = 0) => {
  const rate = Number.isFinite(bytesPerSecond) ? Math.max(0, bytesPerSecond) : 0;
  return rate >= 1024 ** 2 ? `${(rate / 1024 ** 2).toFixed(1)} MB/s` : `${(rate / 1024).toFixed(0)} KB/s`;
};
export const statusLabels = { completed: 'Ready to watch', downloading: 'Downloading', queued: 'Queued', paused: 'Paused', failed: 'Download failed' } as const;

export const downloadStatus = (item: DownloadItem) => item.status !== 'downloading' ? statusLabels[item.status]
  : item.transferPhase === 'finalizing' ? 'Finishing video'
  : item.transferPhase === 'mixed' ? 'Downloading tracks'
  : item.transferPhase === 'audio' ? 'Downloading audio'
  : item.transferPhase === 'subtitles' ? 'Downloading subtitles'
  : item.transferPhase === 'artwork' ? 'Saving artwork'
  : item.transferPhase === 'video' ? 'Downloading video' : 'Downloading';

export function DownloadTransferProgress({ item }: { item: DownloadItem }) {
  const running = item.status === 'downloading';
  const showBar = item.status !== 'completed' && item.status !== 'queued';
  const total = item.totalBytes && Number.isFinite(item.totalBytes) ? item.totalBytes : undefined;
  const progress = item.progress === undefined ? undefined : Math.max(0, Math.min(.99, item.progress));
  const seconds = item.secondsRemaining;
  const remaining = seconds && Number.isFinite(seconds) && seconds > 0
    ? seconds < 60 ? 'About ' + Math.ceil(seconds) + ' sec left'
      : seconds < 3600 ? 'About ' + Math.ceil(seconds / 60) + ' min left'
      : 'About ' + Math.ceil(seconds / 3600) + ' hr left'
    : undefined;
  return <div className={styles.transferProgress}>
    {showBar && <progress className={styles.progressBar} max={1} value={progress}
      aria-label={`Download progress: ${item.media.title}`}
      aria-valuetext={progress === undefined ? 'Estimating progress' : `${item.totalBytesEstimated ? 'Approximately ' : ''}${Math.floor(progress * 100)} percent`} />}
    <div className={styles.transferMeta}>
      <span>{downloadSize(item.bytes)}{total && item.status !== 'completed' ? ` / ${item.totalBytesEstimated ? '~' : ''}${downloadSize(total)}` : ''}</span>
      {running && item.transferPhase !== 'finalizing' && <span>{downloadSpeed(item.bytesPerSecond)}</span>}
      {running && <span>{item.transferPhase === 'finalizing' ? 'Combining and checking files…' : remaining ?? 'Estimating time…'}</span>}
    </div>
    {showBar && total && item.totalBytesEstimated && <span className={styles.estimateNote}>Estimated total</span>}
  </div>;
}

export function DownloadsView({ onPlay, embedded = false }: { embedded?: boolean; onPlay: (media: MediaItem, stream: StreamSource, episode?: Episode) => void }) {
  const state = useDownloads();
  const [error, setError] = useState('');
  const action = (work: () => Promise<unknown>) => { setError(''); void work().catch(e => setError(message(e))); };
  const items = state?.items ?? [];
  const completed = items.filter(item => item.status === 'completed').length;
  const bytes = items.reduce((total, item) => total + item.bytes, 0);
  const size = downloadSize;
  const Heading = embedded ? 'h2' : 'h1';
  return <section className={`catalog-view ${styles.library}${embedded ? ` ${styles.libraryEmbedded}` : ''}`}>
    <header className={styles.libraryHeader}>
      <div>
        <Heading>Downloads</Heading>
        <p className={styles.subtitle}>Movies and episodes saved on this device.</p>
      </div>
      {items.length > 0 && <p className={styles.summary}>{completed} ready to watch <span aria-hidden="true">/</span> {size(bytes)}</p>}
    </header>
    {state?.offline && <div className={styles.offlineNotice} role="status">
      <WifiOff size={18} aria-hidden="true" />
      <div><strong>Offline mode is on</strong><p>Play your saved episodes. Turn off offline mode in Settings to download more.</p></div>
    </div>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {!state ? <p className={styles.help} role="status">Loading downloads…</p> : !items.length ?
      <div className={styles.empty}>
        <HardDriveDownload size={32} strokeWidth={1.4} aria-hidden="true" />
        <h2>No downloads yet</h2>
        <p>Open a movie or show and choose Download. Saved titles will appear here.</p>
      </div> : <div className={styles.downloadList}>
      {items.map(item => <article key={item.id} className={styles.downloadRow} aria-label={`${item.media.title}${item.episode ? `, ${item.episode.title}` : ''}`}>
        <div className={styles.poster}>
          {item.media.poster ? <img src={item.media.poster} alt="" loading="lazy" /> : <Film size={24} strokeWidth={1.4} aria-hidden="true" />}
        </div>
        <div className={styles.itemInfo}>
          <h2>{item.media.title}</h2>
          {item.episode && <p className={styles.episode}>Season {item.episode.season}, episode {item.episode.episode} — {item.episode.title}</p>}
          <div className={styles.itemMeta}>
            <span className={`${styles.status} ${item.status === 'completed' ? styles.ready : ''}`}>
              {item.status === 'downloading' && <Download size={13} aria-hidden="true" />}{downloadStatus(item)}
            </span>
            {item.source.quality && item.source.quality !== 'auto' && <span>{item.source.quality}</span>}
          </div>
          <DownloadTransferProgress item={item} />
          {item.error && <p className={styles.itemError}>{item.error}</p>}
        </div>
        <div className={styles.itemActions}>
          {item.status === 'completed' && <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => action(async () => onPlay(item.media, await api()!.playback(item.id), item.episode))}>
            <Play size={16} aria-hidden="true" />Play offline
          </button>}
          {['downloading', 'queued'].includes(item.status) && <button type="button" className={styles.button} onClick={() => action(() => api()!.pause(item.id))}>
            <Pause size={16} aria-hidden="true" />Pause
          </button>}
          {(['failed', 'paused'].includes(item.status) || (item.status === 'completed' && !item.file && item.error)) && <button type="button" className={styles.button} disabled={state.offline && item.status !== 'completed'} onClick={() => action(() => api()!.retry(item.id))}>
            <RotateCcw size={16} aria-hidden="true" />{item.status === 'paused' ? 'Resume' : item.status === 'completed' ? 'Retry saving' : 'Retry'}
          </button>}
          <button type="button" className={`${styles.button} ${styles.deleteButton}`} aria-label={`Delete download: ${item.episode?.title || item.media.title}`} title="Delete download"
            disabled={item.status === 'downloading'} onClick={() => action(() => api()!.remove(item.id))}>
            <Trash2 size={17} aria-hidden="true" />
          </button>
        </div>
      </article>)}
    </div>}
  </section>;
}

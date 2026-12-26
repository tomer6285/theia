import React, { useEffect, useRef, useState } from 'react';
import { providerManager, theiaStore, type DownloadOptions, type DownloadSnapshot, type Episode, type MediaItem, type StreamSource } from '@theia/core';
import { TouchSwitch } from '@theia/ui';
import { Download, FolderOpen, HardDriveDownload, WifiOff, ChevronDown } from 'lucide-react';
import styles from './Downloads.module.css';
import { downloadSize } from './DownloadTransfer';
import { DownloadedLibrary } from './DownloadedLibrary';

const api = () => window.theiaElectron?.downloads;
export function useDownloads() {
  const [state, setState] = useState<DownloadSnapshot>();
  useEffect(() => {
    const bridge = api();
    if (!bridge) return;
    let live = true;
    const refresh = () => { void bridge.state().then(value => {
      if (!live) return;
      setState(value);
      const offlineMode = value.savedOffline ?? value.offline;
      if (theiaStore.getState().settings.offlineMode !== offlineMode) theiaStore.getState().updateSettings({ offlineMode });
    }).catch(() => {}); };
    refresh();
    const unsubscribe = bridge.subscribe(refresh);
    window.addEventListener('focus', refresh);
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', visible);
    return () => { live = false; unsubscribe(); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', visible); };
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
      <strong>Concurrent requests</strong>
      <label className={styles.qualitySetting}>
        <span>Shows and movies</span>
        <select value={state?.concurrency ?? 8} disabled={!state || Boolean(pending)}
          onChange={event => void run('concurrency', () => api()!.setConcurrency(Number(event.target.value) as 1 | 8 | 12 | 16))}>
          <option value={1}>1</option>
          <option value={8}>8 (default)</option>
          <option value={12}>12</option>
          <option value={16}>16 (experimental)</option>
        </select>
      </label>
      <label className={styles.qualitySetting}>
        <span>Anime</span>
        <select disabled value={1}>
          <option value={1}>1</option>
        </select>
      </label>
      <p className={styles.help}>Concurrent requests per download. Changes apply to the next download.</p>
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
  const [quality, setQuality] = useState<NonNullable<DownloadOptions['quality']>>('best');
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (disclosure.current && !disclosure.current.contains(event.target as Node)) disclosure.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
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
  return <details ref={disclosure} data-download-options className={styles.downloadDisclosure} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
      event.stopPropagation();
    }
  }}>
    <summary className={styles.downloadTrigger}><Download size={16} aria-hidden="true" />Download<ChevronDown size={14} aria-hidden="true" /></summary>
    <div className={styles.downloadPanel}>
    <div className={styles.downloadPanelHeading}>Save for offline</div>
    <div className={styles.downloadChoices}>
    {(!source || source.format === 'hls') && <label className={styles.qualitySetting}>
      <span>Quality</span>
      <select aria-label="Download quality" value={quality} disabled={busy || state?.offline}
        onChange={event => setQuality(event.target.value as NonNullable<DownloadOptions['quality']>)}>
        <option value="best">Best available</option>
        <option value="1080p">Up to 1080p</option>
        <option value="720p">Up to 720p</option>
        <option value="480p">Up to 480p</option>
        <option value="360p">Up to 360p</option>
      </select>
    </label>}
    <button type="button" className={styles.button} disabled={busy || state?.offline || !source || source.format === 'embed'} onClick={() => void enqueue(false)}>
      <Download size={16} aria-hidden="true" />Download {episode ? 'episode' : 'movie'}
    </button>
    {episode && <button type="button" className={styles.button} disabled={busy || state?.offline} onClick={() => void enqueue(true)}>
      <HardDriveDownload size={16} aria-hidden="true" />Download season {episode.season}
    </button>}
    </div>
    {source?.format === 'hls' && <p className={styles.downloadHint}>Saves the best available quality up to your limit.</p>}
    {state?.offline && <p className={styles.downloadHint}>Turn off offline mode to download.</p>}
    {busy && <p className={styles.help} role="status">Finding downloads…</p>}
    {status && <p className={styles.help} role="status">{status}</p>}
    </div>
  </details>;
}
export { downloadSize, downloadSpeed, statusLabels, downloadStatus, DownloadTransferProgress } from './DownloadTransfer';

export function DownloadsView({ onPlay, embedded = false }: { embedded?: boolean; onPlay: (media: MediaItem, stream: StreamSource, episode?: Episode) => void }) {
  const state = useDownloads();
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
    {!state ? <p className={styles.help} role="status">Loading downloads…</p> : !items.length ?
      <div className={styles.empty}>
        <HardDriveDownload size={32} strokeWidth={1.4} aria-hidden="true" />
        <h2>No downloads yet</h2>
        <p>Open a movie or show and choose Download. Saved titles will appear here.</p>
      </div> : <div>
      <DownloadedLibrary items={items} offline={state.offline} onPlay={onPlay}
        onPause={id => api()!.pause(id)} onRetry={id => api()!.retry(id)} onRemove={id => api()!.remove(id)} />
    </div>}
  </section>;
}

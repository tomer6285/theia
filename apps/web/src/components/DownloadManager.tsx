import React, { useEffect, useId, useRef, useState } from 'react';
import { Download, Pause, RotateCcw, X } from 'lucide-react';
import { downloadSize, downloadSpeed, statusLabels, useDownloads } from './Downloads';
import styles from './DownloadManager.module.css';

export function DownloadManager({ onViewAll }: { onViewAll: () => void }) {
  const state = useDownloads();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const items = state?.items ?? [];
  const active = items.filter(item => item.status === 'downloading' || item.status === 'queued');
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  // Keep the popup available when the last transfer finishes while it is open.
  if (!state || (!active.length && !open)) return null;
  const run = (work: () => Promise<void>) => {
    setError('');
    void work().catch(error => setError(error instanceof Error ? error.message : 'Could not update the download. Try again.'));
  };
  const ordered = [...active, ...items.filter(item => !active.includes(item))];

  return <div className={styles.root} ref={root}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); }
    }}>
    <button type="button" className={styles.trigger} ref={trigger}
      aria-label={active.length ? `Downloads: ${active.length} active` : 'Downloads'}
      title="Download manager" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setOpen(value => !value)}>
      <Download size={20} strokeWidth={1.8} aria-hidden="true" />
      {active.length > 0 && <span className={styles.dot} aria-hidden="true" />}
    </button>
    {open && <section className={styles.panel} role="dialog" aria-label="Download manager" id={id}>
      <header className={styles.header}>
        <div><h2>Downloads</h2><p role="status">{active.length ? `${active.length} in progress` : 'No active downloads'}</p></div>
        <button type="button" className={styles.iconButton} ref={closeButton} aria-label="Close download manager" onClick={close}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.items}>
        {ordered.map(item => <article className={styles.item} key={item.id}>
          <div className={styles.artwork}>
            {item.media.poster ? <img src={item.media.poster} alt="" /> : <Download size={18} aria-hidden="true" />}
          </div>
          <div className={styles.info}>
            <h3>{item.media.title}</h3>
            {item.episode && <p>Season {item.episode.season}, episode {item.episode.episode}</p>}
            <p className={styles.status}>{statusLabels[item.status]}<span>{downloadSize(item.bytes)}</span>
              {item.status === 'downloading' && <span>{downloadSpeed(item.bytesPerSecond)}</span>}</p>
            {item.error && <p>{item.error}</p>}
          </div>
          {['downloading', 'queued'].includes(item.status) && <button type="button" className={styles.iconButton}
            aria-label={`Pause download: ${item.episode?.title || item.media.title}`}
            onClick={() => run(() => window.theiaElectron!.downloads!.pause(item.id))}>
            <Pause size={17} aria-hidden="true" />
          </button>}
          {['failed', 'paused'].includes(item.status) && <button type="button" className={styles.iconButton}
            disabled={state.offline} aria-label={`Retry download: ${item.episode?.title || item.media.title}`}
            onClick={() => run(() => window.theiaElectron!.downloads!.retry(item.id))}>
            <RotateCcw size={17} aria-hidden="true" />
          </button>}
        </article>)}
        {!items.length && <p className={styles.empty}>Your download queue is empty.</p>}
      </div>
      <footer className={styles.footer}>
        <button type="button" onClick={() => { setOpen(false); onViewAll(); }}>View all downloads</button>
      </footer>
    </section>}
  </div>;
}

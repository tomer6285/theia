import React, { useId, useState, useSyncExternalStore } from 'react';
import { connectTrakt, disconnectTrakt, linkAnimeToTrakt, reportTraktError, syncTrakt, theiaStore, traktAnimeLinkOptions, traktStatus } from '@theia/core';
import { useWatchState } from '@theia/ui';
import styles from './TraktSettings.module.css';

export function TraktSettings({ embedded = false }: { embedded?: boolean } = {}) {
  const titleId = useId();
  const status = useSyncExternalStore(traktStatus.subscribe, traktStatus.getState);
  const [busy, setBusy] = useState(false);
  const [authorization, setAuthorization] = useState<AbortController>();
  const canCancel = Boolean(window.theiaElectron?.trakt?.cancelAuthorization);
  if (!status.available) return null;

  const run = async (action: () => Promise<void>) => {
    const profileId = theiaStore.getState().activeProfileId;
    setBusy(true);
    try { await action(); }
    catch (error) { reportTraktError(error, profileId); }
    finally { setBusy(false); }
  };

  const connect = async () => {
    const controller = canCancel ? new AbortController() : undefined;
    setAuthorization(controller);
    try {
      await run(() => connectTrakt(controller?.signal));
    } finally {
      setAuthorization(undefined);
    }
  };

  const connectionLabel = status.connected
    ? status.syncing ? 'Syncing…' : status.lastSync ? `Last synced ${new Date(status.lastSync).toLocaleString()}` : 'Connected to Trakt'
    : authorization ? 'Waiting for sign-in…' : busy ? 'Connecting…' : 'Not connected';

  return <section className={`${styles.card}${embedded ? ` ${styles.embedded}` : ''}`} aria-labelledby={titleId}>
    <div className={styles.identity}>
      <span className={styles.icon} aria-hidden="true">⇄</span>
      <div>
        <h3 id={titleId}>Trakt watch sync</h3>
        <p>Sync watch history, resume progress, and favorites across devices.</p>
      </div>
    </div>
    <div className={styles.footer}>
      <div className={styles.status} role="status" data-connected={status.connected}>
        <span className={styles.dot} aria-hidden="true" />
        {connectionLabel}
      </div>
      <div className={styles.actions}>
        {status.connected ? <>
          <button type="button" className={styles.primary} disabled={busy || status.syncing} onClick={() => void run(syncTrakt)}>Sync now</button>
          <button type="button" disabled={busy} onClick={() => void run(disconnectTrakt)}>Disconnect</button>
        </> : authorization ? <button type="button" onClick={() => authorization.abort()}>Cancel</button>
          : <button type="button" className={styles.primary} disabled={busy} onClick={() => void connect()}>
          Connect Trakt <span aria-hidden="true">↗</span>
        </button>}
      </div>
    </div>
    {status.connected && <AnimeTraktLinkForm />}
    {status.error && <p className={styles.error} role="status">{status.error}</p>}
  </section>;
}

function AnimeTraktLinkForm() {
  const { history, activeProfileId } = useWatchState();
  return <AnimeTraktLinkFields key={activeProfileId} options={traktAnimeLinkOptions(history)} profileId={activeProfileId} />;
}

function AnimeTraktLinkFields({ options, profileId }: {
  options: ReturnType<typeof traktAnimeLinkOptions>;
  profileId: string;
}) {
  const [key, setKey] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!options.length) return null;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      await linkAnimeToTrakt(key, url, profileId);
      setMessage('Trakt link saved.');
      setUrl('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the Trakt link.');
    } finally { setBusy(false); }
  };

  return <details className={styles.link}>
    <summary>Link an anime entry manually</summary>
    <form onSubmit={event => void save(event)}>
      <label>Anime from watch history
        <select value={key} onChange={event => setKey(event.target.value)} required>
          <option value="">Choose a movie or episode</option>
          {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
        </select>
      </label>
      <label>Trakt movie or episode URL
        <input type="url" value={url} onChange={event => setUrl(event.target.value)} required />
      </label>
      <div className={styles.actions}><button type="submit" disabled={busy || !key || !url.trim()}>Save link</button></div>
      {message && <span role="status">{message}</span>}
    </form>
  </details>;
}

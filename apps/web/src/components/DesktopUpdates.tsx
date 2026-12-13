import { useEffect, useState } from 'react';
import { colors, TouchPill } from '@theia/ui';

type UpdateStatus =
  | { state: 'idle' | 'checking' | 'installing' | 'current' }
  | { state: 'available' | 'downloading' | 'ready'; update: { version: string } }
  | { state: 'failed'; operation: 'check' | 'download' | 'install' };

export interface DesktopUpdateApi {
  status(): Promise<{ status: UpdateStatus; checkAutomatically: boolean } | null>;
  check(): Promise<void>;
  download(): Promise<void>;
  install(): Promise<void>;
  setStartupCheck(enabled: boolean): Promise<void>;
  subscribe(listener: () => void): () => void;
}

function useDesktopUpdates() {
  const api = window.theiaElectron?.updates;
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<DesktopUpdateApi['status']>>>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!api) return;
    let active = true;
    const refresh = () => {
      void api.status().then(value => {
        if (active) setSnapshot(value);
      }).catch(() => {
        if (active) setError(true);
      });
    };
    const unsubscribe = api.subscribe(refresh);
    refresh();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api]);

  const run = (action: () => Promise<void>) => {
    setError(false);
    void action().catch(() => setError(true));
  };
  return { api, snapshot, error, run };
}

function updateMessage(status: UpdateStatus) {
  switch (status.state) {
    case 'idle': return 'Check for a newer version of Theia.';
    case 'current': return 'Theia is up to date.';
    case 'checking': return 'Checking for updates…';
    case 'installing': return 'Installing update…';
    case 'available': return `Theia ${status.update.version} is available.`;
    case 'downloading': return `Downloading Theia ${status.update.version}…`;
    case 'ready': return `Theia ${status.update.version} is ready to install.`;
    case 'failed': return {
      check: 'Could not check for updates.',
      download: 'Could not download the update.',
      install: 'The update could not be installed.',
    }[status.operation];
  }
}

function updateAction(status: UpdateStatus, api: DesktopUpdateApi) {
  if (status.state === 'available') return { label: 'Download and install on next launch', run: api.download };
  if (status.state === 'ready') return { label: 'Restart to update', run: api.install };
  if (status.state === 'failed' && status.operation === 'install') return { label: 'Retry update', run: api.install };
  return null;
}

export function DesktopUpdateBanner() {
  const { api, snapshot, error, run } = useDesktopUpdates();
  const [dismissedVersion, setDismissedVersion] = useState<string>();
  if (!api || !snapshot) return null;
  const { status } = snapshot;
  const action = updateAction(status, api);
  if (!action) return null;
  if (status.state === 'available' && dismissedVersion === status.update.version) return null;

  return (
    <aside aria-label="Theia update" style={{
      position: 'fixed', top: 12, right: 12, zIndex: 30, maxWidth: 'calc(100vw - 24px)',
      padding: 14, color: colors.text.primary, background: colors.bg.surface, border: `1px solid ${colors.border.subtle}`, borderRadius: 14,
    }}>
      <p role="status" style={{ margin: '0 0 8px' }}>{updateMessage(status)}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <TouchPill label={action.label} onClick={() => run(action.run)} />
        {status.state === 'available' &&
          <TouchPill label="Dismiss" onClick={() => setDismissedVersion(status.update.version)} />}
      </div>
      {error && <p role="alert">Could not complete the update action.</p>}
    </aside>
  );
}

export function DesktopUpdateSettings() {
  const { api, snapshot, error, run } = useDesktopUpdates();
  if (!api || !snapshot) return null;
  const { status } = snapshot;
  const action = updateAction(status, api);
  const busy = status.state === 'checking' || status.state === 'downloading' || status.state === 'installing';
  return (
    <section aria-label="Desktop updates" style={{ display: 'grid', gap: 10 }}>
      <h2 style={{ margin: 0, fontSize: 17 }}>Desktop updates</h2>
      <label style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={snapshot.checkAutomatically}
          onChange={event => run(() => api.setStartupCheck(event.target.checked))}
        />
        Check for updates at startup
      </label>
      <div role="status">{updateMessage(status)}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <TouchPill label="Check for updates"
          disabled={busy || status.state === 'ready' || (status.state === 'failed' && status.operation === 'install')}
          onClick={() => run(api.check)} />
        {action && <TouchPill label={action.label} onClick={() => run(action.run)} />}
      </div>
      {error && <p role="alert">Could not complete the update action.</p>}
    </section>
  );
}

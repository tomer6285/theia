import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { pendingUpdateFile } from '../src/pending-update';
import { DesktopUpdates } from '../src/updates';

const offer = { version: '1.2.3' };

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'theia-update-test-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const pending = pendingUpdateFile(join(directory, 'pending.json'));
  const backend = {
    check: vi.fn().mockResolvedValue(offer),
    downloadAndVerify: vi.fn().mockResolvedValue(undefined),
    installPendingUpdate: vi.fn().mockResolvedValue('confirmed'),
  };
  const launch = (version = '1.2.2') => new DesktopUpdates(backend, pending, version, vi.fn());
  return { backend, pending, launch, updates: launch() };
}

describe('desktop updates', () => {
  it('checks at startup without downloading or waiting for the feed', async () => {
    const { backend, updates } = setup();
    backend.check.mockImplementationOnce(() => new Promise(() => {}));
    await expect(updates.startup(true)).resolves.toBe(false);
    expect(updates.status).toEqual({ state: 'checking' });
    expect(backend.downloadAndVerify).not.toHaveBeenCalled();
  });

  it('allows manual checks with startup checks disabled', async () => {
    const { backend, updates } = setup();
    await updates.startup(false);
    expect(backend.check).not.toHaveBeenCalled();
    await updates.check();
    expect(updates.status).toEqual({ state: 'available', update: offer });
    expect(backend.downloadAndVerify).not.toHaveBeenCalled();
  });

  it('starts only one approved download and offers installation after verification', async () => {
    const { backend, updates } = setup();
    await updates.check();
    await Promise.all([updates.download(), updates.download()]);
    expect(backend.downloadAndVerify).toHaveBeenCalledExactlyOnceWith(offer);
    expect(updates.status).toEqual({ state: 'ready', update: offer });
    await expect(updates.install()).resolves.toBe(true);
    expect(backend.installPendingUpdate).toHaveBeenCalledExactlyOnceWith(offer, 'user');
  });

  it('does not install a download that failed verification', async () => {
    const { backend, updates } = setup();
    backend.downloadAndVerify.mockRejectedValueOnce(new Error('Invalid signature'));
    await updates.check();
    await updates.download();
    expect(updates.status).toEqual({ state: 'failed', operation: 'download' });
    await expect(updates.install()).resolves.toBe(false);
    expect(backend.installPendingUpdate).not.toHaveBeenCalled();
  });

  it('installs a staged update before checking the feed, even with startup checks disabled', async () => {
    const { backend, pending, launch } = setup();
    await pending.write({ ...offer, state: 'ready' });
    await expect(launch().startup(false)).resolves.toBe(true);
    expect(backend.installPendingUpdate).toHaveBeenCalledExactlyOnceWith(offer, 'startup');
    expect(backend.check).not.toHaveBeenCalled();
    await expect(launch(offer.version).startup(false)).resolves.toBe(false);
    await expect(pending.read()).resolves.toBeNull();
  });

  it('opens the app after a startup installation failure and allows an explicit retry', async () => {
    const { backend, pending, updates, launch } = setup();
    await pending.write({ ...offer, state: 'ready' });
    backend.installPendingUpdate.mockRejectedValueOnce(new Error('Installation failed'));
    await expect(updates.startup(true)).resolves.toBe(false);
    expect(updates.status).toEqual({ state: 'failed', operation: 'install' });
    expect(backend.check).not.toHaveBeenCalled();
    const restarted = launch();
    await restarted.startup(true);
    expect(restarted.status).toEqual({ state: 'failed', operation: 'install' });
    expect(backend.installPendingUpdate).toHaveBeenCalledTimes(1);
    await expect(restarted.install()).resolves.toBe(true);
    expect(backend.installPendingUpdate).toHaveBeenLastCalledWith(offer, 'user');
  });

  it('keeps the attempt on disk when an external installer takes over', async () => {
    const { backend, pending, launch } = setup();
    await pending.write({ ...offer, state: 'ready' });
    backend.installPendingUpdate.mockResolvedValueOnce('handed-off');
    await expect(launch().startup(false)).resolves.toBe(true);
    await expect(pending.read()).resolves.toEqual({ ...offer, state: 'attempted' });

    const restarted = launch();
    await expect(restarted.startup(false)).resolves.toBe(false);
    expect(restarted.status).toEqual({ state: 'failed', operation: 'install' });
    expect(backend.installPendingUpdate).toHaveBeenCalledTimes(1);
  });
});

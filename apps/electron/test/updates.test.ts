import { describe, expect, it, vi } from 'vitest';
import { DesktopUpdates } from '../src/updates';

const offer = { version: '1.2.3' };

function setup() {
  const backend = {
    check: vi.fn().mockResolvedValue(offer),
    downloadAndVerify: vi.fn().mockResolvedValue(undefined),
    installPendingUpdate: vi.fn().mockResolvedValue(false),
  };
  return { backend, updates: new DesktopUpdates(backend, vi.fn()) };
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
    backend.installPendingUpdate.mockResolvedValueOnce(true);
    await expect(updates.install()).resolves.toBe(true);
    expect(backend.installPendingUpdate).toHaveBeenCalledExactlyOnceWith('user');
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
    const { backend, updates } = setup();
    backend.installPendingUpdate.mockResolvedValueOnce(true);
    await expect(updates.startup(false)).resolves.toBe(true);
    expect(backend.installPendingUpdate).toHaveBeenCalledExactlyOnceWith('startup');
    expect(backend.check).not.toHaveBeenCalled();
  });

  it('opens the app after a startup installation failure and allows an explicit retry', async () => {
    const { backend, updates } = setup();
    backend.installPendingUpdate.mockRejectedValueOnce(new Error('Installation failed'));
    await expect(updates.startup(true)).resolves.toBe(false);
    expect(updates.status).toEqual({ state: 'failed', operation: 'install' });
    expect(backend.check).not.toHaveBeenCalled();
    await updates.startup(true);
    expect(backend.installPendingUpdate).toHaveBeenCalledTimes(1);
    backend.installPendingUpdate.mockResolvedValueOnce(true);
    await expect(updates.install()).resolves.toBe(true);
    expect(backend.installPendingUpdate).toHaveBeenLastCalledWith('user');
  });
});

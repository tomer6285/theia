import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  app: { isPackaged: true, getPath: vi.fn() },
  ipcMain: { handle: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: vi.fn(),
    getSelectedStorageBackend: vi.fn(),
    decryptString: vi.fn(),
    encryptString: vi.fn((value: string) => Buffer.from(value)),
  },
}));
vi.mock('electron', () => electron);

import { installTraktHandlers } from '../src/trakt';

async function setup(windowLoaded: () => Promise<void>) {
  const profile = await mkdtemp(join(tmpdir(), 'theia-trakt-keyring-'));
  onTestFinished(() => rm(profile, { recursive: true, force: true }));
  electron.app.getPath.mockReturnValue(profile);
  electron.ipcMain.handle.mockClear();
  electron.safeStorage.isEncryptionAvailable.mockReset().mockReturnValue(true);
  electron.safeStorage.getSelectedStorageBackend.mockReturnValue('secret_service');
  electron.safeStorage.decryptString.mockReturnValue('decrypted');

  const page = 'file:///theia/index.html';
  const senderFrame = { url: page };
  const sender = { mainFrame: senderFrame };
  const window = { webContents: sender } as unknown as import('electron').BrowserWindow;
  installTraktHandlers(() => window, () => page, windowLoaded);
  const getCredentials = electron.ipcMain.handle.mock.calls.find(([channel]) => channel === 'trakt:credentials')![1];
  const credentials = (operation: string, key: string, value?: string) =>
    getCredentials({ sender, senderFrame }, operation, key, value);
  return { profile, credentials, read: () => credentials('get', 'theia_trakt_sync_v1') };
}

it('does not unlock the system keyring if there is no saved Trakt session', async () => {
  const windowLoaded = vi.fn();
  const { read } = await setup(windowLoaded);
  await expect(read()).resolves.toBeNull();
  expect(windowLoaded).not.toHaveBeenCalled();
  expect(electron.safeStorage.isEncryptionAvailable).not.toHaveBeenCalled();
});

it('waits for the window before unlocking the keyring for saved credentials', async () => {
  let reportWindowLoaded = () => {};
  const loaded = new Promise<void>(resolve => { reportWindowLoaded = resolve; });
  const windowLoaded = vi.fn(() => loaded);
  const { profile, read } = await setup(windowLoaded);
  await writeFile(join(profile, 'trakt-session'), 'encrypted');
  const session = read();
  await vi.waitFor(() => expect(windowLoaded).toHaveBeenCalled());
  expect(electron.safeStorage.isEncryptionAvailable).not.toHaveBeenCalled();
  reportWindowLoaded();
  await expect(session).resolves.toBe('decrypted');
  expect(electron.safeStorage.decryptString).toHaveBeenCalledWith(Buffer.from('encrypted'));
});

it('stores and removes a profile credential independently of the default credential', async () => {
  const { credentials } = await setup(async () => {});
  electron.safeStorage.decryptString.mockImplementation((value: Buffer) => value.toString());
  const primary = 'theia_trakt_sync_v1';
  const secondary = 'theia_trakt_sync_v1.profile.73616d';

  await credentials('set', primary, 'primary token');
  await credentials('set', secondary, 'secondary token');
  await expect(credentials('get', primary)).resolves.toBe('primary token');
  await expect(credentials('get', secondary)).resolves.toBe('secondary token');
  await credentials('remove', secondary);
  await expect(credentials('get', secondary)).resolves.toBeNull();
  await expect(credentials('get', primary)).resolves.toBe('primary token');
});

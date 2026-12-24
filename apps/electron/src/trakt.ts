import { desktopOffline } from './downloads';
import { app, BrowserWindow, ipcMain, net, safeStorage, type IpcMainInvokeEvent } from 'electron';
import { createHash } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { authorizeTrakt } from './trakt-authorization';
const methods = new Set(['GET', 'POST', 'DELETE']);

export function installTraktHandlers(
  window: () => BrowserWindow | null,
  appDocument: () => string,
  windowLoaded: () => Promise<void>,
) {
  const checkSender = (event: IpcMainInvokeEvent) => {
    const contents = window()?.webContents;
    const url = event.senderFrame && new URL(event.senderFrame.url);
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || !url
      || !(url.href.split(/[?#]/)[0] === appDocument() || (!app.isPackaged && url.origin === 'http://localhost:3000'))) {
      throw new Error('Unauthorized Trakt request.');
    }
  };

  ipcMain.handle('trakt:credentials', async (event, operation: string, key: string, value?: string) => {
    checkSender(event);
    let name: string | undefined;
    if (key === 'theia_trakt_sync_v1') name = 'trakt-session';
    if (key === 'theia_trakt_sync_v1:oauth') name = 'trakt-oauth';
    if (/^theia_trakt_sync_v1\.profile\.(?:[0-9a-f]{2})+$/.test(key)) {
      name = 'trakt-session-' + createHash('sha256').update(key).digest('hex');
    }
    if (!name) throw new Error('Invalid credential key.');
    const file = join(app.getPath('userData'), name);
    if (operation === 'remove') { await rm(file, { force: true }); return; }
    if (operation !== 'get' && (operation !== 'set' || typeof value !== 'string' || value.length > 16384)) {
      throw new Error('Invalid credential operation.');
    }
    const encrypted = operation === 'get'
      ? await readFile(file).catch(error => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      })
      : null;
    if (operation === 'get' && encrypted === null) return null;
    // The system keyring may present a modal prompt on first access after an upgrade.
    await windowLoaded();
    if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      throw new Error('Unlock or configure the system keyring to connect Trakt.');
    }
    if (encrypted !== null) return safeStorage.decryptString(encrypted);
    if (typeof value !== 'string') throw new Error('Invalid credential value.');
    const temp = file + '.tmp';
    await writeFile(temp, safeStorage.encryptString(value), { mode: 0o600 });
    await rename(temp, file);
  });

  ipcMain.handle('trakt:request', async (event, input: string, method: string, headers: Record<string, string>, body?: string) => {
    checkSender(event);
    const url = new URL(input);
    const oauth = url.origin === 'https://auth.trakt.tv' && url.pathname === '/oauth/token' && method === 'POST';
    const catalog = method === 'GET'
      && /^\/(search\/(tmdb\/[1-9]\d*|imdb\/tt\d+)|movies\/[a-z0-9-]+|shows\/[a-z0-9-]+(\/seasons\/\d+\/episodes\/\d+)?)$/.test(url.pathname);
    if (!oauth && (url.origin !== 'https://api.trakt.tv' || !methods.has(method)
      || (!catalog && !/^\/(users\/settings|sync\/(playback(\/\d+)?|last_activities|history(\/remove)?|favorites(\/remove)?)|scrobble\/(start|pause|stop))$/.test(url.pathname)))) {
      throw new Error('Invalid Trakt API request.');
    }
    if (desktopOffline) throw new Error('Offline mode is on');
    const response = await net.fetch(url.href, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(12000) });
    return { body: await response.text(), status: response.status, headers: Object.fromEntries(response.headers.entries()) };
  });

  let authorization: AbortController | undefined;
  ipcMain.handle('trakt:cancel-authorization', event => {
    checkSender(event);
    authorization?.abort();
  });

  ipcMain.handle('trakt:authorize', async (event, input: string) => {
    checkSender(event);
    if (desktopOffline) throw new Error('Offline mode is on');
    const url = new URL(input);
    if (url.origin !== 'https://auth.trakt.tv' || url.pathname !== '/oauth/authorize') throw new Error('Invalid Trakt sign-in URL.');
    if (authorization) throw new Error('Trakt sign-in is already in progress.');
    const controller = new AbortController();
    authorization = controller;
    const contents = event.sender;
    const cancel = () => controller.abort();
    contents.once('destroyed', cancel);
    try {
      return await authorizeTrakt(url, controller.signal);
    } finally {
      contents.removeListener('destroyed', cancel);
      authorization = undefined;
    }
  });
}

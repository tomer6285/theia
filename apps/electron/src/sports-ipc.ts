import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { observeSportsPlayer } from './sports-player-monitor';
import { readSportsPage, sportsPageUrl, SportsPageError, type SportsPageKind } from './sports-browser';

export function installSportsHandlers(window: () => BrowserWindow | null, appDocument: () => string) {
  const requests = new Map<string, AbortController>();
  // Serialize navigation so parallel server resolution never opens a stack of dialogs.
  let queue = Promise.resolve();
  const trustedWindow = (event: IpcMainInvokeEvent) => {
    const owner = window();
    const frame = event.senderFrame;
    if (!owner || owner.isDestroyed() || event.sender !== owner.webContents || frame !== owner.webContents.mainFrame || !frame) {
      throw new Error('Unauthorized sports request.');
    }
    const url = new URL(frame.url);
    if (url.href.split(/[?#]/)[0] !== appDocument() && (app.isPackaged || url.origin !== 'http://localhost:3000')) {
      throw new Error('Unauthorized sports request.');
    }
    return owner;
  };
  let playerWatch: { id: string; close: () => void } | undefined;
  const stopPlayer = () => { playerWatch?.close(); playerWatch = undefined; };
  ipcMain.handle('sports:watch-player', (event, id: unknown, input: unknown) => {
    const owner = trustedWindow(event);
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new Error('Invalid player request.');
    stopPlayer();
    const contents = owner.webContents;
    const stop = observeSportsPlayer(contents, id, input, report => {
      if (!contents.isDestroyed()) contents.send('sports:player-status', report);
    });
    const navigating = (_event: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) stopPlayer(); };
    contents.once('destroyed', stopPlayer);
    contents.on('did-start-navigation', navigating);
    playerWatch = { id, close: () => {
      stop();
      contents.removeListener('destroyed', stopPlayer);
      contents.removeListener('did-start-navigation', navigating);
    } };
  });
  ipcMain.handle('sports:stop-player', (event, id: unknown) => {
    trustedWindow(event);
    if (playerWatch?.id === id) stopPlayer();
  });
  ipcMain.handle('sports:cancel', (event, id: unknown) => {
    trustedWindow(event);
    if (typeof id === 'string') requests.get(id)?.abort();
  });
  ipcMain.handle('sports:read-page', async (event, id: unknown, input: unknown, kind: unknown = 'auto') => {
    const owner = trustedWindow(event);
    if (!['auto', 'catalog', 'sources'].includes(kind as string)) throw new Error('Invalid sports page kind.');
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id) || requests.has(id) || requests.size >= 16) {
      throw new Error('Invalid or excessive sports requests.');
    }
    const url = sportsPageUrl(input);
    const controller = new AbortController();
    requests.set(id, controller);
    const cancel = () => controller.abort();
    const navigate = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => {
      if (mainFrame && !inPlace) cancel();
    };
    event.sender.once('destroyed', cancel);
    event.sender.on('did-start-navigation', navigate);
    try {
      return await new Promise<{ ok: true; html: string } | { ok: false; error: string; retryable?: boolean; cancelled?: boolean }>(resolve => {
        let settled = false;
        const finish = (result: { ok: true; html: string } | { ok: false; error: string; retryable?: boolean; cancelled?: boolean }) => {
          if (settled) return;
          settled = true;
          controller.signal.removeEventListener('abort', abort);
          resolve(result);
        };
        const abort = () => finish({ ok: false, error: 'Sports request cancelled.' });
        controller.signal.addEventListener('abort', abort, { once: true });
        queue = queue.catch(() => {}).then(async () => {
          if (settled || controller.signal.aborted) return;
          try {
            const html = await readSportsPage(owner, url.href, controller.signal, kind as SportsPageKind);
            finish({ ok: true, html });
          } catch (error) {
            finish({ ok: false, error: error instanceof Error ? error.message : 'Couldn’t load the sports source.', retryable: error instanceof SportsPageError && error.retryable, cancelled: error instanceof SportsPageError && error.cancelled });
          }
        });
      });
    } finally {
      event.sender.removeListener('destroyed', cancel);
      event.sender.removeListener('did-start-navigation', navigate);
      requests.delete(id);
    }
  });
  return { close() { stopPlayer(); for (const request of requests.values()) request.abort(); } };
}

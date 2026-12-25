import { BrowserWindow, ipcMain, type IpcMainEvent, type Session } from 'electron';
import { join } from 'node:path';

const origins = new Set([
  'https://basketballreplays.net', 'https://basketball-video.com', 'https://nfl-video.com',
  'https://hockeyreplays.com', 'https://mlblive.net', 'https://nhlgamestoday.com', 'https://nbaontv.com',
]);
export const SPORTS_PARTITION = 'persist:theia-sports';
const configured = new WeakSet<Session>();

export function sportsPageUrl(input: unknown): URL {
  if (typeof input !== 'string' || input.length > 4096) throw new Error('Invalid sports page.');
  const url = new URL(input);
  if (!origins.has(url.origin) || url.username || url.password) throw new Error('Invalid sports page.');
  return url;
}

export class SportsPageError extends Error {
  constructor(message: string, public readonly retryable = false, public readonly cancelled = false) { super(message); }
}
export type SportsPageKind = 'auto' | 'catalog' | 'sources';
type Snapshot = { kind: 'verification' | 'unknown' | 'pending' | 'oversized' } | { kind: 'ready'; html: string };

/** Each navigation uses Chromium and the same dedicated persistent session. A
 * verification window is shown only when the actual page asks the user to act. */
export function readSportsPage(parent: BrowserWindow, input: string, signal: AbortSignal, kind: SportsPageKind = 'auto'): Promise<string> {
  const target = sportsPageUrl(input);
  if (signal.aborted) return Promise.reject(new Error('Sports request cancelled.'));
  const browser = new BrowserWindow({
    parent, show: false, width: 960, height: 720, autoHideMenuBar: true,
    title: `Verify ${target.hostname} — Theia`,
    webPreferences: {
      preload: join(__dirname, 'sports-page-preload.js'), additionalArguments: [`--theia-sports-kind=${kind}`],
      partition: SPORTS_PARTITION, nodeIntegration: false, contextIsolation: true,
      sandbox: true, webSecurity: true, backgroundThrottling: false, safeDialogs: true,
    },
  });
  browser.setMenu(null);
  const contents = browser.webContents;
  const browserSession = contents.session;
  if (!configured.has(browserSession)) {
    configured.add(browserSession);
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    browserSession.setPermissionCheckHandler(() => false);
    browserSession.on('will-download', event => event.preventDefault());
  }
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));

  return new Promise((resolve, reject) => {
    let settled = false;
    let verifying = false;
    let status = 200;
    let timeout: ReturnType<typeof setTimeout>;
    const finish = (error?: Error, html?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      parent.removeListener('closed', parentClosed);
      ipcMain.removeListener('sports:page-snapshot', receive);
      if (!browser.isDestroyed()) browser.destroy();
      if (error) reject(error); else resolve(html!);
    };
    const abort = () => finish(new Error('Sports request cancelled.'));
    const parentClosed = () => abort();
    const navigate = (event: Electron.Event, destination: string, _inPlace?: boolean, mainFrame?: boolean) => {
      if (mainFrame === false) return; // Verification subframes may redirect within their own site.
      try {
        if (new URL(destination).origin === target.origin) return;
      } catch { /* Reject invalid or external navigation. */ }
      event.preventDefault();
      finish(new Error('The sports source redirected outside its supported site.'));
    };
    contents.on('will-navigate', navigate);
    contents.on('will-redirect', navigate);
    contents.on('did-navigate', (_event, _url, code) => { status = code; });
    contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3 && code !== -379) finish(new SportsPageError('Couldn’t connect to the sports source. Check your connection and try again.', true));
    });
    browser.on('closed', () => finish(new SportsPageError('Source verification was closed. Try again to reopen it.', false, true)));
    contents.on('page-title-updated', event => event.preventDefault());
    const receive = (event: IpcMainEvent, snapshot: Snapshot) => {
      if (settled || event.sender !== contents || event.senderFrame !== contents.mainFrame || !snapshot || typeof snapshot !== 'object') return;
      try { if (new URL(contents.getURL()).origin !== target.origin) return; } catch { return; }
      if (snapshot.kind === 'verification') {
        if (!verifying) {
          verifying = true;
          clearTimeout(timeout);
          timeout = setTimeout(() => finish(new SportsPageError('Source verification timed out. Try again to reopen it.')), 180000);
          browser.setTitle(`Verify ${target.hostname} — Theia`);
          browser.show(); browser.focus();
        }
      } else if (snapshot.kind === 'pending') {
        // Wait for actual source links, not merely an empty content wrapper.
      } else if (status >= 400) {
        finish(new SportsPageError(`The sports source refused access (HTTP ${status}). Try again later.`, status >= 500));
      } else if (snapshot.kind === 'ready' && typeof snapshot.html === 'string') {
        if (snapshot.html.length > 2000000) finish(new SportsPageError('The sports source returned a page that is too large.'));
        else finish(undefined, snapshot.html);
      } else if (snapshot.kind === 'oversized') {
        finish(new SportsPageError('The sports source returned a page that is too large.'));
      } else if (snapshot.kind === 'unknown') {
        finish(new SportsPageError('The sports source returned an unsupported page. Its layout may have changed.'));
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    parent.once('closed', parentClosed);
    ipcMain.on('sports:page-snapshot', receive);
    timeout = setTimeout(() => finish(new SportsPageError('The sports source took too long to load. Try again.', true)), 20000);
    if (signal.aborted) { abort(); return; }
    // HTTP challenge responses may reject loadURL despite rendering a usable
    // verification page. Page inspection and did-fail-load handle those cases.
    void browser.loadURL(target.href).catch(() => {});
  });
}

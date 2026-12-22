import { BrowserWindow, type Session } from 'electron';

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

// Read DOM data only, in an isolated world. Never execute upstream scripts in Theia.
export const SPORTS_PAGE_SNAPSHOT = `(() => {
  const verification = /just a moment|attention required|verify (?:you are|you're) human|checking your browser/i.test(document.title)
    || !!document.querySelector('#challenge-form, #challenge-running, #cf-challenge-running');
  if (verification) return { kind: 'verification' };
  const ready = !!document.querySelector('.short_item, .statvidp, .h_post, .eBlock, #allEntries, .search-no-results, .fullstory, .h_post_full, .entry__article');
  if (!ready) return { kind: 'unknown' };
  const html = document.documentElement.outerHTML;
  return html.length > 2000000 ? { kind: 'oversized' } : { kind: 'ready', html };
})()`;

type Snapshot = { kind: 'verification' | 'unknown' | 'oversized' } | { kind: 'ready'; html: string };

/** Each navigation uses Chromium and the same dedicated persistent session. A
 * verification window is shown only when the actual page asks the user to act. */
export function readSportsPage(parent: BrowserWindow, input: string, signal: AbortSignal): Promise<string> {
  const target = sportsPageUrl(input);
  if (signal.aborted) return Promise.reject(new Error('Sports request cancelled.'));
  const browser = new BrowserWindow({
    parent, show: false, width: 960, height: 720, autoHideMenuBar: true,
    title: `Verify ${target.hostname} — Theia`,
    webPreferences: {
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
    let checking = false;
    let verifying = false;
    let status = 200;
    let timeout: ReturnType<typeof setTimeout>;
    let interval: ReturnType<typeof setInterval>;
    const finish = (error?: Error, html?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout); clearInterval(interval);
      signal.removeEventListener('abort', abort);
      parent.removeListener('closed', parentClosed);
      contents.removeListener('dom-ready', inspect);
      contents.removeListener('did-finish-load', inspect);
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
      if (isMainFrame && code !== -3 && code !== -379) finish(new Error('Couldn’t connect to the sports source. Check your connection and try again.'));
    });
    browser.on('closed', () => finish(new Error('Source verification was closed. Try again to reopen it.')));
    contents.on('page-title-updated', event => event.preventDefault());
    const inspect = async () => {
      if (settled || checking || contents.isDestroyed()) return;
      checking = true;
      try {
        if (new URL(contents.getURL()).origin !== target.origin) return;
        const snapshot = await contents.executeJavaScriptInIsolatedWorld(999, [{ code: SPORTS_PAGE_SNAPSHOT }]) as Snapshot;
        if (settled) return;
        if (snapshot.kind === 'verification') {
          if (!verifying) {
            verifying = true;
            clearTimeout(timeout);
            timeout = setTimeout(() => finish(new Error('Source verification timed out. Try again to reopen it.')), 180000);
            browser.setTitle(`Verify ${target.hostname} — Theia`);
            browser.show(); browser.focus();
          }
        } else if (status >= 400) {
          finish(new Error(`The sports source refused access (HTTP ${status}). Try again later.`));
        } else if (snapshot.kind === 'ready') {
          finish(undefined, snapshot.html);
        } else if (snapshot.kind === 'oversized') {
          finish(new Error('The sports source returned a page that is too large.'));
        } else if (!contents.isLoadingMainFrame()) {
          finish(new Error('The sports source returned an unsupported page. Its layout may have changed.'));
        }
      } catch {
        // Navigation can replace the execution context. Inspect the next page event.
      } finally { checking = false; }
    };
    signal.addEventListener('abort', abort, { once: true });
    parent.once('closed', parentClosed);
    contents.on('dom-ready', inspect);
    contents.on('did-finish-load', inspect);
    timeout = setTimeout(() => finish(new Error('The sports source took too long to load. Try again.')), 20000);
    interval = setInterval(() => { void inspect(); }, 750);
    if (signal.aborted) { abort(); return; }
    // HTTP challenge responses may reject loadURL despite rendering a usable
    // verification page. Page inspection and did-fail-load handle those cases.
    void browser.loadURL(target.href).catch(() => { void inspect(); });
  });
}

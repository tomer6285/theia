import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ windows: [] as any[], kind: 'ready', status: 200 }));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  const browserSession = {
    setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), on: vi.fn(),
  };
  const ipcMain = new EventEmitter();
  class BrowserWindow extends EventEmitter {
    options: unknown;
    dead = false;
    show = vi.fn(); focus = vi.fn(); setTitle = vi.fn(); setMenu = vi.fn();
    webContents = Object.assign(new EventEmitter(), {
      url: '', mainFrame: { url: '' }, session: browserSession,
      setWindowOpenHandler: vi.fn(), isDestroyed: () => this.dead,
      getURL: () => this.webContents.url, isLoadingMainFrame: () => false,

    });
    constructor(options: unknown) { super(); this.options = options; state.windows.push(this); }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; this.emit('closed'); }
    async loadURL(url: string) {
      this.webContents.url = url;
      this.webContents.emit('did-navigate', {}, url, state.status);
      this.webContents.mainFrame.url = url;
      ipcMain.emit('sports:page-snapshot', { sender: this.webContents, senderFrame: this.webContents.mainFrame }, { kind: state.kind, html: '<div id="allEntries"></div>' });
    }
  }
  return { BrowserWindow, ipcMain };
});
import { ipcMain } from 'electron';
import { readSportsPage, sportsPageUrl, SPORTS_PARTITION } from '../src/sports-browser';
const parent = () => new EventEmitter() as any;
beforeEach(() => { vi.useFakeTimers(); state.windows.length = 0; state.kind = 'ready'; state.status = 200; });
afterEach(() => { vi.useRealTimers(); });

it('loads ready pages without showing a window, using a separate persistent sandboxed session', async () => {
  const owner = parent();
  expect(await readSportsPage(owner, 'https://mlblive.net/', new AbortController().signal)).toContain('allEntries');
  const browser = state.windows[0];
  expect(browser.show).not.toHaveBeenCalled();
  expect(browser.options.webPreferences).toMatchObject({ partition: SPORTS_PARTITION, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true });
  expect(browser.options.webPreferences.preload).toMatch(/sports-page-preload\.js$/);
  expect(browser.options.webPreferences.additionalArguments).toContain('--theia-sports-kind=auto');
  expect(browser.webContents.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' });
  expect(browser.webContents.session.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
  expect(browser.dead).toBe(true);
  expect(owner.listenerCount('closed')).toBe(0);
});

it('shows a genuine verification page and returns listings after user verification finishes', async () => {
  state.kind = 'verification'; state.status = 403;
  const result = readSportsPage(parent(), 'https://mlblive.net/', new AbortController().signal);
  await vi.advanceTimersByTimeAsync(0);
  const browser = state.windows[0];
  expect(browser.show).toHaveBeenCalledOnce();
  expect(browser.focus).toHaveBeenCalledOnce();
  state.kind = 'ready'; state.status = 200;
  browser.webContents.emit('did-navigate', {}, 'https://mlblive.net/', 200);
  ipcMain.emit('sports:page-snapshot', { sender: browser.webContents, senderFrame: browser.webContents.mainFrame }, { kind: 'ready', html: '<div id="allEntries"></div>' });
  expect(await result).toContain('allEntries');
  expect(browser.dead).toBe(true);
  await readSportsPage(parent(), 'https://mlblive.net/?page2', new AbortController().signal);
  expect(state.windows[1].options.webPreferences.partition).toBe(browser.options.webPreferences.partition);
  expect(state.windows[1].show).not.toHaveBeenCalled();
});

it('cancels when verification is closed, the parent closes, or a request is aborted', async () => {
  for (const action of ['verification', 'parent', 'abort']) {
    state.kind = 'verification';
    const controller = new AbortController();
    const owner = parent();
    const request = readSportsPage(owner, 'https://mlblive.net/', controller.signal);
    const rejection = expect(request).rejects.toThrow(action === 'verification' ? /verification was closed/ : /cancelled/);
    await vi.advanceTimersByTimeAsync(0);
    const browser = state.windows.at(-1);
    if (action === 'verification') browser.destroy();
    else if (action === 'parent') owner.emit('closed'); else controller.abort();
    await rejection;
    expect(browser.dead).toBe(true);
    expect(owner.listenerCount('closed')).toBe(0);
  }
});

it('bounds loading and verification waits and reports HTTP and layout failures', async () => {
  state.kind = 'unknown';
  await expect(readSportsPage(parent(), 'https://mlblive.net/', new AbortController().signal)).rejects.toThrow(/layout may have changed/);
  state.status = 403;
  await expect(readSportsPage(parent(), 'https://mlblive.net/', new AbortController().signal)).rejects.toThrow(/HTTP 403/);
  state.kind = 'verification';
  const request = readSportsPage(parent(), 'https://mlblive.net/', new AbortController().signal);
  const rejection = expect(request).rejects.toThrow(/verification timed out/);
  await vi.advanceTimersByTimeAsync(180001);
  await rejection;
  expect(state.windows.at(-1).dead).toBe(true);
});

it('rejects unsupported URLs and prevents navigation to another origin', async () => {
  for (const url of ['file:///etc/passwd', 'https://mlblive.net.evil.example/', 'https://user:pass@mlblive.net/', 'http://mlblive.net/', 'https://localhost/']) {
    expect(() => sportsPageUrl(url)).toThrow();
  }
  state.kind = 'verification';
  const request = readSportsPage(parent(), 'https://mlblive.net/', new AbortController().signal);
  const rejection = expect(request).rejects.toThrow(/redirected outside/);
  const event = { preventDefault: vi.fn() };
  state.windows[0].webContents.emit('will-redirect', event, 'https://challenges.cloudflare.com/', false, false);
  expect(event.preventDefault).not.toHaveBeenCalled();
  state.windows[0].webContents.emit('will-redirect', event, 'https://evil.example/', false, true);
  await rejection;
  expect(event.preventDefault).toHaveBeenCalledOnce();
});

it('allows HockeyReplays through the isolated desktop loader', async () => {
  expect(sportsPageUrl('https://hockeyreplays.com/search/?q=oilers').origin).toBe('https://hockeyreplays.com');
  expect(await readSportsPage(parent(), 'https://hockeyreplays.com/', new AbortController().signal)).toContain('allEntries');
  expect(state.windows[0].webContents.getURL()).toBe('https://hockeyreplays.com/');
  expect(() => sportsPageUrl('https://hockeyreplays.com.evil.example/')).toThrow();
});

it('waits for actual links and rejects snapshot messages from other frames', async () => {
  state.kind = 'pending';
  const request = readSportsPage(parent(), 'https://mlblive.net/game', new AbortController().signal, 'sources');
  let done = false;
  void request.then(() => { done = true; });
  const browser = state.windows[0];
  ipcMain.emit('sports:page-snapshot', { sender: {}, senderFrame: browser.webContents.mainFrame }, { kind: 'ready', html: 'wrong sender' });
  ipcMain.emit('sports:page-snapshot', { sender: browser.webContents, senderFrame: {} }, { kind: 'ready', html: 'subframe' });
  await vi.advanceTimersByTimeAsync(1000);
  expect(done).toBe(false);
  ipcMain.emit('sports:page-snapshot', { sender: browser.webContents, senderFrame: browser.webContents.mainFrame }, { kind: 'ready', html: '<iframe src="https://ok.ru/videoembed/123"></iframe>' });
  expect(await request).toContain('videoembed');
  expect(ipcMain.listenerCount('sports:page-snapshot')).toBe(0);
});

it('marks only initial network/load timeouts as retryable', async () => {
  state.kind = 'pending';
  const request = readSportsPage(parent(), 'https://mlblive.net/game', new AbortController().signal, 'sources');
  const rejected = expect(request).rejects.toMatchObject({ retryable: true });
  await vi.advanceTimersByTimeAsync(20001);
  await rejected;
  expect(state.windows[0].dead).toBe(true);
});

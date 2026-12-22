import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock('electron', () => ({ app: { isPackaged: true }, ipcMain: { handle: (name: string, handler: any) => state.handlers.set(name, handler) } }));
vi.mock('../src/sports-browser', async importActual => ({ ...await importActual<any>(), readSportsPage: vi.fn() }));
vi.mock('../src/sports-player-monitor', () => ({ observeSportsPlayer: vi.fn(() => vi.fn()) }));
import { observeSportsPlayer } from '../src/sports-player-monitor';
import { readSportsPage } from '../src/sports-browser';
import { installSportsHandlers } from '../src/sports-ipc';
const document = 'file:///theia/index.html';
let owner: any;
let event: any;
let service: ReturnType<typeof installSportsHandlers>;
beforeEach(() => {
  owner = { isDestroyed: () => false, webContents: Object.assign(new EventEmitter(), { mainFrame: { url: document } }) };
  event = { sender: owner.webContents, senderFrame: owner.webContents.mainFrame };
  service = installSportsHandlers(() => owner, () => document);
  vi.mocked(readSportsPage).mockResolvedValue('<div id="allEntries"></div>');
});
afterEach(() => { service.close(); vi.restoreAllMocks(); });
const read = (...args: any[]) => state.handlers.get('sports:read-page')!(...args);

it('accepts only Theia’s main frame and supported sports sites', async () => {
  expect(await read(event, 'valid-id', 'https://mlblive.net/')).toMatchObject({ ok: true });
  for (const bad of [
    { ...event, sender: {} },
    { ...event, senderFrame: { url: document } },
  ]) await expect(read(bad, 'bad-id', 'https://mlblive.net/')).rejects.toThrow(/Unauthorized/);
  owner.webContents.mainFrame.url = 'https://mlblive.net/';
  await expect(read(event, 'remote-frame', 'https://mlblive.net/')).rejects.toThrow(/Unauthorized/);
  owner.webContents.mainFrame.url = document;
  await expect(read(event, 'other-host', 'https://evil.example/')).rejects.toThrow();
  expect(readSportsPage).toHaveBeenCalledTimes(1);
});

it('serializes requests and removes a cancelled queued request before opening its window', async () => {
  let complete: (html: string) => void = () => {};
  vi.mocked(readSportsPage).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const first = read(event, 'first', 'https://mlblive.net/');
  const second = read(event, 'second', 'https://nbaontv.com/game');
  await vi.waitFor(() => expect(readSportsPage).toHaveBeenCalledTimes(1));
  state.handlers.get('sports:cancel')!(event, 'second');
  expect(await second).toMatchObject({ ok: false, error: expect.stringContaining('cancelled') });
  complete('first page');
  expect(await first).toEqual({ ok: true, html: 'first page' });
  await Promise.resolve();
  expect(readSportsPage).toHaveBeenCalledTimes(1);
});

it('aborts active work when the app renderer navigates away', async () => {
  let signal: AbortSignal | undefined;
  vi.mocked(readSportsPage).mockImplementation((_owner, _url, value) => {
    signal = value;
    return new Promise((_resolve, reject) => value.addEventListener('abort', () => reject(new Error('cancelled'))));
  });
  const request = read(event, 'active', 'https://mlblive.net/');
  await vi.waitFor(() => expect(signal).toBeDefined());
  owner.webContents.emit('did-start-navigation', {}, document, false, true);
  expect(await request).toMatchObject({ ok: false });
  expect(signal!.aborted).toBe(true);
  expect(owner.webContents.listenerCount('destroyed')).toBe(0);
  expect(owner.webContents.listenerCount('did-start-navigation')).toBe(0);
});

it('authorizes player monitoring and does not let stale cleanup remove a newer watch', () => {
  const watch = state.handlers.get('sports:watch-player')!;
  const stop = state.handlers.get('sports:stop-player')!;
  expect(() => watch({ ...event, senderFrame: { url: document } }, 'bad', 'https://ok.ru/videoembed/123')).toThrow(/Unauthorized/);
  watch(event, 'first-player', 'https://ok.ru/videoembed/123');
  const firstStop = vi.mocked(observeSportsPlayer).mock.results.at(-1)!.value;
  watch(event, 'second-player', 'https://ok.ru/videoembed/456');
  const secondStop = vi.mocked(observeSportsPlayer).mock.results.at(-1)!.value;
  expect(firstStop).toHaveBeenCalledOnce();
  stop(event, 'first-player');
  expect(secondStop).not.toHaveBeenCalled();
  stop(event, 'second-player');
  expect(secondStop).toHaveBeenCalledOnce();
  expect(owner.webContents.listenerCount('destroyed')).toBe(0);
});

import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ frames: new Map<string, any>() }));
vi.mock('electron', () => ({ webFrameMain: { fromId: (process: number, routing: number) => state.frames.get(`${process}:${routing}`) } }));
import { observeSportsPlayer } from '../src/sports-player-monitor';
beforeEach(() => state.frames.clear());
function setup() {
  const contents = Object.assign(new EventEmitter(), { mainFrame: {} });
  const notify = vi.fn();
  const close = observeSportsPlayer(contents as any, 'test-id', 'https://ok.ru/videoembed/123?autoplay=1', notify);
  state.frames.set('1:2', { name: 'sports-player-test-id', parent: contents.mainFrame });
  return { contents, notify, close };
}
it('reports HTTP errors only for the active direct iframe, including a cross-origin redirect', () => {
  const { contents, notify, close } = setup();
  contents.emit('did-start-navigation', {}, 'https://ok.ru/videoembed/123?autoplay=1', false, false, 1, 2);
  contents.emit('did-frame-navigate', {}, 'https://ads.example/', 404, '', false, 4, 5);
  expect(notify).not.toHaveBeenCalled();
  state.frames.set('6:7', { name: 'sports-player-test-id', parent: contents.mainFrame });
  contents.emit('did-frame-navigate', {}, 'https://other-player.example/', 403, '', false, 6, 7);
  contents.emit('did-fail-load', {}, -2, '', 'https://other-player.example/', false, 6, 7);
  expect(notify).toHaveBeenCalledExactlyOnceWith({ id: 'test-id', type: 'failed', error: 'This source returned HTTP 403.' });
  close();
  expect(contents.listenerCount('did-frame-navigate')).toBe(0);
  expect(contents.listenerCount('did-start-navigation')).toBe(0);
  expect(contents.listenerCount('did-fail-load')).toBe(0);
});
it('ignores nested ad failures and aborted navigations, but reports player network failures', () => {
  const { contents, notify } = setup();
  state.frames.set('3:4', { name: 'sports-player-test-id', parent: {} });
  contents.emit('did-fail-load', {}, -2, '', 'https://ok.ru/videoembed/123', false, 3, 4);
  contents.emit('did-fail-load', {}, -3, '', 'https://ok.ru/videoembed/123', false, 1, 2);
  expect(notify).not.toHaveBeenCalled();
  contents.emit('did-frame-navigate', {}, 'https://ok.ru/videoembed/123', 200, '', false, 1, 2);
  expect(notify).toHaveBeenLastCalledWith({ id: 'test-id', type: 'loaded' });
  contents.emit('did-fail-load', {}, -105, '', 'https://ok.ru/videoembed/123', false, 1, 2);
  expect(notify).toHaveBeenLastCalledWith({ id: 'test-id', type: 'failed', error: 'This source couldn’t connect.' });
});
it('rejects unsafe monitor targets without making network requests', () => {
  for (const target of ['file:///etc/passwd', 'http://ok.ru/videoembed/123', 'https://localhost/', 'https://127.0.0.1/', 'https://user:pass@ok.ru/videoembed/123']) {
    expect(() => observeSportsPlayer(new EventEmitter() as any, 'test-id', target, vi.fn())).toThrow();
  }
});

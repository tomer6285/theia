import { webFrameMain, type WebContents } from 'electron';
import { publicUrl } from '../../../services/edge-proxy/src/worker';

/** Monitor only the named, direct player frame. Ads and nested players are ignored. */
export function observeSportsPlayer(contents: WebContents, id: string, input: unknown,
  notify: (event: { id: string; type: 'loaded' | 'failed'; error?: string }) => void) {
  if (typeof input !== 'string') throw new Error('Invalid player URL.');
  const url = publicUrl(input);
  if (url.protocol !== 'https:') throw new Error('Invalid player URL.');
  let failed = false;
  let frameKey = '';
  const matches = (process: number, routing: number) => {
    const frame = webFrameMain.fromId(process, routing);
    if (frame?.parent === contents.mainFrame && frame.name === `sports-player-${id}`) {
      frameKey = `${process}:${routing}`;
      return true;
    }
    return frameKey !== '' && frameKey === `${process}:${routing}`;
  };
  const failure = (error: string) => {
    if (failed) return;
    failed = true;
    notify({ id, type: 'failed', error });
  };
  const start = (_event: Electron.Event, target: string, _inPlace: boolean, main: boolean, process: number, routing: number) => {
    if (!main && target === url.href) matches(process, routing);
  };
  const navigated = (_event: Electron.Event, _target: string, status: number, _text: string, main: boolean, process: number, routing: number) => {
    if (main || !matches(process, routing)) return;
    if (status >= 400) failure(`This source returned HTTP ${status}.`);
    else if (!failed) notify({ id, type: 'loaded' });
  };
  const loadFailed = (_event: Electron.Event, code: number, _text: string, _target: string, main: boolean, process: number, routing: number) => {
    if (!main && code !== -3 && matches(process, routing)) failure('This source couldn’t connect.');
  };
  contents.on('did-start-navigation', start);
  contents.on('did-frame-navigate', navigated);
  contents.on('did-fail-load', loadFailed);
  return () => {
    contents.removeListener('did-start-navigation', start);
    contents.removeListener('did-frame-navigate', navigated);
    contents.removeListener('did-fail-load', loadFailed);
  };
}

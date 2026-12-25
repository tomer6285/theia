import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';

const mock = vi.hoisted(() => ({
  paths: {} as Record<string, string>,
  handler: undefined as any,
  filter: undefined as any,
  picker: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getPath: (name: string) => mock.paths[name], isPackaged: true },
  BrowserWindow: class {},
  dialog: { showOpenDialog: (...args: any[]) => mock.picker(...args) },
  ipcMain: { handle: (_name: string, handler: any) => { mock.handler = handler; } },
  session: { defaultSession: { webRequest: { onBeforeRequest: (_filter: any, handler: any) => { mock.filter = handler; } } } },
}));
import { startDownloads } from '../src/downloads';

let root: string, close: (() => void) | undefined, origin: string, server: Server;
const contents: any = { send: vi.fn(), mainFrame: { url: 'file:///app/index.html' } };
const event = { sender: contents, senderFrame: contents.mainFrame };
const request = (action: string, ...args: any[]) => mock.handler(event, action, ...args);
const media = { id: 'show', title: 'Test show', type: 'series' };
const episode = { id: 'show:1:1', season: 1, episode: 1, title: 'Pilot' };
async function settled(status = 'completed') {
  await vi.waitFor(async () => expect((await request('state')).items[0]?.status).toBe(status), { timeout: 5000 });
  return (await request('state')).items[0];
}
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'theia-downloads-'));
  mock.paths = { userData: root, downloads: root };
  server = createServer((req, res) => {
    const responses: Record<string, string> = {
      '/video.mp4': '0123456789', '/sub.vtt': 'WEBVTT\n\n', '/part.ts': 'segment',
      '/media.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\npart.ts\n#EXT-X-ENDLIST\n',
      '/master.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1234\nmedia.m3u8\n',
      '/encrypted.m3u8': '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXT-X-ENDLIST',
    };
    if (!(req.url! in responses)) { res.writeHead(404).end(); return; }
    res.end(responses[req.url!]);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as any; origin = `http://127.0.0.1:${addr.port}`;
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
});
afterEach(async () => {
  close?.();
  await new Promise<void>(resolve => server.close(() => resolve()));
  server.closeAllConnections();
  await rm(root, { recursive: true, force: true });
});
describe('desktop downloads', () => {
  it('saves video and subtitles, serves byte ranges, retains old folder, and restores offline playback', async () => {
    await request('enqueue', media, episode, { id: 'source', format: 'mp4', url: `${origin}/video.mp4`, subtitles: [{ id: 'en', language: 'en', label: 'English', format: 'vtt', url: `${origin}/sub.vtt` }] });
    const item = await settled();
    const newFolder = path.join(root, 'new-folder'); await mkdir(newFolder);
    mock.picker.mockResolvedValue({ canceled: false, filePaths: [newFolder] });
    await request('directory');
    expect((await request('state')).directory).toBe(newFolder);
    expect((await request('state')).items[0].directory).toBe(root + '/Theia');
    let stream = await request('playback', item.id);
    const range = await fetch(stream.url, { headers: { Range: 'bytes=3-6' } });
    expect(range.status).toBe(206); expect(await range.text()).toBe('3456');
    expect(await (await fetch(stream.subtitles[0].url)).text()).toBe('WEBVTT\n\n');
    expect((await fetch(stream.url, { headers: { Range: 'bytes=99-' } })).status).toBe(416);
    await request('offline', true);
    await expect(request('enqueue', media, undefined, { format: 'mp4', url: origin + '/video.mp4' })).rejects.toThrow('offline');
    expect(JSON.parse(await readFile(path.join(root, 'downloads.json'), 'utf8')).offline).toBe(true);
    close!();
    close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
    stream = await request('playback', item.id);
    expect(await (await fetch(stream.url)).text()).toBe('0123456789');
    const callback = vi.fn(); mock.filter({ url: 'https://example.org' }, callback);
    expect(callback).toHaveBeenCalledWith({ cancel: true });
    mock.filter({ url: stream.url }, callback);
    expect(callback).toHaveBeenLastCalledWith({ cancel: false });
    await request('remove', item.id); expect((await request('state')).items).toEqual([]);
  });
  it('rewrites HLS master and segment URLs to saved files', async () => {
    await request('enqueue', media, episode, { id: 'hls', format: 'hls', url: origin + '/master.m3u8' });
    const item = await settled();
    const stream = await request('playback', item.id);
    const master = await (await fetch(stream.url)).text();
    expect(master).not.toContain(origin);
    const variant = master.split('\n').find((line: string) => line && !line.startsWith('#'))!;
    const playlistUrl = new URL(variant, stream.url);
    const playlist = await (await fetch(playlistUrl)).text();
    const segment = playlist.split('\n').find((line: string) => line && !line.startsWith('#'))!;
    expect(await (await fetch(new URL(segment, playlistUrl))).text()).toBe('segment');
  });
  it('rejects encrypted playlists and untrusted renderer requests', async () => {
    await request('enqueue', media, episode, { id: 'hls', format: 'hls', url: origin + '/encrypted.m3u8' });
    const item = await settled('failed'); expect(item.error).toContain('Encrypted');
    await expect(mock.handler({ sender: {}, senderFrame: {} }, 'state')).rejects.toThrow('Untrusted');
  });
});

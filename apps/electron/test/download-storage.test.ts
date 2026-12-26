import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createServer, type Server } from 'node:http';
const mock = vi.hoisted(() => ({ root: '', handler: undefined as any }));
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => path.resolve('apps/electron'), getPath: () => mock.root },
  net: { isOnline: () => true },
  dialog: {}, BrowserWindow: class {},
  ipcMain: { handle: (_name: string, handler: any) => { mock.handler = handler; } },
  session: { defaultSession: { webRequest: { onBeforeRequest: () => {} } } },
}));
import { startDownloads } from '../src/downloads';
import { finalizeDownload, finishedDownloadFile, inspectSavedVideo, runMediaTool, stagingFolder } from '../src/download-finalize';
let server: Server, close: (() => Promise<void>) | undefined, origin: string, fixtures: string, requests: string[];
const contents: any = { send: vi.fn(), mainFrame: { url: 'file:///app/index.html' } };
const request = (action: string, ...args: any[]) => mock.handler({ sender: contents, senderFrame: contents.mainFrame }, action, ...args);
const signal = () => new AbortController().signal;
const media = { id: 'show', type: 'series', title: 'Example Show' };
const episode = { id: 'e1', season: 1, episode: 2, title: 'An Episode' };
async function completed() {
  await vi.waitFor(async () => {
    const item = (await request('state')).items[0];
    if (item?.error) throw new Error(item.error);
    expect(item?.status).toBe('completed');
    expect(item?.file).toBeTruthy();
  }, { timeout: 10000 });
  return (await request('state')).items[0];
}
beforeEach(async () => {
  mock.root = await fs.mkdtemp(path.join(tmpdir(), 'theia-storage-'));
  fixtures = path.join(mock.root, 'fixtures'); await fs.mkdir(fixtures);
  requests = [];
  await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=10',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '2', '-c:v', 'libx264', '-threads', '1',
    '-g', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(fixtures, 'video.mp4')], signal());
  server = createServer(async (req, res) => {
    requests.push(req.url!);
    try { res.end(await fs.readFile(path.join(fixtures, path.basename(req.url!)))); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + (server.address() as any).port;
});
afterEach(async () => {
  await close?.();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await fs.rm(mock.root, { recursive: true, force: true });
});
it('publishes a named episode, removes staging after saving state, and plays the MP4 offline', async () => {
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
  await request('enqueue', media, episode, { format: 'mp4', url: origin + '/video.mp4' });
  const item = await completed();
  expect(item.file).toBe(path.join('Example Show', 'Season 01', 'Example Show - S01E02 - An Episode.mp4'));
  await vi.waitFor(async () => expect(await fs.stat(stagingFolder(mock.root, item.id)).catch(() => undefined)).toBeUndefined());
  expect((JSON.parse(await fs.readFile(path.join(mock.root, 'downloads.json'), 'utf8'))).items[0].file).toBe(item.file);
  await request('offline', true);
  const stream = await request('playback', item.id);
  expect(stream.format).toBe('mp4');
  const response = await fetch(stream.url, { headers: { Range: 'bytes=0-31' } });
  const saved = await fs.readFile(finishedDownloadFile(item));
  expect(response.status).toBe(206);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(saved.subarray(0, 32));
  const userFile = path.join(path.dirname(finishedDownloadFile(item)), 'my-notes.txt');
  await fs.writeFile(userFile, 'keep');
  await request('remove', item.id);
  await expect(fs.access(finishedDownloadFile(item))).rejects.toThrow();
  expect(await fs.readFile(userFile, 'utf8')).toBe('keep');
});
it('keeps completed transfers after a finalization failure and retries without downloading again', async () => {
  let fail = true;
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html', async input => {
    if (fail) throw new Error('Simulated finalization failure');
    return finalizeDownload(input);
  });
  await request('enqueue', media, episode, { format: 'mp4', url: origin + '/video.mp4' });
  await vi.waitFor(async () => expect((await request('state')).items[0].status).toBe('failed'));
  const item = (await request('state')).items[0];
  expect((await fs.readdir(stagingFolder(mock.root, item.id))).some(file => file.endsWith('.mp4'))).toBe(true);
  fail = false;
  await request('retry', item.id);
  await completed();
  expect(requests).toEqual(['/video.mp4']);
});
it('migrates an existing completed download offline and removes its old UUID folder after verification', async () => {
  const id = '12345678-1234-1234-1234-123456789abc', directory = path.join(mock.root, 'Chosen');
  const old = path.join(directory, id); await fs.mkdir(old, { recursive: true });
  await fs.copyFile(path.join(fixtures, 'video.mp4'), path.join(old, '0.mp4'));
  await fs.writeFile(path.join(mock.root, 'downloads.json'), JSON.stringify({
    directory, offline: true, items: [{ id, directory, media, episode, status: 'completed', bytes: 123,
      entry: '0.mp4', source: { format: 'mp4', url: 'https://example.invalid/expired' } }],
  }));
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
  const item = await completed();
  await vi.waitFor(async () => expect(await fs.stat(old).catch(() => undefined)).toBeUndefined());
  expect((await inspectSavedVideo(finishedDownloadFile(item), signal())).streams.some(stream => stream.codec_type === 'video')).toBe(true);
  expect(requests).toEqual([]);
});
it('preserves a legacy download if conversion fails', async () => {
  const id = '12345678-1234-1234-1234-123456789abc', directory = path.join(mock.root, 'Chosen');
  const old = path.join(directory, id); await fs.mkdir(old, { recursive: true });
  await fs.writeFile(path.join(old, '0.mp4'), 'original file');
  await fs.writeFile(path.join(mock.root, 'downloads.json'), JSON.stringify({
    directory, offline: true, items: [{ id, directory, media, episode, status: 'completed', bytes: 13,
      entry: '0.mp4', source: { format: 'mp4', url: 'https://example.invalid/expired' } }],
  }));
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
  await vi.waitFor(async () => expect((await request('state')).items[0].error).toBeTruthy());
  expect((await request('state')).items[0].status).toBe('completed');
  expect(await fs.readFile(path.join(old, '0.mp4'), 'utf8')).toBe('original file');
});

it('publishes an encrypted HLS episode as one independently playable MP4', async () => {
  await fs.writeFile(path.join(fixtures, 'key.bin'), Buffer.from('0123456789abcdef'));
  await fs.writeFile(path.join(fixtures, 'key-info.txt'), 'key.bin\n' + path.join(fixtures, 'key.bin') + '\n');
  await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-i', path.join(fixtures, 'video.mp4'), '-c', 'copy',
    '-hls_time', '1', '-hls_key_info_file', path.join(fixtures, 'key-info.txt'),
    '-hls_segment_filename', path.join(fixtures, 'segment-%d.ts'), path.join(fixtures, 'episode.m3u8')], signal());
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
  await request('enqueue', media, episode, { format: 'hls', url: origin + '/episode.m3u8' });
  const item = await completed();
  const probe = await inspectSavedVideo(finishedDownloadFile(item), signal());
  expect(probe.streams.map(stream => stream.codec_type)).toEqual(['video', 'audio']);
  await vi.waitFor(async () => expect(await fs.stat(stagingFolder(mock.root, item.id)).catch(() => undefined)).toBeUndefined());
  expect(await fs.readdir(path.dirname(finishedDownloadFile(item)))).toEqual([path.basename(item.file)]);
  expect(requests).toContain('/key.bin');
});

it('publishes fragmented MP4 HLS without leaving its initialization map or fragments in Downloads', async () => {
  await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-i', path.join(fixtures, 'video.mp4'), '-c', 'copy',
    '-hls_time', '1', '-hls_segment_type', 'fmp4', '-hls_segment_filename', path.join(fixtures, 'fragment-%d.m4s'),
    path.join(fixtures, 'fragmented.m3u8')], signal());
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
  await request('enqueue', media, episode, { format: 'hls', url: origin + '/fragmented.m3u8' });
  const item = await completed();
  expect(Number((await inspectSavedVideo(finishedDownloadFile(item), signal())).format.duration)).toBeGreaterThan(1.9);
  expect(await fs.readdir(path.dirname(finishedDownloadFile(item)))).toEqual([path.basename(item.file)]);
});

it('automatically removes externally deleted videos without touching sibling files', async () => {
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
  await request('enqueue', media, episode, { format: 'mp4', url: origin + '/video.mp4' });
  const item = await completed();
  const sibling = path.join(path.dirname(finishedDownloadFile(item)), 'notes.txt');
  await fs.writeFile(sibling, 'keep');
  await fs.unlink(finishedDownloadFile(item));
  // Read the manifest directly: the periodic refresh must work without renderer polling.
  await vi.waitFor(async () => expect(JSON.parse(await fs.readFile(path.join(mock.root, 'downloads.json'), 'utf8')).items).toEqual([]), { timeout: 6000 });
  expect((await request('state')).items).toEqual([]);
  expect(await fs.readFile(sibling, 'utf8')).toBe('keep');
});
it('keeps downloaded banners and episode thumbnails available offline', async () => {
  await fs.writeFile(path.join(fixtures, 'banner.jpg'), 'banner');
  await fs.writeFile(path.join(fixtures, 'episode.jpg'), 'thumbnail');
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
  await request('enqueue', { ...media, background: origin + '/banner.jpg' }, { ...episode, thumbnail: origin + '/episode.jpg' }, { format: 'mp4', url: origin + '/video.mp4' });
  await completed();
  await request('offline', true);
  const item = (await request('state')).items[0];
  expect(await (await fetch(item.media.background)).text()).toBe('banner');
  expect(await (await fetch(item.episode.thumbnail)).text()).toBe('thumbnail');
});

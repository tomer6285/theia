import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { createCipheriv, createDecipheriv } from 'node:crypto';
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
    if (req.url === '/encrypted.ts') {
      const cipher = createCipheriv('aes-128-cbc', '0123456789abcdef', Buffer.from('00'.repeat(15) + '01', 'hex'));
      res.end(Buffer.concat([cipher.update('test segment'), cipher.final()]));
      return;
    }
    const responses: Record<string, string> = {
      '/video.mp4': '0123456789', '/sub.vtt': 'WEBVTT\n\n', '/part.ts': 'segment',
      '/media.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\npart.ts\n#EXT-X-ENDLIST\n',
      '/master.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1234\nmedia.m3u8\n',
      '/key': '0123456789abcdef',
      '/session.m3u8': '#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=AES-128,URI="key"\n#EXT-X-STREAM-INF:BANDWIDTH=1234\naes.m3u8',
      '/aes.m3u8': '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key",KEYFORMAT="identity",IV=0x00000000000000000000000000000001\n#EXTINF:1,\nencrypted.ts\n#EXT-X-KEY:METHOD=NONE\n#EXT-X-ENDLIST',
      '/bad.m3u8': '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="part.ts"\n#EXT-X-ENDLIST',
      '/encrypted.m3u8': '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key"\n#EXT-X-ENDLIST',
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
  const stopped = new Promise<void>(resolve => server.close(() => resolve()));
  server.closeAllConnections();
  await stopped;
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
  it('serves AES-128 playlists and their shared session key offline', async () => {
    await request('enqueue', media, episode, { format: 'hls', url: origin + '/session.m3u8' });
    const item = await settled();
    await request('offline', true);
    const stream = await request('playback', item.id);
    const master = await (await fetch(stream.url)).text();
    const key = /URI="(\d+\.key)"/.exec(master)![1];
    const playlist = await (await fetch(new URL(master.split('\n').at(-1)!, stream.url))).text();
    expect(playlist).toContain(`METHOD=AES-128,URI="${key}",KEYFORMAT="identity",IV=0x00000000000000000000000000000001`);
    expect(playlist).toContain('#EXT-X-KEY:METHOD=NONE');
    const bytes = async (name: string) => Buffer.from(await (await fetch(new URL(name, stream.url))).arrayBuffer());
    const segment = playlist.split('\n').find(line => line.endsWith('.bin'))!;
    const iv = Buffer.from(/IV=0x([0-9a-f]+)/.exec(playlist)![1], 'hex');
    const decipher = createDecipheriv('aes-128-cbc', await bytes(key), iv);
    expect(Buffer.concat([decipher.update(await bytes(segment)), decipher.final()]).toString()).toBe('test segment');
  });
  it('rejects incorrect key lengths', async () => {
    await request('enqueue', media, episode, { format: 'hls', url: origin + '/bad.m3u8' });
    expect((await settled('failed')).error).toContain('Invalid HLS AES-128 key');
  });
  it('rejects unsupported encryption and untrusted renderer requests', async () => {
    await request('enqueue', media, episode, { id: 'hls', format: 'hls', url: origin + '/encrypted.m3u8' });
    const item = await settled('failed'); expect(item.error).toContain('Unsupported HLS encryption');
    await expect(mock.handler({ sender: {}, senderFrame: {} }, 'state')).rejects.toThrow('Untrusted');
  });
});

it.each([8, 12, 16] as const)('fetches %i segments concurrently and preserves playlist order when they finish out of order', async concurrency => {
  server.removeAllListeners('request');
  const waiting = new Map<number, import('node:http').ServerResponse>();
  let current = 0, maximum = 0, released = false;
  server.on('request', (req, res) => {
    if (req.url === '/parallel.m3u8') {
      res.end('#EXTM3U\n#EXT-X-TARGETDURATION:1\n' +
        Array.from({ length: 24 }, (_, i) => '#EXTINF:1,\nsegment-' + i + '\n').join('') + '#EXT-X-ENDLIST\n');
      return;
    }
    const index = Number(req.url!.split('-')[1]);
    current++; maximum = Math.max(maximum, current);
    res.once('finish', () => current--);
    if (released) res.end('segment ' + index);
    else waiting.set(index, res);
  });
  if (concurrency !== 8) await request('concurrency', concurrency);
  await request('enqueue', media, episode, { format: 'hls', url: origin + '/parallel.m3u8' });
  await vi.waitFor(() => expect(waiting.size).toBe(concurrency));
  released = true;
  [...waiting].reverse().forEach(([index, res]) => res.end('segment ' + index));
  const item = await settled();
  expect(maximum).toBe(concurrency);
  const playlist = await readFile(path.join(item.directory, item.id, item.entry), 'utf8');
  const files = playlist.split('\n').filter(line => line.endsWith('.bin'));
  expect(await Promise.all(files.map(file => readFile(path.join(item.directory, item.id, file), 'utf8'))))
    .toEqual(Array.from({ length: 24 }, (_, i) => 'segment ' + i));
});

it.each(['pause', 'offline'])('aborts all active segments on %s, stops scheduling, and clears transfer speed', async action => {
  server.removeAllListeners('request');
  let requests = 0, live = 0;
  const held: import('node:http').ServerResponse[] = [];
  server.on('request', (req, res) => {
    if (req.url === '/slow.m3u8') {
      res.end('#EXTM3U\n' + Array.from({ length: 12 }, (_, i) => '#EXTINF:1,\nsegment-' + i + '\n').join('') + '#EXT-X-ENDLIST\n');
      return;
    }
    requests++; live++;
    res.once('close', () => live--);
    held.push(res);
    res.write(Buffer.alloc(64 * 1024));
  });
  await request('enqueue', media, episode, { format: 'hls', url: origin + '/slow.m3u8' });
  await vi.waitFor(() => expect(requests).toBe(8));
  await vi.waitFor(async () => expect((await request('state')).items[0].bytesPerSecond).toBeGreaterThan(0));
  const activeItem = (await request('state')).items[0];
  expect(activeItem.transferPhase).toBe('video');
  const id = activeItem.id;
  await request(action, action === 'offline' ? true : id);
  const item = await settled('paused');
  expect(item.bytesPerSecond).toBe(0);
  expect(item.transferPhase).toBeUndefined();
  await vi.waitFor(() => expect(live).toBe(0));
  expect(requests).toBe(8);
  held.forEach(res => res.end());
});

it('cancels sibling transfers on a segment failure and continues with the next queued item', async () => {
  server.removeAllListeners('request');
  let live = 0, segmentRequests = 0;
  const held: import('node:http').ServerResponse[] = [];
  server.on('request', (req, res) => {
    if (req.url === '/next.mp4') { res.end('next video'); return; }
    if (req.url === '/failure.m3u8') {
      res.end('#EXTM3U\n' + Array.from({ length: 12 }, (_, i) => '#EXTINF:1,\nsegment-' + i + '\n').join('') + '#EXT-X-ENDLIST\n');
      return;
    }
    live++; segmentRequests++;
    res.once('close', () => live--);
    held.push(res);
    res.write(Buffer.alloc(1024));
  });
  await request('enqueue', media, episode, { format: 'hls', url: origin + '/failure.m3u8' });
  await vi.waitFor(() => expect(segmentRequests).toBe(8));
  await request('enqueue', { ...media, id: 'next' }, undefined, { format: 'mp4', url: origin + '/next.mp4' });
  held[0].destroy();
  const failed = await settled('failed');
  expect(failed.bytesPerSecond).toBe(0);
  await vi.waitFor(() => expect(live).toBe(0));
  await vi.waitFor(async () => expect((await request('state')).items[1].status).toBe('completed'));
  expect(segmentRequests).toBe(8);
  held.forEach(res => res.end());
});

it('saves only the requested video, preferred audio, and relevant subtitles for offline playback', async () => {
  server.removeAllListeners('request');
  const requested: string[] = [];
  let audio: import('node:http').ServerResponse | undefined;
  server.on('request', (req, res) => {
    requested.push(req.url!);
    if (req.url === '/master.m3u8') {
      res.end('#EXTM3U\n' +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="en.m3u8"\n' +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Spanish",LANGUAGE="es",URI="es.m3u8"\n' +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="other",NAME="Other",LANGUAGE="en",URI="unused.m3u8"\n' +
        '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="subs-en.m3u8"\n' +
        '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="French",LANGUAGE="fr",URI="subs-fr.m3u8"\n' +
        '#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=1280x720,AUDIO="audio",SUBTITLES="subs"\n720.m3u8\n' +
        '#EXT-X-STREAM-INF:BANDWIDTH=2000,RESOLUTION=1920x1080,AUDIO="audio",SUBTITLES="subs"\n1080.m3u8\n');
    } else if (req.url === '/es.m3u8.bin') {
      audio = res;
    } else if (req.url!.endsWith('.m3u8')) {
      res.end('#EXTM3U\n#EXTINF:1,\n' + req.url!.slice(1) + '.bin\n#EXT-X-ENDLIST\n');
    } else res.end('data for ' + req.url);
  });
  await request('enqueue', media, episode, { format: 'hls', quality: 'auto', url: origin + '/master.m3u8' },
    { quality: '720p', audioLanguages: ['es'], subtitleLanguages: ['en'] });
  await vi.waitFor(() => expect(audio).toBeDefined());
  const pendingAudio = (await request('state')).items[0];
  expect(pendingAudio.transferPhase).toBe('audio');
  expect(pendingAudio.progress).toBeLessThan(1);
  expect(pendingAudio.totalBytesEstimated).toBe(true);
  expect(requested).toContain('/720.m3u8.bin');
  audio!.end('data for /es.m3u8.bin');
  const item = await settled();
  expect(item.source.quality).toBe('720p');
  expect(requested).toEqual(['/master.m3u8', '/720.m3u8', '/es.m3u8', '/subs-en.m3u8', '/720.m3u8.bin', '/es.m3u8.bin', '/subs-en.m3u8.bin']);
  expect(item.transferPhase).toBeUndefined();
  const stream = await request('playback', item.id);
  const saved = await (await fetch(stream.url)).text();
  expect(saved).not.toContain(origin);
  const urls = [...saved.matchAll(/URI="([^"]+)"/g)].map(match => match[1]);
  urls.push(saved.split('\n').find(line => line && !line.startsWith('#'))!);
  for (const url of urls) {
    const playlistUrl = new URL(url, stream.url);
    const playlist = await (await fetch(playlistUrl)).text();
    const segment = playlist.split('\n').find(line => line && !line.startsWith('#'))!;
    expect(await (await fetch(new URL(segment, playlistUrl))).text()).toContain('data for /');
  }
});

it('rejects malformed download options', async () => {
  await expect(request('enqueue', media, episode, { format: 'hls', url: origin + '/master.m3u8' },
    { audioLanguages: 'en' })).rejects.toThrow('Invalid download options');
});

it.each([12, 16])('defaults to eight requests, validates the setting, and persists %i across restarts', async concurrency => {
  expect((await request('state')).concurrency).toBe(8);
  await expect(request('concurrency', 4)).rejects.toThrow('must be 8, 12, or 16');
  await expect(request('concurrency', '12')).rejects.toThrow('must be 8, 12, or 16');
  await request('concurrency', concurrency);
  expect(JSON.parse(await readFile(path.join(root, 'downloads.json'), 'utf8')).concurrency).toBe(concurrency);
  close!();
  close = await startDownloads(() => ({ webContents: contents }) as any, 'file:///app/index.html');
  expect((await request('state')).concurrency).toBe(concurrency);
});

it('reports exact MP4 size and progress while streaming without extra size probes', async () => {
  server.removeAllListeners('request');
  let response: import('node:http').ServerResponse | undefined;
  let requests = 0;
  server.on('request', (_req, res) => {
    requests++;
    res.writeHead(200, { 'Content-Length': '100' });
    res.write(Buffer.alloc(50));
    response = res;
  });
  await request('enqueue', media, undefined, { format: 'mp4', url: origin + '/size.mp4' });
  await vi.waitFor(async () => expect((await request('state')).items[0].totalBytes).toBe(100));
  const partial = (await request('state')).items[0];
  expect(partial.totalBytesEstimated).toBe(false);
  expect(partial.progress).toBe(.5);
  expect(partial.secondsRemaining).toBeGreaterThan(0);
  response!.end(Buffer.alloc(50));
  const complete = await settled();
  expect(complete).toMatchObject({ totalBytes: 100, progress: 1, totalBytesEstimated: false });
  expect(complete.secondsRemaining).toBeUndefined();
  expect(requests).toBe(1);
});

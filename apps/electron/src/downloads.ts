import { app, BrowserWindow, dialog, ipcMain, session } from 'electron';
import { promises as fs, createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DownloadItem, DownloadSnapshot, DownloadOptions, MediaItem, Episode, StreamSource } from '../../../packages/core/src';
import { downloadInParallel, hlsAttributes, matchesDownloadLanguage, selectDownloadMaster } from './download-hls';

import { DownloadProgress, type DownloadResource } from './download-progress';

export let desktopOffline = false;

/** Downloads own their directories; renderer input never selects a file to read or delete. */
export async function startDownloads(getWindow: () => BrowserWindow | null, trustedUrl: string) {
  const manifest = path.join(app.getPath('userData'), 'downloads.json');
  let state: DownloadSnapshot = { directory: path.join(app.getPath('downloads'), 'Theia'), offline: false, items: [] };
  try { state = JSON.parse(await fs.readFile(manifest, 'utf8')); }
  catch (error: any) { if (error.code !== 'ENOENT') throw error; }
  state.concurrency = state.concurrency === 16 ? 16 : state.concurrency === 12 ? 12 : 8;
  const token = randomBytes(32).toString('hex');
  desktopOffline = state.offline;
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => {
    const url = new URL(details.url);
    const localMedia = url.hostname === '127.0.0.1' && url.pathname.startsWith(`/${token}/`);
    const dev = !app.isPackaged && url.hostname === 'localhost' && url.port === '3000';
    callback({ cancel: desktopOffline && !localMedia && !dev });
  });
  for (const item of state.items) {
    item.bytesPerSecond = 0;
    item.transferPhase = undefined;
    item.secondsRemaining = undefined;
    if (item.status === 'downloading') item.status = 'queued';
  }
  let writes = Promise.resolve();
  const changed = () => {
    const json = JSON.stringify(state);
    writes = writes.catch(() => {}).then(async () => {
      await fs.writeFile(manifest + '.tmp', json);
      await fs.rename(manifest + '.tmp', manifest);
    });
    getWindow()?.webContents.send('downloads:changed');
    return writes;
  };
  let active: { id: string; controller: AbortController } | undefined;
  let running = false;
  const server = createServer(async (req, res) => {
    try {
      const parts = new URL(req.url || '/', 'http://localhost').pathname.split('/');
      const item = state.items.find(i => i.id === parts[2] && i.status === 'completed');
      const name = parts[3];
      if (parts[1] !== token || !item || !name || !/^[a-zA-Z0-9.-]+$/.test(name) || parts.length !== 4) { res.writeHead(404).end(); return; }
      const file = path.join(item.directory, item.id, name);
      const stat = await fs.stat(file);
      const mime = name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : name.endsWith('.vtt') ? 'text/vtt' : name.endsWith('.mp4') ? 'video/mp4' : 'application/octet-stream';
      const headers = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Content-Type': mime };
      let start = 0, end = stat.size - 1;
      if (req.headers.range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        if (!match || (!match[1] && !match[2])) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` }).end(); return; }
        start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2]));
        end = match[1] && match[2] ? Math.min(Number(match[2]), end) : end;
        if (start > end || start >= stat.size) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}` }).end(); return; }
      }
      res.writeHead(req.headers.range ? 206 : 200, { ...headers, 'Content-Length': end - start + 1, ...(req.headers.range ? { 'Content-Range': `bytes ${start}-${end}/${stat.size}` } : {}) });
      if (req.method === 'HEAD') { res.end(); return; }
      const stream = createReadStream(file, { start, end });
      res.on('close', () => stream.destroy());
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Local media server unavailable');
  const base = `http://127.0.0.1:${address.port}/${token}`;
  const remote = async (url: string, headers: Record<string, string> | undefined, signal: AbortSignal) => {
    if (desktopOffline) throw new Error('Offline mode is on');
    if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('Unsupported media URL');
    const response = await fetch(url, { headers, signal });
    if (!response.ok) throw new Error(`Download failed (${response.status})`);
    return response;
  };
  const run = async () => {
    if (running || state.offline) return;
    running = true;
    try {
      while (!state.offline) {
        const item = state.items.find(i => i.status === 'queued');
        if (!item) break;
        const controller = new AbortController(); active = { id: item.id, controller };
        const transferController = new AbortController();
        const signal = AbortSignal.any([controller.signal, transferController.signal]);
        const concurrency = state.concurrency === 16 ? 16 : state.concurrency === 12 ? 12 : 8;
        const forecast = new DownloadProgress();
        const publishProgress = () => {
          item.totalBytes = undefined; item.totalBytesEstimated = undefined;
          item.progress = undefined; item.secondsRemaining = undefined;
          Object.assign(item, forecast.snapshot(item.bytes, item.bytesPerSecond ?? 0));
        };
        let sampledBytes = 0, sampledAt = Date.now();
        publishProgress();
        item.bytesPerSecond = 0;
        item.transferPhase = 'video';
        const progress = setInterval(() => {
          const now = Date.now();
          item.bytesPerSecond = (item.bytes - sampledBytes) * 1000 / Math.max(1, now - sampledAt);
          sampledBytes = item.bytes; sampledAt = now;
          publishProgress();
          getWindow()?.webContents.send('downloads:changed');
        }, 500);
        item.status = 'downloading'; item.bytes = 0; item.error = undefined;
        try {
          await changed();
          const folder = path.join(item.directory, item.id);
          await fs.rm(folder, { recursive: true, force: true });
          await fs.mkdir(folder, { recursive: true });
          let count = 0;
          const received = (bytes: number) => { item.bytes += bytes; };
          const save = async (url: string, extension = 'bin', resource?: DownloadResource) => {
            const name = `${count++}.${extension}`;
            const response = await remote(url, item.source.headers, signal);
            const length = Number(response.headers.get('content-length'));
            if (resource && response.headers.has('content-length') && !response.headers.has('content-encoding') && Number.isFinite(length) && length >= 0) resource.bytes = length;
            if (!response.body) throw new Error('Empty download');
            const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
            body.on('data', chunk => { received(chunk.length); if (resource) resource.received += chunk.length; });
            await pipeline(body, createWriteStream(path.join(folder, name + '.part')), { signal });
            await fs.rename(path.join(folder, name + '.part'), path.join(folder, name));
            if (resource) { resource.bytes = resource.received; resource.done = true; publishProgress(); }
            return name;
          };
          // Keep segments encrypted. The existing HLS player reads identity keys locally.
          const keys = new Map<string, string>();
          const localKey = async (line: string, baseUrl: string) => {
            if (line === '#EXT-X-KEY:METHOD=NONE') return line;
            const attributes = new Map<string, string>();
            for (const match of line.matchAll(/[:,]([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) {
              attributes.set(match[1], match[2]);
            }
            if (attributes.get('METHOD') !== 'AES-128' || (attributes.get('KEYFORMAT') ?? '"identity"') !== '"identity"') {
              throw new Error('Unsupported HLS encryption. Only AES-128 with identity keys supports offline playback.');
            }
            const uri = attributes.get('URI');
            if (!uri || !/^"[^"]+"$/.test(uri)) throw new Error('Missing HLS key URL');
            const url = new URL(uri.slice(1, -1), baseUrl).href;
            let name = keys.get(url);
            if (!name) {
              const response = await remote(url, item.source.headers, signal);
              const data = new Uint8Array(await response.arrayBuffer());
              if (data.length !== 16) throw new Error('Invalid HLS AES-128 key');
              name = `${count++}.key`;
              await fs.writeFile(path.join(folder, name), data, { mode: 0o600 });
              keys.set(url, name);
              item.bytes += data.length;
              forecast.overheadBytes += data.length;
            }
            return line.replace(`URI=${uri}`, `URI="${name}"`);
          };
          const setPhase = (phase: NonNullable<DownloadItem['transferPhase']>) => {
            if (item.transferPhase === phase) return;
            item.transferPhase = phase;
            sampledBytes = item.bytes; sampledAt = Date.now(); item.bytesPerSecond = 0;
            getWindow()?.webContents.send('downloads:changed');
          };
          const finalizers: (() => Promise<void>)[] = [];
          const groups: { phase: NonNullable<DownloadItem['transferPhase']>; jobs: (() => Promise<void>)[] }[] = [];
          const playlist = async (url: string, depth = 0, phase: NonNullable<DownloadItem['transferPhase']> = 'video', bandwidth = 0): Promise<string> => {
            if (depth > 5) throw new Error('Playlist nesting too deep');
            const response = await remote(url, item.source.headers, signal);
            const text = await response.text();
            if (!text.startsWith('#EXTM3U')) throw new Error('Invalid HLS playlist');
            if (text.includes('#EXT-X-STREAM-INF')) {
              const selection = selectDownloadMaster(text.split(/\r?\n/), item.source.quality, item.options);
              if (depth === 0 && selection.quality) item.source = { ...item.source, quality: selection.quality };
              const masterLines = selection.lines;
              const lines = [...masterLines];
              // Keep playlist order on disk, but transfer video before audio/subtitle
              // renditions. Audio playlists often precede video in a master.
              const order = masterLines.map((_line, index) => index).sort((a, b) => {
                const priority = (line: string) => line.startsWith('#EXT-X-SESSION-KEY:') ? 0
                  : line && !line.startsWith('#') ? 1 : 2;
                return priority(masterLines[a]) - priority(masterLines[b]);
              });
              for (const index of order) {
                const line = masterLines[index];
                if (line.startsWith('#EXT-X-SESSION-KEY:')) {
                  lines[index] = await localKey(line, response.url);
                  continue;
                }
                if (line && !line.startsWith('#')) {
                  lines[index] = await playlist(new URL(line.trim(), response.url).href, depth + 1, phase, selection.bandwidth);
                } else {
                  let rewritten = line;
                  const type = line.startsWith('#EXT-X-MEDIA:') ? hlsAttributes(line).get('TYPE') : undefined;
                  const renditionPhase = type === 'AUDIO' ? 'audio' : type === 'SUBTITLES' ? 'subtitles' : phase;
                  for (const match of line.matchAll(/URI="([^"]+)"/g)) {
                    rewritten = rewritten.replace(match[0], `URI="${await playlist(new URL(match[1], response.url).href, depth + 1, renditionPhase)}"`);
                  }
                  lines[index] = rewritten;
                }
              }
              const name = `${count++}.m3u8`;
              await fs.writeFile(path.join(folder, name), lines.join('\n'));
              return name;
            }
            if (!text.includes('#EXT-X-ENDLIST')) throw new Error('Live HLS downloads are not supported');
            if (text.includes('#EXT-X-BYTERANGE') || text.includes('BYTERANGE=')) throw new Error('Byte-range HLS downloads are not supported');
            const lines = text.split(/\r?\n/);
            const jobs: (() => Promise<void>)[] = [];
            // Rewrite key tags in order. Media jobs may finish in any order, but
            // each result is written back to its original playlist line.
            let duration = 1, bitRate = bandwidth;
            for (let index = 0; index < lines.length; index++) {
              const line = lines[index];
              if (line.startsWith('#EXT-X-BITRATE:')) bitRate = Number.parseFloat(line.slice(15)) * 1000 || bandwidth;
              if (line.startsWith('#EXTINF:')) duration = Number.parseFloat(line.slice(8)) || 1;
              if (line && !line.startsWith('#')) {
                const resource = forecast.add(phase, duration, duration * bitRate / 8);
                jobs.push(async () => { lines[index] = await save(new URL(line.trim(), response.url).href, 'bin', resource); });
              } else if (line.startsWith('#EXT-X-KEY:')) {
                lines[index] = await localKey(line, response.url);
              } else if (line.includes('URI="')) {
                const resource = forecast.add(phase);
                jobs.push(async () => {
                  let rewritten = line;
                  for (const match of line.matchAll(/URI="([^"]+)"/g)) {
                    rewritten = rewritten.replace(match[0], `URI="${await save(new URL(match[1], response.url).href, 'bin', resource)}"`);
                  }
                  lines[index] = rewritten;
                });
              }
            }
            const name = `${count++}.m3u8`;
            groups.push({ phase, jobs });
            finalizers.push(async () => { await fs.writeFile(path.join(folder, name), lines.join('\n')); });
            return name;
          };
          if (item.source.format === 'hls') item.entry = await playlist(item.source.url);
          else {
            const resource = forecast.add('video');
            groups.push({ phase: 'video', jobs: [async () => { item.entry = await save(item.source.url, 'mp4', resource); }] });
          }
          const subtitles: NonNullable<StreamSource['subtitles']> = [];
          const tracks = item.source.subtitles ?? [];
          const subtitleLanguages = item.options?.subtitleLanguages;
          const selectedTracks = subtitleLanguages === undefined ? tracks : tracks.filter(track =>
            subtitleLanguages.some(preferred => matchesDownloadLanguage(track.language, preferred)));
          for (const track of selectedTracks) {
            const resource = forecast.add('subtitles');
            groups.push({ phase: 'subtitles', jobs: [async () => {
              subtitles.push({ ...track, url: await save(track.url, track.format, resource) });
            }] });
          }
          if (item.media.poster) {
            const resource = forecast.add('artwork');
            groups.push({ phase: 'artwork', jobs: [async () => {
              try { item.posterFile = await save(item.media.poster!, 'jpg', resource); }
              catch { resource.bytes = resource.received; resource.done = true; }
            }] });
          }
          forecast.ready = true; publishProgress();
          for (const group of groups) {
            setPhase(group.phase);
            await downloadInParallel(group.jobs, signal, () => transferController.abort(), concurrency);
          }
          for (const finalize of finalizers) await finalize();
          if (controller.signal.aborted) throw new Error('Download paused');
          item.source = { ...item.source, subtitles };
          item.status = 'completed';
          item.totalBytes = item.bytes; item.totalBytesEstimated = false; item.progress = 1;
        } catch (error) {
          item.status = controller.signal.aborted ? 'paused' : 'failed';
          item.error = error instanceof Error ? error.message : 'Download failed';
        } finally { clearInterval(progress); item.bytesPerSecond = 0; item.transferPhase = undefined; item.secondsRemaining = undefined; active = undefined; await changed(); }
      }
    } finally { running = false; }
  };
  ipcMain.handle('downloads:request', async (event, action: string, ...args: any[]) => {
    if (event.sender !== getWindow()?.webContents || event.senderFrame !== event.sender.mainFrame || !(event.senderFrame.url.split(/[?#]/)[0] === trustedUrl || (!app.isPackaged && new URL(event.senderFrame.url).origin === 'http://localhost:3000'))) throw new Error('Untrusted download request');
    if (action === 'state') return { ...state, items: state.items.map(item => ({ ...item, media: { ...item.media, poster: item.status === 'completed' && item.posterFile ? `${base}/${item.id}/${item.posterFile}` : undefined } })) };
    if (action === 'concurrency') {
      if (args[0] !== 8 && args[0] !== 12 && args[0] !== 16) throw new Error('Concurrent requests must be 8, 12, or 16');
      state.concurrency = args[0]; await changed();
    } else if (action === 'directory') {
      const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
      if (!result.canceled) {
        await fs.access(result.filePaths[0], 2);
        state.directory = result.filePaths[0]; await changed();
      }
    } else if (action === 'offline') {
      if (typeof args[0] !== 'boolean') throw new Error('Invalid offline setting');
      state.offline = args[0]; desktopOffline = state.offline;
      if (state.offline) active?.controller.abort();
      await changed(); void run().catch(error => console.error('Download queue failed:', error));
    } else if (action === 'enqueue') {
      if (state.offline) throw new Error('Turn off offline mode to download');
      const [media, episode, source, options] = args as [MediaItem, Episode | undefined, StreamSource, DownloadOptions | undefined];
      if (options !== undefined && (!options || typeof options !== 'object' ||
        (options.quality !== undefined && !['best', '1080p', '720p', '480p', '360p'].includes(options.quality)) ||
        [options.audioLanguages, options.subtitleLanguages].some(values => values !== undefined &&
          (!Array.isArray(values) || values.length > 50 || values.some(value => typeof value !== 'string' || value.length > 100))))) {
        throw new Error('Invalid download options');
      }
      if (!media?.id || !media.title || !['mp4', 'hls'].includes(source?.format) || !['http:', 'https:'].includes(new URL(source.url).protocol)) throw new Error('This source cannot be downloaded');
      if (!state.items.some(i => i.media.id === media.id && i.episode?.id === episode?.id)) {
        state.items.push({ id: randomUUID(), media, episode, source, options, status: 'queued', bytes: 0, directory: state.directory });
        await changed(); void run().catch(error => console.error('Download queue failed:', error));
      }
    } else {
      const item = state.items.find(i => i.id === args[0]);
      if (!item) throw new Error('Download not found');
      if (action === 'playback') {
        if (item.status !== 'completed') throw new Error('Download is not complete');
        await fs.access(path.join(item.directory, item.id, item.entry!));
        return { ...item.source, id: item.id, provider: 'download', name: 'Downloaded', url: `${base}/${item.id}/${item.entry}`, headers: undefined, requiresProxy: false,
          subtitles: item.source.subtitles?.map(t => ({ ...t, url: `${base}/${item.id}/${t.url}` })) };
      }
      if (action === 'pause') {
        if (active?.id === item.id) active.controller.abort();
        else if (item.status === 'queued') item.status = 'paused';
        await changed(); return;
      }
      if (active?.id === item.id) throw new Error('Wait for the download to stop before retrying or deleting it');
      if (action === 'remove') { await fs.rm(path.join(item.directory, item.id), { recursive: true, force: true }); state.items = state.items.filter(i => i !== item); }
      else if (action === 'retry' && item.status !== 'completed') { item.status = 'queued'; }
      else throw new Error('Unknown download action');
      await changed(); void run().catch(error => console.error('Download queue failed:', error));
    }
  });
  void run().catch(error => console.error('Download queue failed:', error));
  return () => { active?.controller.abort(); server.close(); server.closeAllConnections(); };
}

import { app, BrowserWindow, dialog, ipcMain, net, session } from 'electron';
import { promises as fs, createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DownloadItem, DownloadSnapshot, DownloadOptions, MediaItem, Episode, StreamSource } from '../../../packages/core/src';
import { downloadInParallel, interleaveDownloadJobs, hlsAttributes, matchesDownloadLanguage, selectDownloadMaster } from './download-hls';

import { DownloadProgress, type DownloadResource } from './download-progress';

import { DownloadCheckpoint, downloadResourceName } from './download-resume';
import { DownloadHttpError, retryDownload } from './download-retry';

import { assetFolder, stagingFolder, localDownloadFile, finishedDownloadFile, finalizeDownload } from './download-finalize';

import { findMissingDownloads } from './download-reconcile';

export let desktopOffline = false;

/** Downloads own their directories; renderer input never selects a file to read or delete. */
export async function startDownloads(getWindow: () => BrowserWindow | null, trustedUrl: string, publish: (input: Parameters<typeof finalizeDownload>[0]) => Promise<Awaited<ReturnType<typeof finalizeDownload>> | undefined> = finalizeDownload) {
  const manifest = path.join(app.getPath('userData'), 'downloads.json');
  let state: DownloadSnapshot = { directory: path.join(app.getPath('downloads'), 'Theia'), offline: false, items: [] };
  try { state = JSON.parse(await fs.readFile(manifest, 'utf8')); }
  catch (error: any) { if (error.code !== 'ENOENT') throw error; }
  const resetConcurrency = ![1, 8, 12, 16].includes(state.concurrency ?? 0);
  if (resetConcurrency) state.concurrency = 8;
  const token = randomBytes(32).toString('hex');
  // Keep the launch override out of the manifest, even when other changes are saved.
  desktopOffline = state.offline || !net.isOnline();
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
  let running = false, closed = false;
  let runningWork: Promise<void> | undefined;
  const attemptedMigration = new Set<string>();
  const userData = app.getPath('userData');
  let lastReconcile = 0;
  let reconciliation: Promise<void> | undefined;
  const reconcile = (force = false) => {
    if (reconciliation) return reconciliation;
    if (!force && Date.now() - lastReconcile < 1000) return Promise.resolve();
    reconciliation = (async () => {
      let learnedDevice = false;
      const missing = new Set(await findMissingDownloads(state.items.filter(item => active?.id !== item.id), userData, (item, device) => {
        if (item.status === 'completed' && active?.id !== item.id && item.storageDevice !== device) { item.storageDevice = device; learnedDevice = true; }
      }));
      const removed = state.items.filter(item => missing.has(item) && item.status === 'completed' && active?.id !== item.id);
      if (removed.length || learnedDevice) {
        state.items = state.items.filter(item => !removed.includes(item));
        await changed();
        for (const item of removed) {
          await fs.rm(assetFolder(userData, item.id), { recursive: true, force: true }).catch(() => {});
          await fs.rm(stagingFolder(userData, item.id), { recursive: true, force: true }).catch(() => {});
        }
      }
    })().finally(() => { lastReconcile = Date.now(); reconciliation = undefined; });
    return reconciliation;
  };
  const reconcileTimer = setInterval(() => {
    if (!closed) void reconcile(true).catch(error => console.error('Could not refresh saved downloads:', error));
  }, 3000);
  reconcileTimer.unref();
  const server = createServer(async (req, res) => {
    try {
      const parts = new URL(req.url || '/', 'http://localhost').pathname.split('/');
      const item = state.items.find(i => i.id === parts[2] && i.status === 'completed');
      const name = parts[3];
      if (parts[1] !== token || !item || !name || !/^[a-zA-Z0-9.-]+$/.test(name) || parts.length !== 4) { res.writeHead(404).end(); return; }
      const file = item.file
        ? name === 'media.mp4' ? finishedDownloadFile(item) : localDownloadFile(assetFolder(userData, item.id), name)
        : localDownloadFile(item.storageVersion === 2 ? stagingFolder(userData, item.id) : path.join(item.directory, item.id), name);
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
    if (!response.ok) {
      await response.body?.cancel();
      throw new DownloadHttpError(response.status, response.headers.get('retry-after'));
    }
    return response;
  };
  const processQueue = async () => {
    if (running || closed) return;
    running = true;
    try {
      await reconcile(true);
      while (!closed) {
        const item = (!desktopOffline ? state.items.find(i => i.status === 'queued') : undefined)
          ?? state.items.find(i => i.status === 'completed' && !i.file && i.storageVersion !== 2 && !attemptedMigration.has(i.id));
        if (!item) break;
        const migrating = item.status === 'completed';
        if (migrating) attemptedMigration.add(item.id);
        const controller = new AbortController(); active = { id: item.id, controller };
        const transferController = new AbortController();
        const signal = AbortSignal.any([controller.signal, transferController.signal]);
        const concurrency = item.source.provider === 'miruro' ? 1 : (state.concurrency ?? 8);
        const forecast = new DownloadProgress();
        const publishProgress = () => {
          item.totalBytes = undefined; item.totalBytesEstimated = undefined;
          item.progress = undefined; item.secondsRemaining = undefined;
          Object.assign(item, forecast.snapshot(item.bytes, item.bytesPerSecond ?? 0));
        };
        let transferredBytes = 0, sampledBytes = 0, sampledAt = Date.now();
        publishProgress();
        item.bytesPerSecond = 0;
        item.transferPhase = 'video';
        const progress = setInterval(() => {
          const now = Date.now();
          item.bytesPerSecond = (transferredBytes - sampledBytes) * 1000 / Math.max(1, now - sampledAt);
          sampledBytes = transferredBytes; sampledAt = now;
          publishProgress();
          getWindow()?.webContents.send('downloads:changed');
        }, 500);
        item.status = 'downloading'; if (!migrating) item.bytes = 0; item.error = undefined;
        const finish = async (folder: string, entry: string, subtitles: NonNullable<StreamSource['subtitles']>, fingerprint?: string) => {
          item.transferPhase = 'finalizing'; item.secondsRemaining = undefined; item.bytesPerSecond = 0;
          clearInterval(progress);
          getWindow()?.webContents.send('downloads:changed');
          const result = await publish({ item, folder, entry, subtitles, posterFile: item.posterFile, userData, signal, fingerprint });
          if (result) {
            item.file = result.file; item.offlineSubtitles = result.subtitles; item.posterFile = result.posterFile; item.backgroundFile = result.backgroundFile; item.thumbnailFile = result.thumbnailFile;
            item.bytes = result.bytes; item.entry = 'media.mp4';
            item.storageDevice = (await fs.stat(item.directory)).dev;
          } else item.source = { ...item.source, subtitles };
          item.storageVersion = 2;
          item.status = 'completed';
          item.totalBytes = item.bytes; item.totalBytesEstimated = false; item.progress = 1;
          await changed();
          if (result) {
            // Publish and persist first; a cleanup failure never discards a playable download.
            try {
              await fs.rm(folder, { recursive: true, force: true });
              await fs.rm(path.join(item.directory, item.id), { recursive: true, force: true });
            } catch { item.error = 'Video saved. Some temporary files could not be removed.'; }
          }
        };
        try {
          await changed();
          const folder = stagingFolder(userData, item.id);
          try { await fs.access(folder); }
          catch {
            const legacy = path.join(item.directory, item.id);
            try { await fs.cp(legacy, folder, { recursive: true, errorOnExist: true, force: false }); }
            catch (error: any) { if (error.code !== 'ENOENT') throw error; await fs.mkdir(folder, { recursive: true }); }
          }
          if (migrating) {
            await finish(folder, item.entry!, item.source.subtitles ?? []);
            continue;
          }
          item.storageVersion = 2;
          let count = 0;
          const planHash = createHash('sha256').update(JSON.stringify([item.source.url, item.source.headers, item.options]));
          const resourceFiles = new Map<string, DownloadResource>();
          const resourceFor = (url: string, extension: string, kind: string, duration = 1, hint?: number) => {
            const name = downloadResourceName(url, extension);
            let resource = resourceFiles.get(name);
            if (!resource) { resource = forecast.add(kind, duration, hint); resourceFiles.set(name, resource); }
            return resource;
          };
          let checkpoint: DownloadCheckpoint;
          const inFlight = new Map<string, Promise<string>>();
          const save = (url: string, extension = 'bin', resource?: DownloadResource): Promise<string> => {
            const name = downloadResourceName(url, extension);
            if (resource?.done) return Promise.resolve(name);
            const previous = inFlight.get(name);
            if (previous) return previous;
            const work = retryDownload(async () => {
              let received = 0;
              try {
                const response = await remote(url, item.source.headers, signal);
                const length = Number(response.headers.get('content-length'));
                if (resource && response.headers.has('content-length') && !response.headers.has('content-encoding') && Number.isFinite(length) && length >= 0) resource.bytes = length;
                if (!response.body) throw new Error('Empty download');
                const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
                body.on('data', chunk => {
                  received += chunk.length; transferredBytes += chunk.length; item.bytes += chunk.length;
                  if (resource) resource.received += chunk.length;
                });
                await pipeline(body, createWriteStream(path.join(folder, name + '.part')), { signal });
                await fs.rename(path.join(folder, name + '.part'), path.join(folder, name));
                await checkpoint.record(name, received);
                if (resource) { resource.bytes = received; resource.done = true; publishProgress(); }
                return name;
              } catch (error) {
                item.bytes -= received;
                if (resource) { resource.received -= received; resource.done = false; }
                await fs.rm(path.join(folder, name + '.part'), { force: true });
                throw error;
              }
            }, signal);
            inFlight.set(name, work);
            return work;
          };
          // Keep segments encrypted. The existing HLS player reads identity keys locally.
          const metadataFiles = new Set<string>();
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
              const data = await retryDownload(async () => {
                const response = await remote(url, item.source.headers, signal);
                return new Uint8Array(await response.arrayBuffer());
              }, signal);
              if (data.length !== 16) throw new Error('Invalid HLS AES-128 key');
              name = downloadResourceName(url, 'key');
              planHash.update(data);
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
            getWindow()?.webContents.send('downloads:changed');
          };
          const finalizers: (() => Promise<void>)[] = [];
          const groups: { phase: NonNullable<DownloadItem['transferPhase']>; jobs: (() => Promise<void>)[] }[] = [];
          const playlist = async (url: string, depth = 0, phase: NonNullable<DownloadItem['transferPhase']> = 'video', bandwidth = 0): Promise<string> => {
            if (depth > 5) throw new Error('Playlist nesting too deep');
            const { text, resolvedUrl } = await retryDownload(async () => {
              const response = await remote(url, item.source.headers, signal);
              return { text: await response.text(), resolvedUrl: response.url };
            }, signal);
            planHash.update(JSON.stringify([url, text]));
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
                  lines[index] = await localKey(line, resolvedUrl);
                  continue;
                }
                if (line && !line.startsWith('#')) {
                  lines[index] = await playlist(new URL(line.trim(), resolvedUrl).href, depth + 1, phase, selection.bandwidth);
                } else {
                  let rewritten = line;
                  const type = line.startsWith('#EXT-X-MEDIA:') ? hlsAttributes(line).get('TYPE') : undefined;
                  const renditionPhase = type === 'AUDIO' ? 'audio' : type === 'SUBTITLES' ? 'subtitles' : phase;
                  for (const match of line.matchAll(/URI="([^"]+)"/g)) {
                    rewritten = rewritten.replace(match[0], `URI="${await playlist(new URL(match[1], resolvedUrl).href, depth + 1, renditionPhase)}"`);
                  }
                  lines[index] = rewritten;
                }
              }
              const name = `${count++}.m3u8`; metadataFiles.add(name);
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
                const resource = resourceFor(new URL(line.trim(), resolvedUrl).href, 'bin', phase, duration, duration * bitRate / 8);
                jobs.push(async () => { lines[index] = await save(new URL(line.trim(), resolvedUrl).href, 'bin', resource); });
              } else if (line.startsWith('#EXT-X-KEY:')) {
                lines[index] = await localKey(line, resolvedUrl);
              } else if (line.includes('URI="')) {
                for (const match of line.matchAll(/URI="([^"]+)"/g)) resourceFor(new URL(match[1], resolvedUrl).href, 'bin', phase);
                jobs.push(async () => {
                  let rewritten = line;
                  for (const match of line.matchAll(/URI="([^"]+)"/g)) {
                    rewritten = rewritten.replace(match[0], `URI="${await save(new URL(match[1], resolvedUrl).href, 'bin', resourceFiles.get(downloadResourceName(new URL(match[1], resolvedUrl).href, 'bin')))}"`);
                  }
                  lines[index] = rewritten;
                });
              }
            }
            const name = `${count++}.m3u8`; metadataFiles.add(name);
            groups.push({ phase, jobs });
            finalizers.push(async () => { await fs.writeFile(path.join(folder, name), lines.join('\n')); });
            return name;
          };
          if (item.source.format === 'hls') item.entry = await playlist(item.source.url);
          else {
            const resource = resourceFor(item.source.url, 'mp4', 'video');
            groups.push({ phase: 'video', jobs: [async () => { item.entry = await save(item.source.url, 'mp4', resource); }] });
          }
          const subtitles: NonNullable<StreamSource['subtitles']> = [];
          const tracks = item.source.subtitles ?? [];
          const subtitleLanguages = item.options?.subtitleLanguages;
          const selectedTracks = subtitleLanguages === undefined ? tracks : tracks.filter(track =>
            subtitleLanguages.some(preferred => matchesDownloadLanguage(track.language, preferred)));
          for (const track of selectedTracks) {
            const resource = resourceFor(track.url, track.format, 'subtitles');
            groups.push({ phase: 'subtitles', jobs: [async () => {
              subtitles.push({ ...track, url: await save(track.url, track.format, resource) });
            }] });
          }
          if (item.media.poster) {
            const resource = resourceFor(item.media.poster, 'jpg', 'artwork');
            groups.push({ phase: 'artwork', jobs: [async () => {
              try { item.posterFile = await save(item.media.poster!, 'jpg', resource); }
              catch (error) { if (signal.aborted) throw error; resource.bytes = resource.received; resource.done = true; }
            }] });
          }
          item.backgroundFile = undefined; item.thumbnailFile = undefined;
          for (const [kind, url] of [['background', item.media.background], ['thumbnail', item.episode?.thumbnail]] as const) {
            if (!url) continue;
            const resource = resourceFor(url, 'jpg', 'artwork');
            groups.push({ phase: 'artwork', jobs: [async () => {
              try {
                const name = await save(url, 'jpg', resource);
                if (kind === 'background') item.backgroundFile = name; else item.thumbnailFile = name;
              } catch (error) { if (signal.aborted) throw error; resource.bytes = resource.received; resource.done = true; }
            }] });
          }
          const extraArtwork = new Set([item.media.background, item.episode?.thumbnail].filter(url => url && url !== item.media.poster)
            .map(url => downloadResourceName(url!, 'jpg')));
          planHash.update(JSON.stringify([...resourceFiles.keys()].filter(name => !extraArtwork.has(name))));
          const fingerprint = planHash.digest('hex');
          checkpoint = await DownloadCheckpoint.open(folder, fingerprint);
          for (const [name, resource] of resourceFiles) {
            const size = await checkpoint.size(name);
            if (size !== undefined) {
              resource.bytes = resource.received = size; resource.done = true; item.bytes += size;
            }
          }
          forecast.ready = true; publishProgress();
          const pending = groups.map(group => ({ ...group, remaining: group.jobs.length }));
          const updatePhase = () => {
            const phases = new Set(pending.filter(group => group.remaining > 0).map(group => group.phase));
            setPhase(phases.size > 1 ? 'mixed' : [...phases][0] ?? 'video');
          };
          const shared = pending.map(group => ({ jobs: group.jobs.map(job => async () => {
            try { await job(); } finally { group.remaining--; updatePhase(); }
          }) }));
          updatePhase();
          await downloadInParallel(interleaveDownloadJobs(shared), signal, () => transferController.abort(), concurrency);
          for (const finalize of finalizers) await finalize();
          const keep = new Set([...resourceFiles.keys(), ...metadataFiles, ...keys.values(), '.resume.json', '.published.json']);
          for (const file of await fs.readdir(folder)) {
            if (!keep.has(file) && !(await fs.lstat(path.join(folder, file))).isDirectory()) await fs.rm(path.join(folder, file), { force: true });
          }
          if (controller.signal.aborted) throw new Error('Download paused');
          await finish(folder, item.entry!, subtitles, fingerprint);
        } catch (error) {
          item.status = migrating ? 'completed' : controller.signal.aborted ? 'paused' : 'failed';
          item.error = error instanceof Error ? error.message : 'Download failed';
        } finally { clearInterval(progress); item.bytesPerSecond = 0; item.transferPhase = undefined; item.secondsRemaining = undefined; active = undefined; await changed(); }
      }
    } finally { running = false; }
  };
  const run = () => {
    if (!runningWork) runningWork = processQueue().finally(() => { runningWork = undefined; });
    return runningWork;
  };
  ipcMain.handle('downloads:request', async (event, action: string, ...args: any[]) => {
    if (event.sender !== getWindow()?.webContents || event.senderFrame !== event.sender.mainFrame || !(event.senderFrame.url.split(/[?#]/)[0] === trustedUrl || (!app.isPackaged && new URL(event.senderFrame.url).origin === 'http://localhost:3000'))) throw new Error('Untrusted download request');
    if (action === 'state') { await reconcile(); return { ...state, offline: desktopOffline, savedOffline: state.offline, items: state.items.map(item => ({ ...item, media: { ...item.media, poster: item.status === 'completed' && item.posterFile ? `${base}/${item.id}/${item.posterFile}` : undefined,
        background: item.backgroundFile ? `${base}/${item.id}/${item.backgroundFile}` : desktopOffline ? undefined : item.media.background,
      }, episode: item.episode ? { ...item.episode, thumbnail: item.thumbnailFile ? `${base}/${item.id}/${item.thumbnailFile}` : desktopOffline ? undefined : item.episode.thumbnail } : undefined })) }; }
    if (action === 'concurrency') {
      if (![1, 8, 12, 16].includes(args[0])) throw new Error('Concurrent requests must be 1, 8, 12, or 16');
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
      if (desktopOffline) throw new Error('Turn off offline mode to download');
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
        await fs.access(item.file ? finishedDownloadFile(item) : path.join(item.storageVersion === 2 ? stagingFolder(userData, item.id) : path.join(item.directory, item.id), item.entry!));
        return { ...item.source, format: item.file ? 'mp4' : item.source.format, id: item.id, provider: 'download', name: 'Downloaded', url: `${base}/${item.id}/${item.entry}`, headers: undefined, requiresProxy: false,
          subtitles: (item.file ? item.offlineSubtitles : item.source.subtitles)?.map(t => ({ ...t, url: `${base}/${item.id}/${t.url}` })) };
      }
      if (action === 'pause') {
        if (active?.id === item.id) active.controller.abort();
        else if (item.status === 'queued') item.status = 'paused';
        await changed(); return;
      }
      if (active?.id === item.id) throw new Error('Wait for the download to stop before retrying or deleting it');
      if (action === 'remove') {
        if (item.file) await fs.rm(finishedDownloadFile(item), { force: true });
        await fs.rm(stagingFolder(userData, item.id), { recursive: true, force: true });
        await fs.rm(assetFolder(userData, item.id), { recursive: true, force: true });
        await fs.rm(path.join(item.directory, item.id), { recursive: true, force: true });
        state.items = state.items.filter(i => i !== item); }
      else if (action === 'retry' && !item.file) {
        if (item.status === 'completed') { attemptedMigration.delete(item.id); item.error = undefined; }
        else item.status = 'queued';
      }
      else throw new Error('Unknown download action');
      await changed(); void run().catch(error => console.error('Download queue failed:', error));
    }
  });
  if (resetConcurrency) await changed();
  void run().catch(error => console.error('Download queue failed:', error));
  return async () => {
    closed = true;
    clearInterval(reconcileTimer);
    active?.controller.abort();
    await reconciliation?.catch(() => {});
    server.close(); server.closeAllConnections();
    await runningWork?.catch(() => {});
    await writes.catch(() => {});
  };
}

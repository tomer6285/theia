import { app } from 'electron';
import { promises as fs, constants } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createDecipheriv, createHash, randomUUID } from 'node:crypto';
import type { DownloadItem, SubtitleTrack } from '../../../packages/core/src';
import { localHlsPieces } from './download-local-hls';
import { hlsAttributes } from './download-hls';

export const stagingFolder = (userData: string, id: string) => path.join(userData, 'download-staging', id);
export const assetFolder = (userData: string, id: string) => path.join(userData, 'download-assets', id);

export function localDownloadFile(folder: string, name: string) {
  if (!/^[a-zA-Z0-9.-]+$/.test(name) || name === '.' || name === '..') throw new Error('Invalid saved media path');
  return path.join(folder, name);
}
export function finishedDownloadFile(item: DownloadItem) {
  if (!item.file || path.isAbsolute(item.file)) throw new Error('Invalid finished download path');
  const file = path.resolve(item.directory, item.file);
  if (!file.startsWith(path.resolve(item.directory) + path.sep)) throw new Error('Invalid finished download path');
  return file;
}
export function safeDownloadName(value: string) {
  const raw = value.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
  let cleaned = '';
  for (const char of raw) { if (Buffer.byteLength(cleaned + char) > 90) break; cleaned += char; }
  cleaned = cleaned.replace(/[. ]+$/g, '');
  if (!cleaned) return 'Untitled';
  return /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(cleaned) ? '_' + cleaned : cleaned;
}
export function downloadDestination(item: DownloadItem) {
  const title = safeDownloadName(item.media.title);
  if (item.episode) {
    if (![item.episode.season, item.episode.episode].every(value => Number.isSafeInteger(value) && value >= 0)) throw new Error('Invalid episode number');
    const season = String(item.episode.season).padStart(2, '0'), episode = String(item.episode.episode).padStart(2, '0');
    return path.join(title, 'Season ' + season, title + ' - S' + season + 'E' + episode + ' - ' + safeDownloadName(item.episode.title) + '.mp4');
  }
  const movie = title + (item.media.year ? ' (' + safeDownloadName(item.media.year) + ')' : '');
  return path.join('Movies', movie + '.mp4');
}
export function mediaTool(name: 'ffmpeg' | 'ffprobe') {
  const file = name + (process.platform === 'win32' ? '.exe' : '');
  return app.isPackaged
    ? path.join(process.resourcesPath, 'media-tools', file)
    : path.join(app.getAppPath(), 'native', 'media-tools', process.platform + '-' + process.arch, file);
}
export function runMediaTool(name: 'ffmpeg' | 'ffprobe', args: string[], signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(mediaTool(name), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', abortTimer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => {
      child.kill();
      abortTimer = setTimeout(() => child.kill('SIGKILL'), 2000);
    };
    signal.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', data => { if (stdout.length < 2_000_000) stdout += data; });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-8000); });
    child.once('error', error => { signal.removeEventListener('abort', abort); if (abortTimer) clearTimeout(abortTimer); reject(error); });
    child.once('close', (code, exitSignal) => {
      signal.removeEventListener('abort', abort); if (abortTimer) clearTimeout(abortTimer);
      if (signal.aborted) { reject(signal.reason); return; }
      if (code !== 0) { reject(new Error('Could not finish saved video (' + name + ', ' + (exitSignal ?? code) + '): ' + stderr.trim().slice(-1200))); return; }
      resolve(stdout);
    });
    if (signal.aborted) abort();
  });
}
const inputOptions = (file: string) => ['-protocol_whitelist', 'file,crypto,data', ...(file.endsWith('.m3u8') ? ['-allowed_extensions', 'ALL', ...(process.platform === 'linux' ? ['-extension_picky', '0'] : [])] : []), '-i', file];
export async function inspectSavedVideo(file: string, signal: AbortSignal) {
  return JSON.parse(await runMediaTool('ffprobe', ['-v', 'error', ...inputOptions(file), '-show_streams', '-show_format', '-of', 'json'], signal)) as {
    streams: { codec_type: string; codec_name?: string; duration?: string; tags?: { language?: string; title?: string } }[];
    format: { duration?: string; start_time?: string };
  };
}
const seconds = (stamp: string) => stamp.split(':').reduce((total, value) => total * 60 + Number(value), 0);
const timestamp = (value: number) => {
  const millis = Math.max(0, Math.round(value * 1000));
  return [Math.floor(millis / 3600000), Math.floor(millis / 60000) % 60, Math.floor(millis / 1000) % 60]
    .map(value => String(value).padStart(2, '0')).join(':') + '.' + String(millis % 1000).padStart(3, '0');
};

/** Merge local WebVTT renditions; timestamp maps align cues with video time zero. */
async function mergeSubtitlePlaylist(folder: string, entry: string, output: string, videoStart: number) {
  const pieces = await localHlsPieces(folder, entry);
  const cues: string[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    let bytes = await fs.readFile(piece.file);
    if (piece.key) {
      const decoder = createDecipheriv('aes-128-cbc', piece.key, piece.iv!);
      bytes = Buffer.concat([decoder.update(bytes), decoder.final()]);
    }
    const text = bytes.toString('utf8');
    if (!text.trimStart().startsWith('WEBVTT')) throw new Error('Unsupported saved subtitle format');
    const map = /X-TIMESTAMP-MAP=LOCAL:([^,\r\n]+),MPEGTS:(\d+)/.exec(text);
    const offset = map ? Number(map[2]) / 90000 - seconds(map[1]) - videoStart : 0;
    for (const block of text.split(/\r?\n\s*\r?\n/)) {
      const match = /(\d{2,}:\d{2}:\d{2}\.\d{3}|\d{2}:\d{2}\.\d{3})\s*-->\s*(\d{2,}:\d{2}:\d{2}\.\d{3}|\d{2}:\d{2}\.\d{3})/.exec(block);
      if (!match) continue;
      const cue = block.replace(match[0], timestamp(seconds(match[1]) + offset) + ' --> ' + timestamp(seconds(match[2]) + offset));
      if (!seen.has(cue)) { seen.add(cue); cues.push(cue); }
    }
  }
  await fs.writeFile(output, 'WEBVTT\n\n' + cues.join('\n\n') + '\n');
}

interface FinalizeInput {
  item: DownloadItem;
  folder: string;
  entry: string;
  subtitles: SubtitleTrack[];
  posterFile?: string;
  userData: string;
  signal: AbortSignal;
  fingerprint?: string;
}
export interface FinalizeResult { file: string; subtitles: SubtitleTrack[]; posterFile?: string; backgroundFile?: string; thumbnailFile?: string; bytes: number }
export async function finalizeDownload(input: FinalizeInput): Promise<FinalizeResult> {
  const { item, folder, entry, userData, signal } = input;
  signal.throwIfAborted();
  const assets = assetFolder(userData, item.id);
  await fs.mkdir(assets, { recursive: true });
  const originalStat = await fs.stat(localDownloadFile(folder, entry));
  const receiptKey = createHash('sha256').update(JSON.stringify([input.fingerprint ?? [originalStat.size, originalStat.mtimeMs],
    item.directory, item.media.title, item.episode, entry])).digest('hex');
  const receiptPath = path.join(folder, '.published.json');
  try {
    const stored = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
    if (stored.key !== receiptKey) throw new Error('Published source changed');
    const receipt = stored.result as FinalizeResult;
    const file = finishedDownloadFile({ ...item, file: receipt.file });
    if ((await fs.stat(file)).size === receipt.bytes) {
      const probe = await inspectSavedVideo(file, signal);
      if (probe.streams.some(stream => stream.codec_type === 'video')) {
        for (const track of receipt.subtitles) await fs.access(localDownloadFile(assets, track.url));
        for (const artwork of [receipt.posterFile, receipt.backgroundFile, receipt.thumbnailFile]) {
          if (artwork) await fs.access(localDownloadFile(assets, artwork));
        }
        return receipt;
      }
    }
  } catch (error: any) { if (signal.aborted) throw error; }
  let original = localDownloadFile(folder, entry);
  if (entry.endsWith('.m3u8')) {
    const text = await fs.readFile(original, 'utf8');
    if (text.includes('#EXT-X-STREAM-INF')) {
      const av = text.split(/\r?\n/).filter(line => !line.startsWith('#EXT-X-MEDIA:') || hlsAttributes(line).get('TYPE') !== 'SUBTITLES')
        .map(line => line.startsWith('#EXT-X-STREAM-INF:') ? line.replace(/,SUBTITLES="[^"]*"/g, '') : line).join('\n');
      original = path.join(folder, 'mux-input.m3u8');
      await fs.writeFile(original, av);
    }
  }
  const before = await inspectSavedVideo(original, signal);
  if (!before.streams.some(stream => stream.codec_type === 'video')) throw new Error('Saved source has no video track');
  const captions: SubtitleTrack[] = [];
  const captionInputs: string[] = [];
  for (const [index, track] of input.subtitles.entries()) {
    const filename = 'subtitle-' + index + '.vtt';
    const file = path.join(assets, filename);
    await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...inputOptions(localDownloadFile(folder, track.url)), '-c:s', 'webvtt', file], signal);
    captions.push({ ...track, url: filename, format: 'vtt' }); captionInputs.push(file);
  }
  if (entry.endsWith('.m3u8')) {
    const master = await fs.readFile(localDownloadFile(folder, entry), 'utf8');
    for (const line of master.split(/\r?\n/).filter(line => line.startsWith('#EXT-X-MEDIA:'))) {
      const attributes = hlsAttributes(line);
      if (attributes.get('TYPE') !== 'SUBTITLES' || !attributes.get('URI')) continue;
      const index = captions.length, filename = 'subtitle-' + index + '.vtt', file = path.join(assets, filename);
      await mergeSubtitlePlaylist(folder, attributes.get('URI')!, file, Number(before.format.start_time ?? 0));
      captions.push({ id: 'saved-' + index, language: attributes.get('LANGUAGE') ?? 'und', label: attributes.get('NAME') ?? 'Subtitles', format: 'vtt', url: filename });
      captionInputs.push(file);
    }
  }
  const output = path.join(folder, 'finished.mp4');
  const args = ['-nostdin', '-v', 'error', '-y', ...inputOptions(original)];
  for (const file of captionInputs) args.push(...inputOptions(file));
  args.push('-map', '0:v:0', '-map', '0:a?');
  for (let index = 0; index < captionInputs.length; index++) args.push('-map', (index + 1) + ':s:0');
  // Retain embedded captions from direct files as well as selected external renditions.
  if (!entry.endsWith('.m3u8')) args.push('-map', '0:s?');
  args.push('-c:v', 'copy', '-c:a', 'copy', '-c:s', 'mov_text', '-movflags', '+faststart');
  if (before.streams.find(stream => stream.codec_type === 'video')?.codec_name === 'hevc') args.push('-tag:v', 'hvc1');
  for (const [index, track] of captions.entries()) args.push('-metadata:s:s:' + index, 'language=' + track.language);
  args.push(output);
  await runMediaTool('ffmpeg', args, signal);
  const after = await inspectSavedVideo(output, signal);
  const expectedAudio = before.streams.filter(stream => stream.codec_type === 'audio').length;
  const expectedSubtitles = captions.length + (entry.endsWith('.m3u8') ? 0 : before.streams.filter(stream => stream.codec_type === 'subtitle').length);
  if (!after.streams.some(stream => stream.codec_type === 'video') ||
    after.streams.filter(stream => stream.codec_type === 'audio').length < expectedAudio ||
    after.streams.filter(stream => stream.codec_type === 'subtitle').length < expectedSubtitles ||
    !(Number(after.format.duration) > 0) ||
    (Number(before.format.duration) > 1 && Number(after.format.duration) + 1 < Number(before.format.duration))) {
    throw new Error('Finished video verification failed. Download pieces have been kept.');
  }
  // Parse every output packet before publishing. AV streams are never re-encoded.
  await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', ...inputOptions(output), '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-f', 'null', '-'], signal);
  for (let index = captions.length; index < expectedSubtitles; index++) {
    const filename = 'subtitle-' + index + '.vtt';
    await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...inputOptions(output), '-map', '0:s:' + index, '-c:s', 'webvtt', path.join(assets, filename)], signal);
    captions.push({ id: 'saved-' + index, language: 'und', label: 'Subtitles ' + (index + 1), format: 'vtt', url: filename });
  }
  let posterFile: string | undefined;
  if (input.posterFile) {
    await fs.copyFile(localDownloadFile(folder, input.posterFile), path.join(assets, 'poster.jpg'));
    posterFile = 'poster.jpg';
  }
  let backgroundFile: string | undefined, thumbnailFile: string | undefined;
  for (const kind of ['background', 'thumbnail'] as const) {
    const name = kind === 'background' ? item.backgroundFile : item.thumbnailFile;
    if (!name) continue;
    const target = kind + '.jpg';
    await fs.copyFile(localDownloadFile(folder, name), path.join(assets, target));
    if (kind === 'background') backgroundFile = target; else thumbnailFile = target;
  }
  const relative = downloadDestination(item), directory = path.join(item.directory, path.dirname(relative));
  await fs.mkdir(directory, { recursive: true });
  const temporary = path.join(directory, '.theia-' + item.id + '-' + randomUUID() + '.part');
  try {
    await fs.copyFile(output, temporary, constants.COPYFILE_EXCL);
    signal.throwIfAborted();
    const parsed = path.parse(relative);
    for (let suffix = 0; ; suffix++) {
      const file = path.join(parsed.dir, parsed.name + (suffix ? ' (' + (suffix + 1) + ')' : '') + parsed.ext);
      try {
        await fs.link(temporary, path.join(item.directory, file));
        const result = { file, subtitles: captions, posterFile, backgroundFile, thumbnailFile, bytes: (await fs.stat(temporary)).size };
        await fs.writeFile(receiptPath + '.tmp', JSON.stringify({ key: receiptKey, result }));
        await fs.rename(receiptPath + '.tmp', receiptPath);
        return result;
      } catch (error: any) { if (error.code !== 'EEXIST') throw error; }
    }
  } finally { await fs.rm(temporary, { force: true }); }
}

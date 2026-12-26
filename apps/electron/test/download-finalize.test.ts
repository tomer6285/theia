import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { DownloadItem } from '../../../packages/core/src';
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => path.resolve('apps/electron') } }));
import { assetFolder, downloadDestination, finalizeDownload, finishedDownloadFile, inspectSavedVideo, runMediaTool } from '../src/download-finalize';

let root: string, folder: string, item: DownloadItem;
const signal = () => new AbortController().signal;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), 'theia-publish-'));
  folder = path.join(root, 'staging'); await fs.mkdir(folder);
  item = { id: '12345678-1234-1234-1234-123456789abc', media: { id: 'show', type: 'series', title: 'Prison Break' },
    episode: { id: 'episode', season: 3, episode: 4, title: 'Good Fences' },
    source: { id: 'source', provider: 'test', name: 'Test', quality: '720p', format: 'hls', url: 'https://example.invalid' },
    directory: path.join(root, 'Downloads'), bytes: 0, status: 'downloading' };
  await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=10',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '2', '-c:v', 'libx264', '-threads', '1',
    '-g', '5', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(folder, 'source.mp4')], signal());
});
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

it('publishes one named MP4 with audio and captions, keeping app assets private', async () => {
  await fs.writeFile(path.join(folder, 'captions.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nA caption\n');
  const input = { item, folder, entry: 'source.mp4', subtitles: [{ id: 'en', language: 'en', label: 'English', format: 'vtt' as const, url: 'captions.vtt' }], userData: root, signal: signal() };
  const result = await finalizeDownload(input);
  expect(result.file).toBe(path.join('Prison Break', 'Season 03', 'Prison Break - S03E04 - Good Fences.mp4'));
  const file = finishedDownloadFile({ ...item, file: result.file });
  const probe = await inspectSavedVideo(file, signal());
  expect(probe.streams.map(stream => stream.codec_type)).toEqual(['video', 'audio', 'subtitle']);
  expect(probe.streams[0].codec_name).toBe('h264');
  expect(probe.streams[1].codec_name).toBe('aac');
  expect((await fs.readdir(path.dirname(file)))).toEqual([path.basename(file)]);
  expect(await fs.readFile(path.join(assetFolder(root, item.id), result.subtitles[0].url), 'utf8')).toContain('A caption');
  const again = await finalizeDownload(input);
  expect(again.file).toBe(result.file);
});

it('remuxes local HLS video, audio and segmented WebVTT without external requests', async () => {
  await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-i', path.join(folder, 'source.mp4'), '-map', '0:v:0', '-c', 'copy',
    '-hls_time', '1', '-hls_segment_filename', path.join(folder, 'video-%d.ts'), path.join(folder, 'video.m3u8')], signal());
  await runMediaTool('ffmpeg', ['-nostdin', '-v', 'error', '-i', path.join(folder, 'source.mp4'), '-map', '0:a:0', '-c', 'copy',
    '-hls_time', '1', '-hls_segment_filename', path.join(folder, 'audio-%d.ts'), path.join(folder, 'audio.m3u8')], signal());
  await fs.writeFile(path.join(folder, 'subs.m3u8'), '#EXTM3U\n#EXTINF:2,\nsub.bin\n#EXT-X-ENDLIST\n');
  await fs.writeFile(path.join(folder, 'sub.bin'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nSegmented caption\n');
  await fs.writeFile(path.join(folder, 'master.m3u8'), '#EXTM3U\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="audio.m3u8"\n' +
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",URI="subs.m3u8"\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=64x64,AUDIO="a",SUBTITLES="s"\nvideo.m3u8\n');
  const result = await finalizeDownload({ item, folder, entry: 'master.m3u8', subtitles: [], userData: root, signal: signal() });
  const probe = await inspectSavedVideo(finishedDownloadFile({ ...item, file: result.file }), signal());
  expect(probe.streams.filter(stream => stream.codec_type === 'audio')).toHaveLength(1);
  expect(probe.streams.filter(stream => stream.codec_type === 'subtitle')).toHaveLength(1);
  expect(Number(probe.format.duration)).toBeGreaterThan(1.9);
  expect(result.subtitles).toHaveLength(1);
});

it('does not overwrite a user file with the same episode name', async () => {
  const relative = downloadDestination(item);
  await fs.mkdir(path.dirname(path.join(item.directory, relative)), { recursive: true });
  await fs.writeFile(path.join(item.directory, relative), 'user file');
  const result = await finalizeDownload({ item, folder, entry: 'source.mp4', subtitles: [], userData: root, signal: signal() });
  expect(result.file).toContain('Good Fences (2).mp4');
  expect(await fs.readFile(path.join(item.directory, relative), 'utf8')).toBe('user file');
});

it('keeps staged files and never publishes an invalid or cancelled video', async () => {
  await fs.writeFile(path.join(folder, 'broken.mp4'), 'not a video');
  await expect(finalizeDownload({ item, folder, entry: 'broken.mp4', subtitles: [], userData: root, signal: signal() })).rejects.toThrow();
  const controller = new AbortController(); controller.abort();
  await expect(finalizeDownload({ item, folder, entry: 'source.mp4', subtitles: [], userData: root, signal: controller.signal })).rejects.toThrow();
  expect((await fs.stat(path.join(folder, 'source.mp4'))).size).toBeGreaterThan(0);
  await expect(fs.access(item.directory)).rejects.toThrow();
});

it('sanitizes names and blocks paths outside the download folder', () => {
  item.media.title = '../../Bad: Name';
  const relative = downloadDestination(item);
  expect(relative).not.toContain('..');
  expect(relative).not.toContain(':');
  expect(() => finishedDownloadFile({ ...item, file: '../elsewhere.mp4' })).toThrow();
});

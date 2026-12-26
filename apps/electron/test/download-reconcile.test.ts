import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { DownloadItem } from '../../../packages/core/src';
vi.mock('electron', () => ({ app: {} }));
import { findMissingDownloads } from '../src/download-reconcile';
let root: string, item: DownloadItem;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), 'theia-reconcile-'));
  item = { id: 'saved', directory: path.join(root, 'Downloads'), file: 'Show/episode.mp4', entry: 'media.mp4',
    media: { id: 'show', title: 'Show', type: 'series' }, source: { id: 's', provider: 'test', name: 'Test', quality: '720p', format: 'mp4', url: 'https://example.invalid' },
    status: 'completed', bytes: 1 };
  await fs.mkdir(path.join(item.directory, 'Show'), { recursive: true });
  await fs.writeFile(path.join(item.directory, item.file!), 'video');
  item.storageDevice = (await fs.stat(item.directory)).dev;
});
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }); });
it('finds a deleted video while keeping existing, paused and failed downloads', async () => {
  expect(await findMissingDownloads([item], root)).toEqual([]);
  await fs.unlink(path.join(item.directory, item.file!));
  expect(await findMissingDownloads([item, { ...item, status: 'paused' }, { ...item, status: 'failed' }], root)).toEqual([item]);
});
it('detects deletion of the whole download folder on the recorded filesystem', async () => {
  await fs.rm(item.directory, { recursive: true });
  expect(await findMissingDownloads([item], root)).toEqual([item]);
});
it('retains unavailable drives and unrecognized missing roots', async () => {
  await fs.rm(item.directory, { recursive: true });
  expect(await findMissingDownloads([{ ...item, storageDevice: item.storageDevice! + 1 }], root)).toEqual([]);
  expect(await findMissingDownloads([{ ...item, storageDevice: undefined }], root)).toEqual([]);
});
it('retains a missing video when the mounted filesystem differs', async () => {
  await fs.unlink(path.join(item.directory, item.file!));
  expect(await findMissingDownloads([{ ...item, storageDevice: item.storageDevice! + 1 }], root)).toEqual([]);
});
it('backfills device identity only from an existing saved video', async () => {
  const remember = vi.fn();
  expect(await findMissingDownloads([{ ...item, storageDevice: undefined }], root, remember)).toEqual([]);
  expect(remember).toHaveBeenCalledWith(expect.objectContaining({ id: 'saved' }), item.storageDevice);
});
it('preserves records on permission and I/O errors', async () => {
  const stat = fs.stat.bind(fs);
  vi.spyOn(fs, 'stat').mockImplementation((async (file: string) => {
    if (file.endsWith('episode.mp4')) throw Object.assign(new Error('access denied'), { code: 'EACCES' });
    return stat(file);
  }) as any);
  const remember = vi.fn();
  expect(await findMissingDownloads([item], root, remember)).toEqual([]);
  expect(remember).not.toHaveBeenCalled();
});

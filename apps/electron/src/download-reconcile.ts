import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { DownloadItem } from '../../../packages/core/src';
import { finishedDownloadFile, stagingFolder } from './download-finalize';

async function availableDevice(directory: string, expected?: number): Promise<number | undefined> {
  let current = path.resolve(directory);
  for (;;) {
    try {
      const stat = await fs.stat(current);
      if (!stat.isDirectory()) return;
      // A missing download folder can be distinguished from an unmounted volume
      // when its nearest existing ancestor is still on the recorded filesystem.
      if (current !== path.resolve(directory) && expected === undefined) return;
      return expected === undefined || stat.dev === expected ? stat.dev : undefined;
    } catch (error: any) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return;
    }
    const parent = path.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}
export async function findMissingDownloads(items: DownloadItem[], userData: string, rememberDevice?: (item: DownloadItem, device: number) => void): Promise<DownloadItem[]> {
  const missing: DownloadItem[] = [];
  for (const item of items) {
    if (item.status !== 'completed' || (!item.entry && !item.file)) continue;
    const device = await availableDevice(item.directory, item.storageDevice);
    const presentDevice = device ?? await availableDevice(item.directory);
    if (presentDevice === undefined) continue;
    const file = item.file ? finishedDownloadFile(item)
      : path.join(item.storageVersion === 2 ? stagingFolder(userData, item.id) : path.join(item.directory, item.id), item.entry!);
    let absent = false;
    try { absent = !(await fs.stat(file)).isFile(); }
    catch (error: any) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') continue;
      absent = true;
    }
    if (!absent) { rememberDevice?.(item, presentDevice); continue; }
    if (device !== undefined && absent && await availableDevice(item.directory, device) === device) missing.push(item);
  }
  return missing;
}

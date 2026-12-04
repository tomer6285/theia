import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, lstat, rename, rm } from 'node:fs/promises';
import { relaunchAppImage } from './appimage-relaunch';
import { checkedCopy, signedUpdate, type SignedUpdateOptions } from './signed-update';

interface AppImageUpdateOptions extends SignedUpdateOptions {
  appImage: string;
  relaunch?: (appImage: string, version: string) => Promise<void>;
}

export function appImageUpdates(options: AppImageUpdateOptions) {
  return signedUpdate(options, 'appimage', async (archive, manifest) => {
    const current = await lstat(options.appImage);
    if (!current.isFile()) throw new Error('The current AppImage is not a regular file');
    const temporary = `${options.appImage}.${randomUUID()}.tmp`;
    const backup = `${options.appImage}.${randomUUID()}.bak`;
    try {
      await checkedCopy(createReadStream(archive), temporary, manifest);
      await link(options.appImage, backup);
      try {
        await rename(temporary, options.appImage);
        await (options.relaunch ?? relaunchAppImage)(options.appImage, manifest.version);
      } catch (error) {
        await rename(backup, options.appImage);
        throw error;
      }
      await rm(backup, { force: true }).catch(() => {});
      return 'confirmed';
    } finally {
      await rm(temporary, { force: true });
    }
  });
}

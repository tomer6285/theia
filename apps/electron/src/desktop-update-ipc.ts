import { app, ipcMain, type BrowserWindow } from 'electron';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isAppImageRelaunch } from './appimage-relaunch';
import { appImageUpdates } from './appimage-updates';
import { pendingUpdateFile } from './pending-update';
import { DesktopUpdates } from './updates';

export async function startDesktopUpdates(window: () => BrowserWindow | null, appDocument: string) {
  const appImage = process.env.APPIMAGE;
  const arch = process.arch;
  if (!app.isPackaged || process.platform !== 'linux' || !appImage ||
    !isAbsolute(appImage) || (arch !== 'x64' && arch !== 'arm64')) return false;

  const publicKey = await readFile(join(app.getAppPath(), 'dist', 'appimage-update-public.pem'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!publicKey) return false;

  const directory = join(app.getPath('userData'), 'desktop-updates');
  const disableMarker = join(directory, 'startup-check-disabled');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  let checkAutomatically = await readFile(disableMarker).then(() => false, error => {
    if (error.code === 'ENOENT') return true;
    throw error;
  });

  const version = app.getVersion();
  const notify = () => window()?.webContents.send('desktop-update:changed');
  const updates = new DesktopUpdates(appImageUpdates({
    appImage, arch, installedVersion: version, publicKey, cache: join(directory, 'cache'),
  }), pendingUpdateFile(join(directory, 'pending.json')), version, notify);

  ipcMain.removeHandler('desktop-update:request');
  ipcMain.handle('desktop-update:request', async (event, action: unknown, enabled?: unknown) => {
    const contents = window()?.webContents;
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame ||
      event.senderFrame.url.split(/[?#]/)[0] !== appDocument) {
      throw new Error('Unauthorized desktop update request');
    }
    switch (action) {
      case 'status':
        return { status: updates.status, checkAutomatically };
      case 'check':
        return updates.check();
      case 'download':
        return updates.download();
      case 'install':
        if (await updates.install()) app.quit();
        return;
      case 'set-startup-check':
        if (typeof enabled !== 'boolean') throw new Error('Invalid startup check setting');
        if (enabled) await rm(disableMarker, { force: true });
        else await writeFile(disableMarker, '', { mode: 0o600 });
        checkAutomatically = enabled;
        notify();
        return;
      default:
        throw new Error('Unknown desktop update action');
    }
  });
  // The previous process still owns the install attempt until this window reports ready.
  return isAppImageRelaunch() ? false : updates.startup(checkAutomatically);
}

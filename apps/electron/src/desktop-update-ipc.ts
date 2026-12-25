import { desktopOffline } from './downloads';
import { app, ipcMain, type BrowserWindow } from 'electron';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isDesktopUpdateRelaunch } from './appimage-relaunch';
import { appImageUpdates } from './appimage-updates';
import { nsisUpdates } from './nsis-updates';
import { sparkleUpdates } from './sparkle-updates';
import { pendingUpdateFile } from './pending-update';
import { DesktopUpdates } from './updates';

export async function startDesktopUpdates(window: () => BrowserWindow | null, appDocument: string) {
  const appImage = process.env.APPIMAGE;
  const arch = process.arch;
  if (!app.isPackaged || (arch !== 'x64' && arch !== 'arm64')) return false;
  const linuxImage = process.platform === 'linux' && appImage && isAbsolute(appImage) ? appImage : null;
  const windows = process.platform === 'win32';
  const mac = process.platform === 'darwin';
  if (!linuxImage && !windows && !mac) return false;

  const target = windows ? 'nsis' : mac ? 'mac' : 'appimage';
  const keyFile = `${target}-update-public.pem`;
  const publicKey = await readFile(join(app.getAppPath(), 'dist', keyFile), 'utf8').catch(error => {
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
  const pendingFile = join(directory, 'pending.json');
  const options = { arch, installedVersion: version, publicKey, cache: join(directory, 'cache') } as const;
  const external = {
    ...options,
    appPath: process.execPath,
    pendingFile,
    profileDirectory: app.getPath('userData'),
  };
  const backend = linuxImage ? appImageUpdates({ ...options, appImage: linuxImage }) : windows ? nsisUpdates({
    ...external,
    helper: join(process.resourcesPath, 'nsis-update-helper.exe'),
  }) : sparkleUpdates({
    ...external,
    helper: join(process.resourcesPath, 'sparkle-update-helper'),
    sparkle: join(process.resourcesPath, 'sparkle.app'),
  });
  const updates = new DesktopUpdates(backend, pendingUpdateFile(pendingFile), version, notify, error => {
    console.error('Could not install the desktop update:', error);
  });

  ipcMain.removeHandler('desktop-update:request');
  ipcMain.handle('desktop-update:request', async (event, action: unknown, enabled?: unknown) => {
    const contents = window()?.webContents;
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame ||
      event.senderFrame.url.split(/[?#]/)[0] !== appDocument) {
      throw new Error('Unauthorized desktop update request');
    }
    if (desktopOffline && ['check', 'download'].includes(String(action))) throw new Error('Offline mode is on');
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
  return isDesktopUpdateRelaunch() ? false : updates.startup(checkAutomatically && !desktopOffline);
}

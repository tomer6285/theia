import { app, ipcMain, type BrowserWindow } from 'electron';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isAppImageRelaunch } from './appimage-relaunch';
import { appImageUpdates } from './appimage-updates';
import { nsisUpdates } from './nsis-updates';
import { pendingUpdateFile } from './pending-update';
import { DesktopUpdates } from './updates';

export async function startDesktopUpdates(window: () => BrowserWindow | null, appDocument: string) {
  const appImage = process.env.APPIMAGE;
  const arch = process.arch;
  if (!app.isPackaged || (arch !== 'x64' && arch !== 'arm64')) return false;
  const linuxImage = process.platform === 'linux' && appImage && isAbsolute(appImage) ? appImage : null;
  const windows = process.platform === 'win32';
  if (!linuxImage && !windows) return false;

  const keyFile = windows ? 'nsis-update-public.pem' : 'appimage-update-public.pem';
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
  const backend = linuxImage ? appImageUpdates({ ...options, appImage: linuxImage }) : nsisUpdates({
    ...options,
    appPath: process.execPath,
    helper: join(process.resourcesPath, 'install-nsis-update.ps1'),
    pendingFile,
    profileDirectory: app.getPath('userData'),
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
  const windowsRelaunch = windows && process.env.THEIA_NSIS_UPDATE_RELAUNCH === '1';
  if (windowsRelaunch) delete process.env.THEIA_NSIS_UPDATE_RELAUNCH;
  return isAppImageRelaunch() || windowsRelaunch ? false : updates.startup(checkAutomatically);
}

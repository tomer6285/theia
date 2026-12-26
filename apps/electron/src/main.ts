import { identifyYouTubeEmbed } from './youtube';
import { installSportsHandlers } from './sports-ipc';
import { installTraktHandlers } from './trakt';
import { pathToFileURL } from 'url';
import { app, BrowserWindow, dialog, ipcMain, session } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { startDesktopProxy } from './proxy';
import { desktopOffline, startDownloads } from './downloads';
import { allowPlayerPermission } from './permissions';
import { signalDesktopUpdateReady, signalDesktopUpdateStarted } from './appimage-relaunch';
import { startDesktopUpdates } from './desktop-update-ipc';

if (app.isPackaged && process.platform === 'darwin') {
  try {
    signalDesktopUpdateStarted();
  } catch (error) {
    console.error('Could not report update launch:', error);
  }
}

// Chromium does not automatically select Secret Service on Hyprland.
if (process.platform === 'linux' && !app.commandLine.hasSwitch('password-store')
  && process.env.XDG_CURRENT_DESKTOP?.toLowerCase().split(':').includes('hyprland')) {
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
}

let mainWindow: BrowserWindow | null = null;
let windowLoaded = Promise.resolve();
let closeDownloads: (() => Promise<void>) | undefined;
let desktopProxy: Awaited<ReturnType<typeof startDesktopProxy>>;

function resolveWebIndexPath(): string {
  const candidates = [
    path.join(process.resourcesPath, 'web/index.html'),
    path.join(app.getAppPath(), '../web/dist/index.html'),
    path.join(__dirname, '../../web/dist/index.html'),
    path.join(__dirname, '../web/dist/index.html'),
    path.join(app.getAppPath(), 'web/dist/index.html'),
    path.join(app.getAppPath(), 'dist/index.html'),
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return candidates[0];
}

function createWindow() {
  const icon = path.join(app.getAppPath(), 'assets', 'icon.png');
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(icon);
  mainWindow = new BrowserWindow({
    icon,
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: '#10121c',
    title: 'Theia',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      sandbox: true,
      additionalArguments: [`--theia-proxy=${desktopProxy.url}`, `--theia-offline=${desktopOffline}`],
    },
  });

  // Auto-hide still reveals the menu on Alt; remove it on Windows and Linux.
  if (process.platform === 'win32' || process.platform === 'linux') {
    mainWindow.setMenu(null);
  }

  // Intercept and rewrite outgoing headers to bypass anti-hotlinking and CORS
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['*://*/*'] },
    (details, callback) => {
      const url = new URL(details.url);
      if (details.webContentsId === mainWindow?.webContents.id) {
        identifyYouTubeEmbed(url, details.resourceType, details.requestHeaders);
      }
      const hostname = url.hostname;
      const matches = (domain: string) => hostname === domain || hostname.endsWith(`.${domain}`);

      if (matches('vixsrc.to')) {
        details.requestHeaders['Referer'] = 'https://vixsrc.to/';
        details.requestHeaders['Origin'] = 'https://vixsrc.to';
      } else if (matches('vidlink.pro')) {
        details.requestHeaders['Referer'] = 'https://vidlink.pro/';
        details.requestHeaders['Origin'] = 'https://vidlink.pro';
      } else if (matches('vidora.su')) {
        details.requestHeaders['Referer'] = 'https://vidora.su/';
        details.requestHeaders['Origin'] = 'https://vidora.su';
      }

      details.requestHeaders['User-Agent'] =
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

      callback({ cancel: false, requestHeaders: details.requestHeaders });
    }
  );

  const indexPath = resolveWebIndexPath();
  const appDocumentPath = new URL(pathToFileURL(indexPath).href).pathname;
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, target) => {
    const destination = new URL(target);
    const isAppDocument = destination.protocol === 'file:' && destination.pathname === appDocumentPath;
    const isDevServer = destination.origin === 'http://localhost:3000' && !app.isPackaged;
    if (!isAppDocument && !isDevServer) {
      event.preventDefault();
    }
  });
  // Embeds share this WebContents. Permit their fullscreen requests too, while
  // retaining the default denial for all other permissions and documents.
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(allowPlayerPermission(permission, contents, mainWindow?.webContents ?? null,
      pathToFileURL(indexPath).href, !app.isPackaged));
  });

  if (app.isPackaged || process.env.NODE_ENV === 'production') {
    windowLoaded = mainWindow.loadFile(indexPath).then(() => {
      if (app.isPackaged) {
        return signalDesktopUpdateReady(app.getVersion());
      }
    }).catch(error => console.error('Could not load the desktop window:', error));
  } else {
    windowLoaded = mainWindow.loadURL('http://localhost:3000').catch(async () => {
      await mainWindow?.loadFile(indexPath);
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  closeDownloads = await startDownloads(() => mainWindow, pathToFileURL(resolveWebIndexPath()).href);
  ipcMain.handle('desktop-update:request', () => null);
  const installed = await startDesktopUpdates(() => mainWindow, pathToFileURL(resolveWebIndexPath()).href)
    .catch(error => {
      console.error('Could not initialize desktop updates:', error);
      return false;
    });
  if (installed) {
    app.quit();
    return;
  }
  desktopProxy = await startDesktopProxy();
  installTraktHandlers(() => mainWindow, () => pathToFileURL(resolveWebIndexPath()).href, () => windowLoaded);
  const sports = installSportsHandlers(() => mainWindow, () => pathToFileURL(resolveWebIndexPath()).href);
  app.on('before-quit', () => sports.close());
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}).catch((error) => {
  dialog.showErrorBox('Theia could not start', `Could not start the desktop app: ${error.message}`);
  app.quit();
});

let shutdownStarted = false, shutdownReady = false;
app.on('before-quit', event => {
  if (closeDownloads && !shutdownReady) {
    event.preventDefault();
    if (shutdownStarted) return;
    shutdownStarted = true;
    void closeDownloads().catch(error => console.error('Could not finish download shutdown:', error)).finally(() => {
      shutdownReady = true;
      desktopProxy?.close();
      app.quit();
    });
  } else desktopProxy?.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

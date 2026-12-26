import { contextBridge, ipcRenderer } from 'electron';

const electronApi = {
  isElectron: true,
  sports: {
    watchPlayer: (id: string, url: string, listener: (event: { type: string; error?: string }) => void) => {
      let closed = false;
      const receive = (_event: Electron.IpcRendererEvent, report: { id: string; type: string; error?: string }) => {
        if (!closed && report.id === id) listener(report);
      };
      ipcRenderer.on('sports:player-status', receive);
      void ipcRenderer.invoke('sports:watch-player', id, url).then(() => {
        if (!closed) listener({ type: 'watching' });
      }).catch(() => { if (!closed) listener({ type: 'watching' }); });
      return () => {
        closed = true;
        ipcRenderer.removeListener('sports:player-status', receive);
        void ipcRenderer.invoke('sports:stop-player', id).catch(() => {});
      };
    },
    readPage: (id: string, url: string, kind?: 'catalog' | 'sources') => ipcRenderer.invoke('sports:read-page', id, url, kind),
    cancel: (id: string) => ipcRenderer.invoke('sports:cancel', id),
  },
  downloads: {
    initialOffline: process.argv.includes('--theia-offline=true'),
    state: () => ipcRenderer.invoke('downloads:request', 'state'),
    setConcurrency: (value: 1 | 8 | 12 | 16) => ipcRenderer.invoke('downloads:request', 'concurrency', value),
    chooseDirectory: () => ipcRenderer.invoke('downloads:request', 'directory'),
    enqueue: (media: unknown, episode: unknown, source: unknown, options?: unknown) => ipcRenderer.invoke('downloads:request', 'enqueue', media, episode, source, options),
    pause: (id: string) => ipcRenderer.invoke('downloads:request', 'pause', id),
    retry: (id: string) => ipcRenderer.invoke('downloads:request', 'retry', id),
    remove: (id: string) => ipcRenderer.invoke('downloads:request', 'remove', id),
    offline: (value: boolean) => ipcRenderer.invoke('downloads:request', 'offline', value),
    playback: (id: string) => ipcRenderer.invoke('downloads:request', 'playback', id),
    subscribe: (listener: () => void) => {
      ipcRenderer.on('downloads:changed', listener);
      return () => { ipcRenderer.removeListener('downloads:changed', listener); };
    },
  },
  updates: {
    status: () => ipcRenderer.invoke('desktop-update:request', 'status'),
    check: () => ipcRenderer.invoke('desktop-update:request', 'check'),
    download: () => ipcRenderer.invoke('desktop-update:request', 'download'),
    install: () => ipcRenderer.invoke('desktop-update:request', 'install'),
    setStartupCheck: (enabled: boolean) => ipcRenderer.invoke('desktop-update:request', 'set-startup-check', enabled),
    subscribe: (listener: () => void) => {
      const notify = () => listener();
      ipcRenderer.on('desktop-update:changed', notify);
      return () => ipcRenderer.removeListener('desktop-update:changed', notify);
    },
  },
  trakt: {
    authorize: (url: string) => ipcRenderer.invoke("trakt:authorize", url),
    cancelAuthorization: () => ipcRenderer.invoke("trakt:cancel-authorization"),
    request: (url: string, method: string, headers: Record<string, string>, body?: string) =>
      ipcRenderer.invoke("trakt:request", url, method, headers, body),
    credentials: {
      getItem: (key: string) => ipcRenderer.invoke("trakt:credentials", "get", key),
      setItem: (key: string, value: string) => ipcRenderer.invoke("trakt:credentials", "set", key, value),
      removeItem: (key: string) => ipcRenderer.invoke("trakt:credentials", "remove", key),
    },
  },
  platform: process.platform,
  proxyUrl: process.argv.find((arg) => arg.startsWith('--theia-proxy='))?.slice('--theia-proxy='.length),
};

contextBridge.exposeInMainWorld('theiaElectron', electronApi);
contextBridge.exposeInMainWorld('dionElectron', electronApi);

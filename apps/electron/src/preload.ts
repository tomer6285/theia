import { contextBridge, ipcRenderer } from 'electron';

const electronApi = {
  isElectron: true,
  downloads: {
    state: () => ipcRenderer.invoke('downloads:request', 'state'),
    chooseDirectory: () => ipcRenderer.invoke('downloads:request', 'directory'),
    enqueue: (media: unknown, episode: unknown, source: unknown) => ipcRenderer.invoke('downloads:request', 'enqueue', media, episode, source),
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

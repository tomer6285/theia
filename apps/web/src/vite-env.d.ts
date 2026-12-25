/// <reference types="vite/client" />

interface Window {
  theiaElectron?: {
    isElectron: boolean;
    downloads?: import('@theia/core').DownloadsApi;
    platform: string;
    proxyUrl?: string;
    sports?: {
      watchPlayer?: (id: string, url: string, listener: (event: { type: string; error?: string }) => void) => () => void;
      readPage: (id: string, url: string, kind?: 'catalog' | 'sources') => Promise<{ ok: true; html: string } | { ok: false; error: string; retryable?: boolean; cancelled?: boolean }>;
      cancel: (id: string) => Promise<void>;
    };
    updates?: import('./components/DesktopUpdates').DesktopUpdateApi;
    trakt?: {
      authorize: (url: string) => Promise<string | undefined>;
      cancelAuthorization?: () => Promise<void>;
      request: (url: string, method: string, headers: Record<string, string>, body?: string) =>
        Promise<{ body: string; status: number; headers: Record<string, string> }>;
      credentials: import('@theia/core').StorageAdapter;
    };
  };
}

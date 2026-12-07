import type { PendingUpdateStore } from './pending-update';

export interface UpdateOffer {
  version: string;
}

export interface DesktopUpdateBackend {
  check(): Promise<UpdateOffer | null>;
  downloadAndVerify(update: UpdateOffer): Promise<void>;
  // Reverify the staged artifact and hand off to the platform installer.
  installPendingUpdate(update: UpdateOffer, trigger: 'startup' | 'user'): Promise<'confirmed' | 'handed-off'>;
}

export type DesktopUpdateStatus =
  | { state: 'idle' | 'checking' | 'installing' | 'current' }
  | { state: 'available' | 'downloading' | 'ready'; update: UpdateOffer }
  | { state: 'failed'; operation: 'check' | 'download' | 'install' };

export class DesktopUpdates {
  #status: DesktopUpdateStatus = { state: 'idle' };

  constructor(
    private readonly backend: DesktopUpdateBackend,
    private readonly pending: PendingUpdateStore,
    private readonly installedVersion: string,
    private readonly onStatus: (status: DesktopUpdateStatus) => void,
    private readonly onInstallError?: (error: unknown) => void,
  ) {}

  get status(): DesktopUpdateStatus {
    return this.#status;
  }

  #setStatus(status: DesktopUpdateStatus): void {
    this.#status = status;
    this.onStatus(status);
  }

  async startup(checkAutomatically: boolean): Promise<boolean> {
    if (this.#status.state !== 'idle') return false;
    const installed = await this.#install('startup');
    if (checkAutomatically && this.#status.state === 'idle') {
      void this.check();
    }
    return installed;
  }

  async check(): Promise<void> {
    const { state } = this.#status;
    if (state === 'checking' || state === 'downloading' || state === 'ready' || state === 'installing') return;
    if (state === 'failed' && this.#status.operation === 'install') return;
    this.#setStatus({ state: 'checking' });
    try {
      const update = await this.backend.check();
      this.#setStatus(update ? { state: 'available', update } : { state: 'current' });
    } catch {
      this.#setStatus({ state: 'failed', operation: 'check' });
    }
  }

  async download(): Promise<void> {
    if (this.#status.state !== 'available') return;
    const { update } = this.#status;
    this.#setStatus({ state: 'downloading', update });
    try {
      await this.backend.downloadAndVerify(update);
      await this.pending.write({ version: update.version, state: 'ready' });
      this.#setStatus({ state: 'ready', update });
    } catch {
      this.#setStatus({ state: 'failed', operation: 'download' });
    }
  }

  async install(): Promise<boolean> {
    const status = this.#status;
    if (status.state !== 'ready' && !(status.state === 'failed' && status.operation === 'install')) {
      return false;
    }
    return this.#install('user');
  }

  async #install(trigger: 'startup' | 'user'): Promise<boolean> {
    this.#setStatus({ state: 'installing' });
    try {
      const update = await this.pending.read();
      if (!update || update.version === this.installedVersion) {
        if (update) await this.pending.clear();
        this.#setStatus({ state: 'idle' });
        return false;
      }
      if (update.state === 'attempted' && trigger === 'startup') {
        this.#setStatus({ state: 'failed', operation: 'install' });
        return false;
      }
      // Persist before handing off. A crash or failed relaunch must not cause a loop.
      await this.pending.write({ version: update.version, state: 'attempted' });
      const result = await this.backend.installPendingUpdate({ version: update.version }, trigger);
      // If cleanup fails, the new version will recognize itself on a normal launch.
      if (result === 'confirmed') await this.pending.clear().catch(() => {});
      return true;
    } catch (error) {
      this.onInstallError?.(error);
      this.#setStatus({ state: 'failed', operation: 'install' });
      return false;
    }
  }
}

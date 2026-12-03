export interface UpdateOffer {
  version: string;
}

export interface DesktopUpdateBackend {
  check(): Promise<UpdateOffer | null>;
  downloadAndVerify(update: UpdateOffer): Promise<void>;
  // Take the pending update out of automatic rotation before trying it.
  // Return true after handing off to the installer, or false if nothing is pending.
  installPendingUpdate(trigger: 'startup' | 'user'): Promise<boolean>;
}

export type DesktopUpdateStatus =
  | { state: 'idle' | 'checking' | 'installing' | 'current' }
  | { state: 'available' | 'downloading' | 'ready'; update: UpdateOffer }
  | { state: 'failed'; operation: 'check' | 'download' | 'install' };

export class DesktopUpdates {
  #status: DesktopUpdateStatus = { state: 'idle' };

  constructor(
    private readonly backend: DesktopUpdateBackend,
    private readonly onStatus: (status: DesktopUpdateStatus) => void,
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
      const installed = await this.backend.installPendingUpdate(trigger);
      if (!installed) this.#setStatus({ state: 'idle' });
      return installed;
    } catch {
      this.#setStatus({ state: 'failed', operation: 'install' });
      return false;
    }
  }
}

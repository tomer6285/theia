import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

export interface PendingUpdate {
  version: string;
  state: 'ready' | 'attempted';
}

export interface PendingUpdateStore {
  read(): Promise<PendingUpdate | null>;
  write(update: PendingUpdate): Promise<void>;
  clear(): Promise<void>;
}

export function pendingUpdateFile(file: string): PendingUpdateStore {
  return {
    async read() {
      let value: unknown;
      try {
        value = JSON.parse(await readFile(file, 'utf8'));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      if (
        !value || typeof value !== 'object' ||
        !('version' in value) || typeof value.version !== 'string' || !value.version ||
        !('state' in value) || (value.state !== 'ready' && value.state !== 'attempted')
      ) {
        throw new Error('Invalid pending desktop update record');
      }
      return { version: value.version, state: value.state };
    },
    async write(update) {
      const temporaryFile = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporaryFile, JSON.stringify(update), { flag: 'wx', mode: 0o600 });
        await rename(temporaryFile, file);
      } finally {
        await rm(temporaryFile, { force: true });
      }
    },
    async clear() {
      await rm(file, { force: true });
    },
  };
}

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function downloadResourceName(url: string, extension: string) {
  if (!/^[a-z0-9]+$/.test(extension)) throw new Error('Invalid download file type');
  return createHash('sha256').update(url).digest('hex') + '.' + extension;
}

/** Only atomically completed files with recorded sizes are reusable. */
export class DownloadCheckpoint {
  private files: Record<string, number> = {};
  private writes = Promise.resolve();

  private constructor(private folder: string, private fingerprint: string) {}

  static async open(folder: string, fingerprint: string) {
    const checkpoint = new DownloadCheckpoint(folder, fingerprint);
    try {
      const stored = JSON.parse(await fs.readFile(path.join(folder, '.resume.json'), 'utf8'));
      if (stored && stored.fingerprint === fingerprint && stored.files && typeof stored.files === 'object') {
        for (const [name, bytes] of Object.entries(stored.files)) {
          if (/^[a-f0-9]{64}\.[a-z0-9]+$/.test(name) && typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0) {
            checkpoint.files[name] = bytes;
          }
        }
      }
    } catch (error: any) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
    await checkpoint.flush();
    return checkpoint;
  }

  async size(name: string): Promise<number | undefined> {
    const expected = this.files[name];
    if (expected === undefined) return;
    try {
      const stat = await fs.lstat(path.join(this.folder, name));
      if (stat.isFile() && stat.size === expected) return expected;
    } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    delete this.files[name];
  }

  async record(name: string, bytes: number) {
    this.files[name] = bytes;
    await this.flush();
  }

  private flush() {
    const json = JSON.stringify({ fingerprint: this.fingerprint, files: this.files });
    this.writes = this.writes.then(async () => {
      const file = path.join(this.folder, '.resume.json');
      await fs.writeFile(file + '.tmp', json, { mode: 0o600 });
      await fs.rename(file + '.tmp', file);
    });
    return this.writes;
  }
}

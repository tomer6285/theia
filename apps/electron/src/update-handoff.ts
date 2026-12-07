import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function handOffUpdate(
  cache: string,
  helperPath: string,
  tool: string,
  prepare: (directory: string, handoff: string) => Promise<object>,
): Promise<'handed-off'> {
  const directory = await mkdtemp(join(cache, `${tool}-handoff-`));
  const handoff = join(directory, 'ready');
  let handedOff = false;
  try {
    const helper = join(directory, basename(helperPath));
    await copyFile(helperPath, helper);
    const request = join(directory, 'install.json');
    const options = await prepare(directory, handoff);
    await writeFile(request, JSON.stringify(options), { flag: 'wx', mode: 0o600 });
    const log = await open(join(cache, `${tool}-helper.log`), 'w', 0o600);
    const child = (() => {
      try {
        return spawn(helper, [request], {
          detached: true,
          stdio: ['ignore', log.fd, log.fd],
          windowsHide: true,
        });
      } finally {
        void log.close().catch(() => {});
      }
    })();
    const stopped = new Promise<Error>(resolve => {
      child.once('error', resolve);
      child.once('exit', (code, signal) =>
        resolve(new Error(`Desktop installer helper exited before handoff (${code ?? signal})`)));
    });
    const deadline = performance.now() + 30_000;
    while (performance.now() < deadline) {
      const ready = await stat(handoff).then(() => true, (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false;
        throw error;
      });
      if (ready) {
        handedOff = true;
        child.unref();
        return 'handed-off';
      }
      const error = await Promise.race([stopped, delay(100)]);
      if (error) throw error;
    }
    child.kill();
    throw new Error('Desktop installer helper timed out');
  } finally {
    if (!handedOff) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

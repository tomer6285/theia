import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const readyDirectoryVariable = 'THEIA_UPDATE_READY_DIRECTORY';
const macReadyArgument = '--theia-update-ready-dir=';
const macReadyDirectory = process.platform === 'darwin'
  ? process.argv.find(argument => argument.startsWith(macReadyArgument))?.slice(macReadyArgument.length)
  : undefined;
let readyDirectory = macReadyDirectory && isAbsolute(macReadyDirectory) &&
  basename(macReadyDirectory).startsWith('sparkle-ready-') ? macReadyDirectory : process.env[readyDirectoryVariable];

export function isDesktopUpdateRelaunch(): boolean {
  return Boolean(readyDirectory);
}

export function signalDesktopUpdateStarted(): void {
  if (readyDirectory) writeFileSync(join(readyDirectory, 'started'), String(process.pid), { flag: 'wx', mode: 0o600 });
}

export async function signalDesktopUpdateReady(version: string): Promise<void> {
  const directory = readyDirectory;
  if (!directory) return;
  readyDirectory = undefined;
  delete process.env[readyDirectoryVariable];
  const ready = join(directory, 'ready');
  await writeFile(`${ready}.tmp`, version, { flag: 'wx', mode: 0o600 });
  await rename(`${ready}.tmp`, ready);
}

export async function relaunchAppImage(
  appImage: string,
  expectedVersion: string,
  args: string[] = [],
  timeoutMs = 30_000,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'theia-appimage-ready-'));
  const env: NodeJS.ProcessEnv = { ...process.env, [readyDirectoryVariable]: directory };
  for (const key of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD', 'APPIMAGE_EXIT_AFTER_INSTALL']) {
    delete env[key];
  }

  let child: ReturnType<typeof spawn> | undefined;
  try {
    child = spawn(appImage, args, { detached: true, stdio: 'ignore', env });
    const stopped = new Promise<Error>(resolve => {
      child!.once('error', resolve);
      child!.once('exit', () => resolve(new Error('Updated AppImage exited before it was ready')));
    });
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      let readyVersion: string;
      try {
        readyVersion = await readFile(join(directory, 'ready'), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        const stoppedError = await Promise.race([stopped, delay(100)]);
        if (stoppedError) throw stoppedError;
        continue;
      }
      if (readyVersion !== expectedVersion) throw new Error('The relaunched AppImage reported the wrong version');
      const stoppedError = await Promise.race([stopped, delay(250)]);
      if (stoppedError) throw stoppedError;
      child.unref();
      return;
    }
    throw new Error('Updated AppImage did not open before the relaunch timeout');
  } catch (error) {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch (killError) {
        if ((killError as NodeJS.ErrnoException).code !== 'ESRCH') throw killError;
      }
    }
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

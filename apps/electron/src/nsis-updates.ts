import { spawn } from 'node:child_process';
import { mkdtemp, open, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { signedUpdate, type SignedUpdateOptions } from './signed-update';

interface NsisUpdateOptions extends SignedUpdateOptions {
  appPath: string;
  helper: string;
  pendingFile: string;
  profileDirectory: string;
}

export function nsisUpdates(options: NsisUpdateOptions) {
  return signedUpdate(options, 'nsis', async (installer, manifest) => {
    const directory = await mkdtemp(join(options.cache, 'nsis-handoff-'));
    const handoff = join(directory, 'ready');
    try {
      const helper = await readFile(options.helper, 'utf8');
      const command = [
        "$ErrorActionPreference = 'Stop'",
        '$options = @{}',
        '(ConvertFrom-Json $env:THEIA_NSIS_OPTIONS).PSObject.Properties | ForEach-Object { $options[$_.Name] = $_.Value }',
        'Remove-Item Env:THEIA_NSIS_OPTIONS',
        `& {\n${helper}\n} @options`,
      ].join('\n');
      const powerShell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const log = await open(join(options.cache, 'nsis-helper.log'), 'w', 0o600);
      const child = (() => {
        try {
          return spawn(powerShell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], {
            detached: true,
            stdio: ['ignore', log.fd, log.fd],
            windowsHide: true,
            env: {
              ...process.env,
              THEIA_NSIS_OPTIONS: JSON.stringify({
                Installer: installer,
                InstallerSha256: manifest.sha256,
                AppPath: options.appPath,
                BundleSha256: manifest.bundleSha256,
                AppProcessId: process.pid,
                ProfileDir: options.profileDirectory,
                HandoffFile: handoff,
                PendingFile: options.pendingFile,
              }),
            },
          });
        } finally {
          void log.close().catch(() => {});
        }
      })();
      const stopped = new Promise<Error>(resolve => {
        child.once('error', resolve);
        child.once('exit', () => resolve(new Error('Windows installer helper exited before handoff')));
      });
      const deadline = performance.now() + 30_000;
      while (performance.now() < deadline) {
        const ready = await stat(handoff).then(() => true, (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return false;
          throw error;
        });
        if (ready) {
          child.unref();
          return 'handed-off';
        }
        const error = await Promise.race([stopped, delay(100)]);
        if (error) throw error;
      }
      child.kill();
      throw new Error('Windows installer helper timed out');
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  });
}

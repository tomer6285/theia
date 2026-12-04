import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { signedUpdate, type SignedUpdateOptions } from './signed-update';
import { handOffUpdate } from './update-handoff';

interface SparkleUpdateOptions extends SignedUpdateOptions {
  appPath: string;
  helper: string;
  sparkle: string;
  pendingFile: string;
  profileDirectory: string;
}

const ditto = promisify(execFile);

export function sparkleUpdates(options: SparkleUpdateOptions) {
  return signedUpdate(options, 'mac', (archive, manifest) =>
    handOffUpdate(options.cache, options.helper, 'sparkle', async (directory, handoff) => {
      const sparkle = join(directory, 'sparkle.app');
      await ditto('/usr/bin/ditto', [options.sparkle, sparkle], { timeout: 25_000 });
      return {
        Archive: archive,
        ArchiveSHA256: manifest.sha256,
        ArchiveSize: manifest.size,
        SparkleSignature: manifest.sparkleSignature,
        Sparkle: join(sparkle, 'Contents/MacOS/sparkle'),
        AppBundle: dirname(dirname(dirname(options.appPath))),
        AppArgs: process.argv.slice(1).filter(argument => !argument.startsWith('--theia-update-ready-dir=')),
        AppProcessID: process.pid,
        ProfileDir: options.profileDirectory,
        HandoffFile: handoff,
        PendingFile: options.pendingFile,
        Version: manifest.version,
      };
    }));
}

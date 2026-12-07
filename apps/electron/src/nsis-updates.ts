import { signedUpdate, type SignedUpdateOptions } from './signed-update';
import { handOffUpdate } from './update-handoff';

interface NsisUpdateOptions extends SignedUpdateOptions {
  appPath: string;
  helper: string;
  pendingFile: string;
  profileDirectory: string;
}

export function nsisUpdates(options: NsisUpdateOptions) {
  return signedUpdate(options, 'nsis', (installer, manifest) =>
    handOffUpdate(options.cache, options.helper, 'nsis', async (_directory, handoff) => ({
      Installer: installer,
      InstallerSha256: manifest.sha256,
      AppPath: options.appPath,
      BundleSha256: manifest.bundleSha256,
      AppProcessID: process.pid,
      ProfileDir: options.profileDirectory,
      HandoffFile: handoff,
      PendingFile: options.pendingFile,
      Version: manifest.version,
    })));
}

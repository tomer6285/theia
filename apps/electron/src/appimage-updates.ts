import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { relaunchAppImage } from './appimage-relaunch';
import type { DesktopUpdateBackend, UpdateOffer } from './updates';

const releaseBase = 'https://github.com/tomer6285/theia/releases';
const stableVersion = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const maxImageSize = 1024 * 1024 * 1024;

interface Manifest {
  version: string;
  arch: 'x64' | 'arm64';
  size: number;
  sha256: string;
}

interface AppImageUpdateOptions {
  arch: Manifest['arch'];
  installedVersion: string;
  appImage: string;
  cache: string;
  publicKey: string;
  relaunch?: (appImage: string, version: string) => Promise<void>;
  fetch?: typeof fetch;
}

function isNewer(version: string, installed: string): boolean {
  const components = version.split('.').map(Number);
  const current = installed.split('.').map(Number);
  const difference = components.findIndex((value, index) => value !== current[index]);
  return difference !== -1 && components[difference] > current[difference];
}

async function* responseChunks(result: Response) {
  const reader = result.body!.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      yield Buffer.from(value);
    }
  } finally {
    await reader.cancel();
  }
}

export function appImageUpdates(options: AppImageUpdateOptions): DesktopUpdateBackend {
  const request = options.fetch ?? fetch;
  const publicKey = createPublicKey(options.publicKey);
  if (publicKey.asymmetricKeyType !== 'ed25519' || !stableVersion.test(options.installedVersion)) {
    throw new Error('Invalid AppImage update configuration');
  }

  const archivePath = join(options.cache, 'update.AppImage');
  const manifestPath = join(options.cache, 'update.json');
  let offered: { manifest: Manifest; envelope: string } | undefined;

  function readManifest(envelope: string): Manifest {
    const { payload, signature } = JSON.parse(envelope);
    if (typeof payload !== 'string' || typeof signature !== 'string') {
      throw new Error('Invalid AppImage update manifest');
    }
    const message = Buffer.from(payload, 'base64');
    if (!verify(null, message, publicKey, Buffer.from(signature, 'base64'))) {
      throw new Error('Invalid AppImage update signature');
    }
    const manifest = JSON.parse(message.toString('utf8'));
    if (manifest?.format !== 'theia-appimage-v1' || manifest.arch !== options.arch ||
      typeof manifest.version !== 'string' || !stableVersion.test(manifest.version) ||
      typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.sha256) ||
      !Number.isSafeInteger(manifest.size) || manifest.size <= 0 || manifest.size > maxImageSize) {
      throw new Error('Invalid AppImage update contents');
    }
    return manifest;
  }

  async function response(url: string, timeout: number): Promise<Response> {
    const result = await request(url, { signal: AbortSignal.timeout(timeout) });
    if (!result.ok || !result.body) throw new Error(`AppImage update request failed (${result.status})`);
    return result;
  }

  async function checkedCopy(source: Readable, destination: string, manifest: Manifest): Promise<void> {
    let bytes = 0;
    const hash = createHash('sha256');
    const check = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > manifest.size) {
          callback(new Error('AppImage update exceeds its signed size'));
          return;
        }
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(source, check, createWriteStream(destination, { flags: 'wx', mode: 0o700 }));
    if (bytes !== manifest.size || hash.digest('hex') !== manifest.sha256) {
      throw new Error('AppImage update does not match its signed manifest');
    }
  }

  return {
    async check() {
      offered = undefined;
      const result = await response(`${releaseBase}/latest/download/theia-appimage-${options.arch}.json`, 15_000);
      let envelope = '';
      for await (const chunk of responseChunks(result)) {
        envelope += chunk.toString('utf8');
        if (envelope.length > 16_384) throw new Error('AppImage update manifest is too large');
      }
      const manifest = readManifest(envelope);
      if (!isNewer(manifest.version, options.installedVersion)) return null;
      offered = { manifest, envelope };
      return { version: manifest.version };
    },
    async downloadAndVerify(update: UpdateOffer) {
      if (offered?.manifest.version !== update.version) throw new Error('AppImage offer changed');
      const { manifest, envelope } = offered;
      await mkdir(options.cache, { recursive: true, mode: 0o700 });
      const artifactArch = manifest.arch === 'x64' ? 'x86_64' : manifest.arch;
      const url = `${releaseBase}/download/v${manifest.version}/Theia-${manifest.version}-${artifactArch}.AppImage`;
      const result = await response(url, 20 * 60_000);
      const temporary = `${archivePath}.${randomUUID()}.tmp`;
      const temporaryManifest = `${manifestPath}.${randomUUID()}.tmp`;
      try {
        await checkedCopy(Readable.from(responseChunks(result)), temporary, manifest);
        await writeFile(temporaryManifest, envelope, { flag: 'wx', mode: 0o600 });
        await rename(temporary, archivePath);
        await rename(temporaryManifest, manifestPath);
      } finally {
        await rm(temporary, { force: true });
        await rm(temporaryManifest, { force: true });
      }
    },
    async installPendingUpdate(update) {
      const manifest = readManifest(await readFile(manifestPath, 'utf8'));
      if (manifest.version !== update.version || !isNewer(manifest.version, options.installedVersion)) {
        throw new Error('AppImage update version mismatch');
      }
      const current = await lstat(options.appImage);
      if (!current.isFile()) throw new Error('The current AppImage is not a regular file');
      const temporary = `${options.appImage}.${randomUUID()}.tmp`;
      const backup = `${options.appImage}.${randomUUID()}.bak`;
      try {
        await checkedCopy(createReadStream(archivePath), temporary, manifest);
        await link(options.appImage, backup);
        try {
          await rename(temporary, options.appImage);
          await (options.relaunch ?? relaunchAppImage)(options.appImage, manifest.version);
        } catch (error) {
          await rename(backup, options.appImage);
          throw error;
        }
        await Promise.allSettled([backup, archivePath, manifestPath].map(file => rm(file, { force: true })));
      } finally {
        await rm(temporary, { force: true });
      }
    },
  };
}

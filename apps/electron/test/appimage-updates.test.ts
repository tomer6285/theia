import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { appImageUpdates } from '../src/appimage-updates';
import { pendingUpdateFile } from '../src/pending-update';
import { DesktopUpdates } from '../src/updates';

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'theia-appimage-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const appImage = join(root, 'Theia.AppImage');
  const cache = join(root, 'cache');
  await writeFile(appImage, 'old image', { mode: 0o700 });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const image = 'new image';
  const payload = Buffer.from(JSON.stringify({
    format: 'theia-appimage-v1', arch: 'x64', version: '1.0.1',
    size: Buffer.byteLength(image), sha256: createHash('sha256').update(image).digest('hex'),
  }));
  const signature = sign(null, payload, privateKey);
  const manifest = () => JSON.stringify({
    payload: payload.toString('base64'), signature: signature.toString('base64'),
  });
  const request = vi.fn<typeof fetch>(async url => new Response(String(url).endsWith('.json') ? manifest() : image));
  const relaunch = vi.fn<(path: string, version: string) => Promise<void>>().mockResolvedValue(undefined);
  const launch = () => new DesktopUpdates(appImageUpdates({
    arch: 'x64', installedVersion: '1.0.0', appImage, cache,
    publicKey: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    fetch: request, relaunch,
  }), pendingUpdateFile(join(root, 'pending.json')), '1.0.0', vi.fn());
  return { appImage, cache, image, signature, request, relaunch, launch };
}

describe('AppImage updates', () => {
  it('stages an approved download and replaces the image on the next launch', async () => {
    const { appImage, image, request, relaunch, launch } = await setup();
    const updates = launch();
    await updates.check();
    expect(request).toHaveBeenCalledTimes(1);
    await updates.download();
    expect(request).toHaveBeenLastCalledWith(
      'https://github.com/tomer6285/theia/releases/download/v1.0.1/Theia-1.0.1-x86_64.AppImage',
      expect.anything(),
    );
    expect(await readFile(appImage, 'utf8')).toBe('old image');
    expect(relaunch).not.toHaveBeenCalled();

    await expect(launch().startup(false)).resolves.toBe(true);
    expect(await readFile(appImage, 'utf8')).toBe(image);
    expect(relaunch).toHaveBeenCalledExactlyOnceWith(appImage, '1.0.1');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('rejects a tampered manifest before downloading an image', async () => {
    const { signature, request, launch } = await setup();
    signature[0] ^= 1;
    const updates = launch();
    await updates.check();
    await updates.download();
    expect(updates.status).toEqual({ state: 'failed', operation: 'check' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rechecks the staged image and leaves the previous version if it was modified', async () => {
    const { appImage, cache, relaunch, launch } = await setup();
    const updates = launch();
    await updates.check();
    await updates.download();
    await writeFile(join(cache, 'update.AppImage'), 'bad image');
    const restarted = launch();
    await expect(restarted.startup(false)).resolves.toBe(false);
    expect(restarted.status).toEqual({ state: 'failed', operation: 'install' });
    expect(await readFile(appImage, 'utf8')).toBe('old image');
    expect(relaunch).not.toHaveBeenCalled();
  });

  it('restores the original image if launching the replacement fails', async () => {
    const { appImage, relaunch, launch } = await setup();
    const updates = launch();
    await updates.check();
    await updates.download();
    relaunch.mockRejectedValueOnce(new Error('Could not launch'));
    const restarted = launch();
    await expect(restarted.startup(false)).resolves.toBe(false);
    expect(await readFile(appImage, 'utf8')).toBe('old image');
    expect(restarted.status).toEqual({ state: 'failed', operation: 'install' });
    await expect(restarted.install()).resolves.toBe(true);
  });
});

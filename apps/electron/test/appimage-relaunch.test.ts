import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { relaunchAppImage } from '../src/appimage-relaunch';

async function fixture(script: string) {
  const dir = await mkdtemp(join(tmpdir(), 'theia-relaunch-test-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const image = join(dir, 'Theia.AppImage');
  await writeFile(image, `#!/bin/sh\n${script}\n`, { mode: 0o700 });
  return image;
}

describe.skipIf(process.platform !== 'linux')('AppImage relaunch', () => {
  it('waits for the expected version to report readiness', async () => {
    const image = await fixture('printf %s 1.2.3 > "$THEIA_APPIMAGE_READY_DIRECTORY/ready"; sleep 1');
    await expect(relaunchAppImage(image, '1.2.3')).resolves.toBeUndefined();
  });

  it('reports an early crash before accepting the replacement', async () => {
    const image = await fixture('exit 1');
    await expect(relaunchAppImage(image, '1.2.3')).rejects.toThrow('exited before it was ready');
  });

  it('rejects an app that launches the wrong version', async () => {
    const image = await fixture('printf %s 1.2.2 > "$THEIA_APPIMAGE_READY_DIRECTORY/ready"; sleep 1');
    await expect(relaunchAppImage(image, '1.2.3')).rejects.toThrow('wrong version');
  });
});

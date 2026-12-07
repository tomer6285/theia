const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const version = require('../apps/electron/package.json').version;
const script = path.join(__dirname, 'desktop-release.cjs');

function fixture(t) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'theia-release-test-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const input = path.join(scratch, 'input');
  const output = path.join(scratch, 'output');
  fs.mkdirSync(input);
  for (const arch of ['x64', 'arm64']) {
    const name = 'Theia-' + version + '-' + arch;
    const appImage = 'Theia-' + version + '-' + (arch === 'x64' ? 'x86_64' : arch) + '.AppImage';
    for (const asset of [appImage, name + '.exe', name + '.zip', name + '.dmg']) {
      fs.writeFileSync(path.join(input, asset), 'test-only ' + asset);
    }
    fs.writeFileSync(path.join(input, name + '.exe.bundle-sha256'), '0'.repeat(64));
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const env = {
    ...process.env,
    THEIA_UPDATE_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
    THEIA_UPDATE_SIGNING_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
  function run(command, ...args) {
    execFileSync(process.execPath, [script, command, 'v' + version, ...args], { env, stdio: 'pipe' });
  }
  return { input, output, run, env };
}

test('signs and validates the complete set of GitHub release assets', t => {
  const { input, output, run, env } = fixture(t);
  run('sign', input, output);
  delete env.THEIA_UPDATE_SIGNING_KEY;
  run('verify', output);
  const assets = fs.readdirSync(output);
  assert.equal(assets.length, 16);
  const appcast = fs.readFileSync(path.join(output, 'appcast-arm64.xml'), 'utf8');
  assert.ok(appcast.includes('/releases/download/v' + version + '/Theia-' + version + '-arm64.zip'));
  fs.appendFileSync(path.join(output, 'Theia-' + version + '-arm64.zip'), 'modified');
  assert.throws(() => run('verify', output), /theia-mac-arm64.json: size/);
});

test('rejects release assembly if an architecture is missing', t => {
  const { input, output, run } = fixture(t);
  fs.rmSync(path.join(input, 'Theia-' + version + '-arm64.AppImage'));
  assert.throws(() => run('sign', input, output), /ENOENT/);
});

test('rejects a private key that does not match the key embedded in the app', t => {
  const { input, output, run, env } = fixture(t);
  const { privateKey } = generateKeyPairSync('ed25519');
  env.THEIA_UPDATE_SIGNING_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.throws(() => run('sign', input, output), /does not match the public key/);
});

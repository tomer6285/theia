const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawn } = require('node:child_process');
const { generateKeyPairSync, createHash, sign } = require('node:crypto');
const assert = require('node:assert/strict');
const arch = process.arch;
assert.ok(process.platform === 'linux' && ['x64', 'arm64'].includes(arch), 'Linux x64 or ARM64 is required');
const artifactArch = arch === 'x64' ? 'x86_64' : arch;
// Two build trees plus extracted AppImages may exceed a system RAM-backed /tmp.
const scratch = process.env.RUNNER_TEMP || path.resolve('apps/electron/release');
fs.mkdirSync(scratch, { recursive: true });
const root = fs.mkdtempSync(path.join(scratch, 'theia-update-smoke-'));
const dist = path.resolve('apps/electron/dist');
const compiled = path.join(dist, 'apps/electron/src');
const keyFile = path.join(dist, 'appimage-update-public.pem');
const originals = new Map();
let createdKey = false;

// Only native test packages include this instrumentation. Restore the build afterward.
function change(name, edit) {
  const file = path.join(compiled, name);
  const source = fs.readFileSync(file, 'utf8');
  const changed = edit(source);
  assert.notEqual(changed, source);
  originals.set(file, source);
  fs.writeFileSync(file, changed);
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
function packageImage(version) {
  const output = path.join(root, version);
  execFileSync('pnpm', ['--dir', 'apps/electron', 'exec', 'electron-builder', '--linux', 'AppImage',
    '--' + arch, '--publish', 'never', '-c.directories.output=' + output, '-c.extraMetadata.version=' + version],
    { stdio: 'inherit' });
  return path.join(output, 'Theia-' + version + '-' + artifactArch + '.AppImage');
}
async function runImage(image, phase, feed) {
  const log = fs.openSync(path.join(root, phase + '.log'), 'w');
  try {
    const child = spawn(image, ['--no-sandbox'], {
      env: { ...process.env, TMPDIR: root, APPIMAGE_EXTRACT_AND_RUN: '1', THEIA_FIXTURE_PHASE: phase,
        THEIA_FIXTURE_FEED: feed, THEIA_FIXTURE_ROOT: root, XDG_CONFIG_HOME: path.join(root, 'profile') },
      stdio: ['ignore', log, log],
      signal: AbortSignal.timeout(90_000),
    });
    await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', code => code === 0 ? resolve() : reject(new Error(phase + ' exited with ' + code)));
    });
  } finally { fs.closeSync(log); }
}
(async () => {
  try {
    fs.writeFileSync(keyFile, publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' });
    createdKey = true;
    change('appimage-updates.js', source => source.replace(/const releaseBase = .*?;/, 'const releaseBase = process.env.THEIA_FIXTURE_FEED;'));
    change('appimage-relaunch.js', source => source.replace('args = []', "args = ['--no-sandbox']"));
    change('main.js', source => source.replace('mainWindow.loadFile(indexPath).then(() => {',
      `mainWindow.loadFile(indexPath).then(async () => {
        const version = electron_1.app.getVersion();
        const phase = process.env.THEIA_FIXTURE_PHASE;
        if (phase === 'download' && version === '0.1.0') {
          let clicked = false;
          for (let attempt = 0; attempt < 150; attempt++) {
            const result = await mainWindow.webContents.executeJavaScript(
              "(function() { const banner = document.querySelector('aside[aria-label=\\\"Theia update\\\"]'); const button = banner && Array.from(banner.querySelectorAll('button')).find(el => el.textContent.includes('Download and install on next launch')); if (button) { button.click(); return 'clicked'; } return banner?.textContent.includes('Restart to update') ? 'ready' : ''; })()");
            if (result === 'clicked') clicked = true;
            if (result === 'ready' && clicked) {
              fs.writeFileSync(path.join(process.env.THEIA_FIXTURE_ROOT, 'downloaded'), version);
              electron_1.app.quit();
              return;
            }
            await new Promise(resolve => setTimeout(resolve, 200));
          }
          electron_1.app.exit(2);
          return;
        }
        if (phase === 'install') {
          fs.appendFileSync(path.join(process.env.THEIA_FIXTURE_ROOT, 'opened'), version + '\\n');
          setTimeout(() => electron_1.app.quit(), 2000);
        }`));
    const image = packageImage('0.1.0');
    const replacement = packageImage('0.1.1');
    const asset = fs.readFileSync(replacement);
    const digest = createHash('sha256').update(asset).digest('hex');
    const payload = Buffer.from(JSON.stringify({
      format: 'theia-appimage-v1', arch, version: '0.1.1', size: asset.length, sha256: digest,
    }));
    const manifest = JSON.stringify({ payload: payload.toString('base64'),
      signature: sign(null, payload, privateKey).toString('base64') });
    const server = http.createServer((req, res) => {
      if (req.url === '/latest/download/theia-appimage-' + arch + '.json') res.end(manifest);
      else if (req.url === '/download/v0.1.1/Theia-0.1.1-' + artifactArch + '.AppImage') res.end(asset);
      else { res.statusCode = 404; res.end(); }
    }).listen(0, '127.0.0.1');
    try {
      await new Promise(resolve => server.once('listening', resolve));
      const feed = 'http://127.0.0.1:' + server.address().port;
      await runImage(image, 'download', feed);
      assert.equal(fs.readFileSync(path.join(root, 'downloaded'), 'utf8'), '0.1.0');
      // Close the feed before launching again. The staged update must install offline.
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await runImage(image, 'install', feed);
      assert.equal(fs.readFileSync(path.join(root, 'opened'), 'utf8'), '0.1.1\n');
      assert.equal(createHash('sha256').update(fs.readFileSync(image)).digest('hex'), digest);
      console.log('PASS: packaged Theia banner accepted the update, then next launch opened only 0.1.1');
    } finally { if (server.listening) server.close(); }
  } finally {
    for (const [file, source] of originals) fs.writeFileSync(file, source);
    if (createdKey) fs.rmSync(keyFile, { force: true });
  }
})().catch(error => {
  console.error(error);
  for (const phase of ['download', 'install']) {
    const log = path.join(root, phase + '.log');
    if (fs.existsSync(log)) {
      const lines = fs.readFileSync(log, 'utf8').split('\n');
      const diagnostics = lines.filter(line => !/^\/[\w/.-]*\/appimage_extracted_[\w/@.-]+$/.test(line));
      console.error(`--- ${phase} app log ---\n${diagnostics.slice(-35).join('\n')}`);
    }
  }
  process.exitCode = 1;
}).finally(() => fs.rmSync(root, { recursive: true, force: true }));

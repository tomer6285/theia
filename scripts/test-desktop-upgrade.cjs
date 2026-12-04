const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawn } = require('node:child_process');
const { generateKeyPairSync, createHash, sign } = require('node:crypto');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const arch = process.arch;
const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const linux = process.platform === 'linux';
assert.ok((windows || mac || linux) && ['x64', 'arm64'].includes(arch), 'A desktop x64 or ARM64 runner is required');
const target = windows ? 'nsis' : mac ? 'mac' : 'appimage';
const artifactArch = linux && arch === 'x64' ? 'x86_64' : arch;
const extension = windows ? '.exe' : mac ? '.zip' : '.AppImage';
const appPath = version => 'Theia-' + version + '-' + artifactArch + extension;
// Two build trees plus extracted AppImages may exceed a system RAM-backed /tmp.
const scratch = process.env.RUNNER_TEMP || path.resolve('apps/electron/release');
fs.mkdirSync(scratch, { recursive: true });
const root = fs.mkdtempSync(path.join(scratch, 'theia-update-smoke-'));
const project = path.resolve('apps/electron');
const dist = path.join(project, 'dist');
const compiled = path.join(dist, 'apps/electron/src');
const keyFile = path.join(dist, target + '-update-public.pem');
const installDir = path.join(root, 'installed');
const profile = path.join(root, 'profile');
const digest = data => createHash('sha256').update(data).digest('hex');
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
function packageApp(version) {
  const output = path.join(root, version);
  const platformArgs = windows
    ? ['--win', 'nsis', '-c.appId=com.theia.update-smoke', '-c.win.signAndEditExecutable=false', '-c.nsis.runAfterFinish=false']
    : mac ? ['--mac', 'dir', '-c.appId=com.theia.update-smoke'] : ['--linux', 'AppImage'];
  const builder = require.resolve('electron-builder/cli.js', { paths: [project] });
  execFileSync(process.execPath, [builder, ...platformArgs, '--' + arch, '--publish', 'never',
    '-c.directories.output=' + output, '-c.extraMetadata.version=' + version], {
    cwd: project, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  });
  if (mac) {
    const packaged = fs.readdirSync(output).find(name => name === 'mac' || name.startsWith('mac-'));
    const app = path.join(output, packaged, 'Theia.app');
    const plist = path.join(app, 'Contents/Info.plist');
    const rawKey = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
    execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleVersion ' + version, plist]);
    execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Add :SUPublicEDKey string ' + rawKey, plist]);
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
    const artifact = path.join(output, appPath(version));
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, artifact]);
    return { artifact, app, bundle: path.join(app, 'Contents/Resources/app.asar') };
  }
  const unpacked = fs.readdirSync(output).find(name => name.endsWith('-unpacked'));
  return { artifact: path.join(output, appPath(version)), bundle: path.join(output, unpacked, 'resources/app.asar') };
}
async function runApp(image, phase, feed) {
  const log = fs.openSync(path.join(root, phase + '.log'), 'w');
  try {
    const args = linux ? ['--no-sandbox'] : ['--user-data-dir=' + profile];
    if (mac) args.push('--theia-fixture-phase=' + phase, '--theia-fixture-root=' + root);
    const child = spawn(image, args, {
      env: { ...process.env, TMPDIR: root, APPIMAGE_EXTRACT_AND_RUN: '1', THEIA_FIXTURE_PHASE: phase,
        THEIA_FIXTURE_FEED: feed, THEIA_FIXTURE_ROOT: root, XDG_CONFIG_HOME: profile },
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
    change('signed-update.js', source => source.replace(/const releaseBase = .*?;/, 'const releaseBase = process.env.THEIA_FIXTURE_FEED;'));
    if (linux) change('appimage-relaunch.js', source => source.replace('args = []', "args = ['--no-sandbox']"));
    change('main.js', source => source.replace('windowLoaded = mainWindow.loadFile(indexPath).then(() => {',
      `windowLoaded = mainWindow.loadFile(indexPath).then(async () => {
        const version = electron_1.app.getVersion();
        const fixtureArg = name => process.argv.find(arg => arg.startsWith('--theia-fixture-' + name + '='))?.split('=').slice(1).join('=');
        const phase = fixtureArg('phase') || process.env.THEIA_FIXTURE_PHASE;
        const fixtureRoot = fixtureArg('root') || process.env.THEIA_FIXTURE_ROOT;
        if (phase === 'download' && version === '0.1.0') {
          let clicked = false;
          for (let attempt = 0; attempt < 150; attempt++) {
            const result = await mainWindow.webContents.executeJavaScript(
              "(function() { const banner = document.querySelector('aside[aria-label=\\\"Theia update\\\"]'); const button = banner && Array.from(banner.querySelectorAll('button')).find(el => el.textContent.includes('Download and install on next launch')); if (button) { button.click(); return 'clicked'; } return banner?.textContent.includes('Restart to update') ? 'ready' : ''; })()");
            if (result === 'clicked') clicked = true;
            if (result === 'ready' && clicked) {
              fs.writeFileSync(path.join(fixtureRoot, 'downloaded'), version);
              electron_1.app.quit();
              return;
            }
            await new Promise(resolve => setTimeout(resolve, 200));
          }
          electron_1.app.exit(2);
          return;
        }
        if (phase === 'rollback' && version === '0.1.1') {
          fs.writeFileSync(path.join(fixtureRoot, 'forced-crash'), version);
          electron_1.app.exit(5);
          return;
        }
        if (phase === 'rollback') {
          for (let attempt = 0; attempt < 50; attempt++) {
            const retry = await mainWindow.webContents.executeJavaScript(
              "Array.from(document.querySelectorAll('button')).some(button => button.textContent.includes('Retry update'))");
            if (retry) break;
            if (attempt === 49) {
              electron_1.app.exit(3);
              return;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
          }
        }
        if (phase === 'install' || phase === 'rollback') {
          fs.appendFileSync(path.join(fixtureRoot, 'opened'), version + '\\n');
          setTimeout(() => electron_1.app.quit(), 2000);
        }`));
    const initial = packageApp('0.1.0');
    const replacement = packageApp('0.1.1');
    const asset = fs.readFileSync(replacement.artifact);
    const bundleSha256 = digest(fs.readFileSync(replacement.bundle));
    const initialBundleSha256 = digest(fs.readFileSync(initial.bundle));
    if (windows) execFileSync(initial.artifact, ['/S', '/D=' + installDir], { stdio: 'inherit', timeout: 60_000 });
    const sparkleSignature = mac ? sign(null, asset, privateKey).toString('base64') : undefined;
    const payload = Buffer.from(JSON.stringify({
      format: 'theia-' + target + '-v1', arch, version: '0.1.1', size: asset.length, sha256: digest(asset), bundleSha256, sparkleSignature,
    }));
    const manifest = JSON.stringify({ payload: payload.toString('base64'),
      signature: sign(null, payload, privateKey).toString('base64') });
    for (const phase of linux ? ['install'] : ['rollback', 'install']) {
      let image = windows ? path.join(installDir, 'Theia.exe') : initial.artifact;
      let installedBundle = windows ? path.join(installDir, 'resources/app.asar') : initial.bundle;
      if (mac) {
        const app = path.join(root, phase, 'Theia.app');
        execFileSync('/usr/bin/ditto', [initial.app, app]);
        image = path.join(app, 'Contents/MacOS/Theia');
        installedBundle = path.join(app, 'Contents/Resources/app.asar');
      }
      const server = http.createServer((req, res) => {
        if (req.url === '/latest/download/theia-' + target + '-' + arch + '.json') res.end(manifest);
        else if (req.url === '/download/v0.1.1/' + appPath('0.1.1')) res.end(asset);
        else { res.statusCode = 404; res.end(); }
      }).listen(0, '127.0.0.1');
      let feed;
      try {
        await new Promise(resolve => server.once('listening', resolve));
        feed = 'http://127.0.0.1:' + server.address().port;
        await runApp(image, 'download', feed);
        assert.equal(fs.readFileSync(path.join(root, 'downloaded'), 'utf8'), '0.1.0');
      } finally {
        // A fully staged update must install or recover with the feed offline.
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      }
      await runApp(image, phase, feed);
      const opened = path.join(root, 'opened');
      for (let attempt = 0; !fs.existsSync(opened) && attempt < 240; attempt += 1) await delay(250);
      assert.equal(fs.readFileSync(opened, 'utf8'), phase === 'rollback' ? '0.1.0\n' : '0.1.1\n');
      if (!linux) {
        const expected = phase === 'rollback' ? initialBundleSha256 : bundleSha256;
        assert.equal(digest(fs.readFileSync(installedBundle)), expected);
        await delay(2500); // The fixture closes the reopened app after two seconds.
      } else {
        assert.equal(digest(fs.readFileSync(image)), digest(asset));
      }
      if (phase === 'rollback') {
        assert.equal(fs.readFileSync(path.join(root, 'forced-crash'), 'utf8'), '0.1.1');
        if (mac) {
          const helperLog = fs.readFileSync(path.join(profile, 'desktop-updates/cache/sparkle-helper.log'), 'utf8');
          assert.match(helperLog, /updated Theia exited before readiness/);
        }
        console.log('PASS: native installer restored Theia 0.1.0 and showed Retry update after an early crash');
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        fs.rmSync(opened);
        fs.rmSync(path.join(root, 'downloaded'));
      } else {
        console.log('PASS: packaged Theia banner accepted the update, then next launch opened only 0.1.1');
      }
    }
  } finally {
    for (const [file, source] of originals) fs.writeFileSync(file, source);
    if (createdKey) fs.rmSync(keyFile, { force: true });
  }
})().catch(error => {
  console.error(error);
  for (const phase of ['download', 'rollback', 'install']) {
    const log = path.join(root, phase + '.log');
    if (fs.existsSync(log)) {
      const lines = fs.readFileSync(log, 'utf8').split('\n');
      const diagnostics = lines.filter(line => !/^\/[\w/.-]*\/appimage_extracted_[\w/@.-]+$/.test(line));
      console.error(`--- ${phase} app log ---\n${diagnostics.slice(-35).join('\n')}`);
    }
  }
  if (!linux && fs.existsSync(profile)) {
    for (const entry of fs.readdirSync(profile, { recursive: true })) {
      if (path.basename(entry) !== (windows ? 'nsis-helper.log' : 'sparkle-helper.log')) continue;
      const output = fs.readFileSync(path.join(profile, entry), 'utf8');
      console.error('--- installer helper ---\n' + output.slice(-6000));
    }
  }
  process.exitCode = 1;
}).finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

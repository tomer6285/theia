const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, createPrivateKey, createPublicKey, sign, verify } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const project = path.resolve(__dirname, '../apps/electron');
const repository = 'https://github.com/tomer6285/theia/releases';
const version = require(path.join(project, 'package.json')).version;
const stableVersion = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const targets = { appimage: { platform: 'linux', extension: 'AppImage', builder: 'AppImage' },
  nsis: { platform: 'win32', extension: 'exe', builder: 'nsis' },
  mac: { platform: 'darwin', extension: 'zip', builder: 'dir' } };
const arches = ['x64', 'arm64'];
const hash = data => createHash('sha256').update(data).digest('hex');

function requireTag(tag) {
  if (!stableVersion.test(version) || tag !== 'v' + version) {
    throw new Error('The release tag must be v' + version + ' and match the desktop package version.');
  }
}

function publicKey() {
  const key = createPublicKey(process.env.THEIA_UPDATE_PUBLIC_KEY || '');
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('The update public key must be Ed25519.');
  return key;
}

function artifactName(target, arch) {
  const artifactArch = target === 'appimage' && arch === 'x64' ? 'x86_64' : arch;
  return 'Theia-' + version + '-' + artifactArch + '.' + targets[target].extension;
}

function build(target, arch, destination) {
  const build = targets[target];
  assert.ok(build && arches.includes(arch), 'Unsupported release target or architecture.');
  assert.equal(process.platform, build.platform, 'Release packaging requires a native runner.');
  assert.equal(process.arch, arch, 'Release packaging requires a native architecture.');
  const keyFile = path.join(project, 'dist', target + '-update-public.pem');
  const key = publicKey();
  const output = path.join(destination, 'build');
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(keyFile, key.export({ type: 'spki', format: 'pem' }), { flag: 'wx' });

  try {
    const builder = require.resolve('electron-builder/cli.js', { paths: [project] });
    const platform = { win32: 'win', darwin: 'mac', linux: 'linux' }[build.platform];
    const args = ['--' + platform, build.builder, '--' + arch, '--publish', 'never', '-c.directories.output=' + output];
    if (target === 'nsis') {
      const nativeHelper = path.join(project, 'native/nsis-update-helper/nsis-update-helper.exe');
      assert.ok(fs.statSync(nativeHelper).size > 0, 'The native Windows updater must be built first.');
      args.push('-c.win.signAndEditExecutable=false');
    }
    execFileSync(process.execPath, [builder, ...args], {
      cwd: project, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
    });

    const name = artifactName(target, arch);
    if (target === 'mac') {
      const unpacked = fs.readdirSync(output).find(entry => entry === 'mac' || entry.startsWith('mac-'));
      const app = path.join(output, unpacked, 'Theia.app');
      const resources = path.join(app, 'Contents/Resources');
      assert.ok(fs.statSync(path.join(resources, 'sparkle-update-helper')).size > 0);
      assert.ok(fs.statSync(path.join(resources, 'sparkle.app/Contents/MacOS/sparkle')).size > 0);
      const plist = path.join(app, 'Contents/Info.plist');
      const rawKey = Buffer.from(key.export({ format: 'jwk' }).x, 'base64url').toString('base64');
      execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleVersion ' + version, plist]);
      execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Add :SUPublicEDKey string ' + rawKey, plist]);
      execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Add :SUFeedURL string ' + repository + '/latest/download/appcast-' + arch + '.xml', plist]);
      execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
      execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
      execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, path.join(destination, name)]);
      fs.symlinkSync('/Applications', path.join(path.dirname(app), 'Applications'));
      execFileSync('/usr/bin/hdiutil', ['create', '-volname', 'Theia', '-format', 'UDZO',
        '-srcfolder', path.dirname(app), path.join(destination, name.replace(/\.zip$/, '.dmg'))], { stdio: 'inherit' });
    } else {
      fs.copyFileSync(path.join(output, name), path.join(destination, name));
      if (target === 'nsis') {
        const unpacked = fs.readdirSync(output).find(entry => entry.endsWith('-unpacked'));
        const resources = path.join(output, unpacked, 'resources');
        assert.ok(fs.statSync(path.join(resources, 'nsis-update-helper.exe')).size > 0);
        const bundle = path.join(resources, 'app.asar');
        fs.writeFileSync(path.join(destination, name + '.bundle-sha256'), hash(fs.readFileSync(bundle)));
      }
    }
  } finally {
    fs.rmSync(keyFile, { force: true });
  }
}

function appcast(arch, payload, archive) {
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel><title>Theia for ${arch}</title><item><title>Theia ${version}</title>
    <sparkle:version>${version}</sparkle:version>
    <sparkle:shortVersionString>${version}</sparkle:shortVersionString>
    <enclosure url="${repository}/download/v${version}/${archive}" length="${payload.size}"
      type="application/octet-stream" sparkle:edSignature="${payload.sparkleSignature}"/>
  </item></channel>
</rss>
`;
}

function manifests(input, output, signing) {
  const key = publicKey();
  const privateKey = signing ? createPrivateKey(process.env.THEIA_UPDATE_SIGNING_KEY || '') : null;
  if (privateKey && !createPublicKey(privateKey).export({ type: 'spki', format: 'der' })
    .equals(key.export({ type: 'spki', format: 'der' }))) {
    throw new Error('The signing key does not match the public key embedded in Theia.');
  }

  fs.mkdirSync(output, { recursive: true });
  for (const target of Object.keys(targets)) {
    for (const arch of arches) {
      const artifact = artifactName(target, arch);
      const bytes = fs.readFileSync(path.join(input, artifact));
      assert.ok(bytes.length > 0 && bytes.length <= 1024 ** 3, 'Artifact is empty or otherwise exceeds the updater size limits.');
      const expected = { format: 'theia-' + target + '-v1', arch, version, size: bytes.length, sha256: hash(bytes) };
      const manifestName = 'theia-' + target + '-' + arch + '.json';
      if (signing) {
        if (target === 'nsis') expected.bundleSha256 = fs.readFileSync(path.join(input, artifact + '.bundle-sha256'), 'utf8').trim();
        if (target === 'mac') expected.sparkleSignature = sign(null, bytes, privateKey).toString('base64');
        const payload = Buffer.from(JSON.stringify(expected));
        const envelope = { payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') };
        fs.copyFileSync(path.join(input, artifact), path.join(output, artifact));
        fs.writeFileSync(path.join(output, manifestName), JSON.stringify(envelope) + '\n');
        if (target === 'mac') {
          const dmg = artifact.replace(/\.zip$/, '.dmg');
          fs.copyFileSync(path.join(input, dmg), path.join(output, dmg));
          fs.writeFileSync(path.join(output, 'appcast-' + arch + '.xml'), appcast(arch, expected, artifact));
        }
      } else {
        const envelope = JSON.parse(fs.readFileSync(path.join(input, manifestName), 'utf8'));
        const payload = Buffer.from(envelope.payload, 'base64');
        assert.ok(verify(null, payload, key, Buffer.from(envelope.signature, 'base64')), 'Invalid signature for ' + manifestName);
        const actual = JSON.parse(payload);
        for (const [name, value] of Object.entries(expected)) assert.equal(actual[name], value, manifestName + ': ' + name);
        if (target === 'nsis') assert.match(actual.bundleSha256, /^[a-f0-9]{64}$/);
        if (target === 'mac') {
          assert.ok(verify(null, bytes, key, Buffer.from(actual.sparkleSignature, 'base64')), 'Invalid Sparkle archive signature.');
          assert.equal(fs.readFileSync(path.join(input, 'appcast-' + arch + '.xml'), 'utf8'), appcast(arch, actual, artifact));
          assert.ok(fs.statSync(path.join(input, artifact.replace(/\.zip$/, '.dmg'))).size > 0);
        }
      }
    }
  }
}

const [command, tag, first, second, third] = process.argv.slice(2);
requireTag(tag);
switch (command) {
  case 'preflight':
    publicKey();
    break;
  case 'build':
    build(first, second, path.resolve(third));
    break;
  case 'sign':
    manifests(path.resolve(first), path.resolve(second), true);
    break;
  case 'verify':
    manifests(path.resolve(first), path.resolve(first), false);
    break;
  default:
    throw new Error('Expected preflight, build, sign, or verify.');
}

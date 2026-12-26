const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const manifest = require('./media-tools.json');
const root = path.resolve(__dirname, '..');

function target(platform, arch) {
  if (!['darwin', 'linux', 'win32'].includes(platform) || !['x64', 'arm64'].includes(arch)) throw new Error('Unsupported media tool platform');
  // Windows on ARM runs the upstream x64 media tools.
  const binaryArch = platform === 'win32' ? 'x64' : arch;
  return { platform, arch, binaryArch, folder: path.join(root, 'native', 'media-tools', platform + '-' + arch) };
}

function tarFiles(bytes) {
  const files = new Map();
  for (let offset = 0; offset + 512 <= bytes.length;) {
    const name = bytes.subarray(offset, offset + 100).toString().replace(/\0.*$/s, '');
    if (!name) break;
    const size = Number.parseInt(bytes.subarray(offset + 124, offset + 136).toString().replace(/\0.*$/s, ''), 8) || 0;
    if (offset + 512 + size > bytes.length) throw new Error('Truncated media archive');
    files.set(name, bytes.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

async function prepare(platform = process.platform, arch = process.arch) {
  const info = target(platform, arch);
  await fs.mkdir(info.folder, { recursive: true });
  const key = platform + '-' + info.binaryArch;
  for (const archive of manifest.archives?.[key] ?? []) {
    let valid = true;
    for (const file of archive.files) {
      try { if (createHash('sha256').update(await fs.readFile(path.join(info.folder, file.output))).digest('hex') !== file.sha256) valid = false; }
      catch { valid = false; }
    }
    if (valid) continue;
    const response = await fetch(archive.url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error('Could not download media tools: ' + response.status);
    const compressed = Buffer.from(await response.arrayBuffer());
    if (createHash('sha512').update(compressed).digest('base64') !== archive.sha512) throw new Error('Media archive checksum mismatch');
    const files = tarFiles(gunzipSync(compressed));
    for (const file of archive.files) {
      const bytes = files.get(file.entry);
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error('Media tool checksum mismatch');
      const output = path.join(info.folder, file.output);
      await fs.writeFile(output + '.tmp', bytes, { mode: 0o755 });
      await fs.rename(output + '.tmp', output);
      await fs.chmod(output, file.output === 'ffmpeg' || file.output === 'ffprobe' ? 0o755 : 0o644);
    }
  }
  const assets = manifest.assets[key] ?? [];
  for (const asset of assets) {
    const destination = path.join(info.folder, asset.output);
    try {
      const bytes = await fs.readFile(destination);
      if (createHash('sha256').update(bytes).digest('hex') === asset.sha256) continue;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const response = await fetch((asset.base || manifest.base) + '/' + asset.name, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error('Could not download media tool: ' + response.status);
    const compressed = Buffer.from(await response.arrayBuffer());
    const bytes = asset.name.endsWith('.gz') ? gunzipSync(compressed) : compressed;
    if (createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw new Error('Media tool checksum mismatch');
    await fs.writeFile(destination + '.tmp', bytes, { mode: 0o755 });
    await fs.rename(destination + '.tmp', destination);
    await fs.chmod(destination, asset.output.endsWith('.LICENSE') || asset.output.endsWith('.README') ? 0o644 : 0o755);
  }
  const keep = new Set([...(manifest.assets[key] ?? []).map(asset => asset.output),
    ...(manifest.archives?.[key] ?? []).flatMap(archive => archive.files.map(file => file.output))]);
  for (const file of await fs.readdir(info.folder)) if (!keep.has(file) && !(await fs.lstat(path.join(info.folder, file))).isDirectory()) await fs.rm(path.join(info.folder, file), { force: true });
  return info.folder;
}
async function beforePack(context) {
  const arch = typeof context.arch === 'string' ? context.arch : ({ 0: 'ia32', 1: 'x64', 2: 'arm', 3: 'arm64' })[context.arch];
  await prepare(context.electronPlatformName, arch);
}
module.exports = beforePack;
module.exports.prepare = prepare;
module.exports.target = target;
module.exports.tarFiles = tarFiles;
if (require.main === module) prepare().catch(error => { console.error(error.message); process.exitCode = 1; });

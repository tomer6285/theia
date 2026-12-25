const fs = require('node:fs/promises');
const path = require('node:path');
const { prepare } = require('./prepare-media-tools.cjs');
module.exports = async context => {
  const arch = typeof context.arch === 'string' ? context.arch : ({ 1: 'x64', 3: 'arm64' })[context.arch];
  const source = await prepare(context.electronPlatformName, arch);
  await fs.cp(source, path.join(context.packager.getResourcesDir(context.appOutDir), 'media-tools'), { recursive: true });
};

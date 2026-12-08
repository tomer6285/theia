const fs = require('node:fs/promises');
const path = require('node:path');

const url = 'https://github.com/anibridge/anibridge-mappings/releases/download/v3/mappings.min.json';
const anime = /^anilist:[1-9]\d*$/;
const external = /^(?:tmdb_movie:[1-9]\d*|imdb_movie:tt\d+|tmdb_show:[1-9]\d*:s\d+)$/;

async function main() {
  const input = process.argv[2];
  const data = input ? JSON.parse(await fs.readFile(input, 'utf8')) : await (async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`AniBridge download failed (${response.status})`);
    return response.json();
  })();
  if (!/^3\./.test(data.$meta?.schema_version) || !data.$meta?.generated_on) {
    throw new Error('Expected an AniBridge v3 mapping release');
  }
  const rows = [];
  for (const source of Object.keys(data).sort()) {
    const targetPattern = anime.test(source) ? external : external.test(source) ? anime : undefined;
    if (!targetPattern) continue;
    const targets = Object.entries(data[source]).filter(([target, ranges]) =>
      targetPattern.test(target) && Object.keys(ranges).length > 0);
    if (targets.length) rows.push(`  ${JSON.stringify(source)}: ${JSON.stringify(Object.fromEntries(targets))}`);
  }
  if (rows.length < 1000) throw new Error('The AniBridge release appears incomplete');
  const output = path.resolve(__dirname, '../packages/core/src/metadata/animeTraktCatalog');
  const license = await fs.readFile(output + '.LICENSE', 'utf8');
  const headers = [
    `  "$version": ${JSON.stringify(data.$meta.generated_on)}`,
    `  "$license": ${JSON.stringify(license)}`,
  ];
  await fs.writeFile(output + '.json', `{\n${[...headers, ...rows].join(',\n')}\n}\n`);
  console.log(`Generated ${rows.length} AniBridge mapping entries`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });

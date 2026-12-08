import type { MediaType } from '../types';

type Ranges = Record<string, string | null>;
type Mappings = Record<string, Record<string, Ranges>>;
let catalog: Mappings = {};
let loading: Promise<string | undefined> | undefined;

export function loadAnimeTraktCatalog(): Promise<string | undefined> {
  loading ??= import('./animeTraktCatalog.json').then(({ default: snapshot }) => {
    catalog = snapshot as unknown as Mappings;
    return snapshot.$version;
  }).catch(() => {
    // The verified built-in pairs still work if the bundled asset could not load.
    loading = undefined;
    return undefined;
  });
  return loading;
}

export type CatalogTarget = { ids: { tmdb: number } | { imdb: string }; season?: number; episode?: number };

function parseRange(value: string): [number, number] | undefined {
  const match = /^(\d+)(?:-(\d*))?$/.exec(value);
  if (!match) return;
  const start = Number(match[1]);
  const end = match[2] === '' ? Infinity : Number(match[2] ?? match[1]);
  if (start > 0 && end >= start) return [start, end];
}

function mapEpisode(ranges: Ranges, episode: number): number | undefined {
  const matches = new Set<number>();
  for (const [from, to] of Object.entries(ranges)) {
    const source = parseRange(from);
    if (!source || episode < source[0] || episode > source[1]) continue;
    // A single resume checkpoint cannot represent a split or combined episode.
    if (!to || (to.includes('|') && !to.endsWith('|1'))) return;
    const segments = to.replace(/\|1$/, '').split(',').map(parseRange);
    if (!segments.every(segment => segment !== undefined)) return;
    const size = (range: [number, number]) => range[1] - range[0] + 1;
    if (segments.reduce((total, segment) => total + size(segment), 0) !== size(source)) return;
    let offset = episode - source[0];
    for (const segment of segments) {
      if (offset < size(segment)) {
        matches.add(segment[0] + offset);
        break;
      }
      offset -= size(segment);
    }
  }
  if (matches.size === 1) return matches.values().next().value;
}

function coordinates(descriptor: string, episode: number): { descriptor: string; episode: number }[] {
  return Object.entries(catalog[descriptor] ?? {}).flatMap(([target, ranges]) => {
    const mapped = mapEpisode(ranges, episode);
    return mapped === undefined ? [] : [{ descriptor: target, episode: mapped }];
  });
}

export function animeFromExternal(descriptor: string, episode: number) {
  const results = coordinates(descriptor, episode).filter(target => target.descriptor.startsWith('anilist:'));
  if (results.length !== 1) return;
  const [result] = results;
  const reverse = mapEpisode(catalog[result.descriptor]?.[descriptor] ?? {}, result.episode);
  if (reverse === episode) return { id: result.descriptor, episode: result.episode };
}

export function animeCatalogTarget(aniListId: string, type: MediaType, episode = 1): CatalogTarget | undefined {
  if (!/^\d+$/.test(aniListId) || !Number.isSafeInteger(episode) || episode < 1) return;
  const id = `anilist:${aniListId}`;
  const candidates = coordinates(id, episode).filter(({ descriptor }) => type === 'movie'
    ? /^(?:tmdb|imdb)_movie:/.test(descriptor)
    : descriptor.startsWith('tmdb_show:'));
  const tmdb = candidates.filter(({ descriptor }) => descriptor.startsWith('tmdb_'));
  const preferred = tmdb.length ? tmdb : candidates;
  if (preferred.length !== 1) return;
  const [result] = preferred;
  const reverse = animeFromExternal(result.descriptor, result.episode);
  if (reverse?.id !== id || reverse.episode !== episode) return;
  const [provider, externalId, scope] = result.descriptor.split(':');
  const ids = provider.startsWith('tmdb') ? { tmdb: Number(externalId) } : { imdb: externalId };
  return { ids, ...(scope === undefined ? {} : { season: Number(scope.slice(1)), episode: result.episode }) };
}

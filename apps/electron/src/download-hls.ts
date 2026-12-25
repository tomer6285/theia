import type { DownloadOptions } from '../../../packages/core/src/downloads';

export function hlsAttributes(line: string): Map<string, string> {
  return new Map([...line.matchAll(/[:,]([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)]
    .map(match => [match[1], match[2].replace(/^"|"$/g, '')]));
}

const language = (value: string) => {
  const base = value.toLowerCase().split(/[-_]/)[0];
  return ({ eng: 'en', spa: 'es', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', ita: 'it', jpn: 'ja' } as Record<string, string>)[base] ?? base;
};

export const matchesDownloadLanguage = (actual: string, preferred: string) => language(actual) === language(preferred);

function preferredRendition<T extends { attributes: Map<string, string> }>(tracks: T[], languages?: string[]): T | undefined {
  for (const preferred of languages ?? []) {
    const found = tracks.find(track => matchesDownloadLanguage(track.attributes.get('LANGUAGE') ?? '', preferred));
    if (found) return found;
  }
  return tracks.find(track => track.attributes.get('DEFAULT') === 'YES')
    ?? tracks.find(track => track.attributes.get('AUTOSELECT') === 'YES') ?? tracks[0];
}

/** Keep one video, its preferred audio, and only relevant subtitle renditions. */
export function selectDownloadMaster(lines: string[], sourceQuality: string, options?: DownloadOptions) {
  const variants = lines.flatMap((line, index) => line.startsWith('#EXT-X-STREAM-INF:')
    ? [{ index, attributes: hlsAttributes(line) }] : []);
  if (!variants.length) throw new Error('No video variants in HLS playlist');
  const height = (variant: typeof variants[number]) => Number(variant.attributes.get('RESOLUTION')?.split('x')[1] ?? 0);
  const bandwidth = (variant: typeof variants[number]) => Number(variant.attributes.get('BANDWIDTH') ?? 0);
  const requested = options?.quality ?? (sourceQuality === 'auto' ? '720p' : sourceQuality);
  const limit = requested === 'best' ? Infinity : Number(/^(\d+)p$/.exec(requested)?.[1] ?? 720);
  const known = variants.filter(variant => height(variant) > 0);
  const below = known.filter(variant => height(variant) <= limit);
  const candidates = below.length ? below : known.length
    ? known.filter(variant => height(variant) === Math.min(...known.map(height))) : variants;
  const chosen = [...candidates].sort((a, b) => height(b) - height(a) || bandwidth(b) - bandwidth(a))[0];
  const renditions = lines.flatMap((line, index) => line.startsWith('#EXT-X-MEDIA:')
    ? [{ index, attributes: hlsAttributes(line) }] : []);
  const retained = new Set<number>();
  for (const type of ['AUDIO', 'SUBTITLES', 'CLOSED-CAPTIONS']) {
    const group = chosen.attributes.get(type);
    const tracks = renditions.filter(track => track.attributes.get('TYPE') === type && track.attributes.get('GROUP-ID') === group);
    if (type === 'CLOSED-CAPTIONS') {
      tracks.forEach(track => retained.add(track.index));
    } else if (type === 'AUDIO') {
      const track = preferredRendition(tracks, options?.audioLanguages);
      if (track) retained.add(track.index);
    } else if (options?.subtitleLanguages === undefined) {
      const track = preferredRendition(tracks);
      if (track) retained.add(track.index);
    } else {
      for (const preferred of options.subtitleLanguages) {
        const track = tracks.find(track => matchesDownloadLanguage(track.attributes.get('LANGUAGE') ?? '', preferred));
        if (track) retained.add(track.index);
      }
    }
  }
  const filtered: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index];
    if (line.startsWith('#EXT-X-STREAM-INF:') && index !== chosen.index) { index++; continue; }
    if (line.startsWith('#EXT-X-I-FRAME-STREAM-INF:') || line.startsWith('#EXT-X-IMAGE-STREAM-INF:')) continue;
    if (line.startsWith('#EXT-X-MEDIA:') && !retained.has(index)) continue;
    if (index === chosen.index) {
      for (const type of ['AUDIO', 'SUBTITLES', 'CLOSED-CAPTIONS']) {
        if (!renditions.some(track => retained.has(track.index) && track.attributes.get('TYPE') === type)) {
          line = line.replace(new RegExp('([:,])' + type + '=(?:"[^"]*"|[^,]*)(,?)'),
            (_match, prefix: string, suffix: string) => prefix === ':' ? ':' : suffix);
        }
      }
    }
    filtered.push(line);
  }
  return { lines: filtered, bandwidth: Number(chosen.attributes.get('AVERAGE-BANDWIDTH') ?? chosen.attributes.get('BANDWIDTH') ?? 0), quality: height(chosen) ? height(chosen) + 'p' : undefined };
}

/** Workers stop scheduling on failure; all in-flight writes settle before returning. */
export async function downloadInParallel(jobs: (() => Promise<void>)[], signal: AbortSignal, abort: () => void, concurrency: 8 | 12 | 16 | 24 | 36 = 8) {
  let next = 0;
  let failed = false;
  let failure: unknown;
  const worker = async () => {
    while (!failed && next < jobs.length) {
      try {
        signal.throwIfAborted();
        await jobs[next++]();
      } catch (error) {
        if (!failed) { failed = true; failure = error; abort(); }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
  if (failed) throw failure;
  signal.throwIfAborted();
}

/** Interleave tracks so a long video playlist cannot starve audio/subtitle jobs. */
export function interleaveDownloadJobs(groups: { jobs: (() => Promise<void>)[] }[]) {
  const jobs: (() => Promise<void>)[] = [];
  const maximum = Math.max(0, ...groups.map(group => group.jobs.length));
  for (let index = 0; index < maximum; index++) {
    for (const group of groups) if (group.jobs[index]) jobs.push(group.jobs[index]);
  }
  return jobs;
}

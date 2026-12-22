import type { ReplaySource } from './replays';
export interface ReplayChoice extends ReplaySource { part?: number; condensed: boolean }

/** Preserve source order within each type; never start on a later game part. */
export function replayChoices(sources: ReplaySource[]): ReplayChoice[] {
  return [...new Map(sources.map(source => [source.url, source])).values()].map(source => {
    const part = /\bpart\s*#?\s*(\d+)\b/i.exec(source.label)?.[1];
    return { ...source, part: part ? Number(part) : undefined, condensed: /condensed|highlights/i.test(source.label) };
  }).sort((a, b) => Number(a.condensed) - Number(b.condensed) || (a.part ?? 0) - (b.part ?? 0));
}
export function initialReplaySource(sources: ReplayChoice[]): ReplayChoice | undefined {
  return sources.find(source => !source.part || source.part === 1);
}
export function nextReplaySource(sources: ReplayChoice[], current: ReplayChoice, failed: Set<string>): ReplayChoice | undefined {
  return sources.find(source => !failed.has(source.url) && source.condensed === current.condensed
    && (source.part ?? 1) === (current.part ?? 1));
}
export function autoplayReplayUrl(source: ReplaySource): string {
  const url = new URL(source.url);
  if (['ok.ru', 'www.dailymotion.com', 'geo.dailymotion.com'].includes(url.hostname)) url.searchParams.set('autoplay', '1');
  return url.href;
}
export function replayTitle(title: string): string {
  return title.replace(/\s*-\s*(?:NHL Regular Season|NBA Regular Season|NBA|NHL)?\s*-?\s*Full Game Replay.*$/i, '')
    .replace(/\s*-\s*(?:NBA|NHL|NFL Week.*|MLB Full Game Replay).*$/i, '').trim() || title;
}

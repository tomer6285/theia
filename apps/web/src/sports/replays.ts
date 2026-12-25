import { fetchProviderResponse } from '@theia/core';

export const BASKETBALL_REPLAYS = 'https://basketballreplays.net';
export const HOCKEY_REPLAYS = 'https://hockeyreplays.com';
export const MLB_LIVE = 'https://mlblive.net';
export const NFL_VIDEO = 'https://nfl-video.com';
export const BASKETBALL_VIDEO = 'https://basketball-video.com';
export const sportsLeagues = ['NBA', 'NFL', 'MLB', 'NHL', 'WNBA', 'College basketball', 'Euroleague'] as const;
export type SportsLeague = typeof sportsLeagues[number];
export const sportsProviders: Record<SportsLeague, { name: string; origin: string; path: string }> = {
  NBA: { name: 'BasketballReplays', origin: BASKETBALL_REPLAYS, path: '/' },
  NFL: { name: 'NFL Video', origin: NFL_VIDEO, path: '/' },
  MLB: { name: 'MLB Live', origin: MLB_LIVE, path: '/' },
  NHL: { name: 'HockeyReplays', origin: HOCKEY_REPLAYS, path: '/' },
  WNBA: { name: 'Basketball Video', origin: BASKETBALL_VIDEO, path: '/wnba-video-fulll' },
  'College basketball': { name: 'Basketball Video', origin: BASKETBALL_VIDEO, path: '/college-basketball' },
  Euroleague: { name: 'Basketball Video', origin: BASKETBALL_VIDEO, path: '/euroleague' },
};
// Sports stays separate from MediaItem, progress tracking and Trakt.
export interface SportsReplay { id: string; title: string; url: string; league: string; date: string; image?: string }
export interface ReplaySource { url: string; label: string }
export interface ReplayPage { items: SportsReplay[]; next?: string }
const catalogOrigins = new Set(Object.values(sportsProviders).map(provider => provider.origin));
const playerPageOrigins = new Set(['https://nhlgamestoday.com', 'https://nbaontv.com']);

function httpsUrl(value: string | null | undefined, origin?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value, origin || BASKETBALL_REPLAYS);
    if (url.protocol !== 'https:' || url.username || url.password) return;
    if (origin && url.origin !== origin) return;
    if (url.hostname === 'localhost' || url.hostname.endsWith('.local') || /^[\d.]+$/.test(url.hostname) || url.hostname.includes(':')) return;
    return url.href;
  } catch { return; }
}

function imageUrl(value: string | null | undefined, origin: string): string | undefined {
  if (!value) return;
  try { return httpsUrl(new URL(value, origin).href); } catch { return; }
}

function leagueOf(text: string): string {
  if (/college football|NCAA.*football|NCAAF/i.test(text)) return 'College football';
  if (/\bNHL\b|nhl_replay/i.test(text)) return 'NHL';
  if (/\bMLB\b|mlb_replay/i.test(text)) return 'MLB';
  if (/\bNFL\b|nfl_replay/i.test(text)) return 'NFL';
  if (/WNBA/i.test(text)) return 'WNBA';
  if (/college|NCAA/i.test(text)) return 'College basketball';
  if (/euroleague/i.test(text)) return 'Euroleague';
  return /NBA/i.test(text) ? 'NBA' : 'Basketball';
}
function replayDate(text: string): string {
  const match = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/i.exec(text);
  const numeric = /\b(\d{2})\.(\d{2})\.(\d{4})\b/.exec(text);
  if (!match) {
    const reversed = /\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/i.exec(text);
    if (reversed) return replayDate(`${reversed[2]} ${reversed[1]}, ${reversed[3]}`);
    return numeric ? `${numeric[3]}-${numeric[2]}-${numeric[1]}` : '';
  }
  const month = ['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(match[1].toLowerCase()) + 1;
  return `${match[3]}-${String(month).padStart(2, '0')}-${match[2].padStart(2, '0')}`;
}
export function parseReplayCatalog(html: string, origin = BASKETBALL_REPLAYS): ReplayPage {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const items: SportsReplay[] = [];
  const seen = new Set<string>();
  for (const card of doc.querySelectorAll('.short_item, .statvidp, .h_post, .eBlock')) {
    const link = card.querySelector('h3 a, .eTitle a, .h_post_title a');
    const title = link?.textContent?.trim();
    const url = httpsUrl(link?.getAttribute('href'), origin);
    if (!title || !url || seen.has(url)) continue;
    seen.add(url);
    items.push({ id: url, url, title,
      league: leagueOf(`${card.querySelector('.short_cat')?.textContent || ''} ${title} ${new URL(url).pathname}`),
      date: replayDate(title + ' ' + (card.querySelector('.short_descr')?.textContent || '')),
      image: imageUrl(card.querySelector('img')?.getAttribute('src'), origin),
    });
  }
  const next = httpsUrl(doc.querySelector('a.swchItem-next')?.getAttribute('href'), origin);
  if (!items.length && !doc.querySelector('#allEntries, .search-results, .search-results-empty, .search-no-results')
    && !/No results|Nothing found|No matches|Your search did not match/i.test(doc.querySelector('.content')?.textContent || '')) {
    throw new Error('Sports replays are unavailable. Try again later.');
  }
  return { items, next };
}

export function parseReplaySources(html: string): ReplaySource[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const sources: ReplaySource[] = [];
  for (const element of doc.querySelectorAll('.fullstory iframe, .fullstory a.su-button, .entry__article .yt-container iframe, .h_post_full .video-responsive iframe')) {
    let url = httpsUrl(element.getAttribute('src') || element.getAttribute('href'));
    if (!url || catalogOrigins.has(new URL(url).origin) || sources.some(source => source.url === url)) continue;
    if (element.tagName === 'A' && !playerPageOrigins.has(new URL(url).origin)) {
      const target = new URL(url);
      const videoId = /^\/video\/([a-zA-Z0-9]+)$/.exec(target.pathname)?.[1];
      if (!['dailymotion.com', 'www.dailymotion.com'].includes(target.hostname) || !videoId) continue;
      url = `https://www.dailymotion.com/embed/video/${videoId}`;
    }
    const container = element.closest('p, .yt-container, .video-responsive');
    const previous = container?.previousElementSibling;
    let label = previous?.matches('p, h2, h3, h4, strong, b, span') ? previous.textContent?.trim() : undefined;
    // NFL often puts the server heading and Watch link inside the same paragraph.
    if (element.tagName === 'A' && container) {
      const heading = container.cloneNode(true) as Element;
      heading.querySelectorAll('a, script, style').forEach(link => link.remove());
      const inlineLabel = heading.textContent?.trim();
      const buttonLabel = element.textContent?.trim();
      if (/^Part \d+$/i.test(buttonLabel || '') && !inlineLabel) label = buttonLabel;
      if (inlineLabel) {
        label = buttonLabel && !/^watch$/i.test(buttonLabel) ? `${inlineLabel} / ${buttonLabel}` : inlineLabel;
      }
    }
    sources.push({ url, label: label && label.length < 80 && !/^[-\s]+$/.test(label) ? label : `Replay ${sources.length + 1}` });
  }
  return sources;
}

async function readDesktopPage(url: string, signal: AbortSignal, kind: 'catalog' | 'sources'): Promise<string> {
  const api = window.theiaElectron!.sports!;
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  const id = crypto.randomUUID();
  let cancel: () => void = () => {};
  try {
    const result = await new Promise<Awaited<ReturnType<typeof api.readPage>>>((resolve, reject) => {
      cancel = () => {
        void api.cancel(id).catch(() => {});
        reject(new DOMException('Aborted', 'AbortError'));
      };
      signal.addEventListener('abort', cancel, { once: true });
      // Invoke before cancellation so the main process receives the matching ID first.
      void api.readPage(id, url, kind).then(resolve, reject);
      if (signal.aborted) cancel();
    });
    if (!result.ok) throw new ReplayDiscoveryError(result.error, !!result.retryable, !!result.cancelled);
    return result.html;
  } finally { signal.removeEventListener('abort', cancel); }
}

async function loadHtml(url: string, signal: AbortSignal, referer = new URL(url).origin + '/', kind: 'catalog' | 'sources' = 'sources'): Promise<string> {
  const safe = httpsUrl(url);
  if (!safe || (!catalogOrigins.has(new URL(safe).origin) && !playerPageOrigins.has(new URL(safe).origin))) throw new Error('Invalid replay page.');
  if (typeof window !== 'undefined' && window.theiaElectron?.sports) return readDesktopPage(safe, signal, kind);
  const response = await fetchProviderResponse(safe, { headers: { Accept: 'text/html', Referer: referer } }, signal);
  const html = await response.text();
  if (!response.ok) {
    if (/just a moment|challenge-form|cf-challenge/i.test(html)) throw new Error('This source requires browser verification. Use the desktop app to continue.');
    throw new ReplayDiscoveryError(`The replay provider couldn’t be reached (HTTP ${response.status}). Check your connection or playback proxy and try again.`, response.status >= 500 || response.status === 408 || response.status === 429);
  }
  return html;
}
export async function loadReplayCatalog(league: SportsLeague, query: string, signal: AbortSignal, page?: string): Promise<ReplayPage> {
  const { origin, path } = sportsProviders[league];
  const url = new URL(query.trim() ? '/search/' : path, origin);
  if (query.trim()) url.searchParams.set('q', query.trim());
  if (page && !httpsUrl(page, origin)) throw new Error('Invalid sports catalog page.');
  const result = parseReplayCatalog(await loadHtml(page || url.href, signal, origin + '/', 'catalog'), origin);
  result.items = result.items.filter(item => item.league === league);
  return result;
}
export class ReplayDiscoveryError extends Error {
  constructor(message: string, public readonly retryable = false, public readonly cancelled = false) { super(message); }
}

export interface ReplaySourceLoader {
  initial: () => Promise<ReplaySource[]>;
  more: () => Promise<ReplaySource[]>;
  hasMore: () => boolean;
}

/** Direct embeds are immediately usable. Resolve intermediary pages only when
 * needed, so an alternate's loading/verification never blocks a working source. */
export function createReplaySourceLoader(replay: SportsReplay, signal: AbortSignal,
  progress: (message: string) => void = () => {}): ReplaySourceLoader {
  let pending: ReplaySource[] = [];
  let available: ReplaySource[] = [];
  const alive = () => { if (signal.aborted) throw new DOMException('Aborted', 'AbortError'); };
  async function discover(url: string, referer?: string): Promise<ReplaySource[]> {
    for (let attempt = 0; attempt < 2; attempt++) {
      alive();
      try {
        const sources = parseReplaySources(await loadHtml(url, signal, referer));
        alive();
        if (!sources.length && attempt === 0) { progress('Retrying source discovery…'); continue; }
        return sources;
      } catch (error) {
        alive();
        const transient = error instanceof ReplayDiscoveryError ? error.retryable
          : error instanceof TypeError || (error instanceof Error && error.name === 'AbortError');
        if (!transient || attempt === 1) throw error;
        progress('Retrying source discovery…');
      }
    }
    return [];
  }
  const add = (sources: ReplaySource[]) => {
    available = [...new Map([...available, ...sources].map(source => [source.url, source])).values()];
    return available;
  };
  const more = async () => {
    let lastError: unknown;
    while (pending.length) {
      alive();
      const page = pending.shift()!;
      progress(`Checking ${page.label}…`);
      try {
        const sources = (await discover(page.url, replay.url))
          .filter(source => !playerPageOrigins.has(new URL(source.url).origin))
          .map(source => ({ ...source, label: `${page.label} / ${source.label}` }));
        if (sources.length) return add(sources);
      } catch (error) {
        alive();
        if (error instanceof ReplayDiscoveryError && error.cancelled) throw error;
        lastError = error;
      }
    }
    if (!available.length && lastError) throw lastError;
    return available;
  };
  return {
    async initial() {
      if (!httpsUrl(replay.url) || !catalogOrigins.has(new URL(replay.url).origin)) throw new Error('Invalid sports replay page.');
      progress('Finding a replay…');
      const sources = await discover(replay.url);
      pending = sources.filter(source => playerPageOrigins.has(new URL(source.url).origin));
      available = sources.filter(source => !playerPageOrigins.has(new URL(source.url).origin));
      if (available.length) return available;
      return more();
    },
    more,
    hasMore: () => pending.length > 0,
  };
}

/** First usable sources only; additional servers are deliberately lazy. */
export async function loadReplaySources(replay: SportsReplay, signal: AbortSignal): Promise<ReplaySource[]> {
  return createReplaySourceLoader(replay, signal).initial();
}

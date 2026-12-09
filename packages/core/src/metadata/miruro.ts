import { readSkipSegments } from '../skipSegments';
import { fetchProviderResponse, fetchWithTimeout } from '../network/request';
import type { Episode, MediaItem, StreamSource, SubtitleTrack } from '../types';
import { getAnimeEpisodeSummaries, getAnimeSearchTitles } from './anizip';

const origin = 'https://miruro.cx';
const quoted = '"(?:[^"\\\\]|\\\\.)*"';

function field(text: string, key: string): string | undefined {
  const value = new RegExp(`(?:^|[{,])\\s*${key}\\s*:\\s*(${quoted})`).exec(text)?.[1];
  if (value) {
    try { return JSON.parse(value); } catch { return undefined; }
  }
}

function urlFor(value: string | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value, origin);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* ignore malformed upstream URLs */ }
}

async function page(url: URL, signal?: AbortSignal): Promise<string> {
  const response = await fetchProviderResponse(url.href, { headers: { Referer: origin + '/' } }, signal);
  if (!response.ok) throw new Error(`Miruro returned HTTP ${response.status}`);
  const html = await response.text();
  if (/<title>[^<]*(?:Cloudflare|Just a moment|Attention Required)/i.test(html)) {
    throw new Error('Miruro is unavailable');
  }
  return html;
}

export function parseMiruroSearch(html: string): MediaItem[] {
  const lists = Array.from(html.matchAll(/\bitems:\s*\[([\s\S]*?)\],\s*entityItems:/g));
  if (!lists.length) throw new Error('Miruro search response changed');
  const items = new Map<string, MediaItem>();
  for (const [, list] of lists) {
    for (const row of list.split(/,(?=\s*\{id:")/)) {
      const miruroId = field(row, 'id');
      const aniListId = /\banilist:\s*\["(\d+)"/.exec(row)?.[1];
      const title = field(row, 'english') || field(row, 'romaji') || field(row, 'native');
      if (!miruroId || !title) continue;
      // Exclude adult titles when upstream marks them as such.
      if (/\b(?:isAdult|is_adult|adult):\s*true\b/i.test(row)) continue;
      const id = aniListId ? `anilist:${aniListId}` : `miruro:${miruroId}`;
      const cover = /\bcover(?:Image|_image)?:\{([^}]*)\}/.exec(row)?.[1] ?? '';
      const year = /\b(?:seasonYear|year|season_year):\s*(\d{4})\b/.exec(row)?.[1];
      items.set(id, {
        id, title, year, type: field(row, 'format')?.toUpperCase() === 'MOVIE' ? 'movie' : 'series',
        poster: urlFor(field(row, 'cover_url'))
          ?? urlFor(field(row, 'poster') || field(row, 'image') || field(cover, 'extraLarge') || field(cover, 'large')),
        anime: { aniListId, miruroId },
      });
    }
  }
  return [...items.values()];
}

function watchUrl(miruroId: string, episode: number): URL {
  const url = new URL(`/watch/${encodeURIComponent(miruroId)}/x`, origin);
  url.searchParams.set('ep', String(episode));
  return url;
}

async function getAnimeSynopsis(aniListId: string | undefined, signal?: AbortSignal) {
  if (!aniListId || !/^[1-9]\d*$/.test(aniListId)) return;
  const descriptor = `anilist:${aniListId}`;
  try {
    const url = `https://metadata.anibridge.eliasbenb.dev/api/metadata/${encodeURIComponent(descriptor)}`;
    const response = await fetchWithTimeout(url, {}, signal);
    if (!response.ok) return;
    const { metadata } = await response.json();
    if (metadata?.id?.descriptor === descriptor && typeof metadata.synopsis === 'string') {
      return metadata.synopsis.replace(/<\/?(?:br|p)\b[^>]*>/gi, ' ')
        .replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() || undefined;
    }
  } catch {
    // A synopsis is optional when metadata is unavailable.
  }
}

export function parseMiruroEpisodes(html: string, mediaId: string): Episode[] {
  const numbers = new Set(Array.from(html.matchAll(/(?:[,{;]number:|\.number=)\s*(\d+(?:\.\d+)?)/g),
    match => Number(match[1])));
  return [...numbers].sort((a, b) => a - b).map(episode => ({
    id: `${mediaId}:1:${episode}`, title: `Episode ${episode}`, season: 1, episode,
  }));
}

function subtitlesFor(text: string): SubtitleTrack[] {
  return Array.from(text.matchAll(/\{[^{}]*\bfile:"[^"]+"[^{}]*\}/g)).flatMap(([object]) => {
    const url = urlFor(field(object, 'file'));
    const language = field(object, 'language') || field(object, 'label');
    if (!url || !language) return [];
    const format = new URL(url).pathname.endsWith('.srt') ? 'srt' : 'vtt';
    return [{ id: url, url, language: /^(en\b|english$)/i.test(language) ? 'en' : language,
      label: field(object, 'label') || language, format }];
  });
}

export function parseMiruroStreams(html: string): StreamSource[] {
  const streams: StreamSource[] = [];
  const trackData = /\btracks:\s*\[([\s\S]*?)\],\s*config:/.exec(html);
  if (!trackData) return streams;
  const hoisted = html.slice(0, trackData.index);
  for (const track of trackData[1].split(/,(?=\s*\{track:")/)) {
    const mode = field(track, 'track');
    if (mode !== 'sub' && mode !== 'ssub' && mode !== 'dub') continue;
    for (const provider of track.split(/(?=\{provider:")/).slice(1)) {
      const reference = /\bsubtitles:([a-zA-Z_$][\w$]*)(?=[,}])/.exec(provider)?.[1];
      const assignments = reference && /^[a-zA-Z_][\w]*$/.test(reference)
        ? Array.from(hoisted.matchAll(new RegExp(`\\b${reference}\\[\\d+\\]=\\{[^{}]*\\}`, 'g')), m => m[0]).join('')
        : '';
      const subtitles = subtitlesFor(provider + assignments);
      for (const server of provider.split(/(?=\{server:")/).slice(1)) {
        const name = field(server, 'server');
        const referer = urlFor(field(server, 'Referer')) || origin + '/';
        const sourceOrigin = urlFor(field(server, 'Origin'));
        const headers = { Referer: referer, Origin: new URL(sourceOrigin ?? referer).origin };
        const markers: Record<string, { start: number; end: number }> = {};
        for (const type of ['intro', 'recap']) {
          const block = new RegExp(`\\b${type}:\\s*\\{([^{}]*)\\}`).exec(server)?.[1];
          if (!block) continue;
          const start = /\bstart:\s*(\d+(?:\.\d+)?)(?=\s*[,}])/.exec(block + '}')?.[1];
          const end = /\bend:\s*(\d+(?:\.\d+)?)(?=\s*[,}])/.exec(block + '}')?.[1];
          if (start !== undefined && end !== undefined) markers[type] = { start: Number(start), end: Number(end) };
        }
        const entries = /\bstreams:\s*\[([^\]]*)\]/.exec(server)?.[1] ?? '';
        for (const entry of entries.split(/,(?=\s*\{url:")/)) {
          const url = urlFor(field(entry, 'url'));
          if (!name || !url) continue;
          const upstreamFormat = field(entry, 'format')?.toLowerCase();
          const path = new URL(url).pathname;
          const format = upstreamFormat?.includes('hls') || /\.m3u8$/i.test(path) ? 'hls'
            : upstreamFormat === 'mp4' || /\.mp4$/i.test(path) ? 'mp4' : undefined;
          if (!format) continue;
          streams.push({
            id: `miruro:${mode}:${url}`, provider: 'miruro', name: `${name} · ${mode === 'dub' ? 'Dub' : 'Sub'}`,
            audio: mode === 'dub' ? 'dub' : 'sub', quality: field(entry, 'quality') || 'auto', url, format, headers, subtitles,
            skipSegments: readSkipSegments(markers, 'miruro'),
            requiresProxy: true, priority: mode === 'ssub' ? 55 : mode === 'sub' ? 54 : 50,
          });
        }
      }
    }
  }
  return streams;
}

export const miruro = {
  async search(query: string, signal?: AbortSignal) {
    const url = new URL('/search', origin);
    url.searchParams.set('q', query);
    return parseMiruroSearch(await page(url, signal));
  },
  async details(media: MediaItem, signal?: AbortSignal): Promise<MediaItem | null> {
    let miruroId = media.anime?.miruroId;
    if (!miruroId) {
      const findRelease = async (query: string) => (await this.search(query, signal))
        .find(result => result.id === media.id && result.type === media.type);
      let match = await findRelease(media.title);
      if (!match && !signal?.aborted) {
        const titles = await getAnimeSearchTitles(media.anime?.aniListId, signal);
        for (const title of new Set(titles)) {
          if (title === media.title || signal?.aborted) continue;
          match = await findRelease(title);
          if (match) break;
        }
      }
      if (!match) return null;
      media = { ...media, ...match };
      miruroId = match.anime?.miruroId;
    }
    const synopsis = media.description || getAnimeSynopsis(media.anime?.aniListId, signal);
    if (!miruroId || media.type === 'movie') return { ...media, description: await synopsis };
    const [html, summaries, description] = await Promise.all([
      page(watchUrl(miruroId, 1), signal),
      getAnimeEpisodeSummaries(media.anime?.aniListId, signal),
      synopsis,
    ]);
    const previousEpisodes = new Map(media.episodes?.map(episode => [episode.id, episode]));
    const episodes = parseMiruroEpisodes(html, media.id).map(episode => {
      const overview = summaries.get(String(episode.episode)) ?? previousEpisodes.get(episode.id)?.overview;
      return overview ? { ...episode, overview } : episode;
    });
    return { ...media, description, episodes, seasons: episodes.length ? [{ season: 1, episodes }] : [] };
  },
  async streams(miruroId: string, episode: number, signal?: AbortSignal) {
    return parseMiruroStreams(await page(watchUrl(miruroId, episode), signal));
  },
};

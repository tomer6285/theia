import { fetchWithTimeout } from '../network/request';
import type { MediaItem, MediaType } from '../types';

type MappingRow = { anilist_id?: number; imdb_id?: string[]; themoviedb_id?: { movie?: number[]; tv?: number }; type?: string };
type AnimeIndex = Record<MediaType, {
  imdb: Set<string>;
  tmdb: Set<string>;
  imdbByAniList: Map<string, Set<string>>;
}>;

let indexRequest: Promise<AnimeIndex> | undefined;
let retryAfter = 0;

export function loadAnimeIndex(): Promise<AnimeIndex> {
  if (indexRequest) return indexRequest;
  if (Date.now() < retryAfter) return Promise.reject(new Error('Anime index unavailable'));
  indexRequest = (async () => {
    const response = await fetchWithTimeout(
      'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json', {}, undefined, 5000,
    );
    if (!response.ok) throw new Error('Anime index unavailable');
    const rows: MappingRow[] = await response.json();
    if (!Array.isArray(rows)) throw new Error('Invalid anime index');
    const index: AnimeIndex = {
      movie: { imdb: new Set(), tmdb: new Set(), imdbByAniList: new Map() },
      series: { imdb: new Set(), tmdb: new Set(), imdbByAniList: new Map() },
    };
    for (const row of rows) {
      const type = row.type === 'MOVIE' ? 'movie' : 'series';
      if (Array.isArray(row.imdb_id)) {
        const ids = row.imdb_id.filter(id => /^tt\d+$/.test(id));
        for (const id of ids) index[type].imdb.add(id);
        if (row.anilist_id && ids.length > 0) {
          const key = String(row.anilist_id);
          const indexed = index[type].imdbByAniList.get(key) ?? new Set<string>();
          for (const id of ids) indexed.add(id);
          index[type].imdbByAniList.set(key, indexed);
        }
      }
      const movies = row.themoviedb_id?.movie;
      if (Array.isArray(movies)) for (const id of movies) index.movie.tmdb.add(String(id));
      if (row.themoviedb_id?.tv) index.series.tmdb.add(String(row.themoviedb_id.tv));
    }
    return index;
  })().catch(error => {
    indexRequest = undefined;
    retryAfter = Date.now() + 60_000;
    throw error;
  });
  return indexRequest;
}

// These titles have a verified IMDb identity. Series also need an explicit
// episode map because AniList/Miruro numbering can differ from Trakt's.
const knownAnime = new Set(['tt0388629', 'tt9430698']);

const traktMatches = [
  { aniListId: '1', imdbId: 'tt0213338', type: 'series', episodes: 26 },
  { aniListId: '164', imdbId: 'tt0119698', type: 'movie' },
  { aniListId: '21519', imdbId: 'tt5311514', type: 'movie' },
  { aniListId: '141902', imdbId: 'tt16183464', type: 'movie' },
] as const;

export function animeTraktMatch(aniListId: string | undefined, type: MediaType) {
  return traktMatches.find(match => match.aniListId === aniListId && match.type === type);
}

export function animeFromTrakt(imdbId: string, type: MediaType) {
  return traktMatches.find(match => match.imdbId === imdbId && match.type === type);
}

export function imdbPosterUrl(imdbId: string): string {
  return `https://images.metahub.space/poster/medium/${imdbId}/img`;
}

export function withAnimeCatalogPoster(item: MediaItem, index?: AnimeIndex): MediaItem {
  const aniListId = item.anime?.aniListId;
  if (!aniListId || item.catalogPoster) return item;
  const ids = index?.[item.type].imdbByAniList.get(aniListId);
  const imdbId = ids ? (ids.size === 1 ? [...ids][0] : undefined) : animeTraktMatch(aniListId, item.type)?.imdbId;
  return imdbId ? { ...item, catalogPoster: imdbPosterUrl(imdbId) } : item;
}

export function isConfirmedAnime(item: MediaItem, index?: AnimeIndex): boolean {
  const imdbId = item.imdbId ?? item.id;
  return Boolean(item.anime || knownAnime.has(imdbId) || animeFromTrakt(imdbId, item.type)
    || index?.[item.type].imdb.has(imdbId)
    || (item.tmdbId && index?.[item.type].tmdb.has(item.tmdbId)));
}

export function rekeyTraktAnime(media: MediaItem, episode?: { season?: number; episode?: number }): MediaItem {
  if (media.anime) return media;
  const match = animeFromTrakt(media.imdbId || media.id, media.type);
  if (!match || (episode && 'episodes' in match && (
    episode.season !== 1 || !Number.isInteger(episode.episode)
    || (episode.episode ?? 0) < 1 || (episode.episode ?? 0) > match.episodes
  ))) return media;
  const { episodes, seasons, ...metadata } = media;
  return { ...metadata, id: `anilist:${match.aniListId}`, imdbId: match.imdbId, anime: { aniListId: match.aniListId } };
}

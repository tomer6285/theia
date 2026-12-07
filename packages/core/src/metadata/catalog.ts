import { cinemeta } from './cinemeta';
import { groupAnimeSearchResults } from './animeCollections';
import { miruro } from './miruro';
import { isConfirmedAnime, loadAnimeIndex } from './animeMappings';
import type { MediaItem, MediaType } from '../types';

export type SearchCatalog = 'screen' | 'anime';

export async function filterScreenCatalog(items: MediaItem[]): Promise<MediaItem[]> {
  if (!items.length) return items;
  const index = await loadAnimeIndex().catch(() => undefined);
  return items.filter(item => !isConfirmedAnime(item, index));
}

export async function searchCatalog(query: string, catalog: SearchCatalog, type?: MediaType, signal?: AbortSignal) {
  if (!query.trim()) return { items: [], animeMatch: false };
  if (catalog === 'anime') {
    const items = await miruro.search(query.trim(), signal);
    return { items: groupAnimeSearchResults(type ? items.filter(item => item.type === type) : items), animeMatch: false };
  }
  const results = await (type ? cinemeta.search(query, type) : cinemeta.search(query));
  const items = await filterScreenCatalog(results);
  return { items, animeMatch: results.length !== items.length };
}

export function getMediaDetails(media: MediaItem, signal?: AbortSignal) {
  return media.anime ? miruro.details(media, signal) : cinemeta.getDetails(media.id, media.type);
}

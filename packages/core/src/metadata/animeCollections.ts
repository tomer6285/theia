import { imdbPosterUrl } from './animeMappings';
import type { MediaItem } from '../types';

// AniList IDs for the modern JoJo adaptation, in release order. Older OVAs,
// the film and the Rohan spin-off have separate catalog identities.
const jojoParts = new Map<string, { order: number; label: string }>([
  ['14719', { order: 1, label: 'Parts 1–2 · Phantom Blood & Battle Tendency' }],
  ['20474', { order: 2, label: 'Part 3 · Stardust Crusaders' }],
  ['20799', { order: 3, label: 'Part 3 · Battle in Egypt' }],
  ['21450', { order: 4, label: 'Part 4 · Diamond is Unbreakable' }],
  ['102883', { order: 5, label: 'Part 5 · Golden Wind' }],
  ['131942', { order: 6, label: 'Part 6 · Stone Ocean' }],
  ['146722', { order: 7, label: 'Part 6 · Stone Ocean, Part 2' }],
  ['190327', { order: 8, label: 'Part 7 · Steel Ball Run, 1st Stage' }],
  ['210482', { order: 9, label: 'Part 7 · Steel Ball Run, 2nd–3rd Stage' }],
  ['220622', { order: 10, label: 'Part 7 · Steel Ball Run, 4th–6th Stage' }],
]);

export function groupAnimeSearchResults(items: MediaItem[]): MediaItem[] {
  const parts = items.flatMap(media => {
    const match = media.type === 'series' ? jojoParts.get(media.anime?.aniListId ?? '') : undefined;
    return match ? [{ ...match, media }] : [];
  }).sort((a, b) => a.order - b.order);
  if (parts.length < 2) return items;

  const collection: MediaItem = {
    id: 'anime-collection:jojo',
    title: "JoJo's Bizarre Adventure",
    type: 'series',
    year: '2012',
    // Cinemeta indexes the series-wide, title-bearing poster under this IMDb ID.
    catalogPoster: imdbPosterUrl('tt2359704'),
    poster: parts[0].media.poster,
    animeParts: parts.map(({ label, media }) => ({ label, media })),
  };
  const memberIds = new Set(parts.map(part => part.media.id));
  const firstResult = items.find(item => memberIds.has(item.id));
  return items.flatMap(item => item === firstResult ? [collection] : memberIds.has(item.id) ? [] : [item]);
}

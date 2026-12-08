import { imdbPosterUrl } from './animeMappings';
import type { MediaItem } from '../types';

type Release = { order: number; label: string };
type CollectionParts = NonNullable<MediaItem['animeParts']>;

const jojoId = 'anime-collection:jojo';
const jojoPoster = imdbPosterUrl('tt2359704');
const steelBallRunId = 'anime-collection:jojo-steel-ball-run';
const steelBallRunTitle = 'Steel Ball Run';

// AniList IDs in release order. The older OVAs, film and Rohan spin-off
// have separate catalog identities.
const jojoParts = new Map<string, Release>([
  ['14719', { order: 1, label: 'Parts 1–2 · Phantom Blood & Battle Tendency' }],
  ['20474', { order: 2, label: 'Part 3 · Stardust Crusaders' }],
  ['20799', { order: 3, label: 'Part 3 · Battle in Egypt' }],
  ['21450', { order: 4, label: 'Part 4 · Diamond is Unbreakable' }],
  ['102883', { order: 5, label: 'Part 5 · Golden Wind' }],
  ['131942', { order: 6, label: 'Part 6 · Stone Ocean' }],
  ['146722', { order: 7, label: 'Part 6 · Stone Ocean, Part 2' }],
]);

const steelBallRunStages = new Map<string, Release>([
  ['190327', { order: 1, label: '1st Stage' }],
  ['210482', { order: 2, label: '2nd–3rd Stage' }],
  ['220622', { order: 3, label: '4th–6th Stage' }],
]);

function groupReleases(
  items: MediaItem[],
  releases: Map<string, Release>,
  buildCollection: (parts: CollectionParts) => MediaItem,
  minimumResults: number,
): MediaItem[] {
  const parts = items.flatMap(media => {
    const match = media.type === 'series' ? releases.get(media.anime?.aniListId ?? '') : undefined;
    return match ? [{ ...match, media }] : [];
  }).sort((a, b) => a.order - b.order);
  if (parts.length < minimumResults) return items;

  const collection = buildCollection(parts.map(({ label, media }) => ({ label, media })));
  const memberIds = new Set(parts.map(part => part.media.id));
  const firstResult = items.find(item => memberIds.has(item.id));
  return items.flatMap(item => item === firstResult ? [collection] : memberIds.has(item.id) ? [] : [item]);
}

function steelBallRunCollection(parts: CollectionParts): MediaItem {
  const primary = parts[0].media;
  return {
    id: steelBallRunId,
    title: steelBallRunTitle,
    type: 'series',
    year: primary.year,
    poster: primary.poster,
    // Some stages have the parent TV show's IMDb ID, which gives the Parts 1–6 poster.
    catalogPoster: primary.catalogPoster === jojoPoster ? undefined : primary.catalogPoster,
    animeParts: parts,
  };
}

function jojoCollection(parts: CollectionParts): MediaItem {
  return {
    id: jojoId,
    title: "JoJo's Bizarre Adventure",
    type: 'series',
    year: '2012',
    catalogPoster: jojoPoster,
    poster: parts[0].media.poster,
    animeParts: parts,
  };
}

const collections = [
  { id: jojoId, releases: jojoParts, buildCollection: jojoCollection, minimumResults: 2 },
  { id: steelBallRunId, releases: steelBallRunStages, buildCollection: steelBallRunCollection, minimumResults: 1 },
];

export function getAnimeCollectionPart(media: MediaItem) {
  if (media.type !== 'series') return;
  const aniListId = media.anime?.aniListId ?? /^anilist:(\d+)$/.exec(media.id)?.[1];
  if (!aniListId) return;
  for (const collection of collections) {
    const release = collection.releases.get(aniListId);
    if (release) return { id: collection.id, label: release.label, buildCollection: collection.buildCollection };
  }
}

export function groupAnimeSearchResults(items: MediaItem[]): MediaItem[] {
  return collections.reduce((results, { releases, buildCollection, minimumResults }) =>
    groupReleases(results, releases, buildCollection, minimumResults), items);
}

export function currentAnimeCollection(media: MediaItem): MediaItem {
  if (media.id !== jojoId || !media.animeParts?.length) return media;
  const main = media.animeParts.filter(part => !steelBallRunStages.has(part.media.anime?.aniListId ?? ''));
  if (main.length === media.animeParts.length) return media;
  if (main.length) return { ...media, animeParts: main };

  // Old saved cards could contain only Steel Ball Run if the search matched only those stages.
  // Keep the saved card's ID so the favorite or list entry remains editable.
  const stages = media.animeParts
    .map(part => ({ ...part, stage: steelBallRunStages.get(part.media.anime?.aniListId ?? '')! }))
    .sort((a, b) => a.stage.order - b.stage.order)
    .map(({ media, stage }) => ({ media, label: stage.label }));
  return { ...steelBallRunCollection(stages), id: media.id };
}

import { fetchWithTimeout } from '../network/request';

async function getAniZipMetadata(aniListId: string | undefined, signal?: AbortSignal) {
  if (!aniListId || !/^[1-9]\d*$/.test(aniListId)) return;
  try {
    const response = await fetchWithTimeout(`https://api.ani.zip/mappings?anilist_id=${aniListId}`, {}, signal);
    if (!response.ok) return;
    const data = await response.json();
    if (String(data?.mappings?.anilist_id) === aniListId) return data;
  } catch {
    // This metadata is optional when AniZip is unavailable.
  }
}

export async function getAnimeSearchTitles(aniListId: string | undefined, signal?: AbortSignal): Promise<string[]> {
  const { titles } = (await getAniZipMetadata(aniListId, signal)) ?? {};
  return [titles?.en, titles?.['x-jat'], titles?.ja]
    .filter((title): title is string => typeof title === 'string' && title.trim().length > 0);
}

export async function getAnimeEpisodeSummaries(aniListId: string | undefined, signal?: AbortSignal) {
  const summaries = new Map<string, string>();
  const { episodes } = (await getAniZipMetadata(aniListId, signal)) ?? {};
  if (!episodes || typeof episodes !== 'object' || Array.isArray(episodes)) return summaries;

  for (const [number, entry] of Object.entries(episodes)) {
    const episode = entry as { episode?: unknown; summary?: unknown } | null;
    if (!episode || String(episode.episode) !== number || typeof episode.summary !== 'string') continue;
    // TVDB's overview can follow a different episode order. Use the AniDB summary for this key.
    const summary = episode.summary.trim();
    if (summary) summaries.set(number, summary);
  }
  return summaries;
}

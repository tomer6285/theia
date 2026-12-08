import { fetchWithTimeout } from '../network/request';

export async function getAnimeEpisodeSummaries(aniListId: string | undefined, signal?: AbortSignal) {
  const summaries = new Map<string, string>();
  if (!aniListId || !/^[1-9]\d*$/.test(aniListId)) return summaries;

  try {
    const response = await fetchWithTimeout(`https://api.ani.zip/mappings?anilist_id=${aniListId}`, {}, signal);
    if (!response.ok) return summaries;
    const data = await response.json();
    if (String(data?.mappings?.anilist_id) !== aniListId || !data.episodes || typeof data.episodes !== 'object'
      || Array.isArray(data.episodes)) return summaries;

    for (const [number, entry] of Object.entries(data.episodes)) {
      const episode = entry as { episode?: unknown; summary?: unknown } | null;
      if (!episode || String(episode.episode) !== number || typeof episode.summary !== 'string') continue;
      // TVDB's overview can follow a different episode order. Use the AniDB summary for this key.
      const summary = episode.summary.trim();
      if (summary) summaries.set(number, summary);
    }
  } catch {
    // Episode metadata is optional when AniZip is unavailable.
  }
  return summaries;
}

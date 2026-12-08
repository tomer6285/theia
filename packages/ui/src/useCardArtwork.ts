import { useState } from 'react';
import type { MediaItem } from '@theia/core';

function artworkChoices(media: MediaItem) {
  return [...new Set([media.catalogPoster, media.poster, media.background].filter(
    (url): url is string => Boolean(url?.trim()),
  ))];
}

export function usePosterFilter(items: MediaItem[] | undefined, enabled: boolean) {
  const [failures, setFailures] = useState<{ items: MediaItem[] | undefined; ids: string[] }>();
  const ids = failures && failures.items === items ? failures.ids : [];
  const visibleItems = enabled
    ? (items ?? []).filter(item => !ids.includes(item.id) && artworkChoices(item).length > 0)
    : items ?? [];
  return {
    items: visibleItems,
    onArtworkUnavailable: enabled ? (item: MediaItem) => {
      setFailures(previous => ({
        items,
        ids: previous && previous.items === items ? [...previous.ids, item.id] : [item.id],
      }));
    } : undefined,
  };
}

export function useCardArtwork(media: MediaItem, onUnavailable?: (media: MediaItem) => void) {
  const choices = artworkChoices(media);
  const key = JSON.stringify([media.id, ...choices]);
  const [failed, setFailed] = useState<{ key: string; urls: string[] }>();
  const remaining = choices.filter(choice => failed?.key !== key || !failed.urls.includes(choice));
  const [url] = remaining;

  return {
    url,
    onError: () => {
      if (!url) return;
      if (remaining.length === 1) onUnavailable?.(media);
      setFailed(previous => ({
        key,
        urls: previous?.key === key ? [...previous.urls, url] : [url],
      }));
    },
  };
}

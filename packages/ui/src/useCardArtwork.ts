import { useState } from 'react';
import type { MediaItem } from '@theia/core';

export function useCardArtwork(media: MediaItem) {
  const fallback = media.poster || media.background;
  const primary = media.catalogPoster || fallback;
  const choices = primary === fallback ? [primary] : [primary, fallback];
  const key = JSON.stringify([media.id, ...choices]);
  const [failed, setFailed] = useState<{ key: string; urls: string[] }>();
  const url = choices.find(choice => choice && (failed?.key !== key || !failed.urls.includes(choice)));

  return {
    url,
    onError: () => {
      if (!url) return;
      setFailed(previous => ({
        key,
        urls: previous?.key === key ? [...previous.urls, url] : [url],
      }));
    },
  };
}

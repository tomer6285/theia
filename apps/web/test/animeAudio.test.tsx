// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { providerManager, type MediaItem, type StreamSource } from '@theia/core';
import { MediaDetailModal } from '../src/components/MediaDetailModal';

const anime: MediaItem = {
  id: 'anilist:1', type: 'series', title: 'Cowboy Bebop', anime: { miruroId: 'bebop' },
  episodes: [{ id: 'anilist:1:1:1', title: 'Asteroid Blues', season: 1, episode: 1 }],
};
const sub: StreamSource = {
  id: 'sub', name: 'Sub server', audio: 'sub', provider: 'miruro', format: 'hls', quality: 'auto',
  url: 'https://cdn.example/sub.m3u8',
};
const dub: StreamSource = { ...sub, id: 'dub', name: 'Dub server', audio: 'dub', url: 'https://cdn.example/dub.m3u8' };

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('selects dubbed audio next to the title and hides the individual servers', async () => {
  vi.spyOn(providerManager, 'resolveStreams').mockResolvedValue([sub, dub]);
  const play = vi.fn();
  render(<MediaDetailModal media={anime} isOpen onClose={vi.fn()} onPlay={play} />);
  await screen.findByRole('button', { name: 'Subbed', pressed: true });
  expect(screen.getByRole("heading", { name: anime.title }).parentElement?.contains(
    screen.getByRole("group", { name: "Audio" }))).toBe(true);
  expect(screen.queryByText(/Sub server|Dub server/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Dubbed' }));
  fireEvent.click(screen.getByRole('button', { name: /Watch Now/ }));
  expect(play).toHaveBeenCalledWith(anime, dub, [dub], anime.episodes![0], undefined);
});

it('labels dubbed audio as unavailable for a sub-only episode', async () => {
  vi.spyOn(providerManager, 'resolveStreams').mockResolvedValue([sub]);
  render(<MediaDetailModal media={anime} isOpen onClose={vi.fn()} onPlay={vi.fn()} />);
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Dubbed unavailable' })).disabled).toBe(true);
});

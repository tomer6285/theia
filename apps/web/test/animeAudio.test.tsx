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

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('shows the anime synopsis and episode descriptions without a single-season picker', async () => {
  vi.spyOn(providerManager, 'resolveStreams').mockResolvedValue([sub]);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === 'https://api.ani.zip/mappings?anilist_id=1') {
      return Response.json({ mappings: { anilist_id: 1 }, episodes: {
        '1': { episode: '1', summary: 'Spike and Jet follow a bounty to Tijuana.' },
      } });
    }
    if (url === 'https://metadata.anibridge.eliasbenb.dev/api/metadata/anilist%3A1') {
      return Response.json({ metadata: { id: { descriptor: 'anilist:1' }, synopsis: 'A crew of <i>bounty hunters</i><br>travels the solar system.' } });
    }
    if (url === 'https://miruro.cx/watch/bebop/x?ep=1') return new Response('[{number:1}]');
    throw new Error(`Unexpected URL ${url}`);
  }));
  const saved = { ...anime, anime: { ...anime.anime, aniListId: '1' },
    episodes: [{ ...anime.episodes![0], overview: 'Previously saved episode description.' }] };
  render(<MediaDetailModal media={saved} isOpen onClose={vi.fn()} onPlay={vi.fn()} />);
  expect(await screen.findByText('A crew of bounty hunters travels the solar system.')).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Episodes' }));
  expect(await screen.findByText('Spike and Jet follow a bounty to Tijuana.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Season 1/ })).toBeNull();
  expect(screen.getByRole('textbox', { name: /Filter episodes/ })).toBeTruthy();
});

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
  expect(play).toHaveBeenCalledWith(anime, dub, [sub, dub], anime.episodes![0], undefined);
});

it('labels dubbed audio as unavailable for a sub-only episode', async () => {
  vi.spyOn(providerManager, 'resolveStreams').mockResolvedValue([sub]);
  render(<MediaDetailModal media={anime} isOpen onClose={vi.fn()} onPlay={vi.fn()} />);
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Dubbed unavailable' })).disabled).toBe(true);
});

it('resolves and plays the chosen part using its original media and episode IDs', async () => {
  const first: MediaItem = {
    ...anime, id: 'anilist:14719', title: "JoJo's Bizarre Adventure (TV)", anime: { miruroId: 'jojo-first' },
    episodes: [{ id: 'anilist:14719:1:1', title: 'Phantom Blood', season: 1, episode: 1 }],
  };
  const stardust: MediaItem = {
    ...anime, id: 'anilist:20474', title: 'Stardust Crusaders', anime: { miruroId: 'jojo-stardust' },
    episodes: [{ id: 'anilist:20474:1:1', title: 'The Man Possessed by an Evil Spirit', season: 1, episode: 1 }],
  };
  const collection: MediaItem = {
    id: 'anime-collection:jojo', title: "JoJo's Bizarre Adventure", type: 'series',
    animeParts: [{ label: 'Parts 1–2', media: first }, { label: 'Part 3 · Stardust Crusaders', media: stardust }],
  };
  const resolve = vi.spyOn(providerManager, 'resolveStreams').mockResolvedValue([sub]);
  const play = vi.fn();
  render(<MediaDetailModal media={collection} isOpen onClose={vi.fn()} onPlay={play} />);
  await screen.findByRole('button', { name: 'Dubbed unavailable' });
  const dialog = screen.getByRole('dialog');
  const picker = screen.getByRole('combobox', { name: 'Parts' });
  picker.focus();
  fireEvent.change(picker, { target: { value: stardust.id } });
  await screen.findByRole('button', { name: 'Dubbed unavailable' });
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(document.activeElement).toBe(picker);
  expect(screen.getByRole('heading', { name: collection.title })).toBeTruthy();
  expect(resolve).toHaveBeenLastCalledWith(expect.objectContaining({
    imdbId: stardust.id, anime: { miruroId: 'jojo-stardust' }, season: 1, episode: 1,
  }));
  fireEvent.click(screen.getByRole('button', { name: /Watch Now/ }));
  expect(play).toHaveBeenCalledWith(stardust, sub, [sub], stardust.episodes![0], undefined);
});

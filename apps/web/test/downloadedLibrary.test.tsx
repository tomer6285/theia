// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type DownloadItem, providerManager, theiaStore } from '@theia/core';
import { DownloadedLibrary } from '../src/components/DownloadedLibrary';
const media = { id: 'offline-show', title: 'Saved Show', type: 'series' as const, background: 'http://127.0.0.1/banner.jpg', description: 'A saved show.' };
const source = { id: 'source', provider: 'test', name: 'Test', quality: '720p', format: 'mp4' as const, url: 'http://127.0.0.1/video.mp4' };
const episodes = [
  { id: 'saved-e1', season: 1, episode: 1, title: 'First episode' },
  { id: 'saved-e2', season: 1, episode: 2, title: 'Second episode' },
  { id: 'saved-e3', season: 2, episode: 1, title: 'New season' },
];
const items: DownloadItem[] = episodes.map((episode, index) => ({ id: 'd' + index, media, episode, source, directory: '/downloads', status: 'completed', bytes: 100, file: 'episode.mp4' }));
function setup(saved = items) {
  const playback = vi.fn().mockResolvedValue(source);
  window.theiaElectron = { isElectron: true, platform: 'linux', downloads: { playback } as any };
  const props = { items: saved, offline: true, onPlay: vi.fn(), onPause: vi.fn().mockResolvedValue(undefined), onRetry: vi.fn().mockResolvedValue(undefined), onRemove: vi.fn().mockResolvedValue(undefined) };
  return { ...render(<DownloadedLibrary {...props} />), props, playback };
}
afterEach(() => { cleanup(); delete window.theiaElectron; vi.restoreAllMocks(); });
it('groups a show into a banner and opens an offline season and episode picker', async () => {
  const network = vi.spyOn(providerManager, 'resolveStreams');
  const { props, playback } = setup();
  expect(screen.getAllByRole('button', { name: 'View Saved Show downloads' })).toHaveLength(1);
  expect(screen.getByText('3 episodes saved')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'View Saved Show downloads' }));
  const dialog = screen.getByRole('dialog', { name: 'Saved Show' });
  expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Close downloaded title' }));
  const season = within(dialog).getByRole('combobox', { name: 'Season' });
  expect(within(season).getAllByRole('option').map(option => option.textContent)).toEqual(['Season 1', 'Season 2']);
  expect(within(dialog).queryByRole('button', { name: 'New season' })).toBeNull();
  fireEvent.change(season, { target: { value: '2' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'New season' }));
  await waitFor(() => expect(playback).toHaveBeenCalledWith('d2'));
  expect(props.onPlay).toHaveBeenCalledWith(expect.objectContaining({ id: media.id, episodes, seasons: [
    { season: 1, episodes: episodes.slice(0, 2) }, { season: 2, episodes: [episodes[2]] },
  ] }), source, episodes[2]);
  expect(network).not.toHaveBeenCalled();
});
it('resumes the most recent unfinished saved episode and displays watch progress', async () => {
  theiaStore.getState().updateProgress({ mediaId: media.id, episodeId: episodes[1].id, season: 1, episode: 2,
    positionSeconds: 100, durationSeconds: 400, percentage: 25, completed: false, updatedAt: Date.now() }, media);
  const { playback } = setup();
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('25');
  fireEvent.click(screen.getByRole('button', { name: 'Resume offline: Saved Show S1 E2' }));
  await waitFor(() => expect(playback).toHaveBeenCalledWith('d1'));
});
it('confirms single-episode deletion, preserves progress, and follows external removals', async () => {
  theiaStore.getState().updateProgress({ mediaId: media.id, episodeId: episodes[1].id, positionSeconds: 100, durationSeconds: 400, percentage: 25, completed: false, updatedAt: Date.now() }, media);
  const { props, rerender } = setup();
  fireEvent.click(screen.getByRole('button', { name: 'View Saved Show downloads' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete download: First episode' }));
  const confirmation = screen.getByRole('alertdialog', { name: 'Delete download?' });
  expect(props.onRemove).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Delete download' }));
  await waitFor(() => expect(props.onRemove).toHaveBeenCalledWith('d0'));
  rerender(<DownloadedLibrary {...props} items={items.slice(1)} />);
  expect(screen.queryByRole('button', { name: 'First episode' })).toBeNull();
  expect(theiaStore.getState().getProgress(media.id, episodes[1].id)?.positionSeconds).toBe(100);
  rerender(<DownloadedLibrary {...props} items={[]} />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: 'View Saved Show downloads' })).toBeNull();
});
it('supports episode search, Escape dismissal, and focus restoration', () => {
  setup();
  const trigger = screen.getByRole('button', { name: 'View Saved Show downloads' });
  trigger.focus(); fireEvent.click(trigger);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find a saved episode' }), { target: { value: 'First' } });
  expect(screen.getByRole('button', { name: 'First episode' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Second episode' })).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
it('plays saved movies and keeps paused transfers separate', async () => {
  const movie = { ...items[0], id: 'movie', episode: undefined, media: { ...media, id: 'movie', type: 'movie' as const, title: 'Saved Movie' } };
  const { props, playback } = setup([movie, { ...items[1], status: 'paused' }]);
  fireEvent.click(screen.getByRole('button', { name: 'View Saved Movie downloads' }));
  expect(screen.queryByRole('combobox', { name: 'Season' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Play Saved Movie offline' }));
  await waitFor(() => expect(playback).toHaveBeenCalledWith('movie'));
  expect(props.onPlay).toHaveBeenCalledWith(movie.media, source, undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Close downloaded title' }));
  expect(screen.getByRole('button', { name: 'Resume download: Second episode' }).hasAttribute('disabled')).toBe(true);
});

it('allows an offline retry when saving a legacy episode failed', async () => {
  const { props } = setup([{ ...items[0], file: undefined, error: 'Could not finish saved video' }]);
  fireEvent.click(screen.getByRole('button', { name: 'View Saved Show downloads' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry saving' }));
  await waitFor(() => expect(props.onRetry).toHaveBeenCalledWith('d0'));
});

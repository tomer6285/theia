// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { cinemeta, theiaStore, type MediaItem } from '@theia/core';
import { Discovery } from '../src/components/Discovery';

const film: MediaItem = { id: 'film', type: 'movie', title: 'First film', background: '/film.jpg' };
const show: MediaItem = { id: 'show', type: 'series', title: 'Second show', background: '/show.jpg' };

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
  theiaStore.setState({ progress: {}, history: [], favorites: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('switches featured frames and acts on the selected title', async () => {
  vi.spyOn(cinemeta, 'getPopular').mockImplementation(async type => [type === 'movie' ? film : show]);
  const select = vi.fn();
  render(<Discovery onSelect={select} onResume={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: show.title }));
  fireEvent.click(screen.getByRole('button', { name: 'Save to favorites' }));
  expect(theiaStore.getState().isFavorite(show.id)).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'View details' }));
  expect(select).toHaveBeenCalledWith(show);
});

it('resumes the saved episode even when the popular catalog is unavailable', async () => {
  vi.spyOn(cinemeta, 'getPopular').mockResolvedValue([]);
  theiaStore.getState().updateProgress({
    mediaId: show.id, episodeId: 'pilot', season: 1, episode: 1, positionSeconds: 300,
    durationSeconds: 1200, percentage: 25, completed: false, updatedAt: Date.now(),
  }, show);
  const resume = vi.fn();
  render(<Discovery onSelect={vi.fn()} onResume={resume} />);
  await screen.findByText('Couldn’t load popular titles');
  fireEvent.click(screen.getByRole('button', { name: /Resume S1 E1/ }));
  expect(resume).toHaveBeenCalledWith(expect.objectContaining({ id: show.id }), 'pilot');
});

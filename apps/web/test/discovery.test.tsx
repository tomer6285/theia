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

it('opens titles directly from the catalog without a featured slideshow', async () => {
  vi.spyOn(cinemeta, 'getPopular').mockImplementation(async type => [type === 'movie' ? film : show]);
  const select = vi.fn();
  render(<Discovery onSelect={select} onResume={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'View Second show' }));
  expect(screen.queryByLabelText('Featured titles')).toBeNull();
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
  fireEvent.click(screen.getByRole('button', { name: /Resume Second show S1 E1/ }));
  expect(resume).toHaveBeenCalledWith(expect.objectContaining({ id: show.id }), 'pilot');
});

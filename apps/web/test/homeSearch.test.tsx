// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cinemeta, theiaStore, type MediaItem } from '@theia/core';
import { App } from '../src/App';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('clears Home search results and discards pending searches when Home is pressed', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
  const results: MediaItem[] = [{ id: 'tt1', type: 'movie', title: 'Example film' }];
  let finishSearch!: (items: MediaItem[]) => void;
  const pending = new Promise<MediaItem[]>((resolve) => { finishSearch = resolve; });
  const search = vi.spyOn(cinemeta, 'search')
    .mockResolvedValueOnce(results)
    .mockReturnValueOnce(pending);

  render(<App />);
  const home = screen.getByRole('button', { name: 'Home' });
  const searchInput = () => screen.getByRole<HTMLInputElement>('searchbox');
  const enterQuery = (value: string) => fireEvent.change(searchInput(), { target: { value } });

  enterQuery('example');
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(screen.getByRole('heading', { name: 'Results (1)' })).toBeTruthy();
  fireEvent.click(home);
  expect(searchInput().value).toBe('');
  expect(screen.queryByRole('heading', { name: /Results/ })).toBeNull();

  enterQuery('pending');
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(search).toHaveBeenLastCalledWith('pending');
  fireEvent.click(home);
  await act(async () => { finishSearch(results); });
  expect(searchInput().value).toBe('');
  expect(screen.queryByRole('heading', { name: /Results/ })).toBeNull();

  enterQuery('still typing');
  fireEvent.click(home);
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(searchInput().value).toBe('');
  expect(search).toHaveBeenCalledTimes(2);
});

it('keeps the query when the dropdown switches the catalog', async () => {
  vi.spyOn(cinemeta, 'getPopular').mockResolvedValue([]);
  vi.useFakeTimers();
  const search = vi.spyOn(cinemeta, 'search').mockResolvedValue([
    { id: 'tt0388629', title: 'One Piece Anime', type: 'series' },
    { id: 'tt11737520', title: 'One Piece Live Action', type: 'series' },
  ]);
  const fetch = vi.fn(async (url: string) => url.includes('anime-list-mini')
    ? Response.json([])
    : new Response('items:[{id:"one-piece",external_ids:{anilist:["21"]},title:{english:"One Piece Anime"},format:"TV"}],entityItems:[]'));
  vi.stubGlobal('fetch', fetch);
  render(<App />);
  const input = screen.getByRole<HTMLInputElement>('searchbox');
  fireEvent.change(input, { target: { value: 'One Piece' } });
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(screen.queryByRole('button', { name: 'View One Piece Anime' })).toBeNull();
  expect(screen.getByRole('button', { name: 'View One Piece Live Action' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Search Anime' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Search catalog' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Anime' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(input.value).toBe('One Piece');
  expect(screen.getByRole('button', { name: 'Search catalog' }).textContent).toBe('Anime');
  expect(screen.getByRole('button', { name: 'View One Piece Anime' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'View One Piece Live Action' })).toBeNull();
  expect(search).toHaveBeenCalledWith('One Piece');
  search.mockRestore();
});

it('hides search results without working artwork when the setting is enabled', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([])));
  vi.spyOn(cinemeta, 'search').mockResolvedValue([
    { id: 'tt1', title: 'Missing poster', type: 'movie' },
    { id: 'tt2', title: 'Broken poster', type: 'movie', poster: '/broken.jpg', background: '/fallback.jpg' },
    { id: 'tt3', title: 'Available poster', type: 'movie', poster: '/available.jpg' },
  ]);

  render(<App />);
  const search = async () => {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'poster' } });
    await act(() => vi.advanceTimersByTimeAsync(300));
  };

  try {
    await search();
    expect(screen.getByRole('heading', { name: 'Results (3)' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Hide results without posters' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    await search();

    expect(screen.getByRole('heading', { name: 'Results (2)' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View Missing poster' })).toBeNull();
    const broken = within(screen.getByRole('button', { name: 'View Broken poster' }));
    fireEvent.error(broken.getByRole('presentation'));
    expect(broken.getByRole('presentation').getAttribute('src')).toBe('/fallback.jpg');
    fireEvent.error(broken.getByRole('presentation'));
    expect(screen.getByRole('heading', { name: 'Results (1)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View Available poster' })).toBeTruthy();
  } finally {
    act(() => theiaStore.getState().updateSettings({ hideResultsWithoutPosters: false }));
  }
});

it('focuses Home search with slash and leaves editing and dialogs alone', () => {
  vi.spyOn(cinemeta, 'getPopular').mockResolvedValue([]);
  render(<App />);
  const input = screen.getByRole('searchbox');
  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  expect(fireEvent.keyDown(window, { key: '/' })).toBe(false);
  expect(document.activeElement).toBe(input);
  expect(fireEvent.keyDown(input, { key: '/' })).toBe(true);
  input.blur();
  const modal = document.createElement('dialog');
  modal.setAttribute('open', '');
  document.body.append(modal);
  try {
    expect(fireEvent.keyDown(window, { key: '/' })).toBe(true);
    expect(document.activeElement).not.toBe(input);
  } finally {
    modal.remove();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Library' }));
  expect(fireEvent.keyDown(window, { key: '/' })).toBe(true);
});

it('keeps the theme across navigation and restores it on startup', async () => {
  const { restoreTheme } = await import('../src/theme');
  vi.spyOn(cinemeta, 'getPopular').mockResolvedValue([]);
  render(<App />);
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Paper' }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(document.documentElement.dataset.theme).toBe('Paper');
    delete document.documentElement.dataset.theme;
    restoreTheme();
    expect(document.documentElement.dataset.theme).toBe('Paper');
  } finally {
    localStorage.removeItem('theia.theme');
    delete document.documentElement.dataset.theme;
  }
});

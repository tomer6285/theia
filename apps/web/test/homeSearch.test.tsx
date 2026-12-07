// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cinemeta, type MediaItem } from '@theia/core';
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
  fireEvent.change(screen.getByRole('combobox', { name: 'Search catalog' }), { target: { value: 'anime' } });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(input.value).toBe('One Piece');
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Search catalog' }).value).toBe('anime');
  expect(screen.getByRole('button', { name: 'View One Piece Anime' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'View One Piece Live Action' })).toBeNull();
  expect(search).toHaveBeenCalledWith('One Piece');
  search.mockRestore();
});

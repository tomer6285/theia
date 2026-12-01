// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cinemeta, type MediaItem } from '@theia/core';
import { App } from '../src/App';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('clears Home search results and discards pending searches when Home is pressed', async () => {
  vi.useFakeTimers();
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

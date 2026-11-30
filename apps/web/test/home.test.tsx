// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { cinemeta, DefaultStorageAdapter, setStorageAdapter } from '@theia/core';
import { App } from '../src/App';

afterEach(cleanup);

it('keeps browsing in the main tabs and returns focus to search after clearing', async () => {
  await setStorageAdapter(new DefaultStorageAdapter());
  vi.spyOn(cinemeta, 'search').mockResolvedValue([
    { id: 'tt1', type: 'movie', title: 'Golden Hour' },
  ]);
  const user = userEvent.setup();
  render(<App />);

  const nav = screen.getByRole('navigation', { name: 'Main navigation' });
  for (const label of ['Movies', 'Shows', 'Continue', 'Library', 'Settings']) {
    expect(screen.getByRole('button', { name: new RegExp(`^${label}`, 'i') }))
      .toBe(within(nav).getByRole('button', { name: label }));
  }

  const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search movies and shows' });
  await user.type(search, 'Golden');
  expect(await screen.findByRole('button', { name: 'View Golden Hour' })).toBeTruthy();
  expect(document.activeElement).toBe(search);

  await user.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(search.value).toBe('');
  expect(document.activeElement).toBe(search);
  expect(screen.queryByRole('button', { name: 'View Golden Hour' })).toBeNull();
});

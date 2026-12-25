// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DefaultStorageAdapter, setStorageAdapter, theiaStore } from '@theia/core';
import { App } from '../src/App';
import LiveTvView from '../src/components/LiveTvView';

vi.mock('../src/components/HomeView', () => ({ HomeView: () => <h1>Home</h1> }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('keeps Live TV opt-in and puts it immediately before Sports Replays after restart', async () => {
  localStorage.clear();
  const storage = new DefaultStorageAdapter();
  await setStorageAdapter(storage);
  const app = render(<App />);
  expect(screen.queryByText('Live TV')).toBeNull();
  fireEvent.click(screen.getByText('Settings'));
  fireEvent.click(screen.getByText('Advanced / Experimental'));
  fireEvent.click(screen.getByRole('switch', { name: 'Live TV tab' }));
  expect(theiaStore.getState().settings.experimentalSports).toBe(false);
  fireEvent.click(screen.getByRole('switch', { name: 'Sports Replays tab' }));
  app.unmount();
  await setStorageAdapter(storage);
  render(<App />);
  expect(screen.getByText('Live TV').nextElementSibling).toBe(screen.getByText('Sports Replays'));
});

it('opens Israel, pins the US first, searches countries and clears the player on switch', async () => {
  const metadata = { IL: { country: 'Israel', channelCount: 1 }, US: { country: 'United States', channelCount: 1 } };
  const youtube = 'https://www.youtube-nocookie.com/embed/abc';
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.endsWith('metadata.json') ? metadata : [
    { nanoid: '1', name: url.endsWith('il.json') ? 'Israel news' : 'US news', sources: { youtube: [youtube] } },
  ])));
  render(<LiveTvView />);
  fireEvent.click(await screen.findByText('Israel news'));
  expect(screen.getByTitle('Israel news').getAttribute('src')).toContain(youtube);
  const modal = document.querySelector('dialog')!;
  modal.showModal = () => { modal.open = true; };
  modal.close = () => { modal.open = false; };
  fireEvent.click(screen.getByRole('button', { name: 'Israel' }));
  expect(within(modal).getAllByRole('button')[1].textContent).toContain('United States');
  fireEvent.change(screen.getByLabelText('Search countries'), { target: { value: 'usa' } });
  expect(within(modal).queryByText('Israel')).toBeNull();
  fireEvent.click(within(modal).getByText('United States'));
  expect(await screen.findByText('US news')).toBeTruthy();
  expect(screen.queryByTitle('Israel news')).toBeNull();
  fireEvent.change(screen.getByLabelText('Search channels'), { target: { value: 'weather' } });
  expect(screen.getByText(/No matches/)).toBeTruthy();
});

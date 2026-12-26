// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DownloadButtons, DownloadSettings } from '../src/components/Downloads';
import { providerManager } from '@theia/core';

afterEach(() => { cleanup(); delete window.theiaElectron; vi.restoreAllMocks(); });
const media = { id: 'show', title: 'Show', type: 'series' as const, episodes: [
  { id: 'e1', season: 1, episode: 1, title: 'First' },
  { id: 'e2', season: 1, episode: 2, title: 'Second' },
  { id: 'e3', season: 2, episode: 1, title: 'Other season' },
] };
const source = { id: 'source', provider: 'test', name: 'Test', quality: '720p', format: 'mp4' as const, url: 'https://example.org/video.mp4' };
function bridge() {
  const api = { state: vi.fn().mockResolvedValue({ directory: '/downloads', offline: false, items: [] }),
    subscribe: vi.fn(() => () => {}), enqueue: vi.fn().mockResolvedValue(undefined), chooseDirectory: vi.fn().mockResolvedValue(undefined),
    offline: vi.fn().mockResolvedValue(undefined), pause: vi.fn(), retry: vi.fn(), remove: vi.fn(), playback: vi.fn() };
  window.theiaElectron = { isElectron: true, platform: 'linux', downloads: api };
  return api;
}
it('keeps download settings and actions out of the browser app', () => {
  render(<><DownloadSettings /><DownloadButtons media={media} source={source} /></>);
  expect(screen.queryByText('Choose download folder')).toBeNull();
  expect(screen.queryByText('Download movie')).toBeNull();
});
it('queues only the selected season and continues after an unavailable episode', async () => {
  const api = bridge();
  vi.spyOn(providerManager, 'resolveStreams').mockResolvedValueOnce([]).mockResolvedValueOnce([source]);
  render(<DownloadButtons media={media} episode={media.episodes[0]} source={source} />);
  fireEvent.click(screen.getByRole('button', { name: 'Download season 1' }));
  await waitFor(() => expect(api.enqueue).toHaveBeenCalledTimes(1));
  expect(api.enqueue).toHaveBeenCalledWith(media, media.episodes[1], source);
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('No downloadable source'));
});
it('uses the desktop picker and offline preference', async () => {
  const api = bridge(); render(<DownloadSettings />);
  await screen.findByText('/downloads');
  fireEvent.click(screen.getByRole('button', { name: 'Choose download folder' }));
  expect(api.chooseDirectory).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Offline mode' }).hasAttribute('disabled')).toBe(false));
  fireEvent.click(screen.getByRole('switch', { name: 'Offline mode' }));
  expect(api.offline).toHaveBeenCalledWith(true);
});

it('shows automatic offline mode without saving it', async () => {
  const { theiaStore } = await import('@theia/core');
  theiaStore.getState().updateSettings({ offlineMode: false });
  bridge().state.mockResolvedValue({ directory: '/downloads', offline: true, savedOffline: false, items: [] });
  render(<DownloadSettings />);
  await screen.findByText('/downloads');
  expect(screen.getByRole('switch', { name: 'Offline mode' }).getAttribute('aria-checked')).toBe('true');
  expect(theiaStore.getState().settings.offlineMode).toBe(false);
});

it('hides Live TV when the desktop goes offline', async () => {
  const { App } = await import('../src/App');
  const { theiaStore } = await import('@theia/core');
  const api = bridge();
  api.state.mockResolvedValue({ directory: '/downloads', offline: true, items: [] });
  theiaStore.getState().updateSettings({ experimentalLiveTv: true, offlineMode: true });
  render(<App />);
  expect(screen.getByRole('button', { name: 'Downloads' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Live TV' })).toBeNull();
});

// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DownloadButtons, DownloadSettings } from '../src/components/Downloads';
import { MediaDetailModal } from '../src/components/MediaDetailModal';
import { DownloadManager } from '../src/components/DownloadManager';
import { BottomNav } from '../src/components/BottomNav';
import { LibraryView } from '../src/components/LibraryView';
import { type DownloadSnapshot, providerManager, theiaStore } from '@theia/core';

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
    setConcurrency: vi.fn().mockResolvedValue(undefined), offline: vi.fn().mockResolvedValue(undefined), pause: vi.fn(), retry: vi.fn().mockResolvedValue(undefined), remove: vi.fn(), playback: vi.fn() };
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
  fireEvent.click(screen.getByText('Download', { selector: 'summary' }));
  fireEvent.click(screen.getByRole('button', { name: 'Download season 1' }));
  await waitFor(() => expect(api.enqueue).toHaveBeenCalledTimes(1));
  expect(api.enqueue).toHaveBeenCalledWith(media, media.episodes[1], source, {
    audioLanguages: theiaStore.getState().settings.preferredLanguages,
    subtitleLanguages: theiaStore.getState().settings.preferredSubtitles,
  });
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
  expect(screen.getByRole('button', { name: 'Downloads' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Library' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('button', { name: 'Favorites' }).hasAttribute('disabled')).toBe(true);
  await screen.findByText('No downloads yet');
  expect(screen.queryByRole('button', { name: 'Live TV' })).toBeNull();
});

it('places saved downloads after Lists in Library and plays the saved file', async () => {
  const api = bridge();
  api.state.mockResolvedValue({ directory: '/downloads', offline: false, items: [
    { id: 'saved', media, source, status: 'completed', bytes: 1024, directory: '/downloads' },
  ] });
  api.playback.mockResolvedValue(source);
  const onPlay = vi.fn();
  render(<LibraryView onSelectMedia={vi.fn()} onPlay={onPlay} />);
  const sections = screen.getByRole('group', { name: 'Library sections' });
  expect(within(sections).getAllByRole('button').map(button => button.textContent))
    .toEqual(['Favorites', 'History', 'Lists', 'Downloads']);
  fireEvent.click(within(sections).getByRole('button', { name: 'Downloads' }));
  fireEvent.click(await screen.findByRole('button', { name: /Play offline: Show/ }));
  await waitFor(() => expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ id: media.id }), source, undefined));
});

it('keeps the header quiet until a download is queued and routes View all into Library', async () => {
  const api = bridge();
  const snapshot: DownloadSnapshot = { directory: '/downloads', offline: false, items: [] };
  api.state.mockImplementation(async () => ({ ...snapshot }));
  let refresh = () => {};
  api.subscribe.mockImplementation(listener => { refresh = listener; return () => {}; });
  const onOpenDownloads = vi.fn();
  render(<BottomNav activeTab="home" onChangeTab={vi.fn()} onOpenDownloads={onOpenDownloads} />);
  await waitFor(() => expect(api.subscribe).toHaveBeenCalledOnce());
  expect(screen.queryByRole('button', { name: /Downloads/ })).toBeNull();
  snapshot.items = [{ id: 'queued', media, source, status: 'queued', bytes: 0, directory: '/downloads' }];
  await act(async () => refresh());
  const trigger = await screen.findByRole('button', { name: 'Downloads: 1 active' });
  expect(trigger.compareDocumentPosition(screen.getByRole('button', { name: 'Theme' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'View all downloads' }));
  expect(onOpenDownloads).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('updates an open manager through pause and completion, and supports dismissal', async () => {
  const api = bridge();
  const snapshot: DownloadSnapshot = { directory: '/downloads', offline: false, items: [
    { id: 'active', media, source, status: 'downloading', bytes: 1048576, bytesPerSecond: 131072, transferPhase: 'audio', directory: '/downloads' },
  ] };
  api.state.mockImplementation(async () => ({ ...snapshot }));
  api.pause.mockResolvedValue(undefined);
  let refresh = () => {};
  api.subscribe.mockImplementation(listener => { refresh = listener; return () => {}; });
  render(<DownloadManager onViewAll={vi.fn()} />);
  const trigger = await screen.findByRole('button', { name: 'Downloads: 1 active' });
  fireEvent.click(trigger);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close download manager' }));
  expect(screen.getByText('1.0 MB')).toBeTruthy();
  expect(screen.getByText('128 KB/s')).toBeTruthy();
  expect(screen.getByText('Downloading audio')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Pause download: Show' }));
  expect(api.pause).toHaveBeenCalledWith('active');
  snapshot.items = [{ ...snapshot.items[0], status: 'paused' }];
  await act(async () => refresh());
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Resume download: Show' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Resume download: Show' }));
  expect(api.retry).toHaveBeenCalledWith('active');
  snapshot.items = [{ ...snapshot.items[0], status: 'completed' }];
  await act(async () => refresh());
  expect(screen.getByText('Ready to watch')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: /Downloads/ })).toBeNull();

  snapshot.items = [{ ...snapshot.items[0], status: 'downloading' }];
  await act(async () => refresh());
  fireEvent.click(await screen.findByRole('button', { name: 'Downloads: 1 active' }));
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('passes explicit HLS quality and language preferences without changing the playback source', async () => {
  const api = bridge();
  const hls = { ...source, format: 'hls' as const, quality: 'auto' };
  theiaStore.getState().updateSettings({ preferredLanguages: ['es'], preferredSubtitles: ['en'] });
  render(<DownloadButtons media={media} episode={media.episodes[0]} source={hls} />);
  fireEvent.click(screen.getByText('Download', { selector: 'summary' }));
  const quality = screen.getByRole('combobox', { name: 'Download quality' }) as HTMLSelectElement;
  expect(quality.value).toBe('best');
  expect(Array.from(quality.options, option => option.value)).toEqual(['best', '1080p', '720p', '480p', '360p']);
  fireEvent.click(screen.getByRole('button', { name: 'Download episode' }));
  await waitFor(() => expect(api.enqueue).toHaveBeenCalledWith(media, media.episodes[0], hls,
    { quality: 'best', audioLanguages: ['es'], subtitleLanguages: ['en'] }));
  expect(hls.quality).toBe('auto');
});

it('shows transfer speed only while a download is running in Library', async () => {
  const api = bridge();
  api.state.mockResolvedValue({ directory: '/downloads', offline: false, items: [
    { id: 'running', media, source, status: 'downloading', bytes: 1024, bytesPerSecond: 2 * 1024 * 1024, transferPhase: 'video', directory: '/downloads' },
    { id: 'saved', media, source, status: 'completed', bytes: 1024, bytesPerSecond: 999999, directory: '/downloads' },
  ] });
  render(<LibraryView section="downloads" onSelectMedia={vi.fn()} />);
  expect(await screen.findByText('2.0 MB/s')).toBeTruthy();
  expect(screen.getByText('Downloading video')).toBeTruthy();
  expect(screen.queryByText('977 KB/s')).toBeNull();
});

it('offers eight requests by default and saves the twelve-request setting', async () => {
  const api = bridge();
  render(<DownloadSettings />);
  const anime = screen.getByRole('combobox', { name: 'Anime' }) as HTMLSelectElement;
  expect(anime.disabled).toBe(true);
  expect(Array.from(anime.options, option => option.value)).toEqual(['1']);
  const select = screen.getByRole('combobox', { name: 'Shows and movies' }) as HTMLSelectElement;
  await waitFor(() => expect(select.disabled).toBe(false));
  expect(select.value).toBe('8');
  fireEvent.change(select, { target: { value: '1' } });
  expect(api.setConcurrency).toHaveBeenCalledWith(1);
  await waitFor(() => expect(select.disabled).toBe(false));
  fireEvent.change(select, { target: { value: '12' } });
  expect(api.setConcurrency).toHaveBeenCalledWith(12);
  await waitFor(() => expect(select.disabled).toBe(false));
  expect(screen.getByRole('option', { name: '16 (experimental)' })).toBeTruthy();
  fireEvent.change(select, { target: { value: '16' } });
  expect(api.setConcurrency).toHaveBeenCalledWith(16);
  expect(within(select).getAllByRole('option').map(option => option.getAttribute('value'))).toEqual(['1', '8', '12', '16']);
});
it('labels estimated totals and remaining time and displays a determinate progress bar', async () => {
  const api = bridge();
  api.state.mockResolvedValue({ directory: '/downloads', offline: false, items: [
    { id: 'progress', media, source, status: 'downloading', bytes: 1024 * 1024, totalBytes: 4 * 1024 * 1024,
      totalBytesEstimated: true, progress: .25, secondsRemaining: 120, bytesPerSecond: 1024, directory: '/downloads' },
  ] });
  render(<LibraryView section="downloads" onSelectMedia={vi.fn()} />);
  expect(await screen.findByText('1.0 MB / ~4.0 MB')).toBeTruthy();
  expect(screen.getByText('About 2 min left')).toBeTruthy();
  expect(screen.getByText('Estimated total')).toBeTruthy();
  expect(screen.getByRole('progressbar', { name: 'Download progress: Show' }).getAttribute('value')).toBe('0.25');
});
it('shows indeterminate progress and no fabricated ETA when the total or speed is unknown', async () => {
  const api = bridge();
  api.state.mockResolvedValue({ directory: '/downloads', offline: false, items: [
    { id: 'unknown', media, source, status: 'downloading', bytes: 0, bytesPerSecond: 0, directory: '/downloads' },
  ] });
  render(<LibraryView section="downloads" onSelectMedia={vi.fn()} />);
  const progress = await screen.findByRole('progressbar', { name: 'Download progress: Show' });
  expect(progress.hasAttribute('value')).toBe(false);
  expect(screen.getByText('Estimating time…')).toBeTruthy();
  expect(screen.queryByText('Estimated total')).toBeNull();
});

it('keeps download choices collapsed and dismisses them without losing quality', () => {
  bridge();
  render(<DownloadButtons media={media} episode={media.episodes[0]} source={{ ...source, format: 'hls' }} />);
  const trigger = screen.getByText('Download', { selector: 'summary' });
  const disclosure = trigger.closest('details')!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(trigger);
  expect(disclosure.open).toBe(true);
  const quality = screen.getByRole('combobox', { name: 'Download quality' });
  fireEvent.change(quality, { target: { value: '1080p' } });
  fireEvent.keyDown(quality, { key: 'Escape' });
  expect(disclosure.open).toBe(false);
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  expect((quality as HTMLSelectElement).value).toBe('1080p');
  fireEvent.pointerDown(document.body);
  expect(disclosure.open).toBe(false);
});

it('closes download choices before the title dialog on Escape', async () => {
  bridge();
  vi.spyOn(providerManager, 'resolveStreams').mockResolvedValue([source]);
  const onClose = vi.fn();
  render(<MediaDetailModal media={{ ...media, tmdbId: '1' }} isOpen onClose={onClose} onPlay={vi.fn()} />);
  const trigger = await screen.findByText('Download', { selector: 'summary' });
  fireEvent.click(trigger);
  expect(trigger.closest('details')!.open).toBe(true);
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(trigger.closest('details')!.open).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
});

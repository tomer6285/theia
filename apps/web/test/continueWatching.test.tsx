// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { mergeWatchBackup, theiaStore } from '@theia/core';
import type { MediaItem } from '@theia/core';
import { ContinueWatchingRail } from '../src/components/ContinueWatchingRail';

const media: MediaItem = {
  id: 'show', title: 'Example Show', type: 'series', year: '2024', rating: 8,
  genres: ['Drama'], episodes: [{ id: 'ep1', season: 1, episode: 1, title: 'Pilot' },
    { id: 'ep2', season: 1, episode: 2, title: 'Next episode' }],
};
const progress = { mediaId: media.id, episodeId: 'ep1', season: 1, episode: 1,
  positionSeconds: 90, durationSeconds: 6000, percentage: 1.5, completed: false, updatedAt: Date.now() };
beforeEach(() => {
  theiaStore.setState({ history: [], progress: {}, favorites: [] });
  theiaStore.getState().updateProgress(progress, media);
});
afterEach(cleanup);

it('shows early progress and resumes the saved episode, with discovery metadata removed', () => {
  const play = vi.fn();
  render(<ContinueWatchingRail onSelectMedia={vi.fn()} onQuickPlay={play} />);
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('2');
  expect(screen.getByText('Pilot')).toBeTruthy();
  expect(screen.queryByText('2024')).toBeNull();
  expect(screen.queryByText('Drama')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Resume Example Show S1 E1' }));
  expect(play).toHaveBeenCalledWith(media, 'ep1');
});

it('keeps saved progress and history when dismissed, and returns after watching again', () => {
  render(<ContinueWatchingRail onSelectMedia={vi.fn()} />);
  fireEvent.contextMenu(screen.getByRole('button', { name: 'View Example Show' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Add to favorites' }));
  expect(theiaStore.getState().isFavorite(media.id)).toBe(true);
  fireEvent.contextMenu(screen.getByRole('button', { name: 'View Example Show' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from Continue Watching' }));
  expect(screen.queryByText('Continue watching')).toBeNull();
  expect(theiaStore.getState().history).toHaveLength(1);
  expect(theiaStore.getState().getProgress(media.id, 'ep1')?.positionSeconds).toBe(90);
  cleanup();
  theiaStore.getState().updateProgress({ ...progress, positionSeconds: 120 }, media);
  render(<ContinueWatchingRail onSelectMedia={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Resume Example Show S1 E1' })).toBeTruthy();
});

it('groups JoJo releases, resumes the most recent part, and dismisses all parts together', () => {
  vi.useFakeTimers();
  try {
    const stardust: MediaItem = {
      ...media, id: 'anilist:20474', title: 'Stardust Crusaders',
      episodes: [{ id: 'stardust:1', season: 1, episode: 1, title: 'Stardust episode' }],
    };
    const stoneOcean: MediaItem = {
      ...media, id: 'anilist:131942', title: 'Stone Ocean', anime: { aniListId: '131942' },
      episodes: [{ id: 'stone-ocean:1', season: 1, episode: 1, title: 'Stone Ocean episode' }],
    };
    const steelBallRun: MediaItem = { ...media, id: 'anilist:190327', title: 'Steel Ball Run' };
    const store = theiaStore.getState();
    const stardustProgress = { ...progress, mediaId: stardust.id, episodeId: 'stardust:1' };
    const stoneOceanProgress = { ...progress, mediaId: stoneOcean.id, episodeId: 'stone-ocean:1' };
    store.updateProgress(stardustProgress, stardust);
    vi.setSystemTime(Date.now() + 1);
    store.updateProgress(stoneOceanProgress, stoneOcean);
    store.updateProgress({ ...progress, mediaId: steelBallRun.id, episodeId: 'steel-ball-run:1' }, steelBallRun);
    const select = vi.fn();
    const play = vi.fn();
    render(<ContinueWatchingRail onSelectMedia={select} onQuickPlay={play} />);

    const card = screen.getByRole('button', { name: "View JoJo's Bizarre Adventure" });
    expect(screen.getByText('Part 6 · Stone Ocean')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View Stardust Crusaders' })).toBeNull();
    fireEvent.click(card);
    expect(select).toHaveBeenCalledWith(stoneOcean, 'stone-ocean:1');
    fireEvent.click(screen.getByRole('button', { name: "Resume JoJo's Bizarre Adventure Part 6 · Stone Ocean S1 E1" }));
    expect(play).toHaveBeenCalledWith(stoneOcean, 'stone-ocean:1');

    fireEvent.contextMenu(card);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from Continue Watching' }));
    expect(screen.queryByRole('button', { name: "View JoJo's Bizarre Adventure" })).toBeNull();
    expect(screen.getByRole('button', { name: 'View Steel Ball Run' })).toBeTruthy();
    expect(theiaStore.getState().getProgress(stardust.id, 'stardust:1')?.positionSeconds).toBe(90);
    expect(theiaStore.getState().getProgress(stoneOcean.id, 'stone-ocean:1')?.positionSeconds).toBe(90);

    act(() => store.updateProgress(stardustProgress, stardust));
    expect(screen.getByRole('button', { name: "View JoJo's Bizarre Adventure" })).toBeTruthy();
    expect(screen.getByText('Part 3 · Stardust Crusaders')).toBeTruthy();
  } finally { vi.useRealTimers(); }
});

it('offers the next episode with zero progress after completion', () => {
  theiaStore.getState().updateProgress({ ...progress, positionSeconds: 6000, completed: true }, media);
  const play = vi.fn();
  render(<ContinueWatchingRail onSelectMedia={vi.fn()} onQuickPlay={play} />);
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
  fireEvent.click(screen.getByRole('button', { name: 'Play Example Show S1 E2' }));
  expect(play).toHaveBeenCalledWith(media, 'ep2');
});

it('opens from the keyboard and restores focus on Escape', () => {
  render(<ContinueWatchingRail onSelectMedia={vi.fn()} />);
  const card = screen.getByRole('button', { name: 'View Example Show' });
  fireEvent.keyDown(card, { key: 'F10', shiftKey: true });
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Add to favorites' }), { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(card);
});

it('opens on touch hold without selecting the title, and cancels a scrolling gesture', () => {
  vi.useFakeTimers();
  const select = vi.fn();
  try {
    render(<ContinueWatchingRail onSelectMedia={select} />);
    const card = screen.getByRole('button', { name: 'View Example Show' });
    const pointer = (type: string, x: number) => {
      const event = new Event(type, { bubbles: true });
      Object.assign(event, { pointerType: 'touch', clientX: x, clientY: 50 });
      fireEvent(card, event);
    };
    pointer('pointerdown', 50);
    pointer('pointermove', 80);
    act(() => vi.advanceTimersByTime(600));
    expect(screen.queryByRole('menu')).toBeNull();
    pointer('pointerdown', 50);
    act(() => vi.advanceTimersByTime(500));
    expect(screen.getByRole('menu')).toBeTruthy();
    pointer('pointerup', 50);
    fireEvent.click(card);
    expect(select).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('opens details from the title without starting playback', () => {
  const select = vi.fn();
  const play = vi.fn();
  render(<ContinueWatchingRail onSelectMedia={select} onQuickPlay={play} />);
  fireEvent.click(screen.getByRole('button', { name: 'View Example Show' }));
  expect(select).toHaveBeenCalledWith(media, 'ep1');
  expect(play).not.toHaveBeenCalled();
});

it('uses the episode picker’s completion record when history still has a partial checkpoint', () => {
  const historyEntry = theiaStore.getState().history[0];
  const watched = { ...progress, completed: true, percentage: 100, positionSeconds: 6000,
    updatedAt: progress.updatedAt + 1 };
  mergeWatchBackup({ progress: { ep1: watched }, favorites: [],
    history: [{ ...historyEntry, progress: watched, lastWatchedAt: historyEntry.lastWatchedAt }] });
  expect(theiaStore.getState().history[0].progress.completed).toBe(false);
  expect(theiaStore.getState().getProgress(media.id, 'ep1')?.completed).toBe(true);
  const play = vi.fn();
  render(<ContinueWatchingRail onSelectMedia={vi.fn()} onQuickPlay={play} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play Example Show S1 E2' }));
  expect(play).toHaveBeenCalledWith(media, 'ep2');
});

it('offers Play on the immediate successor during a rewatch', () => {
  const show = { ...media, episodes: [...media.episodes!, { id: 'ep3', season: 1, episode: 3, title: 'Third' }] };
  const store = theiaStore.getState();
  store.updateProgress({ ...progress, episodeId: 'ep2', episode: 2, completed: true }, show);
  store.updateProgress({ ...progress, completed: true }, show);
  const play = vi.fn();
  render(<ContinueWatchingRail onSelectMedia={vi.fn()} onQuickPlay={play} />);
  fireEvent.click(screen.getByRole('button', { name: 'Play Example Show S1 E2' }));
  expect(play).toHaveBeenCalledWith(show, 'ep2');
});

it('prefers the show banner to the episode still on Home', () => {
  const series = { ...media, background: '/banner.jpg', poster: '/poster.jpg',
    episodes: [{ id: 'ep1', season: 1, episode: 1, title: 'Pilot', thumbnail: '/still.jpg' }] };
  theiaStore.setState({ history: [{ media: series, progress, lastWatchedAt: Date.now() }] });
  render(<ContinueWatchingRail onSelectMedia={vi.fn()} />);
  const image = screen.getByRole('button', { name: 'View Example Show' }).querySelector('img');
  expect(image?.getAttribute('src')).toBe('/banner.jpg');
  fireEvent.error(image!);
  expect(image?.getAttribute('src')).toBe('/poster.jpg');
});

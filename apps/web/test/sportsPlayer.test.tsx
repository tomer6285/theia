// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SportsPlayer } from '../src/components/SportsPlayer';
import * as sports from '../src/sports/replays';
import { initialReplaySource, nextReplaySource, replayChoices } from '../src/sports/playback';
const replay: sports.SportsReplay = { id: 'nhl-fixture', url: 'https://hockeyreplays.com/game', title: 'Ducks @ Oilers - NHL Regular Season - Full Game Replay - December 20, 2026', date: '2026-12-20', league: 'NHL' };
const sources = [
  { label: 'Server #1', url: 'https://ok.ru/videoembed/1' },
  { label: 'Server #2', url: 'https://other.example/e/2' },
];
function mockSources(items: sports.ReplaySource[]) {
  return vi.spyOn(sports, 'createReplaySourceLoader').mockReturnValue({ initial: vi.fn().mockResolvedValue(items), more: vi.fn().mockResolvedValue(items), hasMore: () => false });
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); delete window.theiaElectron; });
it('opens a fullscreen player and selects the first full replay automatically', async () => {
  mockSources(sources);
  const onBack = vi.fn();
  render(<SportsPlayer replay={replay} onBack={onBack} />);
  expect(screen.getByRole('dialog').className).toContain('sports-cinema');
  expect(screen.getByRole('heading', { name: 'Ducks @ Oilers' })).toBeTruthy();
  expect((await screen.findByTitle('Server #1 replay player')).getAttribute('src')).toBe('https://ok.ru/videoembed/1?autoplay=1');
  fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
  expect(onBack).toHaveBeenCalledOnce();
});
it('tries alternatives without looping and offers recovery after all sources fail', async () => {
  mockSources(sources);
  render(<SportsPlayer replay={replay} onBack={vi.fn()} />);
  await screen.findByTitle('Server #1 replay player');
  fireEvent.click(screen.getByRole('button', { name: 'Try another source' }));
  await screen.findByTitle('Server #2 replay player');
  fireEvent.click(screen.getByRole('button', { name: 'Try another source' }));
  expect(screen.getByRole('alert').textContent).toContain('No other sources');
  expect(screen.queryByTitle('Server #1 replay player')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByTitle('Server #2 replay player')).toBeTruthy();
});
it('falls back on initial timeout but never times out an already loaded frame', async () => {
  vi.useFakeTimers();
  mockSources(sources);
  await act(async () => { render(<SportsPlayer replay={replay} onBack={vi.fn()} />); });
  expect(screen.getByTitle('Server #1 replay player')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(20001); });
  const frame = screen.getByTitle('Server #2 replay player');
  fireEvent.load(frame);
  await act(async () => { await vi.advanceTimersByTimeAsync(21000); });
  expect(screen.getByTitle('Server #2 replay player')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});
it('falls back on a desktop HTTP failure, ignores stale reports and cleans up monitoring', async () => {
  mockSources(sources);
  const reports: Array<(report: { type: string }) => void> = [];
  const stops: Array<ReturnType<typeof vi.fn>> = [];
  window.theiaElectron = { isElectron: true, platform: 'linux', sports: {
    readPage: vi.fn(), cancel: vi.fn(), watchPlayer: (_id, _url, listener) => {
      reports.push(listener); const stop = vi.fn(); stops.push(stop);
      listener({ type: 'watching' }); return stop;
    },
  } };
  const app = render(<SportsPlayer replay={replay} onBack={vi.fn()} />);
  await screen.findByTitle('Server #1 replay player');
  fireEvent.load(screen.getByTitle('Server #1 replay player'));
  act(() => reports[0]({ type: 'failed' }));
  await screen.findByTitle('Server #2 replay player');
  expect(stops[0]).toHaveBeenCalledOnce();
  act(() => reports[0]({ type: 'failed' }));
  expect(screen.queryByRole('alert')).toBeNull();
  app.unmount();
  expect(stops[1]).toHaveBeenCalledOnce();
});
it('keeps later parts and condensed games out of automatic full-replay fallback', () => {
  const choices = replayChoices([
    { label: 'Condensed Game', url: 'https://host.example/condensed' },
    { label: 'Part 2', url: 'https://host.example/part2' },
    { label: 'Part 1', url: 'https://host.example/part1' }, ...sources,
  ]);
  expect(initialReplaySource(choices)!.url).toBe(sources[0].url);
  const failed = new Set(sources.map(source => source.url));
  expect(nextReplaySource(choices, choices[0], failed)?.label).toBe('Part 1');
  failed.add('https://host.example/part1');
  expect(nextReplaySource(choices, choices[0], failed)).toBeUndefined();
  const laterPart = choices.find(source => source.part === 2)!;
  failed.add(laterPart.url);
  expect(nextReplaySource(choices, laterPart, failed)).toBeUndefined();
});
it('provides source choice, separate part labels and Escape returns to the player first', async () => {
  mockSources([...sources, { label: 'Part 2', url: 'https://host.example/part2' }]);
  const onBack = vi.fn();
  render(<SportsPlayer replay={replay} onBack={onBack} />);
  await screen.findByTitle('Server #1 replay player');
  fireEvent.click(screen.getByRole('button', { name: 'Choose source', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: /Part 2/ }));
  expect(await screen.findByTitle('Part 2 replay player')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Choose source', exact: true }));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Replay sources' })).toBeNull();
  expect(onBack).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onBack).toHaveBeenCalledOnce();
});

it('starts a known source immediately and resolves another only when fallback is needed', async () => {
  let moreAvailable = true;
  const more = vi.fn(async () => { moreAvailable = false; return sources; });
  vi.spyOn(sports, 'createReplaySourceLoader').mockReturnValue({ initial: vi.fn().mockResolvedValue([sources[0]]), more, hasMore: () => moreAvailable });
  render(<SportsPlayer replay={replay} onBack={vi.fn()} />);
  await screen.findByTitle('Server #1 replay player');
  expect(more).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Try another source' }));
  await screen.findByTitle('Server #2 replay player');
  expect(more).toHaveBeenCalledOnce();
});

// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DefaultStorageAdapter, setStorageAdapter, theiaStore } from '@theia/core';
import * as core from '@theia/core';
import { App } from '../src/App';
import * as sports from '../src/sports/replays';
vi.mock('../src/components/HomeView', () => ({ HomeView: () => <h1>Home</h1> }));
const replay: sports.SportsReplay = { id: 'game', title: 'Pacers vs Clippers', league: 'NBA', date: '2026-12-20', url: 'https://basketballreplays.net/pacers-vs-clippers' };
beforeEach(async () => {
  localStorage.clear();
  await setStorageAdapter(new DefaultStorageAdapter());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('parses BasketballReplays cards and pagination, and rejects challenge pages', () => {
  const card = `<div class="h_post"><div class="h_post_img"><img src="/_pu/game.png"></div>
    <div class="h_post_title"><a href="/pacers-vs-clippers">Pacers vs Clippers - NBA - 20 December 2026</a></div></div>`;
  const page = sports.parseReplayCatalog(card + card + `<a class="swchItem swchItem-next" href="/?page2">»</a>`);
  expect(page.items).toEqual([{ id: replay.url, url: replay.url, title: 'Pacers vs Clippers - NBA - 20 December 2026', league: 'NBA', date: replay.date, image: 'https://basketballreplays.net/_pu/game.png' }]);
  expect(page.next).toBe('https://basketballreplays.net/?page2');
  expect(() => sports.parseReplayCatalog('<h1>Verify you are human</h1>')).toThrow();
});

it('parses Basketball Video listings and both sites’ search layouts', () => {
  const page = sports.parseReplayCatalog(`<div class="short_item"><div class="poster"><img src="/_pu/game.jpg"></div>
    <h3><a href="/wnba-game">Dream vs Valkyries - WNBA - October 31, 2026</a></h3>
    <div class="short_cat">WNBA</div></div><a class="swchItem-next" href="/wnba-video?page2">»</a>`, sports.BASKETBALL_VIDEO);
  expect(page.items[0]).toMatchObject({ league: 'WNBA', date: '2026-10-31', image: 'https://basketball-video.com/_pu/game.jpg' });
  expect(page.next).toBe('https://basketball-video.com/wnba-video?page2');
  const search = `<table class="eBlock"><tr><td><div class="eTitle"><a href="/warriors">Warriors - NBA - 12 November 2024</a></div></td></tr></table>`;
  expect(sports.parseReplayCatalog(search).items[0]).toMatchObject({ league: 'NBA', date: '2024-11-12' });
  expect(sports.parseReplayCatalog(`<div class="statvidp">${search}</div>`, sports.BASKETBALL_VIDEO).items).toHaveLength(1);
});

it('reads player embeds, deduplicates them, and ignores ads and unsafe links', () => {
  const html = `<iframe src="https://ads.example/ad"></iframe><div class="h_post_full"><p>Server #1</p>
    <div class="video-responsive"><iframe src="//ok.ru/videoembed/123"></iframe></div>
    <div class="video-responsive"><iframe src="//ok.ru/videoembed/123"></iframe></div>
    <div class="video-responsive"><iframe src="javascript:alert(1)"></iframe></div>
    <div class="video-responsive"><iframe src="https://user:pass@host.example/e/game"></iframe></div>
    <div class="video-responsive"><iframe src="https://localhost/e/game"></iframe></div></div>`;
  expect(sports.parseReplaySources(html)).toEqual([{ url: 'https://ok.ru/videoembed/123', label: 'Server #1' }]);
});

it.each(['NBA', 'NFL', 'MLB'] as const)('keeps %s opt-in and out of watch history and Trakt', async league => {
  const game = league === 'NFL' ? { ...replay, league, title: 'Lions vs Vikings', url: 'https://nfl-video.com/lions-vs-vikings' } : league === 'MLB' ? { ...replay, league, title: 'Brewers vs Rays', url: 'https://mlblive.net/brewers-vs-rays' } : replay;
  vi.spyOn(sports, 'loadReplayCatalog').mockResolvedValue({ items: [game] });
  vi.spyOn(sports, 'loadReplaySources').mockResolvedValue([{ url: 'https://vidaraa.cc/e/game', label: 'Full replay 1' }]);
  const adapter = new DefaultStorageAdapter();
  await setStorageAdapter(adapter);
  const app = render(<App />);
  expect(screen.queryByRole('button', { name: 'Sports' })).toBeNull();
  expect(sports.loadReplayCatalog).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Settings', exact: true }));
  fireEvent.click(screen.getByRole('switch', { name: 'Sports tab' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  await waitFor(() => expect(theiaStore.getState().settings.experimentalSports).toBe(true));
  app.unmount();
  await setStorageAdapter(adapter);
  expect(theiaStore.getState().settings.experimentalSports).toBe(true);
  const before = theiaStore.getState();
  const track = vi.spyOn(core, 'trackTraktPlayback');
  const updateProgress = vi.spyOn(before, 'updateProgress');
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Sports', exact: true }));
  if (league !== 'NBA') fireEvent.click(await screen.findByRole('button', { name: league, exact: true }));
  fireEvent.click(await screen.findByRole('button', { name: `Watch ${game.title}` }));
  fireEvent.click(await screen.findByRole('button', { name: 'Full replay 1' }));
  expect(screen.getByTitle(`${game.title}: Full replay 1`).getAttribute('src')).toBe('https://vidaraa.cc/e/game');
  window.dispatchEvent(new MessageEvent('message', { data: { event: 'timeupdate', currentTime: 2000, duration: 3000 }, origin: 'https://vidaraa.cc' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close replay' }));
  expect(theiaStore.getState().history).toEqual(before.history);
  expect(theiaStore.getState().progress).toEqual(before.progress);
  expect(track).not.toHaveBeenCalled();
  expect(updateProgress).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Settings', exact: true }));
  fireEvent.click(screen.getByRole('switch', { name: 'Sports tab' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(screen.queryByRole('button', { name: 'Sports', exact: true })).toBeNull();
});


it('routes NBA search to BasketballReplays, forwards the referer, and rejects off-provider pagination', async () => {
  const request = vi.spyOn(core, 'fetchProviderResponse').mockImplementation(async () => new Response(`<div id="allEntries"></div>`));
  await sports.loadReplayCatalog('NBA', 'warriors', new AbortController().signal);
  expect(request.mock.calls[0][0]).toBe('https://basketballreplays.net/search/?q=warriors');
  expect(request.mock.calls[0][1].headers).toMatchObject({ Referer: 'https://basketballreplays.net/' });
  await sports.loadReplayCatalog('WNBA', '', new AbortController().signal);
  expect(request.mock.calls[1][0]).toBe('https://basketball-video.com/wnba-video-fulll');
  await expect(sports.loadReplayCatalog('NBA', '', new AbortController().signal, 'https://other.example/page2')).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(2);
});

it('resolves Basketball Video intermediary pages while retaining working sources if one fails', async () => {
  const request = vi.spyOn(core, 'fetchProviderResponse').mockImplementation(async url => {
    if (url === 'https://basketball-video.com/game') return new Response(`<div class="fullstory"><p>Server #1</p><p><a class="su-button" href="https://nbaontv.com/game">Watch</a></p>
      <p>Server #2</p><p><a class="su-button" href="https://nhlgamestoday.com/game">Watch</a></p></div>`);
    if (url === 'https://nhlgamestoday.com/game') throw new Error('Offline');
    return new Response(`<div class="entry__article"><p>1080p</p><div class="yt-container"><iframe src="//ok.ru/videoembed/456"></iframe></div></div>`);
  });
  expect(await sports.loadReplaySources({ ...replay, url: 'https://basketball-video.com/game' }, new AbortController().signal))
    .toEqual([{ url: 'https://ok.ru/videoembed/456', label: 'Server #1 / 1080p' }]);
  expect(request).toHaveBeenCalledTimes(3);
});

it('shows a legitimate empty search as empty rather than as a connection failure', () => {
  expect(sports.parseReplayCatalog('<div class="search-no-results">Request returned no results</div>')).toEqual({ items: [], next: undefined });
});

it('keeps cancellation when leaving an intermediary replay request', async () => {
  const controller = new AbortController();
  vi.spyOn(core, 'fetchProviderResponse').mockImplementation(async () => {
    controller.abort();
    return new Response('<div class="fullstory"></div>');
  });
  await expect(sports.loadReplaySources({ ...replay, url: 'https://basketball-video.com/game' }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it('parses NFL listings, images and pagination without treating college football as basketball', () => {
  const page = sports.parseReplayCatalog(`<div class="short_item"><div class="poster"><img src="/_pu/game.jpg"></div>
    <h3><a href="/lions-vs-vikings">Detroit Lions vs. Minnesota Vikings - NFL Week 15 - December 20, 2026</a></h3>
    <div class="short_cat"><a href="/2026-full-game">NFL 2026-27</a></div></div>
    <div class="short_item"><h3><a href="/college-football-game">College Football - NCAA - December 19, 2026</a></h3></div>
    <a class="swchItem-next" href="/?page2">»</a>`, sports.NFL_VIDEO);
  expect(page.items[0]).toMatchObject({ league: 'NFL', date: '2026-12-20', image: 'https://nfl-video.com/_pu/game.jpg' });
  expect(page.items[1].league).toBe('College football');
  expect(page.next).toBe('https://nfl-video.com/?page2');
});

it('routes NFL search and pagination through the NFL provider with cancellation and referer', async () => {
  const request = vi.spyOn(core, 'fetchProviderResponse').mockImplementation(async () => new Response('<div id="allEntries"></div>'));
  const signal = new AbortController().signal;
  await sports.loadReplayCatalog('NFL', 'lions', signal);
  expect(request).toHaveBeenLastCalledWith('https://nfl-video.com/search/?q=lions', expect.objectContaining({ headers: expect.objectContaining({ Referer: 'https://nfl-video.com/' }) }), signal);
  await sports.loadReplayCatalog('NFL', 'lions', signal, 'https://nfl-video.com/search/?q=lions&p=2');
  expect(request.mock.calls[1][0]).toBe('https://nfl-video.com/search/?q=lions&p=2');
  await expect(sports.loadReplayCatalog('NFL', '', signal, 'https://basketballreplays.net/?page2')).rejects.toThrow();
});

it('resolves NFL server and condensed-game links with their inline labels', async () => {
  vi.spyOn(core, 'fetchProviderResponse').mockImplementation(async url => {
    if (url === 'https://nfl-video.com/lions-vs-vikings') return new Response(`<article class="fullstory">
      <p><span>Server #1 OK</span><br><a class="su-button" href="https://nhlgamestoday.com/game">Watch</a></p>
      <p><span>Condensed Game</span><br><a class="su-button" href="https://nbaontv.com/game">FM</a></p></article>`);
    return new Response(`<div class="entry__article"><p>1080p</p><div class="yt-container"><iframe src="https://ok.ru/videoembed/${String(url).includes('nbaontv') ? 'condensed' : 'full'}"></iframe></div></div>`);
  });
  const sources = await sports.loadReplaySources({ ...replay, league: 'NFL', url: 'https://nfl-video.com/lions-vs-vikings' }, new AbortController().signal);
  expect(sources).toEqual([
    { url: 'https://ok.ru/videoembed/full', label: 'Server #1 OK / 1080p' },
    { url: 'https://ok.ru/videoembed/condensed', label: 'Condensed Game / FM / 1080p' },
  ]);
});

it('never uses neighboring ad scripts as player labels', () => {
  expect(sports.parseReplaySources(`<div class="entry__article"><script>adCode()</script>
    <div class="yt-container"><iframe src="https://ok.ru/videoembed/full"></iframe></div></div>`))
    .toEqual([{ url: 'https://ok.ru/videoembed/full', label: 'Replay 1' }]);
});

it('parses MLB listings, dates, artwork and search pagination', () => {
  const page = sports.parseReplayCatalog(`<div class="short_item"><div class="poster"><img src="/_pu/game.jpg"></div>
    <h3><a href="/brewers-vs-rays">Brewers @ Rays - MLB Full Game Replay - October 28, 2026</a></h3><div class="short_cat">MLB 2026</div></div>
    <a class="swchItem-next" href="/?page2">»</a>`, sports.MLB_LIVE);
  expect(page.items[0]).toMatchObject({ league: 'MLB', date: '2026-10-28', url: 'https://mlblive.net/brewers-vs-rays', image: 'https://mlblive.net/_pu/game.jpg' });
  expect(page.next).toBe('https://mlblive.net/?page2');
});

it('routes MLB listings, search and pagination only through MLB Live', async () => {
  const request = vi.spyOn(core, 'fetchProviderResponse').mockImplementation(async () => new Response('<div id="allEntries"></div>'));
  const signal = new AbortController().signal;
  await sports.loadReplayCatalog('MLB', '', signal);
  expect(request.mock.calls[0][0]).toBe('https://mlblive.net/');
  await sports.loadReplayCatalog('MLB', 'brewers', signal);
  expect(request).toHaveBeenLastCalledWith('https://mlblive.net/search/?q=brewers', expect.objectContaining({ headers: expect.objectContaining({ Referer: 'https://mlblive.net/' }) }), signal);
  await sports.loadReplayCatalog('MLB', '', signal, 'https://mlblive.net/?page2');
  expect(request.mock.calls[2][0]).toBe('https://mlblive.net/?page2');
  await expect(sports.loadReplayCatalog('MLB', '', signal, 'https://nfl-video.com/?page2')).rejects.toThrow();
});

it('loads MLB embeds and turns multipart Dailymotion links into separate player sources', async () => {
  vi.spyOn(core, 'fetchProviderResponse').mockResolvedValue(new Response(`<div class="fullstory">
    <p>Server #1</p><div class="video-responsive"><iframe src="//ok.ru/videoembed/full"></iframe></div>
    <p>Server #2 DM<br><a class="su-button" href="https://www.dailymotion.com/video/xpart1">Part 1</a></p>
    <p><a class="su-button" href="https://www.dailymotion.com/video/xpart2">Part 2</a></p>
    <p><a class="su-button" href="https://www.dailymotion.com.evil.example/video/xpart3">Part 3</a></p></div>`));
  expect(await sports.loadReplaySources({ ...replay, league: 'MLB', url: 'https://mlblive.net/brewers-vs-rays' }, new AbortController().signal)).toEqual([
    { url: 'https://ok.ru/videoembed/full', label: 'Server #1' },
    { url: 'https://www.dailymotion.com/embed/video/xpart1', label: 'Server #2 DM / Part 1' },
    { url: 'https://www.dailymotion.com/embed/video/xpart2', label: 'Part 2' },
  ]);
});

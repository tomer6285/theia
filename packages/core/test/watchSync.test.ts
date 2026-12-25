import { describe, expect, it, vi } from 'vitest';
import type { MediaItem, WatchProgress } from '../src/types';

const movie: MediaItem = { id: 'tt12345', title: 'Example', type: 'movie' };
const sample: WatchProgress = {
  mediaId: movie.id, positionSeconds: 25, durationSeconds: 100, percentage: 25, completed: false, updatedAt: 1000,
};

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

describe('watch sync', () => {
  it('round-trips watch records, leaves settings intact, and keeps newer resume positions and dismissals', async () => {
    vi.resetModules();
    const { exportWatchBackup, importWatchBackup, readWatchBackup, theiaStore } = await import('../src/storage');
    const state = theiaStore.getState();
    state.updateSettings({ autoPlayNext: false });
    state.updateProgress(sample, movie);
    state.toggleFavorite(movie);
    const raw = exportWatchBackup();
    expect(JSON.parse(raw)).not.toHaveProperty('settings');
    state.updateProgress({ ...sample, positionSeconds: 12, updatedAt: 2000 }, movie);
    state.dismissContinueWatching(movie.id);
    expect(() => readWatchBackup(raw.replace('"version": 2', '"version": 3'))).toThrow();
    importWatchBackup(readWatchBackup(raw));
    expect(theiaStore.getState().getProgress(movie.id)?.positionSeconds).toBe(12);
    expect(theiaStore.getState().history[0].dismissedFromContinueWatching).toBe(true);
    expect(theiaStore.getState().favorites).toEqual([movie]);
    expect(theiaStore.getState().settings.autoPlayNext).toBe(false);
  });

  it.each([
    ['http://localhost:3000/', true, true],
    ['http://localhost:3000/', false, false],
    ['http://localhost:3000', true, false],
    ['http://localhost:3001/', true, false],
    ['http://localhost:3000/settings', true, false],
    ['http://localhost:3000/?code=test', true, false],
    ['http://127.0.0.1:3000/', true, false],
    ['http://localhost.example.com:3000/', true, false],
    ['https://example.com/', false, true],
  ])('checks Trakt redirect %s with localhost opt-in %s', async (redirectUri, allowLocalhostRedirect, available) => {
    vi.resetModules();
    const { configureTrakt, traktStatus } = await import('../src/storage');
    await configureTrakt({
      clientId: 'client-id', redirectUri, allowLocalhostRedirect,
      credentials: memoryStorage(), storage: memoryStorage(),
      authorize: async () => undefined,
      makeProof: async () => ({ state: 'correct', verifier: 'verifier', challenge: 'challenge' }),
    });
    expect(traktStatus.getState().available).toBe(available);
  });

  it.each([
    'https://example.com/settings',
    'http://localhost:3000/',
  ])('validates OAuth state, pulls resume progress, and uploads existing favorites via %s', async (redirectUri) => {
    vi.resetModules();
    const {
      configureTrakt, connectTrakt, disconnectTrakt, finishTraktAuthorization, syncTrakt,
      addProfile, DEFAULT_PROFILE_ID, selectProfile, theiaStore, traktResumePosition,
    } = await import('../src/storage');
    const date = new Date().toISOString();
    const remoteMovie = { title: movie.title, ids: { imdb: movie.id, trakt: 1 } };
    let remoteFavorite = false;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/oauth/token') {
        expect(url.host).toBe('auth.trakt.tv');
        expect(JSON.parse(String(init?.body))).toMatchObject({ code_verifier: 'verifier', grant_type: 'authorization_code' });
        return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
      }
      if (url.pathname === '/users/settings') return Response.json({ user: { ids: { slug: 'demo' } } });
      if (url.pathname === '/sync/last_activities') return Response.json({ all: date });
      if (url.pathname === '/sync/playback') return Response.json([{ id: 1, movie: remoteMovie, progress: 42, paused_at: date }]);
      if (url.pathname === '/sync/history') return Response.json([]);
      if (url.pathname === '/sync/favorites' && init?.method === 'POST') {
        expect(JSON.parse(String(init.body))).toEqual({ movies: [{ ids: { imdb: movie.id } }] });
        remoteFavorite = true;
        return Response.json({ added: { movies: 1 } });
      }
      if (url.pathname === '/sync/favorites') return Response.json(remoteFavorite ? [{ movie: remoteMovie }] : []);
      throw new Error(`Unexpected request: ${url.pathname}`);
    });
    const authorize = vi.fn(async () => undefined);
    await configureTrakt({
      clientId: 'client-id', redirectUri, credentials: memoryStorage(), storage: memoryStorage(), fetch, authorize,
      allowLocalhostRedirect: redirectUri === 'http://localhost:3000/',
      makeProof: async () => ({ state: 'correct', verifier: 'verifier', challenge: 'challenge' }),
    });
    try {
      theiaStore.getState().toggleFavorite(movie);
      await connectTrakt();
      expect(authorize).toHaveBeenCalledWith(expect.stringContaining('code_challenge_method=S256'), undefined);
      await expect(finishTraktAuthorization(redirectUri + '?code=code&state=wrong')).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
      await finishTraktAuthorization(redirectUri + '?code=code&state=correct');
      addProfile('Sam');
      selectProfile(theiaStore.getState().profiles[1].id);
      const samFavorite = { ...movie, id: 'tt56789' };
      theiaStore.getState().toggleFavorite(samFavorite);
      await syncTrakt(DEFAULT_PROFILE_ID);
      expect(theiaStore.getState().favorites).toEqual([samFavorite]);
      expect(theiaStore.getState().getProgress(movie.id)).toBeUndefined();
      selectProfile(DEFAULT_PROFILE_ID);
      expect(traktResumePosition(theiaStore.getState().getProgress(movie.id), 1000)).toBe(420);
      expect(remoteFavorite).toBe(true);
      expect(theiaStore.getState().favorites.map(item => item.id)).toEqual([movie.id]);
    } finally {
      await disconnectTrakt();
    }
  });

  it('keeps two Trakt accounts isolated across profile switches, callbacks, and reloads', async () => {
    vi.resetModules();
    let core = await import('../src/storage');
    const { DEFAULT_PROFILE_ID } = core;
    const credentials = memoryStorage();
    const storage = memoryStorage();
    const household = memoryStorage();
    await core.setStorageAdapter(household);

    const samMovie = { ...movie, id: 'tt56789', title: 'Another movie' };
    const remote = { primary: movie, sam: samMovie };
    const pushed: unknown[] = [];
    const scrobbled: unknown[] = [];
    const redirectUri = 'https://example.com/';
    const pausedAt = new Date(Date.now() - 60_000).toISOString();
    let state = 0;
    const config = {
      clientId: 'client-id', redirectUri, credentials, storage,
      makeProof: async () => ({ state: String(++state), verifier: 'verifier', challenge: 'challenge' }),
      authorize: async () => undefined,
      fetch: vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path === '/oauth/token') {
          const { code } = JSON.parse(String(init?.body));
          return Response.json({ access_token: code, refresh_token: code, expires_in: 3600 });
        }
        const account = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '');
        if (account !== 'primary' && account !== 'sam') throw new Error('Unexpected account');
        const item = remote[account];
        if (path === '/users/settings') return Response.json({ user: { ids: { uuid: account } } });
        if (path === '/sync/last_activities') return Response.json({ all: 'activity' });
        if (path === '/sync/playback') return Response.json([{
          id: 1, movie: { title: item.title, ids: { imdb: item.id, trakt: 1 } },
          progress: 42, paused_at: pausedAt,
        }]);
        if (path === '/sync/favorites' && init?.method === 'POST') {
          pushed.push({ account, body: JSON.parse(String(init.body)) });
          return Response.json({});
        }
        if (path === '/sync/history' || path === '/sync/favorites') return Response.json([]);
        if (path === '/scrobble/start') {
          scrobbled.push({ account, body: JSON.parse(String(init?.body)) });
          return Response.json({});
        }
        throw new Error(`Unexpected request: ${path}`);
      }),
    };

    await core.configureTrakt(config);
    core.theiaStore.getState().toggleFavorite(movie);
    await core.connectTrakt();
    await core.finishTraktAuthorization(`${redirectUri}?state=1&code=primary`);
    core.addProfile('Sam');
    const sam = core.theiaStore.getState().profiles[1].id;
    core.selectProfile(sam);
    expect(core.traktStatus.getState().connected).toBe(false);
    core.theiaStore.getState().toggleFavorite(samMovie);
    await core.connectTrakt();
    core.selectProfile(DEFAULT_PROFILE_ID);

    // A redirect can reload the app with the default profile selected.
    await core.syncTrakt();
    vi.resetModules();
    core = await import('../src/storage');
    await core.setStorageAdapter(household);
    await core.configureTrakt(config);
    await core.finishTraktAuthorization(`${redirectUri}?state=2&code=sam`);
    try {
      await core.syncAllTrakt();
      expect(pushed).toEqual([
        { account: 'primary', body: { movies: [{ ids: { imdb: movie.id } }] } },
        { account: 'sam', body: { movies: [{ ids: { imdb: samMovie.id } }] } },
      ]);
      expect(core.theiaStore.getState().getProgress(movie.id)?.percentage).toBe(42);
      expect(core.theiaStore.getState().getProgress(samMovie.id)).toBeUndefined();
      core.trackTraktPlayback('start', samMovie, undefined, 42, sam);
      await core.syncTrakt(sam);
      expect(scrobbled).toEqual([{ account: 'sam', body: { movie: { ids: { imdb: samMovie.id } }, progress: 42 } }]);
      core.selectProfile(sam);
      expect(core.traktStatus.getState().connected).toBe(true);
      expect(core.theiaStore.getState().getProgress(samMovie.id)?.percentage).toBe(42);
      expect(core.theiaStore.getState().getProgress(movie.id)).toBeUndefined();
      await core.syncAllTrakt();

      vi.resetModules();
      core = await import('../src/storage');
      await core.setStorageAdapter(household);
      await core.configureTrakt(config);
      expect(core.isTraktConnected(sam)).toBe(true);
      expect(core.isTraktConnected(DEFAULT_PROFILE_ID)).toBe(true);
      core.selectProfile(sam);
      await core.disconnectTrakt();
      expect(core.traktStatus.getState().connected).toBe(false);
      core.selectProfile(DEFAULT_PROFILE_ID);
      expect(core.traktStatus.getState().connected).toBe(true);
      expect(credentials.getItem('theia_trakt_sync_v1')).toContain('primary');
    } finally {
      await core.disconnectTrakt(sam);
      await core.disconnectTrakt(DEFAULT_PROFILE_ID);
    }
  });

});

it.each(['default', 'secondary'])('syncs matched anime progress both ways for the %s profile', async (profile) => {
  vi.resetModules();
  const { addProfile, selectProfile, configureTrakt, connectTrakt, disconnectTrakt, finishTraktAuthorization, syncTrakt, theiaStore, trackTraktPlayback } =
    await import('../src/storage');
  const media: MediaItem = { id: 'anilist:1', title: 'Cowboy Bebop', type: 'series', anime: { aniListId: '1' } };
  const episode = { id: 'anilist:1:1:2', season: 1, episode: 2, title: 'Stray Dog Strut' };
  const date = new Date(Date.now() - 1000).toISOString();
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const { pathname } = new URL(String(input));
    if (pathname === '/oauth/token') return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
    if (pathname === '/users/settings') return Response.json({ user: { ids: { slug: 'anime-example' } } });
    if (pathname === '/sync/last_activities') return Response.json({ all: date });
    if (pathname === '/sync/playback') return Response.json([{
      id: 1, show: { title: media.title, ids: { imdb: 'tt0213338', trakt: 1 } },
      episode: { season: 1, number: 2, ids: { trakt: 2 } }, progress: 42, paused_at: date,
    }]);
    if (pathname === '/sync/favorites' || pathname === '/sync/history') return Response.json([]);
    if (pathname === '/scrobble/pause') {
      expect(JSON.parse(String(init?.body))).toEqual({
        show: { ids: { imdb: 'tt0213338' } }, episode: { season: 1, number: 2 }, progress: 60,
      });
      return Response.json({});
    }
    throw new Error(`Unexpected Trakt request: ${pathname}`);
  });
  const redirectUri = 'https://example.com/';
  await configureTrakt({
    clientId: 'client-id', redirectUri, credentials: memoryStorage(), storage: memoryStorage(), fetch,
    authorize: async () => undefined,
    makeProof: async () => ({ state: 'correct', verifier: 'verifier', challenge: 'challenge' }),
  });
  if (profile === 'secondary') {
    addProfile('Anime viewer');
    selectProfile(theiaStore.getState().profiles[1].id);
  }
  try {
    theiaStore.getState().updateProgress({
      ...sample, updatedAt: 1, mediaId: 'tt0213338', episodeId: 'tt0213338:1:2', season: 1, episode: 2,
    }, { id: 'tt0213338', title: media.title, type: 'series' });
    await connectTrakt();
    await finishTraktAuthorization(redirectUri + '?code=code&state=correct');
    await syncTrakt();
    expect(theiaStore.getState().history.map(item => item.progress.episodeId)).toEqual([episode.id]);
    expect(theiaStore.getState().getProgress(media.id, episode.id)?.percentage).toBe(42);

    trackTraktPlayback('pause', { ...media, id: 'anilist:999999', anime: { aniListId: '999999' } },
      { ...episode, id: 'anilist:999999:1:2' }, 60);
    trackTraktPlayback('pause', media, episode, 60);
    await syncTrakt();
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/scrobble/pause'))).toHaveLength(1);
  } finally {
    await disconnectTrakt();
  }
});

it('maps anime seasons in both directions, reconciles old IMDb history, and backfills local progress', async () => {
  vi.resetModules();
  const core = await import('../src/storage');
  const anime: MediaItem = { id: 'anilist:131681', type: 'series', title: 'Attack on Titan Final Season Part 2',
    anime: { aniListId: '131681', miruroId: 'final-season' } };
  const series = { title: 'Attack on Titan', ids: { imdb: 'tt2560140', tmdb: 1429, trakt: 14290 } };
  const date = new Date(Date.now() - 1000).toISOString();
  const watched = { show: series, episode: { season: 4, number: 19, ids: { trakt: 419 } }, watched_at: date };
  const remote = { show: series, episode: { season: 4, number: 18, ids: { trakt: 418 } }, paused_at: date, progress: 45 };
  const posted: unknown[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/sync/last_activities') return Response.json({ all: date });
    if (url.pathname === '/sync/playback') return Response.json([remote]);
    if (url.pathname === '/sync/history' && init?.method === 'GET') return Response.json([watched]);
    if (url.pathname === '/sync/favorites') return Response.json([]);
    if (url.pathname === '/search/tmdb/1429') return Response.json([{ show: series }]);
    if (url.pathname === '/shows/14290/seasons/4/episodes/17') return Response.json({ season: 4, number: 17, ids: { trakt: 417 } });
    if (url.pathname === '/scrobble/pause') {
      posted.push(JSON.parse(String(init?.body)));
      return Response.json({});
    }
    throw new Error(`Unexpected Trakt request: ${url.pathname}`);
  });
  const redirectUri = 'https://example.com/';
  const store = core.theiaStore.getState();
  // Simulate history recorded before catalog sync shipped.
  store.updateProgress({ ...sample, mediaId: anime.id, episodeId: `${anime.id}:1:1`, season: 1, episode: 1 }, anime);
  store.updateProgress({ ...sample, mediaId: anime.id, episodeId: `${anime.id}:1:3`, season: 1, episode: 3,
    completed: true, positionSeconds: 100 }, anime);
  store.updateProgress({ ...sample, mediaId: 'tt2560140', episodeId: 'tt2560140:4:18', season: 4, episode: 18,
    resumeByPercentage: true }, { id: 'tt2560140', title: series.title, type: 'series' });
  const credentials = memoryStorage();
  credentials.setItem('theia_trakt_sync_v1', JSON.stringify({
    account: 'catalog-example',
    tokens: { access_token: 'access', refresh_token: 'refresh', expires_in: 3600, expiresAt: Date.now() + 3_600_000 },
  }));
  await core.configureTrakt({
    clientId: 'client-id', redirectUri, credentials, storage: memoryStorage(), fetch,
    authorize: async () => undefined, makeProof: async () => ({ state: 'correct', verifier: 'verifier', challenge: 'challenge' }),
  });
  try {
    await core.syncTrakt();
    expect(posted).toEqual([{
      show: { ids: { trakt: 14290 } }, episode: { season: 4, number: 17, ids: { trakt: 417 } }, progress: 25,
    }]);
    expect(core.theiaStore.getState().getProgress(anime.id, `${anime.id}:1:2`))
      .toMatchObject({ season: 1, episode: 2, percentage: 45, resumeByPercentage: true });
    expect(core.theiaStore.getState().getProgress('tt2560140', 'tt2560140:4:18')).toBeUndefined();
    expect(core.theiaStore.getState().history.map(item => item.progress.episodeId).sort())
      .toEqual([1, 2, 3].map(number => `${anime.id}:1:${number}`));
    expect(core.theiaStore.getState().history.find(item => item.progress.episode === 3)?.media.anime?.miruroId).toBe('final-season');
    await core.syncTrakt();
    expect(posted).toHaveLength(1);
  } finally { await core.disconnectTrakt(); }
});

it('uses a manually linked Trakt movie in both sync directions', async () => {
  vi.resetModules();
  const core = await import('../src/storage');
  const media: MediaItem = { id: 'miruro:manual-title', title: 'Manual anime movie', type: 'movie',
    anime: { miruroId: 'manual-title' } };
  const movie = { title: media.title, ids: { imdb: 'tt987654321', trakt: 23456 } };
  const date = new Date(Date.now() - 1000).toISOString();
  const requests: unknown[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    switch (new URL(String(input)).pathname) {
      case '/oauth/token': return Response.json({ access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
      case '/users/settings': return Response.json({ user: { ids: { slug: 'manual-example' } } });
      case '/sync/last_activities': return Response.json({ all: date });
      case '/sync/playback': return Response.json([{ id: 1, movie, paused_at: date, progress: 55 }]);
      case '/sync/history':
      case '/sync/favorites': return Response.json([]);
      case '/movies/manual-anime-movie': return Response.json(movie);
      case '/scrobble/pause':
        requests.push(JSON.parse(String(init?.body)));
        return Response.json({});
      default: throw new Error(`Unexpected Trakt request: ${String(input)}`);
    }
  });
  const redirectUri = 'https://example.com/';
  await core.configureTrakt({
    clientId: 'client-id', redirectUri, credentials: memoryStorage(), storage: memoryStorage(), fetch,
    authorize: async () => undefined, makeProof: async () => ({ state: 'correct', verifier: 'verifier', challenge: 'challenge' }),
  });
  core.theiaStore.getState().updateProgress({ ...sample, mediaId: media.id }, media);
  await core.connectTrakt();
  try {
    await core.finishTraktAuthorization(redirectUri + '?code=code&state=correct');
    await core.syncTrakt();
    await expect(core.linkAnimeToTrakt(media.id, 'https://example.com/movies/manual-anime-movie'))
      .rejects.toThrow('Paste the Trakt link for the movie.');
    await core.linkAnimeToTrakt(media.id, 'https://trakt.tv/movies/manual-anime-movie');
    expect(core.theiaStore.getState().history.map(item => item.media.id)).toEqual([media.id]);
    expect(core.theiaStore.getState().getProgress(media.id)?.percentage).toBe(55);
    expect(requests).toEqual([]);
    core.trackTraktPlayback('pause', media, undefined, 65);
    await core.syncTrakt();
    expect(requests).toEqual([{ movie: { ids: { trakt: 23456 } }, progress: 65 }]);
  } finally { await core.disconnectTrakt(); }
});

import { createStore } from 'zustand/vanilla';
import { animeTraktMatch, rekeyTraktAnime } from '../metadata/animeMappings';
import { animeCatalogTarget, animeFromExternal, loadAnimeTraktCatalog } from '../metadata/animeTraktCatalog';
import type { Episode, MediaItem, WatchHistoryItem, WatchProgress } from '../types';
import { DEFAULT_PROFILE_ID, getProfileState, mergeWatchBackup, migrateTraktAnimeHistory, removeSyncedHistory, theiaStore, type StorageAdapter } from './index';

const API = 'https://api.trakt.tv';
const AUTH = 'https://auth.trakt.tv';
const STORAGE = 'theia_trakt_sync_v1';
type Tokens = { access_token: string; refresh_token: string; expires_in: number; expiresAt: number };
type OAuthAttempt = { profileId?: string; state: string; verifier: string; startedAt: number };
export interface TraktPlatform {
  clientId: string;
  redirectUri: string;
  allowLocalhostRedirect?: boolean;
  credentials: StorageAdapter;
  storage: StorageAdapter;
  fetch?: typeof fetch;
  makeProof: () => Promise<{ state: string; verifier: string; challenge: string }>;
  authorize: (url: string, signal?: AbortSignal) => Promise<string | undefined>;
}
type PlaybackAction = 'start' | 'pause' | 'stop';
type TraktIds = { imdb?: string; tmdb?: number; trakt?: number };
type Target = { movie: { ids: TraktIds } } | {
  show: { ids: TraktIds }; episode: { season: number; number: number; ids?: TraktIds };
};
type RemoteMedia = { title: string; year?: number; ids: TraktIds };
type RemoteWatch = {
  id: number; movie?: RemoteMedia; show?: RemoteMedia;
  episode?: { season: number; number: number; ids: { trakt: number } };
};
type RemotePlayback = RemoteWatch & { progress: number; paused_at: string };
type RemoteHistory = RemoteWatch & { watched_at: string };
type RemoteFavorite = { movie?: RemoteMedia; show?: RemoteMedia };
type AnimeLink = { media: MediaItem; season?: number; episode?: number; target: Target };
type Mutation =
  | { kind: 'scrobble'; action: PlaybackAction; target: Target; progress: number; key: string; at: number; attemptedAt?: number; backfill?: boolean }
  | { kind: 'favorite'; media: MediaItem; add: boolean }
  | { kind: 'history'; target: Target; key: string; at: number; attemptedAt?: number; backfill?: boolean }
  | { kind: 'remove'; key: string; at: number };
type Journal = {
  queue: Mutation[];
  favorites: string[];
  history: Record<string, number>;
  playback: Record<string, number>;
  animeBackfillVersion?: string;
  animeLinks?: Record<string, AnimeLink>;
};

class TraktError extends Error {
  constructor(readonly status: number, readonly retryAfter: number) {
    super(status === 401 ? 'Reconnect your Trakt account.' : `Trakt request failed (${status}).`);
  }
}

const disconnected = { connected: false, syncing: false, lastSync: 0, error: '' };
export const traktStatus = createStore(() => ({ available: false, ...disconnected }));

type Connection = {
  platform: TraktPlatform; profileId: string; tokens: Tokens; account: string; journal: Journal;
  controller: AbortController;
  refresh?: Promise<void>; activityStamp?: string;
  targets?: Map<string, Target | null>;
  catalogIds?: Map<string, number | null>;
  backfillHistory?: Promise<RemoteHistory[]>;
  running?: Promise<void>; timer?: ReturnType<typeof setTimeout>; writes?: Promise<void>;
  applying: boolean; lastPull: number; retryDelay: number; retryAt: number;
};

let platform: TraktPlatform | undefined;
let restoring: Promise<void> | undefined;
let authorizing = false;
let completing = false;
const connections = new Map<string, Connection>();
const statuses = new Map<string, typeof disconnected>();
const disconnecting = new Map<string, Promise<void>>();
const activeProfile = () => theiaStore.getState().activeProfileId;
const profileExists = (id: string) => theiaStore.getState().profiles.some(profile => profile.id === id);
const credentialKey = (id: string) => id === DEFAULT_PROFILE_ID ? STORAGE
  : `${STORAGE}.profile.${Array.from(new TextEncoder().encode(id), byte => byte.toString(16).padStart(2, '0')).join('')}`;
const journalKey = (session: Connection) => session.profileId === DEFAULT_PROFILE_ID
  ? `${STORAGE}:${session.account}`
  : `${credentialKey(session.profileId)}:${session.account}`;

function setStatus(profileId: string, changes: Partial<typeof disconnected>) {
  if (!profileExists(profileId)) return;
  const status = { ...(statuses.get(profileId) ?? disconnected), ...changes };
  statuses.set(profileId, status);
  if (profileId === activeProfile()) traktStatus.setState(status);
}

function saveCredentials(session: Connection) {
  return session.platform.credentials.setItem(credentialKey(session.profileId),
    JSON.stringify({ tokens: session.tokens, account: session.account }));
}

const imdb = (id?: string) => typeof id === 'string' && /^tt\d+$/.test(id);
const keyOf = (progress: WatchProgress) => progress.episodeId || progress.mediaId;

function targetFor(media: MediaItem, episode?: { season?: number; episode?: number }): Target | undefined {
  const match = media.anime && animeTraktMatch(media.anime.aniListId, media.type);
  const id = media.anime ? match?.imdbId : media.imdbId || media.id;
  if (media.anime && !match) {
    const aniListId = media.anime.aniListId ?? /^anilist:(\d+)$/.exec(media.id)?.[1];
    if (!aniListId || (media.type === 'series' && (episode?.season !== 1 || episode.episode === undefined))) return;
    const mapped = animeCatalogTarget(aniListId, media.type, episode?.episode);
    if (!mapped) return;
    if (media.type === 'movie') return { movie: { ids: mapped.ids } };
    if (mapped.season !== undefined && mapped.episode !== undefined) {
      return { show: { ids: mapped.ids }, episode: { season: mapped.season, number: mapped.episode } };
    }
    return;
  }
  if (!id || !imdb(id)) return;
  if (media.type === 'movie') return { movie: { ids: { imdb: id } } };
  const { season, episode: number } = episode ?? {};
  if (season === undefined || number === undefined || !Number.isInteger(season) || !Number.isInteger(number)
    || season < 0 || number < 0) return;
  if (match && (!("episodes" in match) || season !== 1 || number < 1 || number > match.episodes)) return;
  return { show: { ids: { imdb: id } }, episode: { season, number } };
}

function mediaFrom(item: RemoteFavorite): MediaItem | undefined {
  const remote = item.movie ?? item.show;
  if (!remote || !imdb(remote.ids?.imdb)) return;
  const id = remote.ids.imdb!;
  return { id, imdbId: id, title: remote.title, year: remote.year?.toString(), type: item.movie ? 'movie' : 'series' };
}

function remoteIdentity(target: Target) {
  return 'movie' in target ? `movie:${target.movie.ids.trakt}` : `episode:${target.episode.ids?.trakt}`;
}

function linkedTarget(session: Connection | undefined, key: string, media: MediaItem, episode?: { season?: number; episode?: number }) {
  return session?.journal.animeLinks?.[key]?.target ?? targetFor(media, episode);
}

function watchFrom(item: RemoteWatch, session: Connection) {
  const original = mediaFrom(item);
  const remote = item.movie ?? item.show;
  if (!remote || (!item.movie && !item.episode)) return;
  let season = item.episode?.season;
  let episode = item.episode?.number;
  const originalKey = original && (item.episode
    ? `${original.id}:${item.episode.season}:${item.episode.number}` : original.id);
  const remoteKey = item.movie ? `movie:${item.movie.ids?.trakt}` : `episode:${item.episode?.ids?.trakt}`;
  const links = session.journal.animeLinks ?? {};
  for (const [key, link] of Object.entries(links)) {
    if (remoteIdentity(link.target) === remoteKey) {
      return { media: link.media, season: link.season, episode: link.episode,
        episodeId: link.media.type === 'series' ? key : undefined, key, originalKey };
    }
  }
  let media = original && rekeyTraktAnime(original, { season, episode });
  if (!media?.anime) {
    const tmdb = remote.ids.tmdb;
    const mapped = item.movie
      ? (tmdb && animeFromExternal(`tmdb_movie:${tmdb}`, 1))
        || (imdb(remote.ids.imdb) && animeFromExternal(`imdb_movie:${remote.ids.imdb}`, 1))
      : tmdb && episode !== undefined && animeFromExternal(`tmdb_show:${tmdb}:s${season}`, episode);
    if (mapped) {
      media = { ...original, id: mapped.id, title: remote.title, year: remote.year?.toString(),
        type: item.movie ? 'movie' : 'series', anime: { aniListId: mapped.id.slice('anilist:'.length) } };
      if (!item.movie) {
        season = 1;
        episode = mapped.episode;
      }
    }
  }
  if (!media) return;
  let episodeId = item.episode ? `${media.id}:${season}:${episode}` : undefined;
  if (links[episodeId || media.id]) {
    if (!original) return;
    media = original;
    season = item.episode?.season;
    episode = item.episode?.number;
    episodeId = item.episode ? originalKey : undefined;
  }
  return { media, episodeId, season, episode, key: episodeId || media.id, originalKey };
}

function matchesWatchKey(item: RemoteWatch, key: string, session: Connection): boolean {
  const watch = watchFrom(item, session);
  return watch?.key === key || watch?.originalKey === key;
}

function favoriteBody(media: MediaItem) {
  const match = media.anime && animeTraktMatch(media.anime.aniListId, media.type);
  const id = media.anime ? match?.imdbId : media.imdbId || media.id;
  if (!id || !imdb(id)) return;
  return { [media.type === 'movie' ? 'movies' : 'shows']: [{ ids: { imdb: id } }] };
}

async function saveJournal(session: Connection) {
  const key = journalKey(session);
  const raw = JSON.stringify(session.journal);
  const adapter = session.platform.storage;
  const result = session.writes ? session.writes.catch(() => {}).then(() => adapter.setItem(key, raw)) : adapter.setItem(key, raw);
  if (!result) return Promise.resolve();
  const pending = result.finally(() => { if (session.writes === pending) session.writes = undefined; });
  session.writes = pending;
  return pending;
}

async function send(config: TraktPlatform, url: string, init: RequestInit, parent?: AbortSignal) {
  if (theiaStore.getState().settings.offlineMode) throw new Error('Offline mode is on');
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent?.aborted) abort();
  parent?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 12000);
  try {
    return await (config.fetch ?? fetch)(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
    parent?.removeEventListener('abort', abort);
  }
}

async function exchange(config: TraktPlatform, grant: Record<string, string>, signal?: AbortSignal): Promise<Tokens> {
  const response = await send(config, `${AUTH}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: config.clientId, ...grant }),
  }, signal);
  if (response.status === 400 || response.status === 401) throw new TraktError(401, 0);
  if (!response.ok) throw new TraktError(response.status, Number(response.headers.get('Retry-After')) || 0);
  const tokens: Tokens = await response.json();
  if (!tokens.access_token || !tokens.refresh_token || !Number.isFinite(tokens.expires_in)) {
    throw new Error('Trakt returned an invalid authorization response.');
  }
  return { ...tokens, expiresAt: Date.now() + tokens.expires_in * 1000 };
}

async function request(session: Connection, path: string, method = 'GET', body?: unknown) {
  if (Date.now() >= session.tokens.expiresAt - 60000) {
    session.refresh ??= (async () => {
      const tokens = await exchange(session.platform, {
        grant_type: 'refresh_token', refresh_token: session.tokens.refresh_token,
      }, session.controller.signal);
      if (session.controller.signal.aborted) return;
      session.tokens = tokens;
      if (session.account) await saveCredentials(session);
    })().finally(() => { session.refresh = undefined; });
    await session.refresh;
  }
  const response = await send(session.platform, API + path, {
    method,
    headers: {
      'trakt-api-key': session.platform.clientId, 'trakt-api-version': '2',
      Authorization: `Bearer ${session.tokens.access_token}`, 'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, session.controller.signal);
  if (!response.ok) throw new TraktError(response.status, Number(response.headers.get('Retry-After')) || 0);
  return response;
}

async function pages<T>(session: Connection, path: string): Promise<T[]> {
  const result: T[] = [];
  for (let page = 1; ; page++) {
    const response = await request(session, `${path}${path.includes('?') ? '&' : '?'}page=${page}&limit=100`);
    const rows: T[] = await response.json();
    result.push(...rows);
    const count = response.headers.get('X-Pagination-Page-Count');
    if (count ? page >= Number(count) : rows.length < 100) return result;
  }
}

function createConnection(platform: TraktPlatform, profileId: string, tokens: Tokens, account: string): Connection {
  return {
    platform, profileId, tokens, account, journal: { queue: [], favorites: [], history: {}, playback: {} },
    controller: new AbortController(), applying: false, lastPull: 0, retryDelay: 0, retryAt: 0,
  };
}

async function restore(session: Connection, upload: boolean, signal?: AbortSignal) {
  const { platform: config, profileId } = session;
  const raw = await config.storage.getItem(journalKey(session));
  if (!profileExists(profileId) || disconnecting.has(profileId) || signal?.aborted) return;
  if (raw) session.journal = JSON.parse(raw) as Journal;
  await loadAnimeTraktCatalog();
  const state = getProfileState(profileId);
  if (!state || disconnecting.has(profileId) || signal?.aborted) return;
  const { journal } = session;
  if (upload) {
    const { history, favorites } = state;
    for (const { media, progress, lastWatchedAt } of history) {
      const key = keyOf(progress);
      const target = linkedTarget(session, key, media, progress);
      if (!target || progress.percentage < 1) continue;
      const backfill = Boolean(media.anime);
      journal.queue.push(progress.completed
        ? { kind: 'history', target, key, at: lastWatchedAt, backfill }
        : { kind: 'scrobble', action: 'pause', target, key, progress: progress.percentage, at: progress.updatedAt, backfill });
    }
    journal.queue.push(...favorites.filter(favoriteBody).map((media) => ({ kind: 'favorite' as const, media, add: true })));
    await saveJournal(session);
    if (!profileExists(profileId) || disconnecting.has(profileId) || signal?.aborted) return;
    await saveCredentials(session);
    if (!profileExists(profileId) || disconnecting.has(profileId) || signal?.aborted) {
      await config.credentials.removeItem(credentialKey(profileId));
      return;
    }
  }
  connections.set(profileId, session);
  setStatus(profileId, { ...disconnected, connected: true });
  schedule(session, 0);
}

export async function configureTrakt(config: TraktPlatform) {
  if (!config.clientId) return;
  const callback = new URL(config.redirectUri);
  const localhostRedirect = config.allowLocalhostRedirect && config.redirectUri === 'http://localhost:3000/';
  if ((!localhostRedirect && callback.protocol !== 'https:') || callback.username || callback.password || callback.hash || callback.search) return;
  if (platform) return restoring;
  platform = config;
  subscribeTraktProfiles();
  traktStatus.setState({ available: true });
  restoring = Promise.all(theiaStore.getState().profiles.map(async ({ id }) => {
    try {
      const raw = await config.credentials.getItem(credentialKey(id));
      if (raw) {
        const { tokens, account } = JSON.parse(raw) as { tokens: Tokens; account: string };
        await restore(createConnection(config, id, tokens, account), false);
      }
    } catch {
      setStatus(id, { error: 'Could not restore your Trakt connection. Connect again.' });
    }
  })).then(() => {});
  await restoring;
}

export async function finishTraktAuthorization(callback: string, signal?: AbortSignal) {
  const config = platform;
  if (!config || completing || signal?.aborted) return;
  completing = true;
  let profileId = activeProfile();
  try {
    await restoring;
    const raw = await config.credentials.getItem(`${STORAGE}:oauth`);
    const attempt: OAuthAttempt | undefined = raw ? JSON.parse(raw) : undefined;
    const url = new URL(callback);
    const expected = new URL(config.redirectUri);
    if (!attempt || Date.now() - attempt.startedAt > 10 * 60 * 1000
      || url.protocol !== expected.protocol || url.host !== expected.host || url.pathname !== expected.pathname
      || url.searchParams.get('state') !== attempt.state) throw new Error('Trakt authorization was cancelled or expired.');
    profileId = attempt.profileId ?? DEFAULT_PROFILE_ID;
    await config.credentials.removeItem(`${STORAGE}:oauth`);
    if (!profileExists(profileId) || connections.has(profileId) || disconnecting.has(profileId) || signal?.aborted) return;
    const code = url.searchParams.get('code');
    if (!code) throw new Error('Trakt authorization was cancelled.');
    const tokens = await exchange(config, {
      grant_type: 'authorization_code', code, redirect_uri: config.redirectUri, code_verifier: attempt.verifier,
    }, signal);
    const session = createConnection(config, profileId, tokens, '');
    const response = await request(session, '/users/settings');
    const settings = await response.json();
    const account = settings.user?.ids?.uuid ?? settings.user?.ids?.slug;
    if (typeof account !== 'string' || !account) throw new Error('Could not identify your Trakt account.');
    if (signal?.aborted || !profileExists(profileId)) return;
    if ([...connections.values()].some(connection => connection.account === account)) {
      throw new Error('This Trakt account is already connected to another profile. Sign in to a different Trakt account in your browser and try again.');
    }
    session.account = account;
    await restore(session, true, signal);
  } catch (error) {
    if (!signal?.aborted) reportTraktError(error, profileId);
    throw error;
  } finally {
    completing = false;
  }
}

export async function connectTrakt(signal?: AbortSignal) {
  const config = platform;
  const profileId = activeProfile();
  if (!config || signal?.aborted) return;
  await restoring;
  await disconnecting.get(profileId);
  if (connections.has(profileId) || signal?.aborted || !profileExists(profileId)) return;
  if (authorizing || completing) throw new Error('A Trakt sign-in is already in progress.');
  authorizing = true;
  let savedAttempt = false;
  try {
    const { state, verifier, challenge } = await config.makeProof();
    if (signal?.aborted || !profileExists(profileId)) return;
    await config.credentials.setItem(`${STORAGE}:oauth`, JSON.stringify({ profileId, state, verifier, startedAt: Date.now() }));
    savedAttempt = true;
    setStatus(profileId, { error: '' });
    const url = new URL(`${AUTH}/oauth/authorize`);
    url.search = new URLSearchParams({
      response_type: 'code', client_id: config.clientId, redirect_uri: config.redirectUri,
      state, code_challenge: challenge, code_challenge_method: 'S256',
    }).toString();
    if (signal?.aborted) return;
    const callback = await config.authorize(url.href, signal);
    if (callback && !signal?.aborted) await finishTraktAuthorization(callback, signal);
  } catch (error) {
    if (!signal?.aborted) throw error;
  } finally {
    try {
      if (savedAttempt && signal?.aborted) await config.credentials.removeItem(`${STORAGE}:oauth`);
    } finally {
      authorizing = false;
    }
  }
}

export function disconnectTrakt(profileId = activeProfile()): Promise<void> {
  const pending = disconnecting.get(profileId);
  if (pending) return pending;
  const session = connections.get(profileId);
  connections.delete(profileId);
  session?.controller.abort();
  clearTimeout(session?.timer);
  const disconnect = (async () => {
    try {
      await session?.running;
      await session?.writes?.catch(() => {});
      await platform?.credentials.removeItem(credentialKey(profileId));
      setStatus(profileId, disconnected);
    } finally {
      disconnecting.delete(profileId);
    }
  })();
  disconnecting.set(profileId, disconnect);
  return disconnect;
}

function schedule(session: Connection, delay: number) {
  if (session.controller.signal.aborted) return;
  clearTimeout(session.timer);
  session.timer = setTimeout(() => { void syncTrakt(session.profileId); }, Math.max(delay, session.retryAt - Date.now()));
}

function enqueue(mutation: Mutation, profileId = activeProfile()) {
  const session = connections.get(profileId);
  if (!session || session.applying) return;
  const queue = session.journal.queue;
  const previous = queue[queue.length - 1];
  if (previous?.kind === 'scrobble' && mutation.kind === 'scrobble' && !previous.attemptedAt && !(session.running && queue.length === 1)
    && previous.key === mutation.key && previous.action === 'pause' && mutation.action === 'pause') {
    queue[queue.length - 1] = mutation;
  } else queue.push(mutation);
  void saveJournal(session).catch(() => setStatus(profileId, { error: 'Could not save pending Trakt changes.' }));
  schedule(session, 100);
}

export function trackTraktPlayback(action: PlaybackAction, media: MediaItem, episode: Episode | undefined, percent: number, profileId?: string) {
  const key = episode?.id || media.id;
  const target = linkedTarget(connections.get(profileId ?? activeProfile()), key, media, episode);
  if (!target || !Number.isFinite(percent) || (action !== 'start' && percent < 1)) return;
  enqueue({ kind: 'scrobble', action, target, key,
    progress: Math.max(0, Math.min(percent, 100)), at: Date.now() }, profileId);
}

export function removeTraktWatch(key: string) {
  enqueue({ kind: 'remove', key, at: Date.now() });
}

export function queueTraktImport(history: ReturnType<typeof theiaStore.getState>['history']) {
  const session = connections.get(activeProfile());
  for (const { media, progress, lastWatchedAt } of history) {
    const target = linkedTarget(session, keyOf(progress), media, progress);
    if (!target || progress.percentage < 1) continue;
    enqueue(progress.completed
      ? { kind: 'history', target, key: keyOf(progress), at: lastWatchedAt }
      : { kind: 'scrobble', action: 'pause', target, key: keyOf(progress), progress: progress.percentage, at: progress.updatedAt });
  }
}

function subscribeTraktProfiles() {
  return theiaStore.subscribe((state, previous) => {
    if (previous.settings.offlineMode && !state.settings.offlineMode) {
      for (const profileId of connections.keys()) void syncTrakt(profileId);
    }
    if (state.profiles !== previous.profiles) {
      for (const { id } of previous.profiles) {
        if (profileExists(id)) continue;
        statuses.delete(id);
        void disconnectTrakt(id).catch(error => reportTraktError(error));
      }
    }
    if (state.activeProfileId !== previous.activeProfileId) {
      traktStatus.setState(statuses.get(state.activeProfileId) ?? disconnected);
      void syncTrakt(state.activeProfileId);
      return;
    }
    const session = connections.get(state.activeProfileId);
    if (!session || session.applying || state.favorites === previous.favorites) return;
    const old = new Set(previous.favorites.map(({ id }) => id));
    const current = new Set(state.favorites.map(({ id }) => id));
    for (const media of state.favorites) if (!old.has(media.id) && favoriteBody(media)) enqueue({ kind: 'favorite', media, add: true });
    for (const media of previous.favorites) if (!current.has(media.id) && favoriteBody(media)) enqueue({ kind: 'favorite', media, add: false });
  });
}

export function traktAnimeLinkOptions(history: readonly WatchHistoryItem[]) {
  return history.flatMap(({ media, progress }) => {
    if (!media.anime || (media.type === 'series' && !progress.episodeId)) return [];
    return [{ key: keyOf(progress), label: progress.episodeId ? `${media.title} · Episode ${progress.episode}` : media.title }];
  });
}

/** Save a user-confirmed episode or movie pairing for the current Trakt account and profile. */
export async function linkAnimeToTrakt(key: string, url: string, profileId = activeProfile()) {
  const session = connections.get(profileId);
  const state = getProfileState(profileId);
  const entry = state?.history.find(item => keyOf(item.progress) === key && item.media.anime);
  if (!session || !entry) throw new Error('Choose an anime entry from this viewer’s watch history.');
  const { media } = entry;
  let link: URL | undefined;
  try { link = new URL(url.trim()); } catch { /* Show a format-specific error below. */ }
  const path = link?.protocol === 'https:' && !link.username && !link.password && !link.port
    && ['trakt.tv', 'www.trakt.tv', 'app.trakt.tv'].includes(link.hostname) ? link.pathname : '';
  const movie = /^\/movies\/([a-z0-9-]+)\/?$/.exec(path);
  const episode = /^\/shows\/([a-z0-9-]+)\/seasons\/(\d+)\/episodes\/(\d+)\/?$/.exec(path);
  let target: Target;
  if (media.type === 'movie' && movie) {
    const remote = await (await request(session, `/movies/${movie[1]}`)).json() as RemoteMedia;
    if (!remote.ids?.trakt) throw new Error('Trakt could not find this movie.');
    target = { movie: { ids: { trakt: remote.ids.trakt } } };
  } else if (media.type === 'series' && episode) {
    const [, slug, seasonText, episodeText] = episode;
    const season = Number(seasonText);
    const number = Number(episodeText);
    const show = await (await request(session, `/shows/${slug}`)).json() as RemoteMedia;
    const remote = await (await request(session, `/shows/${slug}/seasons/${season}/episodes/${number}`)).json() as RemoteWatch['episode'];
    if (!show.ids?.trakt || !remote?.ids?.trakt || remote.season !== season || remote.number !== number) {
      throw new Error('Trakt could not find this episode.');
    }
    target = { show: { ids: { trakt: show.ids.trakt } }, episode: { season, number, ids: { trakt: remote.ids.trakt } } };
  } else {
    throw new Error(media.type === 'movie' ? 'Paste the Trakt link for the movie.' : 'Paste the Trakt link for the individual episode.');
  }

  await session.running;
  if (connections.get(profileId) !== session || session.controller.signal.aborted) {
    throw new Error('The Trakt connection changed. Try linking the entry again.');
  }
  const latest = getProfileState(profileId);
  const checkpoint = latest?.history.find(item => keyOf(item.progress) === key);
  if (!checkpoint) throw new Error('This entry is no longer in your watch history.');
  const progress = latest?.progress[key] ?? checkpoint.progress;
  const links = session.journal.animeLinks ??= {};
  if (Object.entries(links).some(([existing, item]) => existing !== key && remoteIdentity(item.target) === remoteIdentity(target))) {
    throw new Error('That Trakt entry is already linked to another anime entry for this viewer.');
  }
  const { episodes, seasons, ...metadata } = media;
  links[key] = { media: metadata, season: progress.season, episode: progress.episode, target };
  session.journal.queue = session.journal.queue.filter(item => !('key' in item) || item.key !== key);
  delete session.journal.history[key];
  delete session.journal.playback[key];
  session.activityStamp = undefined;
  if (progress.percentage >= 1) {
    session.journal.queue.push(progress.completed
      ? { kind: 'history', target, key, at: checkpoint.lastWatchedAt, backfill: true }
      : { kind: 'scrobble', action: 'pause', target, key, progress: progress.percentage, at: progress.updatedAt, backfill: true });
  }
  await saveJournal(session);
  await syncTrakt(profileId);
}

async function catalogTraktId(session: Connection, type: 'movie' | 'show', ids: TraktIds) {
  const source = ids.tmdb ? 'tmdb' : 'imdb';
  const id = ids[source];
  const key = `${type}:${source}:${id}`;
  const cache = session.catalogIds ??= new Map();
  if (cache.has(key)) return cache.get(key);
  const response = await request(session, `/search/${source}/${id}?type=${type}`);
  const rows: { movie?: RemoteMedia; show?: RemoteMedia }[] = await response.json();
  const matches = new Set(rows.flatMap(row => {
    const match = row[type]?.ids;
    return match && match[source] === id && match.trakt ? [match.trakt] : [];
  }));
  const match = matches.size === 1 ? matches.values().next().value! : null;
  cache.set(key, match);
  return match;
}

async function verifyCatalogTarget(session: Connection, target: Target, key: string): Promise<Target | undefined> {
  const media = 'movie' in target ? target.movie : target.show;
  // The existing verified IMDb entries and user-confirmed Trakt IDs are already resolved.
  if (!media.ids.tmdb && (!key.startsWith('anilist:') || media.ids.trakt
    || ('movie' in target && animeTraktMatch(key.slice('anilist:'.length), 'movie')) || 'show' in target)) return target;
  const cache = session.targets ??= new Map();
  if (cache.has(key)) return cache.get(key) ?? undefined;
  try {
    if ('movie' in target) {
      const id = await catalogTraktId(session, 'movie', target.movie.ids);
      if (id) {
        const verified = { movie: { ids: { trakt: id } } };
        cache.set(key, verified);
        return verified;
      }
    } else {
      const id = await catalogTraktId(session, 'show', target.show.ids);
      if (id) {
        const { season, number } = target.episode;
        const response = await request(session, `/shows/${id}/seasons/${season}/episodes/${number}`);
        const episode = await response.json() as RemoteWatch['episode'];
        if (episode?.season === season && episode.number === number && episode.ids?.trakt) {
          const verified = { show: { ids: { trakt: id } }, episode: { season, number, ids: { trakt: episode.ids.trakt } } };
          cache.set(key, verified);
          return verified;
        }
      }
    }
  } catch (error) {
    if (!(error instanceof TraktError) || error.status !== 404) throw error;
  }
  cache.set(key, null);
}

async function push(session: Connection, mutation: Mutation) {
  if (mutation.kind === 'favorite') {
    await request(session, mutation.add ? '/sync/favorites' : '/sync/favorites/remove', 'POST', favoriteBody(mutation.media));
    return;
  }
  const { key, at } = mutation;
  if (mutation.kind === 'remove') {
    const playback = await pages<RemotePlayback>(session, '/sync/playback');
    for (const item of playback) {
      if (matchesWatchKey(item, key, session) && Date.parse(item.paused_at) <= at) {
        await request(session, `/sync/playback/${item.id}`, 'DELETE').catch(ignoreMissing);
      }
    }
    const history = await pages<RemoteHistory>(session, '/sync/history');
    const ids = history.filter(item => matchesWatchKey(item, key, session) && Date.parse(item.watched_at) <= at).map(item => item.id);
    if (ids.length) await request(session, '/sync/history/remove', 'POST', { ids });
    return;
  }
  if (mutation.kind === 'scrobble' && mutation.action === 'start' && Date.now() - at > 60000) return;
  const isCompletion = mutation.kind === 'history' || (mutation.action === 'stop' && mutation.progress > 80);
  if (isCompletion) {
    const expected = mutation.attemptedAt ?? at;
    const after = new Date(Math.min(expected, at) - 2000).toISOString();
    const history = await (mutation.backfill
      ? session.backfillHistory ??= pages<RemoteHistory>(session, '/sync/history')
      : pages<RemoteHistory>(session, `/sync/history?start_at=${encodeURIComponent(after)}`));
    if (history.some(item => {
      const watchedAt = Date.parse(item.watched_at);
      return matchesWatchKey(item, key, session) && (mutation.backfill || Math.abs(watchedAt - at) < 2000
        || (mutation.attemptedAt !== undefined && Math.abs(watchedAt - mutation.attemptedAt) < 120000));
    })) return;
  }
  if (!isCompletion) {
    const playback = await pages<RemotePlayback>(session, '/sync/playback');
    if (playback.some(item => matchesWatchKey(item, key, session) && Date.parse(item.paused_at) >= at)) return;
    if (mutation.backfill) {
      const history = await (session.backfillHistory ??= pages<RemoteHistory>(session, '/sync/history'));
      if (history.some(item => matchesWatchKey(item, key, session) && Date.parse(item.watched_at) >= at)) return;
    }
  }
  const target = await verifyCatalogTarget(session, mutation.target, key);
  if (!target) return;
  if (mutation.kind === 'history' || (isCompletion && Date.now() - at > 60000)) {
    const watched_at = new Date(at).toISOString();
    const body = 'movie' in target ? { movies: [{ ...target.movie, watched_at }] }
      : target.episode.ids?.trakt ? { episodes: [{ ids: target.episode.ids, watched_at }] } : {
      shows: [{ ...target.show, seasons: [{ number: target.episode.season,
        episodes: [{ number: target.episode.number, watched_at }] }] }],
    };
    await request(session, '/sync/history', 'POST', body);
    return;
  }
  if (isCompletion) {
    mutation.attemptedAt = Date.now();
    await saveJournal(session);
  }
  await request(session, `/scrobble/${mutation.action}`, 'POST', {
    ...target, progress: mutation.progress,
  }).catch((error: unknown) => {
    if (!(error instanceof TraktError) || error.status !== 409 || !isCompletion) throw error;
  });
}

function ignoreMissing(error: unknown) {
  if (!(error instanceof TraktError) || error.status !== 404) throw error;
}

async function pull(session: Connection) {
  session.applying = true;
  try { migrateTraktAnimeHistory(session.profileId); } finally { session.applying = false; }
  const activities = await request(session, '/sync/last_activities');
  const activity = await activities.json();
  const activityStamp = typeof activity.all === 'string' ? activity.all : undefined;
  if (activityStamp && activityStamp === session.activityStamp) return;
  const [playback, history, favorites] = await Promise.all([
    pages<RemotePlayback>(session, '/sync/playback'),
    pages<RemoteHistory>(session, '/sync/history'),
    pages<RemoteFavorite>(session, '/sync/favorites'),
  ]);
  if (session.controller.signal.aborted) return;
  const identities = new Map<string, NonNullable<ReturnType<typeof watchFrom>>>();
  for (const item of [...history, ...playback]) {
    const watch = watchFrom(item, session);
    if (watch?.originalKey && watch.originalKey !== watch.key) identities.set(watch.originalKey, watch);
  }
  if (identities.size) {
    session.applying = true;
    try { migrateTraktAnimeHistory(session.profileId, identities); } finally { session.applying = false; }
  }
  const records: Parameters<typeof mergeWatchBackup>[0] = { progress: {}, history: [], favorites: [] };
  const remoteHistory: Record<string, number> = {};
  const remotePlayback: Record<string, number> = {};
  const state = getProfileState(session.profileId);
  if (!state) return;
  const existingHistory = new Map(state.history.map(item => [keyOf(item.progress), item.media]));
  const playableAnime = new Map<string, MediaItem>();
  for (const { media } of state.history) {
    if (media.anime?.miruroId && !playableAnime.has(media.id)) playableAnime.set(media.id, media);
  }
  const mediaByKey = new Map<string, MediaItem>();
  const pendingRemovals = new Map(session.journal.queue.flatMap(item => item.kind === 'remove' ? [[item.key, item.at] as const] : []));
  for (const [rows, completed] of [[history, true], [playback, false]] as const) {
    for (const item of rows) {
      const watch = watchFrom(item, session);
      if (!watch) continue;
      const updatedAt = Date.parse('paused_at' in item ? item.paused_at : item.watched_at);
      if (!Number.isFinite(updatedAt) || updatedAt <= Math.max(pendingRemovals.get(watch.key) ?? -1, pendingRemovals.get(watch.originalKey ?? '') ?? -1)) continue;
      const index = completed ? remoteHistory : remotePlayback;
      index[watch.key] = Math.max(index[watch.key] ?? 0, updatedAt);
      if ((records.progress[watch.key]?.updatedAt ?? -1) >= updatedAt) continue;
      const percentage = 'progress' in item ? item.progress : 100;
      if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) continue;
      const durationSeconds = state.progress[watch.key]?.durationSeconds ?? 0;
      const progress = { mediaId: watch.media.id, episodeId: watch.episodeId, season: watch.season, episode: watch.episode,
        durationSeconds, positionSeconds: durationSeconds * percentage / 100, updatedAt, percentage, completed, resumeByPercentage: true };
      records.progress[watch.key] = progress;
      mediaByKey.set(watch.key, watch.media);
    }
  }
  for (const [key, progress] of Object.entries(records.progress)) {
    if (progress.updatedAt < (state.progress[key]?.updatedAt ?? -1)) continue;
    const media = playableAnime.get(progress.mediaId) ?? existingHistory.get(key) ?? mediaByKey.get(key);
    if (media) records.history.push({ media,
      progress, lastWatchedAt: progress.updatedAt });
  }
  records.favorites = favorites.flatMap(item => {
    const media = mediaFrom(item);
    return media ? [rekeyTraktAnime(media)] : [];
  });
  const remoteFavorites = new Set(records.favorites.map(item => item.id));
  const pendingFavorites = new Set(session.journal.queue.flatMap(item => item.kind === 'favorite' ? [rekeyTraktAnime(item.media).id] : []));
  records.favorites = records.favorites.filter(item => !pendingFavorites.has(item.id));
  session.applying = true;
  try {
    const removedFavorites = new Set(session.journal.favorites.filter(id => !remoteFavorites.has(id) && !pendingFavorites.has(id)));
    for (const key of new Set([...Object.keys(session.journal.history), ...Object.keys(session.journal.playback)])) {
      // Starting playback removes a Trakt checkpoint. Only remote history disappearance signals removal.
      if (!identities.has(key) && session.journal.history[key] && !(key in remoteHistory) && !(key in remotePlayback)) {
        removeSyncedHistory(key, Math.max(session.journal.history[key], session.journal.playback[key] ?? 0), session.profileId);
      }
    }
    mergeWatchBackup(records, session.profileId, removedFavorites);
  } finally {
    session.applying = false;
  }
  session.journal.favorites = [...remoteFavorites];
  session.journal.history = remoteHistory;
  session.journal.playback = remotePlayback;
  await saveJournal(session);
  session.activityStamp = activityStamp;
}

async function backfillAnimeHistory(session: Connection) {
  const catalogVersion = await loadAnimeTraktCatalog();
  if (!catalogVersion || session.controller.signal.aborted || session.journal.animeBackfillVersion === catalogVersion) return;
  const state = getProfileState(session.profileId);
  if (!state) return;
  const queued = new Set(session.journal.queue.flatMap(mutation => 'key' in mutation ? [mutation.key] : []));
  for (const { media, progress, lastWatchedAt } of state.history) {
    const key = keyOf(progress);
    const aniListId = media.anime?.aniListId ?? /^anilist:(\d+)$/.exec(media.id)?.[1];
    if (!media.anime || !aniListId || animeTraktMatch(aniListId, media.type)
      || queued.has(key) || progress.resumeByPercentage || progress.percentage < 1) continue;
    const target = linkedTarget(session, keyOf(progress), media, progress);
    if (!target) continue;
    queued.add(key);
    session.journal.queue.push(progress.completed
      ? { kind: 'history', target, key, at: lastWatchedAt, backfill: true }
      : { kind: 'scrobble', action: 'pause', target, key, progress: progress.percentage, at: progress.updatedAt, backfill: true });
  }
  session.journal.animeBackfillVersion = catalogVersion;
  session.activityStamp = undefined;
  await saveJournal(session);
}

export function syncTrakt(profileId = activeProfile()): Promise<void> {
  if (theiaStore.getState().settings.offlineMode) return Promise.resolve();
  const session = connections.get(profileId);
  if (!session || Date.now() < session.retryAt) return Promise.resolve();
  if (session.running) return session.running;
  clearTimeout(session.timer);
  setStatus(profileId, { syncing: true });
  session.running = (async () => {
    try {
      await backfillAnimeHistory(session);
      while (session.journal.queue.length && !session.controller.signal.aborted) {
        const mutation = session.journal.queue[0];
        try {
          await push(session, mutation);
        } catch (error) {
          if (!(error instanceof TraktError) || ![404, 422].includes(error.status) || mutation.kind !== 'scrobble') throw error;
        }
        session.journal.queue.shift();
        session.activityStamp = undefined;
        await saveJournal(session);
        if (session.journal.queue.length) await new Promise(resolve => setTimeout(resolve, 1050));
      }
      if (session.controller.signal.aborted) return;
      await pull(session);
      if (session.controller.signal.aborted) return;
      session.retryDelay = session.retryAt = 0;
      session.lastPull = Date.now();
      setStatus(profileId, { lastSync: session.lastPull, error: '' });
      if (session.journal.queue.length) schedule(session, 1050);
    } catch (error) {
      if (session.controller.signal.aborted) return;
      session.retryDelay = Math.min(session.retryDelay ? session.retryDelay * 2 : 5000, 300000);
      session.retryAt = Date.now() + Math.max(session.retryDelay, error instanceof TraktError ? error.retryAfter * 1000 : 0);
      setStatus(profileId, { error: error instanceof TraktError ? error.message : 'Could not sync with Trakt. Try again shortly.' });
      if (error instanceof TraktError && error.status === 401) {
        session.controller.abort();
        clearTimeout(session.timer);
        try {
          await session.platform.credentials.removeItem(credentialKey(profileId));
        } catch (cleanupError) {
          reportTraktError(cleanupError, profileId);
        } finally {
          connections.delete(profileId);
          setStatus(profileId, { connected: false });
        }
      } else schedule(session, session.retryDelay);
    } finally {
      session.running = undefined;
      session.backfillHistory = undefined;
      setStatus(profileId, { syncing: false });
    }
  })();
  return session.running;
}

export async function syncAllTrakt() {
  await Promise.all([...connections.keys()].map(profileId => syncTrakt(profileId)));
}

export function isTraktConnected(profileId: string) {
  return connections.has(profileId);
}

export async function refreshTraktResume(profileId = activeProfile()) {
  const session = connections.get(profileId);
  if (session && Date.now() - session.lastPull > 30000) {
    await Promise.race([syncTrakt(profileId), new Promise(resolve => setTimeout(resolve, 1500))]);
  }
}

export function reportTraktError(error: unknown, profileId = activeProfile()) {
  setStatus(profileId, { error: error instanceof Error ? error.message : 'Could not connect to Trakt.' });
}

export function traktResumePosition(progress: WatchProgress | undefined, duration?: number): number {
  if (!progress || progress.completed) return 0;
  if (progress.resumeByPercentage && duration && Number.isFinite(duration) && duration > 0) return duration * progress.percentage / 100;
  return progress.positionSeconds;
}

import React, { useState, useRef, useEffect, useSyncExternalStore, lazy, Suspense } from 'react';
import { MediaItem, StreamSource, Episode, selectProfile, theiaStore, providerManager } from '@theia/core';
import { TouchPill, useWatchState } from '@theia/ui';
const VideoPlayer = lazy(() => import('@theia/player').then((module) => ({ default: module.VideoPlayer })));
import { useDownloads } from './components/Downloads';
import { BottomNav, TabType } from './components/BottomNav';
import { HomeView } from './components/HomeView';
import { MoviesView } from './components/MoviesView';
import { ShowsView } from './components/ShowsView';
const LiveTvView = lazy(() => import('./components/LiveTvView'));
const SportsView = lazy(() => import('./components/SportsView').then(module => ({ default: module.SportsView })));
import { LibraryView, type LibrarySection } from './components/LibraryView';
import { SettingsView } from './components/SettingsView';
import { MediaDetailModal } from './components/MediaDetailModal';
import { ProfilePicker } from './components/HouseholdProfiles';
import { DesktopUpdateBanner } from './components/DesktopUpdates';

const getActiveProfileId = () => theiaStore.getState().activeProfileId;

export const App: React.FC = () => {
  const [showPicker, setShowPicker] = useState(() => theiaStore.getState().profiles.length > 1);
  const activeProfileId = useSyncExternalStore(theiaStore.subscribe, getActiveProfileId);
  return <>
    <DesktopUpdateBanner />
    {showPicker ? <ProfilePicker onSelect={(id) => {
      selectProfile(id);
      setShowPicker(false);
    }} /> : <ViewerApp key={activeProfileId} />}
  </>;
};

const ViewerApp: React.FC = () => {
  const { settings } = useWatchState();

  const downloads = useDownloads();
  const offline = window.theiaElectron?.downloads ? downloads?.offline ?? theiaStore.getState().settings.offlineMode : false;
  const [nextLoading, setNextLoading] = useState(false);
  const [nextError, setNextError] = useState('');
  const nextController = useRef<AbortController | null>(null);
  const playbackRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => nextController.current?.abort(), []);
  const [activeTab, setActiveTab] = useState<TabType>(window.theiaElectron?.downloads && theiaStore.getState().settings.offlineMode ? 'library' : 'home');
  useEffect(() => {
    if (offline) setActiveTab(current => current === 'settings' ? current : 'library');
  }, [offline]);
  useEffect(() => {
    if ((!settings.experimentalLiveTv && activeTab === 'live-tv') || (!settings.experimentalSports && activeTab === 'sports')) setActiveTab(offline ? 'library' : 'home');
  }, [settings.experimentalLiveTv, settings.experimentalSports, activeTab, offline]);
  const [librarySection, setLibrarySection] = useState<LibrarySection>('favorites');
  const openDownloads = () => { setLibrarySection('downloads'); handleChangeTab('library'); };
  const [animeQuery, setAnimeQuery] = useState<string>();
  const [homeResetKey, setHomeResetKey] = useState(0);
  const handleChangeTab = (tab: TabType) => {
    if (offline && tab !== 'settings') tab = 'library';
    if (tab === 'home') {
      setAnimeQuery(undefined);
      setHomeResetKey((key) => key + 1);
    }
    if (window.scrollY) window.scrollTo(0, 0);
    setActiveTab(tab);
  };
  const [selectedMedia, setSelectedMedia] = useState<MediaItem | null>(null);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>();
  const [resumeImmediately, setResumeImmediately] = useState(false);
  const handleSelectMedia = (media: MediaItem, episodeId?: string) => {
    setResumeImmediately(false);
    setSelectedMedia(media);
    setSelectedEpisodeId(episodeId);
  };

  const handleResume = (media: MediaItem, episodeId?: string) => {
    handleSelectMedia(media, episodeId);
    setResumeImmediately(true);
  };

  const handleSearchAnime = (query: string) => {
    setSelectedMedia(null);
    setAnimeQuery(query);
    setHomeResetKey(key => key + 1);
    setActiveTab('home');
  };

  // Active playing stream session
  const [activePlayingSession, setActivePlayingSession] = useState<{
    media: MediaItem;
    stream: StreamSource;
    availableStreams: StreamSource[];
    episode?: Episode;
    initialTime?: number;
  } | null>(null);

  const handleStartPlay = (
    media: MediaItem,
    stream: StreamSource,
    availableStreams: StreamSource[],
    episode?: Episode,
    initialTime?: number
  ) => {
    setActivePlayingSession({
      media,
      stream,
      availableStreams,
      episode,
      initialTime,
    });
  };

  const handleBack = () => {
    nextController.current?.abort();
    setNextLoading(false);
    setNextError('');
    setActivePlayingSession(null);
  };

  const handleNextEpisode = async () => {
    if (nextLoading || !activePlayingSession?.episode || !activePlayingSession.media.episodes) return;
    const { media, episode, stream: currentStream } = activePlayingSession;
    const episodes = media.episodes!;
    const index = episodes.findIndex((item) => item.id === episode.id);
    const next = episodes[index + 1];
    if (index < 0 || !next) return;
    nextController.current?.abort();
    const controller = new AbortController();
    nextController.current = controller;
    setNextLoading(true);
    setNextError('');
    try {
      const local = downloads?.items.find(item => item.media.id === media.id && item.episode?.id === next.id && item.status === 'completed');
      if (local) {
        const stream = await window.theiaElectron!.downloads!.playback(local.id);
        if (!controller.signal.aborted) setActivePlayingSession({ media, episode: next, stream, availableStreams: [stream] });
        return;
      }
      if (offline) throw new Error('The next episode is not downloaded.');
      const streams = await providerManager.resolveStreams({
        ...(media.anime && { anime: media.anime }),
        imdbId: media.imdbId || media.id, tmdbId: media.tmdbId, type: media.type,
        season: next.season, episode: next.episode, title: media.title, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const stream = currentStream.audio ? streams.find(item => item.audio === currentStream.audio) : streams[0];
      if (!stream) {
        setNextError(currentStream.audio
          ? `${currentStream.audio === 'dub' ? 'Dubbed' : 'Subbed'} playback is unavailable for the next episode.`
          : 'No servers found for the next episode. Please try again.');
        return;
      }
      setActivePlayingSession({ media, episode: next, stream, availableStreams: streams });
    } catch {
      if (!controller.signal.aborted) setNextError(offline ? 'The next episode is not downloaded.' : 'Could not load the next episode. Please try again.');
    } finally {
      if (!controller.signal.aborted) setNextLoading(false);
    }
  };

  const hasNextEpisode = (() => {
    if (!activePlayingSession?.episode || !activePlayingSession.media.episodes) return false;
    const episodes = activePlayingSession.media.episodes;
    const currentIdx = episodes.findIndex((e) => e.id === activePlayingSession.episode?.id);
    return currentIdx >= 0 && currentIdx < episodes.length - 1;
  })();

  // If playing, render fullscreen VideoPlayer
  if (activePlayingSession) {
    return (
      <div ref={playbackRef} style={{ position: 'fixed', inset: 0, zIndex: 1000, backgroundColor: '#000' }}>
        <Suspense fallback={<div role="status" className="player-loading">Loading player…</div>}>
        <VideoPlayer
          key={activePlayingSession.episode?.id || activePlayingSession.media.id}
          fullscreenTargetRef={playbackRef}
          media={activePlayingSession.media}
          stream={activePlayingSession.stream}
          availableStreams={activePlayingSession.availableStreams}
          episode={activePlayingSession.episode}
          initialTime={activePlayingSession.initialTime}
          onBack={handleBack}
          onNextEpisode={handleNextEpisode}
          hasNextEpisode={hasNextEpisode}
          onSelectStream={stream => {
            if (activePlayingSession.media.anime) {
              nextController.current?.abort();
              setNextLoading(false);
              setNextError('');
            }
            setActivePlayingSession(current => current && { ...current, stream });
          }}
        />
        </Suspense>
        {(nextLoading || nextError) && <div className="episode-status" role={nextError ? 'alert' : 'status'}>
          <p>{nextLoading ? 'Loading the next episode…' : nextError}</p>
          {nextError && <TouchPill label="Try again" onClick={handleNextEpisode} />}
          <TouchPill label="Back to browsing" onClick={handleBack} />
        </div>}
      </div>
    );
  }

  return (
    <main id="main-content" className="app-content">
      <BottomNav
        liveTvEnabled={settings.experimentalLiveTv && !offline}
        sportsEnabled={settings.experimentalSports && !offline}
        onOpenDownloads={openDownloads}
        activeTab={activeTab}
        onChangeTab={handleChangeTab}
      />

      {!offline && activeTab === 'home' && (
        <HomeView
          key={homeResetKey}
          animeQuery={animeQuery}
          onSelectMedia={handleSelectMedia}
          onResume={handleResume}
        />
      )}

      {!offline && activeTab === 'movies' && (
        <MoviesView
          onSelectMedia={handleSelectMedia}
          onQuickPlay={handleResume}
        />
      )}

      {!offline && activeTab === 'shows' && (
        <ShowsView
          onSelectMedia={handleSelectMedia}
          onQuickPlay={handleResume}
        />
      )}

      {!offline && activeTab === 'live-tv' && settings.experimentalLiveTv && <Suspense fallback={<div role="status">Loading Live TV…</div>}><LiveTvView /></Suspense>}
      {!offline && activeTab === 'sports' && settings.experimentalSports && <Suspense fallback={<div className="loading-state" role="status">Loading sports replays…</div>}><SportsView /></Suspense>}

      {activeTab === 'library' && (
        <LibraryView
          offlineOnly={offline}
          section={offline ? 'downloads' : librarySection}
          onSectionChange={next => setLibrarySection(offline ? 'downloads' : next)}
          onPlay={(media, stream, episode) => handleStartPlay(media, stream, [stream], episode)}
          onDiscover={() => handleChangeTab('home')}
          onSelectMedia={handleSelectMedia}
          onQuickPlay={handleResume}
        />
      )}

      {activeTab === 'settings' && <SettingsView />}

      {/* Media Detail & Stream Resolver Modal with Swipe-down Dismiss */}
      {selectedMedia && (
        <MediaDetailModal
          key={selectedMedia.id}
          media={selectedMedia}
          initialEpisodeId={selectedEpisodeId}
          resumeImmediately={resumeImmediately}
          isOpen={true}
          onClose={() => setSelectedMedia(null)}
          onPlay={handleStartPlay}
          onSearchAnime={handleSearchAnime}
        />
      )}
    </main>
  );
};

export default App;

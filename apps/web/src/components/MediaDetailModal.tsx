import { AddToWatchlist } from './Watchlists';
import { useWatchState } from '@theia/ui';
import React, { useState, useEffect, useRef } from 'react';
import {
  MediaItem,
  getMediaDetails,
  currentAnimeCollection,
  providerManager,
  StreamSource,
  Episode,
  theiaStore,
} from '@theia/core';
import { DownloadButtons } from './Downloads';
import { colors, TouchPill, EpisodeSheet, useModal } from '@theia/ui';

const secondaryActionStyle: React.CSSProperties = {
  height: 44,
  borderRadius: 8,
  backgroundColor: colors.bg.elevated,
  border: `1px solid ${colors.border.subtle}`,
  color: colors.text.primary,
  fontSize: '15px',
  fontWeight: 700,
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  touchAction: 'manipulation',
};

interface MediaDetailModalProps {
  media: MediaItem;
  isOpen: boolean;
  initialEpisodeId?: string;
  resumeImmediately?: boolean;
  onClose: () => void;
  onSearchAnime?: (query: string) => void;
  onPlay: (media: MediaItem, stream: StreamSource, availableStreams: StreamSource[], episode?: Episode, initialTime?: number) => void;
}

export const MediaDetailModal: React.FC<MediaDetailModalProps> = props => {
  const collection = props.media.animeParts?.length ? currentAnimeCollection(props.media) : undefined;
  const [partId, setPartId] = useState<string>();
  const part = collection?.animeParts?.find(item => item.media.id === partId) ?? collection?.animeParts?.[0];
  if (!collection || !part) return <MediaDetail {...props} />;
  return <MediaDetail {...props} media={part.media} collection={collection}
    resumeImmediately={false} initialEpisodeId={undefined}
    partsPicker={<label className="anime-parts-picker">
      <span>Parts</span>
      <select value={part.media.id} onChange={event => setPartId(event.target.value)}>
        {collection.animeParts?.map(item => <option key={item.media.id} value={item.media.id}>{item.label}</option>)}
      </select>
    </label>} />;
};

const MediaDetail: React.FC<MediaDetailModalProps & { collection?: MediaItem; partsPicker?: React.ReactNode }> = ({
  media: initialMedia,
  collection,
  partsPicker,
  initialEpisodeId,
  resumeImmediately = false,
  isOpen,
  onClose,
  onPlay,
  onSearchAnime,
}) => {
  useWatchState();
  const dialogRef = useModal(isOpen, () => {
    const download = dialogRef.current?.querySelector<HTMLDetailsElement>('details[data-download-options][open]');
    if (download) {
      download.open = false;
      download.querySelector('summary')?.focus();
    } else onClose();
  });
  const [resolveAttempt, setResolveAttempt] = useState(0);
  const [media, setMedia] = useState<MediaItem>(initialMedia);
  const isChangingPart = media.id !== initialMedia.id;
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [isResolvingStreams, setIsResolvingStreams] = useState(false);
  const [hasResolvedStreams, setHasResolvedStreams] = useState(false);
  const [isPendingPlay, setIsPendingPlay] = useState(false);
  const [streams, setStreams] = useState<StreamSource[]>([]);
  const [manualStream, setSelectedStream] = useState<StreamSource | null>(null);
  const [audioChoice, setAudioChoice] = useState<StreamSource['audio']>();
  const audioChoiceRef = useRef(audioChoice);
  audioChoiceRef.current = audioChoice;
  const audio = audioChoice ?? (streams.some(source => source.audio === 'sub') ? 'sub' : streams[0]?.audio) ?? 'sub';
  const availableStreams = media.anime ? streams.filter(source => source.audio === audio) : streams;
  const selectedStream = media.anime ? availableStreams[0] : manualStream;
  const [isEpisodeSheetOpen, setIsEpisodeSheetOpen] = useState(false);
  const [selectedEpisode, setSelectedEpisode] = useState<Episode | undefined>(undefined);

  // Swipe-down to dismiss gesture
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef(0);

  const pendingPlayRef = useRef(false);

  // Sync state
  const libraryMedia = collection ?? media;
  const displayTitle = libraryMedia.title;
  const isFav = theiaStore.getState().isFavorite(libraryMedia.id);
  const progress = theiaStore.getState().getProgress(media.id, selectedEpisode?.id);
  const canStartOver = Boolean(
    !isChangingPart && progress && !progress.completed && (progress.positionSeconds > 0 || progress.resumeByPercentage) && selectedStream,
  );

  // Fetch full details if episodes/cast/tmdbId are missing
  useEffect(() => {
    setMedia(initialMedia);
    const lastEpisodeId = initialEpisodeId || theiaStore.getState().getProgress(initialMedia.id)?.episodeId;
    const chooseEpisode = (item: MediaItem) => item.episodes?.find((episode) => episode.id === lastEpisodeId)
      || item.episodes?.find((episode) => episode.season >= 1) || item.episodes?.[0];
    setSelectedEpisode(chooseEpisode(initialMedia));
    setDragY(0);
    setIsEpisodeSheetOpen(false);
    const controller = new AbortController();

    async function loadFullMeta() {
      const needsDetails =
        initialMedia.anime
          ? !initialMedia.anime.miruroId || (initialMedia.anime.aniListId && !initialMedia.description)
          || (initialMedia.type === 'series' && (
            !initialMedia.episodes || (initialMedia.anime.aniListId && initialMedia.episodes.length > 0
              && !initialMedia.episodes.some(episode => episode.overview))
          ))
          : (!initialMedia.episodes && initialMedia.type === 'series') || !initialMedia.tmdbId;

      if (needsDetails) {
        setIsLoadingDetails(true);
        const full = await getMediaDetails(initialMedia, controller.signal).catch(() => null);
        if (!controller.signal.aborted && full) {
          setMedia(full);
          setSelectedEpisode((current) => full.episodes?.find((episode) => episode.id === current?.id) || chooseEpisode(full));
        }
        if (!controller.signal.aborted) setIsLoadingDetails(false);
      }
    }

    loadFullMeta();
    return () => {
      controller.abort();
    };
  }, [initialMedia, initialEpisodeId]);

  // Resolve streams whenever media or episode changes discretely in the background
  useEffect(() => {
    setStreams([]);
    setSelectedStream(null);
    setHasResolvedStreams(false);
    setIsPendingPlay(false);
    pendingPlayRef.current = false;
    if (!isOpen || isChangingPart || isLoadingDetails || (media.type === 'series' && !selectedEpisode)) {
      setIsResolvingStreams(false);
      return;
    }

    const controller = new AbortController();
    setIsResolvingStreams(true);

    async function fetchStreams() {
      try {
        const query = {
          ...(media.anime && { anime: media.anime }),
          imdbId: media.imdbId || media.id,
          tmdbId: media.tmdbId,
          type: media.type,
          season: selectedEpisode?.season,
          episode: selectedEpisode?.episode,
          title: media.title,
          signal: controller.signal,
        };

        const resolved = await providerManager.resolveStreams(query);

        if (!controller.signal.aborted) {
          setStreams(resolved);
          const candidates = media.anime
            ? resolved.filter(source => source.audio === (audioChoiceRef.current ?? (resolved.some(item => item.audio === 'sub') ? 'sub' : 'dub')))
            : resolved;
          const best = candidates.find(source => source.format !== 'embed') || candidates[0] || null;
          setSelectedStream(best);
          setIsResolvingStreams(false);
          setHasResolvedStreams(true);

          // If the user clicked Watch while streams were resolving in the background
          if (pendingPlayRef.current || resumeImmediately) {
            pendingPlayRef.current = false;
            setIsPendingPlay(false);
            if (best) {
              const saved = theiaStore.getState().getProgress(media.id, selectedEpisode?.id);
              onPlay(media, best, resolved, selectedEpisode, resumeImmediately && saved && !saved.completed ? saved.positionSeconds || undefined : undefined);
              onClose();
            }
          }
        }
      } catch (err: any) {
        if (!controller.signal.aborted) {
          setIsResolvingStreams(false);
          setHasResolvedStreams(true);
          pendingPlayRef.current = false;
          setIsPendingPlay(false);
        }
      }
    }

    fetchStreams();

    // Cancel all in-flight background requests immediately when user exits or switches item
    return () => {
      controller.abort();
      pendingPlayRef.current = false;
    };
  }, [media.id, media.tmdbId, media.anime?.miruroId, selectedEpisode?.id, isOpen, resolveAttempt, isLoadingDetails, isChangingPart, resumeImmediately]);

  if (!isOpen) return null;

  const handleStartPlayback = (startOver = false) => {
    if (isChangingPart) return;
    if (selectedStream) {
      onPlay(media, selectedStream, streams, selectedEpisode, startOver ? 0 : progress && !progress.completed ? progress.positionSeconds || undefined : undefined);
      onClose();
    } else if (isResolvingStreams) {
      pendingPlayRef.current = true;
      setIsPendingPlay(true);
    }
  };

  const handlePointerDownDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, select, label')) return;
    startYRef.current = e.clientY;
    setIsDragging(true);
    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMoveDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const delta = e.clientY - startYRef.current;
    if (delta > 0) {
      setDragY(delta);
    }
  };

  const handlePointerUpDrag = () => {
    if (!isDragging) return;
    setIsDragging(false);
    if (dragY > 110) {
      onClose();
    } else {
      setDragY(0);
    }
  };

  const backdropUrl =
    media.background ||
    media.poster ||
    '';

  const isNoStreamsAvailable = hasResolvedStreams && availableStreams.length === 0;
  const isAudioUnavailable = isNoStreamsAvailable && Boolean(media.anime) && streams.length > 0;

  // Quick resume skips the details sheet while finding a playable stream.
  // Keep the sheet available when resolution fails so the user can retry.
  if (resumeImmediately && !hasResolvedStreams &&
    (media.type !== 'series' || selectedEpisode || isLoadingDetails)) {
    return (
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={`Resuming ${media.title}`}
        tabIndex={-1} style={{ position: 'fixed', inset: 0, zIndex: 100,
          backgroundColor: colors.bg.surface, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <p role="status">Resuming {media.title}…</p>
        <TouchPill label="Cancel" onClick={onClose} />
      </div>
    );
  }

  return (
    <div className="detail-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        backgroundColor: `rgba(0,0,0,${Math.max(0.3, 0.85 - dragY / 400)})`,
        backdropFilter: 'blur(6px)',
        display: 'flex',
        flexDirection: 'column',
        animation: 'fadeIn 0.2s ease-out',
        }}
      onClick={onClose}
    >
      {/* Modal Dialog Card with Swipe-Down Gesture */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={displayTitle}
        tabIndex={-1}
        className="media-detail"
        style={{
          width: '100%',
          maxHeight: '92vh',
          minHeight: collection ? 'min(560px, 92vh)' : undefined,
          backgroundColor: colors.bg.surface,
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          borderTop: `1px solid ${colors.border.subtle}`,
          display: 'flex',
          flexDirection: 'column',
          overflowY: 'auto',
          touchAction: 'pan-y',
          transform: `translateY(${dragY}px)`,
          transition: isDragging ? 'none' : 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          boxShadow: '0 16px 64px rgba(0,0,0,0.5)',
          WebkitOverflowScrolling: 'touch',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Swipe Handle Indicator */}
        <div
          onPointerDown={handlePointerDownDrag}
          onPointerMove={handlePointerMoveDrag}
          onPointerUp={handlePointerUpDrag}
          onPointerCancel={handlePointerUpDrag}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 36,
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'grab',
            touchAction: 'none',
          }}
        >
          <div
            style={{
              width: 50,
              height: 5,
              borderRadius: 3,
              backgroundColor: isDragging ? colors.accent.primary : 'rgba(255,255,255,0.4)',
              boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
              transition: 'background-color 0.2s ease',
            }}
          />
        </div>

        {/* Backdrop Image Header */}
        <div
          onPointerDown={handlePointerDownDrag}
          onPointerMove={handlePointerMoveDrag}
          onPointerUp={handlePointerUpDrag}
          onPointerCancel={handlePointerUpDrag}
          style={{
            position: 'relative',
            width: '100%',
            height: 'clamp(230px, 35vh, 360px)',
            backgroundImage: backdropUrl ? `url(${JSON.stringify(backdropUrl)})` : undefined,
            backgroundSize: 'cover',
            backgroundPosition: 'center 20%',
            borderTopLeftRadius: 16,
            borderTopRightRadius: 16,
            flexShrink: 0,
            cursor: 'grab',
            touchAction: 'none',
          }}
        >
          {/* Gradient overlay for readability */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(to top, #10121c 0%, rgba(16,18,28,.5) 60%, rgba(0,0,0,0.8) 100%)',
            }}
          />

          {/* Close button (Generous touch target) */}
          <button
            type="button"
            onClick={onClose}
            style={{
              position: 'absolute',
              top: 14,
              right: 16,
              backgroundColor: 'rgba(16, 18, 28, 0.75)',
              backdropFilter: 'blur(10px)',
              border: `1px solid ${colors.border.subtle}`,
              color: '#fff',
              width: 40,
              height: 40,
              borderRadius: 20,
              cursor: 'pointer',
              fontSize: '18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 12,
              touchAction: 'manipulation',
            }}
            aria-label="Close"
          >
            ✕
          </button>

          {/* Title & metadata overlaid on backdrop */}
          <div style={{ position: 'absolute', bottom: 16, left: 24, right: 24, pointerEvents: 'none' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              {media.rating && (
                <span
                  style={{
                    backgroundColor: 'transparent',
                    color: '#fff',
                    fontSize: '12px',
                    fontWeight: 600,
                    padding: '3px 0',
                    borderRadius: 6,
                    border: 'none',
                  }}
                >
                  ★ {media.rating}
                </span>
              )}
              {media.year && (
                <span style={{ fontSize: '13px', color: '#e1e2eb', fontWeight: 600 }}>
                  {media.year}
                </span>
              )}
              <span
                style={{
                  fontSize: '11px',
                  textTransform: 'capitalize',
                  color: '#e1e2eb',
                  fontWeight: 600,
                  letterSpacing: '0.5px',
                }}
              >
                {media.type}
              </span>
            </div>
            <div className="media-detail-title-row">
              <h1 style={{ margin: 0, fontSize: 'clamp(24px, 3vw, 38px)', color: '#fff', fontWeight: 800, letterSpacing: '-.04em', lineHeight: 1.1 }}>
                {displayTitle}
              </h1>
              {media.anime && <div className="anime-audio-options" role="group" aria-label="Audio">
                {(['sub', 'dub'] as const).map(option => {
                  const label = option === 'sub' ? 'Subbed' : 'Dubbed';
                  const unavailable = hasResolvedStreams && streams.length > 0 && !streams.some(source => source.audio === option);
                  return <button key={option} type="button" aria-pressed={audio === option}
                    disabled={!hasResolvedStreams || unavailable} onClick={() => setAudioChoice(option)}>
                    {unavailable ? `${label} unavailable` : label}
                  </button>;
                })}
              </div>}
            </div>
          </div>
        </div>

        {/* Content Body */}
        <div style={{ padding: '20px 24px 36px 24px', display: 'flex', flexDirection: 'column', gap: 20 }}>
          {partsPicker}
          <div className={canStartOver ? 'media-detail-actions has-start-over' : 'media-detail-actions'}>
            <button
              type="button"
              className="media-detail-play"
              disabled={isChangingPart || isNoStreamsAvailable || (media.type === 'series' && !selectedEpisode)}
              onClick={() => handleStartPlayback()}
              style={{
                height: 44,
                borderRadius: 8,
                backgroundColor: isNoStreamsAvailable ? colors.bg.elevated : colors.text.primary,
                border: 'none',
                color: isNoStreamsAvailable ? colors.text.muted : colors.text.inverse,
                fontSize: '16px',
                fontWeight: 600,
                cursor: isNoStreamsAvailable ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                boxShadow: 'none',
                transition: 'all 0.2s ease',
                touchAction: 'manipulation',
              }}
            >
              {isPendingPlay ? (
                <>
                  <span
                    style={{
                      display: 'inline-block',
                      width: 16,
                      height: 16,
                      border: '2.5px solid rgba(0,0,0,0.3)',
                      borderTopColor: colors.text.inverse,
                      borderRadius: '50%',
                      animation: 'spin 0.8s linear infinite',
                    }}
                  />
                  <span>Connecting Stream...</span>
                </>
              ) : isNoStreamsAvailable ? (
                isAudioUnavailable ? 'Audio unavailable' : 'No Streams Found'
              ) : (
                <>
                  <span>
                    {progress && progress.percentage > 1 && !progress.completed
                      ? `Resume (${Math.round(progress.percentage)}%) ▶`
                      : 'Watch Now ▶'}
                  </span>
                  {isResolvingStreams && (
                    <span
                      style={{
                        display: 'inline-block',
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        backgroundColor: 'rgba(0,0,0,0.5)',
                        animation: 'pulse 1.5s infinite',
                        marginLeft: 4,
                      }}
                      title="Resolving streams in background"
                    />
                  )}
                </>
              )}
            </button>

            {canStartOver && (
              <button
                type="button"
                className="media-detail-start-over"
                onClick={() => handleStartPlayback(true)}
                style={secondaryActionStyle}
              >
                <span aria-hidden="true" style={{ fontSize: 18, lineHeight: 1 }}>↺</span>
                Start over
              </button>
            )}

            {/* Series Episodes Button */}
            {media.type === 'series' && (
              <button
                type="button"
                className="media-detail-episodes"
                onClick={() => setIsEpisodeSheetOpen(true)}
                style={secondaryActionStyle}
              >
                <span>Episodes</span>
              </button>
            )}

            {/* Favorite Heart Button */}
            <button
              type="button"
              onClick={() => theiaStore.getState().toggleFavorite(libraryMedia)}
              style={{
                width: 44,
                height: 44,
                borderRadius: 8,
                backgroundColor: colors.bg.elevated,
                border: `1px solid ${colors.border.subtle}`,
                color: isFav ? '#ef4444' : colors.text.secondary,
                fontSize: '22px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                touchAction: 'manipulation',
              }}
              aria-label="Toggle Favorite"
            >
              {isFav ? '♥' : '♡'}
            </button>
          </div>
          <div className="media-detail-utilities">
            <DownloadButtons key={'download-' + media.id} media={media} episode={selectedEpisode ?? undefined} source={selectedStream ?? undefined} />
            <AddToWatchlist key={libraryMedia.id} media={libraryMedia} />
          </div>

          {media.type === 'series' && (
            <p role={selectedEpisode && !isChangingPart ? undefined : 'status'}
              style={{ margin: '-8px 0 0', fontSize: '14px', color: colors.text.secondary, lineHeight: 1.5 }}>
              {selectedEpisode && !isChangingPart
                ? `S${selectedEpisode.season} · E${selectedEpisode.episode} — ${selectedEpisode.title}`
                : isLoadingDetails || isChangingPart ? 'Loading episode information…' : 'Episode information is unavailable for this series.'}
            </p>
          )}

          {isNoStreamsAvailable && !isAudioUnavailable && <div role="status" className="empty-state">
            <p>No servers are available for this title right now.</p>
            <TouchPill label="Try again" onClick={() => setResolveAttempt((count) => count + 1)} />
            {!media.anime && onSearchAnime && <button className="anime-search-link" type="button"
              onClick={() => onSearchAnime(media.title)}>Try Anime</button>}
          </div>}
          {/* Stream Quality / Server Options */}
          {!media.anime && streams.length > 0 && (
            <div>
              <span style={{ fontSize: '13px', fontWeight: 700, color: colors.text.muted, display: 'block', marginBottom: 10 }}>
                Source
              </span>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {streams.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={selectedStream?.id === s.id}
                    onClick={() => setSelectedStream(s)}
                    style={{
                      padding: '8px 12px',
                      minHeight: 36,
                      borderRadius: 6,
                      border: `1px solid ${selectedStream?.id === s.id ? colors.border.default : colors.border.subtle}`,
                      background: selectedStream?.id === s.id ? colors.bg.elevated : 'transparent',
                      color: selectedStream?.id === s.id ? colors.text.primary : colors.text.secondary,
                      fontSize: 13,
                      cursor: 'pointer',
                    }}
                  >
                    {s.name} · {s.format.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Genres Chips */}
          {media.genres && media.genres.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {media.genres.map((g, index) => (
                <span
                  key={g}
                  style={{
                    fontSize: '12px',
                    fontWeight: 600,
                    padding: 0,
                    borderRadius: 0,
                    color: colors.text.secondary,
                  }}
                >
                  {index > 0 ? `· ${g}` : g}
                </span>
              ))}
            </div>
          )}

          {/* Synopsis */}
          {media.description && (
            <div>
              <h4 style={{ margin: '0 0 6px 0', fontSize: '15px', color: colors.text.secondary, fontWeight: 700 }}>
                Synopsis
              </h4>
              <p
                style={{
                  margin: 0,
                  fontSize: '14px',
                  color: colors.text.secondary,
                  lineHeight: '1.7',
                }}
              >
                {media.description}
              </p>
            </div>
          )}

          {/* Cast */}
          {media.cast && media.cast.length > 0 && (
            <div>
              <h4 style={{ margin: '0 0 6px 0', fontSize: '15px', color: colors.text.secondary, fontWeight: 700 }}>
                Cast
              </h4>
              <div style={{ fontSize: '13px', color: colors.text.muted, lineHeight: '1.5' }}>
                {media.cast.slice(0, 8).join(' • ')}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Episode Drawer */}
      <EpisodeSheet
        media={media}
        isOpen={isEpisodeSheetOpen}
        onClose={() => setIsEpisodeSheetOpen(false)}
        currentEpisodeId={selectedEpisode?.id}
        progressMap={theiaStore.getState().progress}
        onSelectEpisode={(ep) => { setSelectedEpisode(ep); setIsEpisodeSheetOpen(false); }}
      />
    </div>
  );
};

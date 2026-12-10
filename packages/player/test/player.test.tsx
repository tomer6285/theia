// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { theiaStore, setDefaultProxyUrl, getContinueWatching } from '@theia/core';
import { VideoPlayerWeb } from '../src/VideoPlayer.web';
import { VideoPlayer } from '@theia/player';
import type { MediaItem, StreamSource } from '@theia/core';
vi.mock('hls.js', () => ({ default: { isSupported: () => false } }));

const media: MediaItem = { id: 'tt1', title: 'Example', type: 'movie' };
const stream: StreamSource = { id: 'one', name: 'Server', provider: 'test', url: 'https://cdn.example/video.mp4', format: 'mp4', quality: 'auto' };
const setupVideo = (video: HTMLVideoElement, time = 0) => {
  Object.defineProperties(video, { duration: { configurable: true, value: 100 }, currentTime: { configurable: true, writable: true, value: time } });
  fireEvent.loadedMetadata(video);
};
beforeEach(() => {
  setDefaultProxyUrl('');
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  theiaStore.setState({ progress: {}, history: [] });
  theiaStore.getState().updateSettings({ autoResume: true, autoPlayNext: true, volume: 100, muted: false, proxyUrl: '', preferredSubtitles: ['en'] });
});
afterEach(() => { cleanup(); setDefaultProxyUrl(''); vi.unstubAllGlobals(); });

describe('web playback', () => {
  it('applies saved resume time after metadata and saves the final time on exit', () => {
    theiaStore.getState().updateProgress({ mediaId: media.id, positionSeconds: 25, durationSeconds: 100,
      percentage: 25, completed: false, updatedAt: Date.now() }, media);
    const { container, unmount } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    expect(video.currentTime).toBe(25);
    video.currentTime = 61;
    unmount();
    expect(theiaStore.getState().getProgress(media.id)?.positionSeconds).toBe(61);
  });
  it('respects disabled auto-resume and explicit initial positions', () => {
    theiaStore.getState().updateSettings({ autoResume: false });
    theiaStore.getState().updateProgress({ mediaId: media.id, positionSeconds: 25, durationSeconds: 100,
      percentage: 25, completed: false, updatedAt: Date.now() }, media);
    const { container } = render(<VideoPlayerWeb media={media} stream={stream} initialTime={10} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    expect(video.currentTime).toBe(10);
  });
  it('preserves playback position when selecting another server', () => {
    const { container, rerender } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    video.currentTime = 42;
    rerender(<VideoPlayerWeb media={media} stream={{ ...stream, id: 'two', url: 'https://cdn.example/other.mp4' }} />);
    setupVideo(video);
    expect(video.currentTime).toBe(42);
  });
  it('loads SRT/VTT subtitles as a usable WebVTT track', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('1\n00:00:01,000 --> 00:00:02,000\nHello')));
    const create = vi.fn().mockReturnValue('blob:subtitle');
    const revoke = vi.fn();
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    const { container, unmount } = render(<VideoPlayerWeb media={media} stream={{ ...stream, subtitles: [
      { id: 'en', url: 'https://cdn.example/en.srt', format: 'srt', label: 'English', language: 'en' },
    ] }} />);
    await waitFor(() => expect(container.querySelector('track')?.getAttribute('src')).toBe('blob:subtitle'));
    expect(create.mock.calls[0][0].type).toBe('text/vtt');
    unmount();
    expect(revoke).toHaveBeenCalledWith('blob:subtitle');
  });
  it('shows recovery controls when video fails and honors auto-next', () => {
    const next = vi.fn();
    const { container, getByRole, rerender } = render(<VideoPlayerWeb media={media} stream={stream} hasNextEpisode onNextEpisode={next} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    fireEvent.error(video);
    expect(getByRole('alert').textContent).toContain('could not be played');
    expect(getByRole('button', { name: 'Retry stream' })).toBeTruthy();
    fireEvent.ended(video);
    expect(next).toHaveBeenCalledTimes(1);
    theiaStore.getState().updateSettings({ autoPlayNext: false });
    rerender(<VideoPlayerWeb media={media} stream={stream} hasNextEpisode onNextEpisode={next} />);
    fireEvent.ended(video);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

it('automatically chooses a preferred external track over an unrelated provider default and uses the proxy', async () => {
  setDefaultProxyUrl('/api/proxy');
  const request = vi.fn().mockResolvedValue(new Response('1\n00:00:01,000 --> 00:00:02,000\nHello'));
  vi.stubGlobal('fetch', request);
  URL.createObjectURL = vi.fn().mockReturnValue('blob:english');
  URL.revokeObjectURL = vi.fn();
  const { container } = render(<VideoPlayerWeb media={media} stream={{ ...stream,
    headers: { Referer: 'https://provider.example/' }, subtitles: [
      { id: 'it', language: 'ita', label: 'Italian', isDefault: true, url: 'https://cdn.example/it.srt', format: 'srt' },
      { id: 'en', language: 'eng', label: 'English', url: 'https://cdn.example/en.srt', format: 'srt' },
    ] }} />);
  await waitFor(() => expect(container.querySelector('track')?.getAttribute('src')).toBe('blob:english'));
  const url = new URL(request.mock.calls[0][0]);
  expect(url.pathname).toBe('/api/proxy');
  expect(url.searchParams.get('url')).toBe('https://cdn.example/en.srt');
  expect(url.searchParams.get('referer')).toBe('https://provider.example/');
});

it('enables captions automatically when native HLS text tracks appear', () => {
  const { container } = render(<VideoPlayerWeb media={media} stream={{ ...stream, format: 'hls' }} />);
  const video = container.querySelector('video')!;
  const italian = { kind: 'subtitles', language: 'ita', label: 'Italian', mode: 'disabled', cues: [] };
  const english = { kind: 'subtitles', language: 'eng', label: 'English', mode: 'disabled', cues: [] };
  Object.defineProperty(video, 'textTracks', { configurable: true, value: [italian, english] });
  setupVideo(video);
  expect(english.mode).toBe('showing');
  expect(italian.mode).toBe('disabled');
});

it('respects an explicit automatic-subtitles Off preference for external tracks', () => {
  theiaStore.getState().updateSettings({ preferredSubtitles: [] });
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const { container } = render(<VideoPlayerWeb media={media} stream={{ ...stream, subtitles: [
    { id: 'en', language: 'eng', label: 'English', isDefault: true, url: 'https://cdn.example/en.vtt', format: 'vtt' },
  ] }} />);
  expect(request).not.toHaveBeenCalled();
  expect(container.querySelector('track')).toBeNull();
});

describe('surface playback gestures', () => {
  it('toggles fullscreen with a double-click without seeking or pausing', () => {
    vi.useFakeTimers();
    const fullscreenElement = vi.fn().mockReturnValue(null);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: fullscreenElement });
    try {
      const exit = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('PointerEvent', MouseEvent);
      const { container } = render(<VideoPlayerWeb media={media} stream={stream} />);
      const player = container.querySelector('.video-player')!;
      const video = container.querySelector('video')!;
      setupVideo(video);
      video.currentTime = 40;
      fireEvent.play(video);
      vi.spyOn(player, 'getBoundingClientRect').mockReturnValue({
        left: 0, top: 0, width: 1000, height: 500,
      } as DOMRect);
      const request = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(player, 'requestFullscreen', { value: request });
      const click = () => {
        for (const type of ['pointerdown', 'pointerup']) {
          const event = new MouseEvent(type, { bubbles: true, clientX: 900, clientY: 250 });
          Object.defineProperties(event, {
            isPrimary: { value: true },
            pointerType: { value: 'mouse' },
          });
          fireEvent(video, event);
        }
      };
      const doubleClick = () => {
        click();
        act(() => { vi.advanceTimersByTime(100); });
        click();
        act(() => { vi.advanceTimersByTime(321); });
      };

      doubleClick();
      expect(request).toHaveBeenCalledOnce();
      expect(video.currentTime).toBe(40);
      expect(video.pause).not.toHaveBeenCalled();

      fullscreenElement.mockReturnValue(player);
      Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
      doubleClick();
      expect(exit).toHaveBeenCalledOnce();
    } finally {
      Reflect.deleteProperty(document, 'fullscreenElement');
      Reflect.deleteProperty(document, 'exitFullscreen');
      vi.useRealTimers();
    }
  });

  it('pauses and resumes on empty space, excluding controls and open menus', () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('PointerEvent', MouseEvent);
      const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream}
        availableStreams={[stream, { ...stream, id: 'two' }]} />);
      const player = container.querySelector('.video-player')!;
      const video = container.querySelector('video')!;
      vi.spyOn(player, 'getBoundingClientRect').mockReturnValue({
        left: 0, top: 0, width: 1000, height: 500,
      } as DOMRect);
      const tap = (target: Element, x = 500, pointerType = 'touch') => {
        const down = new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: 250 });
        Object.defineProperty(down, 'isPrimary', { value: true });
        const up = new MouseEvent('pointerup', { bubbles: true, clientX: x, clientY: 250 });
        Object.defineProperty(up, 'pointerType', { value: pointerType });
        fireEvent(target, down);
        fireEvent(target, up);
        act(() => { vi.advanceTimersByTime(321); });
      };
      const chrome = container.querySelector('.player-chrome')!;
      fireEvent.play(video);
      vi.mocked(video.pause).mockClear();
      vi.mocked(video.play).mockClear();
      act(() => { vi.advanceTimersByTime(2000); });
      for (const x of [100, 900]) {
        expect(chrome.getAttribute('aria-hidden')).toBe('true');
        tap(video, x);
        expect(video.pause).not.toHaveBeenCalled();
        expect(video.play).not.toHaveBeenCalled();
        expect(chrome.getAttribute('aria-hidden')).toBe('false');
        act(() => { vi.advanceTimersByTime(2000); });
      }
      expect(chrome.getAttribute('aria-hidden')).toBe('true');
      tap(video);
      expect(video.pause).toHaveBeenCalledTimes(1);
      expect(chrome.getAttribute('aria-hidden')).toBe('false');
      tap(container.querySelector('.player-footer')!);
      expect(video.play).toHaveBeenCalledTimes(1);
      fireEvent.play(video);
      tap(getByRole('button', { name: 'Mute' }));
      expect(video.pause).toHaveBeenCalledTimes(1);
      fireEvent.click(getByRole('button', { name: 'Choose server' }));
      tap(getByRole('dialog', { name: 'Playback servers' }));
      tap(video);
      expect(video.pause).toHaveBeenCalledTimes(1);
      fireEvent.click(getByRole('button', { name: 'Close server selector' }));
      tap(video, 100, 'mouse');
      expect(video.pause).toHaveBeenCalledTimes(2);
      fireEvent.click(getByRole('button', { name: 'Lock controls' }));
      tap(video);
      expect(video.pause).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('cinema controls', () => {
  it('hides the cursor with idle controls and restores it on mouse movement, pause, or playback error', () => {
    vi.useFakeTimers();
    try {
      const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
      const player = getByRole('region', { name: 'Example player' });
      const video = container.querySelector('video')!;
      fireEvent.play(video);
      act(() => { vi.advanceTimersByTime(1999); });
      expect(player.style.cursor).toBe('');
      act(() => { vi.advanceTimersByTime(1); });
      expect(player.style.cursor).toBe('none');
      expect(container.querySelector('.player-chrome')?.getAttribute('aria-hidden')).toBe('true');

      const move = new MouseEvent('pointermove', { bubbles: true });
      Object.defineProperty(move, 'pointerType', { value: 'mouse' });
      fireEvent(video, move);
      expect(player.style.cursor).toBe('');
      expect(container.querySelector('.player-chrome')?.getAttribute('aria-hidden')).toBe('false');

      act(() => { vi.advanceTimersByTime(2000); });
      expect(player.style.cursor).toBe('none');
      fireEvent.pause(video);
      expect(player.style.cursor).toBe('');

      fireEvent.play(video);
      expect(player.style.cursor).toBe('none');
      fireEvent.error(video);
      expect(player.style.cursor).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('connects the timeline and volume controls to the video', () => {
    const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    fireEvent.change(getByRole('slider', { name: 'Playback position' }), { target: { value: '45' } });
    expect(video.currentTime).toBe(45);
    fireEvent.change(getByRole('slider', { name: 'Volume' }), { target: { value: '35' } });
    expect(video.volume).toBe(0.35);
    fireEvent.click(getByRole('button', { name: 'Mute' }));
    expect(video.volume).toBe(0);
    fireEvent.click(getByRole('button', { name: 'Unmute' }));
    expect(video.volume).toBeGreaterThan(0);
  });

  it('reports rejected and unsupported fullscreen requests', async () => {
    const { container, getByRole, getByText } = render(<VideoPlayerWeb media={media} stream={stream} />);
    fireEvent.click(getByRole('button', { name: 'Enter fullscreen' }));
    expect(getByText('Fullscreen is not supported in this browser.')).toBeTruthy();
    Object.defineProperty(container.querySelector('.video-player'), 'requestFullscreen', {
      value: vi.fn().mockRejectedValue(new Error('Denied')),
    });
    fireEvent.click(getByRole('button', { name: 'Enter fullscreen' }));
    await waitFor(() => expect(getByText(/Fullscreen could not start/)).toBeTruthy());
  });

  it('tracks fullscreen changes and exits without navigating back', async () => {
    const back = vi.fn();
    const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} onBack={back} />);
    const player = container.querySelector('.video-player')!;
    const exit = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => player });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
    fireEvent(document, new Event('fullscreenchange'));
    fireEvent.keyDown(player, { key: 'Escape' });
    expect(back).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button', { name: 'Exit fullscreen' }));
    expect(exit).toHaveBeenCalledOnce();
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null });
    fireEvent(document, new Event('fullscreenchange'));
    expect(getByRole('button', { name: 'Enter fullscreen' })).toBeTruthy();
    delete (document as Document & { exitFullscreen?: unknown }).exitFullscreen;
  });

  it('supports prefixed Safari container fullscreen and reports fullscreenerror events', () => {
    const { container, getByRole, getByText } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const request = vi.fn();
    Object.defineProperty(container.querySelector('.video-player'), 'webkitRequestFullscreen', { value: request });
    fireEvent.click(getByRole('button', { name: 'Enter fullscreen' }));
    expect(request).toHaveBeenCalledOnce();
    fireEvent(container.querySelector('.video-player')!, new Event('fullscreenerror', { bubbles: true }));
    expect(getByText(/Fullscreen could not start/)).toBeTruthy();
  });

  it('keeps the playback wrapper fullscreen when the episode player remounts', () => {
    const fullscreenTargetRef = React.createRef<HTMLDivElement>();
    const playback = (episodeKey: string) => (
      <div ref={fullscreenTargetRef}>
        <VideoPlayerWeb key={episodeKey} media={media} stream={stream} fullscreenTargetRef={fullscreenTargetRef} />
      </div>
    );
    const { rerender, getByRole } = render(playback('first'));
    const wrapper = fullscreenTargetRef.current!;
    const firstPlayer = getByRole('region');
    let fullscreenElement: Element | null = null;
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });
    const request = vi.fn(() => {
      fullscreenElement = wrapper;
      fireEvent(document, new Event('fullscreenchange'));
      return Promise.resolve();
    });
    Object.defineProperty(wrapper, 'requestFullscreen', { value: request });

    try {
      fireEvent.click(getByRole('button', { name: 'Enter fullscreen' }));
      expect(getByRole('button', { name: 'Exit fullscreen' })).toBeTruthy();

      rerender(playback('second'));
      expect(firstPlayer.isConnected).toBe(false);
      expect(fullscreenTargetRef.current).toBe(wrapper);
      expect(getByRole('button', { name: 'Exit fullscreen' })).toBeTruthy();
      expect(request).toHaveBeenCalledOnce();
    } finally {
      if (originalDescriptor) Object.defineProperty(document, 'fullscreenElement', originalDescriptor);
      else Reflect.deleteProperty(document, 'fullscreenElement');
    }
  });

  it('uses native video fullscreen on iPhone Safari and tracks native exit', () => {
    const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const video = container.querySelector('video')!;
    const enter = vi.fn();
    Object.defineProperties(video, {
      webkitEnterFullscreen: { value: enter },
      webkitDisplayingFullscreen: { configurable: true, value: false },
    });
    fireEvent.click(getByRole('button', { name: 'Enter fullscreen' }));
    expect(enter).toHaveBeenCalledOnce();
    Object.defineProperty(video, 'webkitDisplayingFullscreen', { value: true });
    fireEvent(video, new Event('webkitbeginfullscreen'));
    expect(getByRole('button', { name: 'Exit fullscreen' })).toBeTruthy();
    Object.defineProperty(video, 'webkitDisplayingFullscreen', { value: false });
    fireEvent(video, new Event('webkitendfullscreen'));
    expect(getByRole('button', { name: 'Enter fullscreen' })).toBeTruthy();
  });

  it('requests fullscreen on the player container', () => {
    const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const request = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(container.querySelector('.video-player'), 'requestFullscreen', { value: request });
    fireEvent.click(getByRole('button', { name: 'Enter fullscreen' }));
    expect(request).toHaveBeenCalledOnce();
  });
});

it('switches servers and lets Escape dismiss the picker without leaving playback', () => {
  const back = vi.fn();
  const select = vi.fn();
  const other = { ...stream, id: 'alternate', name: 'Alternate server' };
  const { getByRole, queryByRole } = render(<VideoPlayerWeb media={media} stream={stream}
    availableStreams={[stream, other]} onSelectStream={select} onBack={back} />);
  fireEvent.click(getByRole('button', { name: 'Choose server' }));
  const dialog = getByRole('dialog', { name: 'Playback servers' });
  expect(document.activeElement).toBe(getByRole('button', { name: 'Close server selector' }));
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(queryByRole('dialog', { name: 'Playback servers' })).toBeNull();
  expect(back).not.toHaveBeenCalled();
  fireEvent.click(getByRole('button', { name: 'Choose server' }));
  fireEvent.click(getByRole('button', { name: /Alternate server/ }));
  expect(select).toHaveBeenCalledWith(other, 0, false);
  expect(queryByRole('dialog', { name: 'Playback servers' })).toBeNull();
});

it('tracks only events from the active VidLink iframe and keeps its resume URL stable', () => {
  theiaStore.getState().updateProgress({ mediaId: media.id, positionSeconds: 25, durationSeconds: 100,
    percentage: 25, completed: false, updatedAt: Date.now() }, media);
  const embed: StreamSource = { ...stream, provider: 'vidlink', format: 'embed', url: 'https://vidlink.pro/movie/123' };
  const { container, unmount } = render(<VideoPlayerWeb media={media} stream={embed} />);
  const frame = container.querySelector('iframe')!;
  expect(frame.src).toContain('startAt=25');
  const send = (origin: string, source: Window | null, currentTime = 45) => window.dispatchEvent(new MessageEvent('message', {
    origin, source, data: { type: 'PLAYER_EVENT', data: { event: 'pause', currentTime, duration: 100, mediaType: 'movie', mtmdbId: 123 } },
  }));
  send('https://evil.example', frame.contentWindow);
  send('https://vidlink.pro', window);
  expect(theiaStore.getState().getProgress(media.id)?.positionSeconds).toBe(25);
  send('https://vidlink.pro', frame.contentWindow, NaN);
  expect(theiaStore.getState().getProgress(media.id)?.positionSeconds).toBe(25);
  send('https://vidlink.pro', frame.contentWindow);
  expect(theiaStore.getState().getProgress(media.id)?.positionSeconds).toBe(45);
  expect(frame.src).toContain('startAt=25');
  unmount();
  send('https://vidlink.pro', null, 60);
  expect(theiaStore.getState().getProgress(media.id)?.positionSeconds).toBe(45);
});


it.each(['pause', 'pagehide', 'background', 'unmount', 'periodic'])('saves credits completion on %s without losing the movie timestamp', (event) => {
  vi.useFakeTimers();
  const { container, unmount } = render(<VideoPlayerWeb media={media} stream={{ ...stream, creditsStartSeconds: 80 }} />);
  const video = container.querySelector('video')!;
  setupVideo(video);
  video.currentTime = 85;
  if (event === 'pause') fireEvent.pause(video);
  else if (event === 'pagehide') window.dispatchEvent(new Event('pagehide'));
  else if (event === 'background') {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
  }
  else if (event === 'periodic') vi.advanceTimersByTime(5000);
  else unmount();
  expect(theiaStore.getState().getProgress(media.id)).toMatchObject({ positionSeconds: 85, completed: true });
  expect(getContinueWatching(theiaStore.getState().history)).toEqual([]);
  vi.useRealTimers();
});

it('offers the next episode at credits without starting it automatically', () => {
  const episode = { id: 'first', title: 'First', season: 1, episode: 1 };
  const next = { id: 'second', title: 'Second', season: 1, episode: 2 };
  const show: MediaItem = { ...media, type: 'series', episodes: [episode, next] };
  const onNext = vi.fn();
  const { container } = render(<VideoPlayerWeb media={show} episode={episode}
    stream={{ ...stream, creditsStartSeconds: 80 }} onNextEpisode={onNext} hasNextEpisode />);
  const video = container.querySelector('video')!;
  setupVideo(video);
  video.currentTime = 85;
  fireEvent.pause(video);
  expect(getContinueWatching(theiaStore.getState().history)[0].nextEpisode?.id).toBe(next.id);
  expect(theiaStore.getState().getProgress(show.id, episode.id)?.positionSeconds).toBe(85);
  expect(onNext).not.toHaveBeenCalled();
});

it('applies credits timing to supported embed progress', () => {
  const { container } = render(<VideoPlayerWeb media={media} stream={{ ...stream,
    provider: 'vidlink', format: 'embed', url: 'https://vidlink.pro/movie/123', creditsStartSeconds: 80 }} />);
  window.dispatchEvent(new MessageEvent('message', {
    origin: 'https://vidlink.pro', source: container.querySelector('iframe')!.contentWindow,
    data: { type: 'PLAYER_EVENT', data: { event: 'pause', currentTime: 85, duration: 100, mediaType: 'movie', mtmdbId: 123 } },
  }));
  expect(theiaStore.getState().getProgress(media.id)).toMatchObject({ positionSeconds: 85, completed: true });
  expect(getContinueWatching(theiaStore.getState().history)).toEqual([]);
});


describe('watcher keyboard shortcuts', () => {
  it('seeks from the page and focused buttons, clamping to the video bounds', () => {
    const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    video.currentTime = 45;
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(video.currentTime).toBe(55);
    const mute = getByRole('button', { name: 'Mute' });
    mute.focus();
    fireEvent.keyDown(mute, { key: 'ArrowLeft' });
    expect(video.currentTime).toBe(45);
    video.currentTime = 95;
    fireEvent.keyDown(mute, { key: 'ArrowRight' });
    expect(video.currentTime).toBe(100);
    video.currentTime = 5;
    fireEvent.keyDown(mute, { key: 'ArrowLeft' });
    expect(video.currentTime).toBe(0);
  });

  it('uses Space for playback after a control is focused and ignores held toggle keys', () => {
    const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const video = container.querySelector('video')!;
    const mute = getByRole('button', { name: 'Mute' });
    mute.focus();
    fireEvent.play(video);
    expect(fireEvent.keyDown(mute, { key: ' ' })).toBe(false);
    expect(video.pause).toHaveBeenCalledOnce();
    expect(video.volume).toBe(1);
    fireEvent.keyDown(mute, { key: ' ' });
    expect(video.play).toHaveBeenCalledOnce();
    fireEvent.keyDown(mute, { key: ' ', repeat: true });
    expect(video.play).toHaveBeenCalledOnce();
  });

  it('toggles fullscreen with f and cleans up the page shortcut on unmount', () => {
    const { container, unmount } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const request = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(container.querySelector('.video-player'), 'requestFullscreen', { value: request });
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(request).toHaveBeenCalledOnce();
    fireEvent.keyDown(document.body, { key: 'f', repeat: true });
    expect(request).toHaveBeenCalledOnce();
    unmount();
    expect(fireEvent.keyDown(document.body, { key: 'f' })).toBe(true);
    expect(request).toHaveBeenCalledOnce();
  });

  it('preserves slider keys and modified browser shortcuts', () => {
    const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    video.currentTime = 40;
    expect(fireEvent.keyDown(getByRole('slider', { name: 'Volume' }), { key: 'ArrowRight' })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true })).toBe(true);
    expect(video.currentTime).toBe(40);
  });

  it('adjusts volume in five-point steps and refreshes the overlay timeout', () => {
    vi.useFakeTimers();
    try {
      theiaStore.getState().updateSettings({ volume: 65 });
      const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
      const video = container.querySelector('video')!;
      const slider = getByRole<HTMLInputElement>('slider', { name: 'Volume' });
      const toast = container.querySelector('.player-volume-toast')!;

      expect(fireEvent.keyDown(document.body, { key: 'ArrowUp' })).toBe(false);
      expect(video.volume).toBe(0.7);
      expect(slider.value).toBe('70');
      expect(toast.textContent).toBe('70%');
      expect(toast.getAttribute('data-visible')).toBe('true');

      act(() => { vi.advanceTimersByTime(1000); });
      slider.focus();
      expect(fireEvent.keyDown(slider, { key: 'ArrowDown' })).toBe(false);
      expect(video.volume).toBe(0.65);
      expect(slider.value).toBe('65');
      expect(toast.textContent).toBe('65%');
      expect(theiaStore.getState().settings.volume).toBe(65);

      act(() => { vi.advanceTimersByTime(1499); });
      expect(toast.getAttribute('data-visible')).toBe('true');
      act(() => { vi.advanceTimersByTime(1); });
      expect(toast.getAttribute('data-visible')).toBe('false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('clamps the volume, unmutes when raised, and preserves playback slider keys', () => {
    theiaStore.getState().updateSettings({ volume: 98, muted: true });
    const { container, getByRole } = render(<VideoPlayerWeb media={media} stream={stream} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(video.muted).toBe(true);
    expect(video.volume).toBe(0.98);
    fireEvent.keyDown(document.body, { key: 'ArrowUp' });
    expect(video.muted).toBe(false);
    expect(video.volume).toBe(0.05);

    const volume = getByRole('slider', { name: 'Volume' });
    fireEvent.change(volume, { target: { value: '3' } });
    fireEvent.keyDown(volume, { key: 'ArrowDown' });
    expect(video.volume).toBe(0);

    fireEvent.change(volume, { target: { value: '98' } });
    const timeline = getByRole('slider', { name: 'Playback position' });
    expect(fireEvent.keyDown(timeline, { key: 'ArrowUp' })).toBe(true);
    expect(video.volume).toBe(0.98);
    fireEvent.keyDown(volume, { key: 'ArrowUp' });
    expect(video.volume).toBe(1);
  });
});

it('restores volume across titles, server changes and player remounts, including silence', () => {
  const first = render(<VideoPlayerWeb media={media} stream={stream} />);
  fireEvent.change(first.getByRole('slider', { name: 'Volume' }), { target: { value: '37' } });
  expect(theiaStore.getState().settings.volume).toBe(37);
  first.unmount();
  const next = render(<VideoPlayerWeb media={{ ...media, id: 'episode', type: 'series' }} stream={stream} />);
  expect(next.container.querySelector('video')!.volume).toBe(0.37);
  next.rerender(<VideoPlayerWeb media={media} stream={{ ...stream, url: 'https://cdn.example/next.mp4' }} />);
  expect(next.container.querySelector('video')!.volume).toBe(0.37);
  fireEvent.click(next.getByRole('button', { name: 'Mute' }));
  next.unmount();
  const muted = render(<VideoPlayerWeb media={media} stream={stream} />);
  expect(muted.container.querySelector('video')!.volume).toBe(0);
});

it('persists audio changes made through browser native controls', () => {
  const { container } = render(<VideoPlayerWeb media={media} stream={stream} />);
  const video = container.querySelector('video')!;
  video.volume = 0.42;
  video.muted = true;
  fireEvent.volumeChange(video);
  expect(theiaStore.getState().settings).toMatchObject({ volume: 42, muted: true });
});

it('tries only the selected anime audio servers and retries from the last position', () => {
  const anime = { ...media, id: 'anilist:1', anime: { aniListId: '1' } };
  const dub = { ...stream, audio: 'dub' as const };
  const fallback = { ...dub, id: 'fallback', url: 'https://cdn.example/fallback.mp4' };
  const sub = { ...stream, id: 'sub', audio: 'sub' as const };
  const { container, queryByRole, getByRole } = render(<VideoPlayer
    media={anime} stream={dub} availableStreams={[sub, dub, fallback]} />);
  const first = container.querySelector('video')!;
  setupVideo(first);
  first.currentTime = 42;
  Object.defineProperty(first, 'readyState', { value: 2 });
  fireEvent.error(first);
  const second = container.querySelector('video')!;
  expect(second.src).toBe(fallback.url);
  setupVideo(second);
  expect(second.currentTime).toBe(42);
  expect(queryByRole('button', { name: 'Choose server' })).toBeNull();
  fireEvent.error(second);
  expect(getByRole('alert').textContent).toContain('could not be played');
  fireEvent.click(getByRole('button', { name: 'Try again' }));
  const retry = container.querySelector('video')!;
  expect(retry.src).toBe(dub.url);
  setupVideo(retry);
  expect(retry.currentTime).toBe(42);
});

it('switches anime audio at the current timestamp and preserves pause', () => {
  const anime = { ...media, id: 'anilist:1', anime: { aniListId: '1' } };
  const sub = { ...stream, audio: 'sub' as const };
  const dub = { ...stream, id: 'dub', audio: 'dub' as const, url: 'https://cdn.example/dub.mp4' };
  const selectStream = vi.fn();
  const play = vi.mocked(HTMLMediaElement.prototype.play);
  const { container, getByRole } = render(<VideoPlayer media={anime} stream={sub} availableStreams={[dub]}
    onSelectStream={selectStream} />);
  const first = container.querySelector('video')!;
  setupVideo(first);
  fireEvent.canPlay(first);
  first.currentTime = 42;
  Object.defineProperty(first, 'readyState', { value: 2 });
  play.mockClear();

  fireEvent.change(getByRole('combobox', { name: 'Anime audio' }), { target: { value: 'dub' } });
  const dubbed = container.querySelector('video')!;
  expect(dubbed.src).toBe(dub.url);
  expect(selectStream).toHaveBeenLastCalledWith(dub);
  setupVideo(dubbed);
  fireEvent.canPlay(dubbed);
  expect(dubbed.currentTime).toBe(42);
  expect(play).not.toHaveBeenCalled();

  Object.defineProperties(dubbed, { readyState: { value: 2 }, paused: { value: false } });
  dubbed.currentTime = 50;
  fireEvent.change(getByRole('combobox', { name: 'Anime audio' }), { target: { value: 'sub' } });
  const subbed = container.querySelector('video')!;
  expect(subbed.src).toBe(sub.url);
  setupVideo(subbed);
  expect(subbed.currentTime).toBe(50);
  expect(play).toHaveBeenCalledTimes(1);
});

it('hides the anime audio picker when the episode has only one audio option', () => {
  const anime = { ...media, id: 'anilist:1', anime: { aniListId: '1' } };
  const { container, queryByRole } = render(<VideoPlayer media={anime} stream={{ ...stream, audio: 'sub' }} />);
  const video = container.querySelector('video')!;
  setupVideo(video);
  fireEvent.canPlay(video);
  expect(queryByRole('combobox', { name: 'Anime audio' })).toBeNull();
});


it('recovers movies at the same timestamp, skips embeds, and stops after exhausting servers', () => {
  const second = { ...stream, id: 'two', url: 'https://cdn.example/two.mp4' };
  const third = { ...stream, id: 'three', url: 'https://cdn.example/three.mp4' };
  const embed = { ...stream, id: 'embed', format: 'embed' as const };
  const { container, getByRole } = render(<VideoPlayer media={media} stream={stream}
    availableStreams={[stream, embed, second, third]} initialTime={42} />);
  const firstVideo = container.querySelector('video')!;
  setupVideo(firstVideo);
  fireEvent.error(firstVideo);
  const replacement = container.querySelector('video')!;
  expect(replacement.src).toBe(second.url);
  // Failure before metadata must retain the original resume point.
  fireEvent.error(replacement);
  const finalVideo = container.querySelector('video')!;
  expect(finalVideo.src).toBe(third.url);
  setupVideo(finalVideo);
  expect(finalVideo.currentTime).toBe(42);
  fireEvent.error(finalVideo);
  expect(getByRole('alert').textContent).toContain('could not be played');
});

it('automatically replaces a server that never starts', () => {
  vi.useFakeTimers();
  try {
    const second = { ...stream, id: 'two', url: 'https://cdn.example/two.mp4' };
    const { container } = render(<VideoPlayer media={media} stream={stream} availableStreams={[second]} initialTime={18} />);
    act(() => { vi.advanceTimersByTime(22000); });
    const video = container.querySelector('video')!;
    expect(video.src).toBe(second.url);
    setupVideo(video);
    expect(video.currentTime).toBe(18);
  } finally { vi.useRealTimers(); }
});

it('retains the last observed position when an error resets media readiness', () => {
  const second = { ...stream, id: 'two', url: 'https://cdn.example/two.mp4' };
  const { container } = render(<VideoPlayer media={media} stream={stream} availableStreams={[second]} />);
  const video = container.querySelector('video')!;
  setupVideo(video, 42);
  video.currentTime = 42;
  fireEvent.timeUpdate(video);
  video.currentTime = 0;
  fireEvent.error(video);
  const replacement = container.querySelector('video')!;
  setupVideo(replacement);
  expect(replacement.currentTime).toBe(42);
});

it('does not recover while playback is intentionally paused', () => {
  vi.useFakeTimers();
  try {
    const second = { ...stream, id: 'two', url: 'https://cdn.example/two.mp4' };
    const { container } = render(<VideoPlayer media={media} stream={stream} availableStreams={[second]} />);
    const video = container.querySelector('video')!;
    fireEvent.pause(video);
    act(() => { vi.advanceTimersByTime(60000); });
    expect(container.querySelector('video')!.src).toBe(stream.url);
  } finally { vi.useRealTimers(); }
});

describe('intro and recap skipping', () => {
  const marked: StreamSource = { ...stream, skipSegments: [
    { type: 'recap', startSeconds: 0, endSeconds: 10, source: 'test' },
    { type: 'intro', startSeconds: 10, endSeconds: 30, source: 'test' },
  ] };
  beforeEach(() => theiaStore.getState().updateSettings({ showSkipButtons: true, autoSkipIntroRecap: false }));
  const progress = (video: HTMLVideoElement, time: number, playing = false) => {
    Object.defineProperty(video, 'paused', { configurable: true, value: !playing });
    video.currentTime = time;
    fireEvent.timeUpdate(video);
  };
  it('shows the correct manual action only within a validated segment and supports undo', async () => {
    const { container, getByRole, queryByRole } = render(<VideoPlayerWeb media={media} stream={marked} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
    progress(video, 5);
    expect(getByRole('button', { name: 'Skip recap' })).toBeTruthy();
    progress(video, 15);
    fireEvent.click(getByRole('button', { name: 'Skip intro' }));
    await waitFor(() => expect(getByRole('button', { name: 'Undo skip' })).toBeTruthy());
    expect(video.currentTime).toBe(30);
    fireEvent.click(getByRole('button', { name: 'Undo skip' }));
    expect(video.currentTime).toBe(15);
    progress(video, 30);
    expect(queryByRole('button', { name: 'Skip intro' })).toBeNull();
  });
  it('auto-skips only during playback and lets undo replay the segment', async () => {
    theiaStore.getState().updateSettings({ autoSkipIntroRecap: true, showSkipButtons: false });
    const { container, getByRole, queryByRole } = render(<VideoPlayerWeb media={media} stream={marked} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
    progress(video, 15);
    expect(video.currentTime).toBe(15);
    expect(queryByRole('button', { name: 'Skip intro' })).toBeNull();
    progress(video, 16, true);
    await waitFor(() => expect(getByRole('button', { name: 'Undo skip' })).toBeTruthy());
    expect(video.currentTime).toBe(30);
    fireEvent.click(getByRole('button', { name: 'Undo skip' }));
    progress(video, 17, true);
    expect(video.currentTime).toBe(17);
  });
  it('lets viewers seek backward into a segment without automatically skipping again', () => {
    theiaStore.getState().updateSettings({ autoSkipIntroRecap: true });
    const { container } = render(<VideoPlayerWeb media={media} stream={marked} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
    progress(video, 40, true);
    progress(video, 15, true);
    expect(video.currentTime).toBe(15);
    progress(video, 16, true);
    expect(video.currentTime).toBe(16);
  });
  it('does not skip when markers are absent or invalid after a server switch', () => {
    theiaStore.getState().updateSettings({ autoSkipIntroRecap: true });
    const { container, rerender, queryByRole } = render(<VideoPlayerWeb media={media} stream={marked} />);
    const video = container.querySelector('video')!;
    setupVideo(video);
    progress(video, 15);
    rerender(<VideoPlayerWeb media={media} stream={{ ...stream, id: 'other', url: stream.url + '?other' }} />);
    setupVideo(video);
    progress(video, 16, true);
    expect(video.currentTime).toBe(16);
    expect(queryByRole('button', { name: 'Skip intro' })).toBeNull();
  });
});

it('uses TV arrows for navigation and seeks only on the timeline, closing menus before playback', () => {
  const back = vi.fn();
  const { container, getByRole, queryByRole } = render(<VideoPlayerWeb tvMode media={media} stream={stream}
    availableStreams={[stream, { ...stream, id: 'two' }]} onBack={back} />);
  const video = container.querySelector('video')!;
  setupVideo(video, 30);
  video.currentTime = 30;
  const mute = getByRole('button', { name: 'Mute' });
  mute.focus();
  fireEvent.keyDown(mute, { key: 'ArrowRight' });
  fireEvent.keyDown(mute, { key: 'ArrowDown' });
  expect(video.currentTime).toBe(30);
  expect(video.volume).toBe(1);
  const timeline = getByRole('slider', { name: 'Playback position' });
  timeline.focus();
  fireEvent.keyDown(timeline, { key: 'ArrowRight' });
  expect(video.currentTime).toBe(40);
  const servers = getByRole('button', { name: 'Choose server' });
  servers.focus(); fireEvent.click(servers);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(queryByRole('dialog', { name: 'Playback servers' })).toBeNull();
  expect(document.activeElement).toBe(servers);
  expect(back).not.toHaveBeenCalled();
  fireEvent.keyDown(servers, { key: 'Escape' });
  expect(back).toHaveBeenCalledOnce();
});

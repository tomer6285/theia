import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { theiaStore, validSkipSegments, type SkipSegment, type StreamSource } from '@theia/core';

/** Shared policy; adapters provide seconds and a seek that preserves playback intent. */
export function useSkipSegments(stream: StreamSource, session: string, seek: (seconds: number) => void | Promise<unknown>) {
  const settings = useSyncExternalStore(theiaStore.subscribe, () => theiaStore.getState().settings);
  const key = `${session}:${stream.id}:${stream.url}`;
  const state = useRef({ key, previous: 0, suppressed: new Set<SkipSegment>(), pending: false });
  const [active, setActive] = useState<SkipSegment>();
  const [notice, setNotice] = useState<{ segment: SkipSegment; position: number }>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    state.current = { key, previous: 0, suppressed: new Set(), pending: false };
    setActive(undefined);
    setNotice(undefined);
    return () => clearTimeout(timer.current);
  }, [key]);

  const skip = async (segment: SkipSegment, position: number) => {
    const current = state.current;
    if (current.pending || current.key !== key) return;
    current.pending = true;
    current.suppressed.add(segment);
    try {
      await seek(segment.endSeconds);
      if (state.current !== current) return;
      setActive(undefined);
      setNotice({ segment, position });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setNotice(undefined), 5000);
    } catch {
      // Leave the manual button available after a failed seek, without retry loops.
    } finally {
      current.pending = false;
    }
  };

  const tick = (position: number, duration: number, playing: boolean, seeking = false) => {
    if (stream.format === 'embed' || !Number.isFinite(position) || state.current.key !== key) return;
    const segments = validSkipSegments(stream.skipSegments, duration);
    const segment = segments.find(marker => position >= marker.startSeconds && position < marker.endSeconds);
    if (position < state.current.previous - 0.5 && segment) state.current.suppressed.add(segment);
    state.current.previous = position;
    setActive(segment);
    if (segment && playing && !seeking && settings.autoSkipIntroRecap && !state.current.suppressed.has(segment)) {
      void skip(segment, position);
    }
  };

  const undo = async () => {
    if (!notice) return;
    clearTimeout(timer.current);
    setNotice(undefined);
    state.current.suppressed.add(notice.segment);
    try { await seek(notice.position); } catch { /* seek may be unavailable after a stream failure */ }
  };

  return { tick, active: settings.showSkipButtons ? active : undefined, notice, undo,
    skip: (position: number) => { if (active) void skip(active, position); } };
}

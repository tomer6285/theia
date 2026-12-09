import type { SkipSegment } from './types';

/** Only explicit provider markers on this stream's timeline are accepted. */
export function readSkipSegments(data: unknown, source: string): SkipSegment[] {
  if (!data || typeof data !== 'object') return [];
  const record = data as Record<string, any>;
  return (['intro', 'recap'] as const).flatMap(type => {
    const marker = record[type];
    if (!marker || typeof marker !== 'object') return [];
    const { start, end } = marker;
    return typeof start === 'number' && typeof end === 'number' && Number.isFinite(start)
      && Number.isFinite(end) && start >= 0 && end > start
      ? [{ type, startSeconds: start, endSeconds: end, source }] : [];
  });
}

export function validSkipSegments(segments: SkipSegment[] | undefined, duration: number): SkipSegment[] {
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(segments)) return [];
  const valid = segments.filter(segment => segment && ['intro', 'recap'].includes(segment.type)
    && typeof segment.source === 'string' && segment.source.trim()
    && Number.isFinite(segment.startSeconds) && Number.isFinite(segment.endSeconds)
    && segment.startSeconds >= 0 && segment.endSeconds > segment.startSeconds && segment.endSeconds <= duration);
  // Conflicting ranges are ambiguous; do not guess which one is correct.
  return valid.filter((segment, index) => !valid.some((other, otherIndex) => index !== otherIndex
    && segment.startSeconds < other.endSeconds && other.startSeconds < segment.endSeconds));
}

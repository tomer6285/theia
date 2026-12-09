import { describe, expect, it } from 'vitest';
import { PlaybackWatchdog } from '../src/recovery';

describe('playback watchdog', () => {
  it('allows startup time, then fails if there is no progress', () => {
    const monitor = new PlaybackWatchdog();
    expect(monitor.tick(0, 42, true)).toBe(false);
    expect(monitor.tick(19999, 42, true)).toBe(false);
    expect(monitor.tick(20000, 42, true)).toBe(true);
  });
  it('ignores paused playback and seeking', () => {
    const monitor = new PlaybackWatchdog();
    monitor.tick(0, 0, true);
    expect(monitor.tick(30000, 0, false)).toBe(false);
    expect(monitor.tick(60000, 42, true, true)).toBe(false);
    expect(monitor.tick(60001, 42, true)).toBe(false);
  });
  it('detects sustained stalls after playback starts', () => {
    const monitor = new PlaybackWatchdog();
    monitor.tick(0, 0, true);
    monitor.tick(1000, 1, true);
    monitor.tick(2000, 1, true);
    expect(monitor.tick(17000, 1, true)).toBe(true);
  });
  it('detects three sustained interruptions within a minute', () => {
    const monitor = new PlaybackWatchdog();
    monitor.tick(0, 0, true);
    for (let i = 1; i <= 3; i++) {
      monitor.tick(i * 4000, i - 1, true);
      expect(monitor.tick(i * 4000 + 2000, i, true)).toBe(i === 3);
    }
  });
  it('expires old interruptions', () => {
    const monitor = new PlaybackWatchdog();
    monitor.tick(0, 0, true);
    monitor.tick(3000, 1, true);
    monitor.tick(4000, 1, false);
    monitor.tick(70000, 1, true);
    expect(monitor.tick(73000, 2, true)).toBe(false);
  });
});

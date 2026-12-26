import { expect, it } from 'vitest';
import { DownloadProgress } from '../src/download-progress';

it('waits for planning and real size information instead of inventing a total', () => {
  const tracker = new DownloadProgress();
  tracker.add('video', 5);
  expect(tracker.snapshot(0, 0)).toEqual({});
  tracker.ready = true;
  expect(tracker.snapshot(0, 0)).toEqual({});
});
it('uses bitrate hints and refines variable-duration segment estimates from saved data', () => {
  const tracker = new DownloadProgress();
  const first = tracker.add('video', 2, 200);
  tracker.add('video', 8, 800);
  tracker.ready = true;
  expect(tracker.snapshot(0, 0).totalBytes).toBe(1000);
  first.bytes = first.received = 400; first.done = true;
  const estimate = tracker.snapshot(400, 100);
  expect(estimate).toMatchObject({ totalBytes: 2000, totalBytesEstimated: true, progress: .2, secondsRemaining: 16 });
  expect(tracker.snapshot(400, 0).secondsRemaining).toBeUndefined();
});
it('includes pending audio and subtitles and never reports completion before all work finishes', () => {
  const tracker = new DownloadProgress();
  const video = tracker.add('video', 10);
  const audio = tracker.add('audio', 10);
  const subtitles = tracker.add('subtitles');
  tracker.ready = true;
  video.bytes = video.received = 1000; video.done = true;
  expect(tracker.snapshot(1000, 100).totalBytes).toBe(2000);
  audio.bytes = audio.received = 100; audio.done = true;
  subtitles.bytes = subtitles.received = 20; subtitles.done = true;
  expect(tracker.snapshot(1120, 100)).toMatchObject({ totalBytes: 1120, totalBytesEstimated: false, progress: .99 });
});
it('uses exact response lengths when known, including in-flight data', () => {
  const tracker = new DownloadProgress();
  const file = tracker.add('video');
  file.bytes = 1000; file.received = 400;
  tracker.ready = true;
  expect(tracker.snapshot(400, 200)).toMatchObject({
    totalBytes: 1000, totalBytesEstimated: false, progress: .4, secondsRemaining: 3,
  });
});

it('includes already saved auxiliary bytes in exact totals', () => {
  const tracker = new DownloadProgress();
  tracker.overheadBytes = 16;
  const resource = tracker.add('video');
  resource.bytes = 100;
  tracker.ready = true;
  expect(tracker.snapshot(66, 10)).toMatchObject({ totalBytes: 116, totalBytesEstimated: false });
});

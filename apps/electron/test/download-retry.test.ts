import { afterEach, expect, it, vi } from 'vitest';
import { DownloadHttpError, downloadRetryDelay, retryDownload } from '../src/download-retry';

afterEach(() => vi.useRealTimers());

it('honors server cooldowns and rejects permanent errors and excessively long waits', () => {
  const now = Date.now();
  expect(downloadRetryDelay(new DownloadHttpError(429, '2'), 0)).toBe(2000);
  expect(downloadRetryDelay(new DownloadHttpError(503, new Date(now + 5000).toUTCString()), 0, now)).toBeGreaterThan(3900);
  expect(downloadRetryDelay(new DownloadHttpError(429, '3600'), 0)).toBeUndefined();
  expect(downloadRetryDelay(new DownloadHttpError(403, null), 0)).toBeUndefined();
  expect(downloadRetryDelay(Object.assign(new Error('disk full'), { code: 'ENOSPC' }), 0)).toBeUndefined();
});

it('retries a transient failure only twice before returning the error', async () => {
  vi.useFakeTimers();
  const error = new DownloadHttpError(503, null);
  const work = vi.fn().mockRejectedValue(error);
  const result = expect(retryDownload(work, new AbortController().signal)).rejects.toBe(error);
  await vi.runAllTimersAsync();
  await result;
  expect(work).toHaveBeenCalledTimes(3);
});

it('cancels a pending retry delay immediately without another request', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const work = vi.fn().mockRejectedValue(new DownloadHttpError(429, '30'));
  const result = retryDownload(work, controller.signal);
  const assertion = expect(result).rejects.toMatchObject({ name: 'AbortError' });
  await vi.advanceTimersByTimeAsync(0);
  controller.abort();
  await assertion;
  expect(work).toHaveBeenCalledOnce();
});

it('does not retry disk or authorization failures', async () => {
  const work = vi.fn().mockRejectedValue(new DownloadHttpError(401, null));
  await expect(retryDownload(work, new AbortController().signal)).rejects.toThrow('401');
  expect(work).toHaveBeenCalledOnce();
});

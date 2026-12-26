import { afterEach, expect, it, vi } from 'vitest';
import { fetchProviderResponse } from '../src/network/request';
const url = 'https://provider.example/discovery';
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
it('recovers from a transient connection failure', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  expect(await (await fetchProviderResponse(url, {})).json()).toEqual({ ok: true });
  expect(fetch).toHaveBeenCalledTimes(2);
});
it.each([408, 500, 502, 503, 504])('retries HTTP %i once', async status => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status })).mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  expect((await fetchProviderResponse(url, {})).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(2);
});
it.each([403, 404, 429])('does not retry HTTP %i', async status => {
  const fetch = vi.fn().mockResolvedValue(new Response('', { status }));
  vi.stubGlobal('fetch', fetch);
  expect((await fetchProviderResponse(url, {})).status).toBe(status);
  expect(fetch).toHaveBeenCalledOnce();
});
it('bounds retries and reports failures without exposing signed URLs', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fetch = vi.fn().mockRejectedValue(new TypeError('failed https://secret.example?token=secret'));
  vi.stubGlobal('fetch', fetch);
  await expect(fetchProviderResponse(url + '?token=secret', {})).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
});
it('does not retry when the caller cancels an in-flight request', async () => {
  const controller = new AbortController();
  const fetch = vi.fn().mockImplementation(async () => { controller.abort(); throw controller.signal.reason; });
  vi.stubGlobal('fetch', fetch);
  await expect(fetchProviderResponse(url, {}, controller.signal)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
});
it('allows a five-second cold connection timeout and then retries once', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockImplementationOnce((_url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  })).mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  const work = fetchProviderResponse(url, {});
  await vi.advanceTimersByTimeAsync(4999);
  expect(fetch).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect((await work).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(2);
});

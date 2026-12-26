import { getProxyUrl, proxyResourceUrl } from './config';

/** Responses here are small JSON/HTML documents. Keep timeout and cancellation
 * active through body consumption, and release every timer and listener. */
export async function fetchWithTimeout(
  url: string, init: RequestInit, signal?: AbortSignal, timeoutMs = 3500
): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const body = await response.arrayBuffer();
    return new Response(response.status === 204 || response.status === 304 ? null : body, {
      status: response.status, statusText: response.statusText, headers: response.headers,
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/** Provider discovery also needs CORS routing in browsers, before a stream exists. */
export async function fetchProviderResponse(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  const headers = new Headers(init.headers);
  const endpoint = getProxyUrl()
    ? proxyResourceUrl(url, headers.get('Referer') || new URL(url).origin + '/') : url;
  if (getProxyUrl()) {
    headers.delete('Referer');
    headers.delete('Origin');
    headers.delete('User-Agent');
  }
  // Discovery is read-only. Give a cold connection one more chance, without
  // retrying cancellations, access denials or missing titles.
  const retryable = new Set([408, 500, 502, 503, 504]);
  const attempts = !init.method || init.method === 'GET' || init.method === 'HEAD' ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal?.throwIfAborted();
    try {
      const response = await fetchWithTimeout(endpoint, { ...init, headers }, signal, 5000);
      signal?.throwIfAborted();
      if (retryable.has(response.status) && attempt + 1 < attempts) {
        await response.body?.cancel();
        continue;
      }
      if (!response.ok) console.warn('Provider discovery failed:', new URL(url).hostname, 'HTTP', response.status);
      return response;
    } catch (error) {
      if (signal?.aborted) throw error;
      if (attempt + 1 === attempts) {
        // Never log signed URLs, tokens or custom proxy credentials.
        console.warn('Provider discovery connection failed:', new URL(url).hostname,
          error instanceof Error ? error.name : 'UnknownError');
        throw error;
      }
    }
  }
  throw new Error('Provider discovery failed');
}

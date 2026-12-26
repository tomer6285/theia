import { setTimeout as delay } from 'node:timers/promises';

export class DownloadHttpError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null) {
    super(`Download failed (${status})`);
  }
}

export function downloadRetryDelay(error: unknown, attempt: number, now = Date.now()): number | undefined {
  if (error instanceof DownloadHttpError) {
    if (![408, 429, 500, 502, 503, 504].includes(error.status)) return;
    if (error.retryAfter) {
      const milliseconds = /^\d+$/.test(error.retryAfter) ? Number(error.retryAfter) * 1000 : Date.parse(error.retryAfter) - now;
      // Honor long server cooldowns by returning the error, not retrying early.
      if (Number.isFinite(milliseconds)) return milliseconds > 30_000 ? undefined : Math.max(0, milliseconds);
    }
    return 500 * 2 ** attempt;
  }
  const value = error as { code?: string; cause?: { code?: string }; message?: string } | null;
  const code = value?.code ?? value?.cause?.code;
  if (code && ['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) return 500 * 2 ** attempt;
  if (error instanceof TypeError && ['fetch failed', 'terminated'].includes(error.message)) return 500 * 2 ** attempt;
}

/** At most three complete attempts; backoff is cancelled by pause/offline/failure. */
export async function retryDownload<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return await work(); }
    catch (error) {
      signal.throwIfAborted();
      const wait = downloadRetryDelay(error, attempt);
      if (attempt >= 2 || wait === undefined) throw error;
      await delay(wait, undefined, { signal });
    }
  }
}

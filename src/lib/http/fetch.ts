/**
 * Small fetch helpers shared by every upstream client: per-request timeouts,
 * retry with backoff on 429/503 (honouring Retry-After), and a minimum-interval
 * rate limiter. Kept dependency-free on purpose.
 */

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body: string,
  ) {
    super(`HTTP ${status} for ${redactUrl(url)}`);
    this.name = 'HttpError';
  }
}

/** Strip query strings (which may contain API keys) before logging a URL. */
export function redactUrl(url: string): string {
  const i = url.indexOf('?');
  return i === -1 ? url : `${url.slice(0, i)}?…`;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Serialises calls so that at least `minIntervalMs` passes between the start
 * of consecutive requests. One instance per upstream host, shared process-wide.
 */
export class RateLimiter {
  private next = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly minIntervalMs: number) {}

  schedule<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      const wait = this.next - Date.now();
      if (wait > 0) await sleep(wait);
      this.next = Date.now() + this.minIntervalMs;
    });
    // Keep the chain alive even if a task fails.
    this.chain = run.catch(() => undefined);
    return run.then(task);
  }
}

export interface FetchJsonOptions extends RequestInit {
  timeoutMs?: number;
  /** Retries for 429/502/503/504 responses and network errors. */
  retries?: number;
  limiter?: RateLimiter;
  fetchImpl?: FetchLike;
}

const RETRYABLE = new Set([429, 502, 503, 504]);

function retryAfterMs(res: Response, attempt: number): number {
  const header = res.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 60_000);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, Math.min(date - Date.now(), 60_000));
  }
  return Math.min(500 * 2 ** attempt, 8_000);
}

/** fetch + JSON parse with timeout, retry and optional rate limiting. */
export async function fetchJson<T>(url: string, options: FetchJsonOptions = {}): Promise<T> {
  const { timeoutMs = 10_000, retries = 3, limiter, fetchImpl = fetch, ...init } = options;

  for (let attempt = 0; ; attempt++) {
    const doFetch = () => fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    let res: Response;
    try {
      res = await (limiter ? limiter.schedule(doFetch) : doFetch());
    } catch (err) {
      if (attempt < retries) {
        await sleep(Math.min(500 * 2 ** attempt, 8_000));
        continue;
      }
      throw err;
    }

    if (res.ok) {
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }
    if (RETRYABLE.has(res.status) && attempt < retries) {
      await sleep(retryAfterMs(res, attempt));
      continue;
    }
    throw new HttpError(res.status, url, await res.text().catch(() => ''));
  }
}

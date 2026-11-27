/**
 * Shared HTTP client for all sources (SPEC 5.2):
 * explicit User-Agent, 20s timeout, up to 2 retries with exponential backoff,
 * at least 1s between requests to the same host, 5 MB response cap.
 */

/** Generic UA — must not contain anything identifying the owner. */
export const USER_AGENT = 'txt-hub/0.1 (personal news aggregator)';

export interface HttpOptions {
  timeoutMs?: number;
  retries?: number;
  /** Base delay for exponential backoff (attempt n waits base * 2^(n-1)). */
  backoffMs?: number;
  /** Minimum gap between two requests to the same host. */
  minHostIntervalMs?: number;
  maxBytes?: number;
  headers?: Record<string, string>;
}

export class HttpError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export interface HttpClient {
  getText(url: string, opts?: HttpOptions): Promise<string>;
}

type FetchFn = typeof fetch;

const DEFAULTS = {
  timeoutMs: 20_000,
  retries: 2,
  backoffMs: 1_000,
  minHostIntervalMs: 1_000,
  maxBytes: 5 * 1024 * 1024,
} as const;

export interface CreateHttpClientDeps {
  fetch?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export function createHttpClient(deps: CreateHttpClientDeps = {}): HttpClient {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;

  /** Per-host queue: chains requests so the same host is never hit concurrently. */
  const hostQueue = new Map<string, Promise<unknown>>();
  const hostLastAt = new Map<string, number>();

  async function throttled<T>(host: string, gapMs: number, fn: () => Promise<T>): Promise<T> {
    const prev = hostQueue.get(host) ?? Promise.resolve();
    const run = prev
      .catch(() => undefined)
      .then(async () => {
        const last = hostLastAt.get(host);
        if (last !== undefined) {
          const wait = last + gapMs - now();
          if (wait > 0) await sleep(wait);
        }
        try {
          return await fn();
        } finally {
          hostLastAt.set(host, now());
        }
      });
    hostQueue.set(host, run);
    return run;
  }

  async function once(url: string, o: Required<Omit<HttpOptions, 'headers'>> & { headers: Record<string, string> }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), o.timeoutMs);
    try {
      const res = await doFetch(url, {
        headers: { 'User-Agent': USER_AGENT, ...o.headers },
        signal: controller.signal,
        redirect: 'follow',
      });
      if (!res.ok) throw new HttpError(`HTTP ${res.status} for ${url}`, res.status);
      return await readCapped(res, o.maxBytes, url);
    } catch (err) {
      if (controller.signal.aborted) throw new HttpError(`Timeout after ${o.timeoutMs}ms for ${url}`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async getText(url, opts = {}) {
      const o = { ...DEFAULTS, ...opts, headers: opts.headers ?? {} };
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') throw new HttpError(`Only https URLs are allowed: ${url}`);

      let lastErr: unknown;
      for (let attempt = 0; attempt <= o.retries; attempt++) {
        if (attempt > 0) await sleep(o.backoffMs * 2 ** (attempt - 1));
        try {
          return await throttled(parsed.host, o.minHostIntervalMs, () => once(url, o));
        } catch (err) {
          lastErr = err;
          // 4xx (except 429) will not get better by retrying.
          if (err instanceof HttpError && err.status && err.status >= 400 && err.status < 500 && err.status !== 429) break;
        }
      }
      throw lastErr;
    },
  };
}

async function readCapped(res: Response, maxBytes: number, url: string): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) throw new HttpError(`Response too large (${declared} bytes) for ${url}`);
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError(`Response exceeded ${maxBytes} bytes for ${url}`);
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

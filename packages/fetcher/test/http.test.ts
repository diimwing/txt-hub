import { describe, expect, it } from 'vitest';
import { createHttpClient, USER_AGENT } from '../src/http.ts';

function setup(responses: Array<Response | Error | 'hang'>) {
  const calls: Array<{ url: string; init: RequestInit | undefined; at: number }> = [];
  let clock = 0;
  const sleeps: number[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init, at: clock });
    const r = responses.shift();
    if (!r) throw new Error('no more responses');
    if (r === 'hang') {
      return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    }
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof globalThis.fetch;
  const http = createHttpClient({
    fetch,
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  return { http, calls, sleeps };
}

describe('createHttpClient', () => {
  it('sends the User-Agent and returns the body', async () => {
    const { http, calls } = setup([new Response('hello')]);
    expect(await http.getText('https://example.com/a')).toBe('hello');
    expect((calls[0]?.init?.headers as Record<string, string>)['User-Agent']).toBe(USER_AGENT);
  });

  it('retries up to 2 times with exponential backoff on 5xx / network errors', async () => {
    const { http, calls, sleeps } = setup([new Response('', { status: 503 }), new Error('ECONNRESET'), new Response('ok')]);
    expect(await http.getText('https://example.com/a', { minHostIntervalMs: 0 })).toBe('ok');
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it('gives up after 3 attempts', async () => {
    const { http, calls } = setup([new Error('x'), new Error('y'), new Error('z')]);
    await expect(http.getText('https://example.com/a', { minHostIntervalMs: 0 })).rejects.toThrow('z');
    expect(calls).toHaveLength(3);
  });

  it('does not retry 404', async () => {
    const { http, calls } = setup([new Response('', { status: 404 })]);
    await expect(http.getText('https://example.com/a')).rejects.toThrow(/404/);
    expect(calls).toHaveLength(1);
  });

  it('times out', async () => {
    const { http } = setup(['hang']);
    await expect(http.getText('https://example.com/a', { timeoutMs: 10, retries: 0 })).rejects.toThrow(/Timeout/);
  });

  it('keeps at least 1s between requests to the same host, but not across hosts', async () => {
    const { http, calls } = setup([new Response('1'), new Response('2'), new Response('3')]);
    await Promise.all([
      http.getText('https://a.example/1'),
      http.getText('https://a.example/2'),
      http.getText('https://b.example/1'),
    ]);
    const a = calls.filter((c) => c.url.startsWith('https://a.example'));
    expect((a[1]?.at ?? 0) - (a[0]?.at ?? 0)).toBeGreaterThanOrEqual(1000);
  });

  it('rejects non-https URLs', async () => {
    const { http, calls } = setup([]);
    await expect(http.getText('http://example.com/')).rejects.toThrow(/https/);
    expect(calls).toHaveLength(0);
  });

  it('aborts responses over the size cap', async () => {
    const { http } = setup([new Response('x'.repeat(2000))]);
    await expect(http.getText('https://example.com/a', { maxBytes: 1000, retries: 0 })).rejects.toThrow(/exceeded|too large/);
  });
});

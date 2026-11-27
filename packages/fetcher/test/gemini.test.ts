import { describe, expect, it } from 'vitest';
import { createProviderFromEnv } from '../src/ai/env.ts';
import { GEMINI_ENDPOINT, createGeminiProvider, parseRetryDelay, type GeminiOptions } from '../src/ai/gemini.ts';
import { AIConfigError, AIQuotaError, AIResponseError } from '../src/ai/provider.ts';

const KEY = 'test-key-not-real';
const MODEL = 'test-model';

type Reply = Response | Error | (() => Response | Error);
const ok = (text: string, extra: Record<string, unknown> = {}) =>
  Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }], ...extra });
const fail = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers });

function setup(replies: Reply[], opts: Partial<GeminiOptions> = {}) {
  const calls: { url: string; init: RequestInit; body: any }[] = [];
  const sleeps: number[] = [];
  let clock = 0;
  const provider = createGeminiProvider({
    apiKey: KEY,
    model: MODEL,
    requestsPerMinute: 60,
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init, body: JSON.parse(String(init.body)) });
      const r = replies.shift();
      const v = typeof r === 'function' ? r() : r;
      if (!v) throw new Error('no more replies');
      if (v instanceof Error) throw v;
      return v;
    }) as typeof fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    ...opts,
  });
  return { provider, calls, sleeps };
}

const req = { system: 'sys', user: 'hello', schema: { type: 'object' } };

describe('createGeminiProvider', () => {
  it('posts to generateContent with the key in a header, JSON mode and the schema', async () => {
    const { provider, calls } = setup([ok('{"a":1}')]);
    await expect(provider.generateJSON(req)).resolves.toEqual({ a: 1 });
    expect(calls).toHaveLength(1);
    const [c] = calls;
    expect(c!.url).toBe(`${GEMINI_ENDPOINT}/test-model:generateContent`);
    expect(c!.url).not.toContain(KEY);
    expect((c!.init.headers as Record<string, string>)['x-goog-api-key']).toBe(KEY);
    expect(c!.body).toEqual({
      systemInstruction: { parts: [{ text: 'sys' }] },
      contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { type: 'object' }, temperature: 0.2 },
    });
  });

  it('ignores thought parts and a ```json fence', async () => {
    const res = Response.json({
      candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: '```json\n{"b":2}\n```' }] } }],
    });
    await expect(setup([res]).provider.generateJSON(req)).resolves.toEqual({ b: 2 });
  });

  it('retries once with the error message when JSON or validation fails, then gives up', async () => {
    const { provider, calls } = setup([ok('{not json'), ok('{"a":1}')]);
    await expect(provider.generateJSON(req)).resolves.toEqual({ a: 1 });
    expect(calls[1]!.body.contents[0].parts[0].text).toMatch(/^hello\n\n上一次的回應無法使用：.+\n請只回傳/);

    const validate = (v: unknown) => {
      if (!(v as { ok?: boolean }).ok) throw new Error('missing ok');
      return v;
    };
    const bad = setup([ok('{}'), ok('{}'), ok('{"ok":true}')]);
    await expect(bad.provider.generateJSON({ ...req, validate })).rejects.toThrow(/unusable after retry: missing ok/);
    expect(bad.calls).toHaveLength(2);
  });

  it('honors RetryInfo on 429 and keeps going', async () => {
    const quota = fail(429, {
      error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '7s' }] },
    });
    const { provider, sleeps } = setup([quota, ok('{"a":1}')]);
    await expect(provider.generateJSON(req)).resolves.toEqual({ a: 1 });
    expect(sleeps).toContain(7000);
  });

  it('gives up with AIQuotaError when the suggested delay is too long (daily quota)', async () => {
    const quota = fail(429, { error: { details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '3600s' }] } });
    const { provider, calls } = setup([quota]);
    await expect(provider.generateJSON(req)).rejects.toBeInstanceOf(AIQuotaError);
    expect(calls).toHaveLength(1);
  });

  it('retries 5xx and network errors with backoff, then fails with AIResponseError', async () => {
    const { provider, calls } = setup([fail(503), new TypeError('fetch failed'), ok('{"a":1}')]);
    await expect(provider.generateJSON(req)).resolves.toEqual({ a: 1 });
    expect(calls).toHaveLength(3);
    const g = setup([fail(500), fail(500), fail(500)]);
    await expect(g.provider.generateJSON(req)).rejects.toBeInstanceOf(AIResponseError);
    expect(g.calls).toHaveLength(3);
  });

  it('treats a bad key or unknown model as a configuration error, without leaking values', async () => {
    for (const status of [401, 403, 404]) {
      const err = await setup([fail(status)]).provider.generateJSON(req).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AIConfigError);
      expect(String((err as Error).message)).not.toContain(KEY);
      expect(String((err as Error).message)).not.toContain(MODEL);
    }
  });

  it('fails the item on a blocked prompt or an empty answer', async () => {
    await expect(setup([Response.json({ promptFeedback: { blockReason: 'SAFETY' } })]).provider.generateJSON(req)).rejects.toThrow(
      /blocked the prompt \(SAFETY\)/,
    );
    await expect(
      setup([Response.json({ candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }] })]).provider.generateJSON(req),
    ).rejects.toThrow(/no text \(finishReason MAX_TOKENS\)/);
  });

  it('spaces requests by 60s / requestsPerMinute', async () => {
    const { provider, sleeps } = setup([ok('{}'), ok('{}'), ok('{}')], { requestsPerMinute: 10 });
    await provider.generateJSON(req);
    await provider.generateJSON(req);
    await provider.generateJSON(req);
    expect(sleeps).toEqual([6000, 6000]);
  });

  it('requires a key and a model', () => {
    expect(() => createGeminiProvider({ apiKey: '', model: MODEL })).toThrow(/GEMINI_API_KEY is not set/);
    expect(() => createGeminiProvider({ apiKey: KEY, model: '' })).toThrow(/AI_MODEL is not set/);
  });
});

describe('parseRetryDelay', () => {
  it('reads "37s", "1.5s" and Retry-After seconds', () => {
    expect(parseRetryDelay('37s')).toBe(37000);
    expect(parseRetryDelay('1.5s')).toBe(1500);
    expect(parseRetryDelay('12')).toBe(12000);
    expect(parseRetryDelay(undefined)).toBeUndefined();
    expect(parseRetryDelay('soon')).toBeUndefined();
  });
});

describe('createProviderFromEnv', () => {
  const env = { AI_PROVIDER: 'gemini', AI_MODEL: 'some-model', GEMINI_API_KEY: 'secret-value' };

  it('builds the Gemini provider and returns the model name for Item.ai.model', () => {
    const { provider, model } = createProviderFromEnv(env);
    expect(provider.name).toBe('gemini');
    expect(model).toBe('some-model');
  });

  it('names the missing variable but never prints a value', () => {
    const cases: [Record<string, string | undefined>, RegExp][] = [
      [{ ...env, AI_MODEL: undefined }, /^AI_MODEL is not set$/],
      [{ ...env, AI_MODEL: '  ' }, /^AI_MODEL is not set$/],
      [{ ...env, AI_PROVIDER: undefined }, /^AI_PROVIDER is not set$/],
      [{ ...env, GEMINI_API_KEY: undefined }, /^GEMINI_API_KEY is not set$/],
      [{ ...env, AI_PROVIDER: 'openai-secret' }, /^AI_PROVIDER must be "gemini" or "claude"$/],
      [{ ...env, AI_PROVIDER: 'claude' }, /not implemented yet/],
    ];
    for (const [e, re] of cases) {
      const err = (() => {
        try {
          createProviderFromEnv(e);
        } catch (x) {
          return x as Error;
        }
      })();
      expect(err).toBeInstanceOf(AIConfigError);
      expect(err?.message).toMatch(re);
      for (const value of ['some-model', 'secret-value', 'openai-secret']) expect(err?.message).not.toContain(value);
    }
  });
});

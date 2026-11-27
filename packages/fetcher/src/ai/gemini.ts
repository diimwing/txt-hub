/**
 * Gemini provider over the REST API (`models/{model}:generateContent`), no SDK.
 *
 * - The API key goes in the `x-goog-api-key` header, never in the URL, so it cannot end up in
 *   an error message. Error messages also leave out the URL (it contains the model name).
 * - Structured output: `responseMimeType: application/json` + `responseJsonSchema`.
 * - Rate limiting (SPEC 8.1): requests are spaced by 60s / requestsPerMinute. On 429 the
 *   server's `RetryInfo.retryDelay` (or `Retry-After`) is honored; if it asks for longer than
 *   `maxRetryDelayMs` (typically the daily quota), give up with AIQuotaError.
 */
import { AIConfigError, AIQuotaError, AIResponseError, type GenerateJSONOptions, type LLMProvider } from './provider.ts';

export const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GeminiOptions {
  apiKey: string;
  model: string;
  requestsPerMinute?: number;
  timeoutMs?: number;
  /** Retries for 5xx / network / timeout. */
  retries?: number;
  /** Retries for 429 with a short suggested delay. */
  rateLimitRetries?: number;
  backoffMs?: number;
  maxRetryDelayMs?: number;
  temperature?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

interface GeminiErrorBody {
  error?: { code?: number; status?: string; message?: string; details?: { '@type'?: string; retryDelay?: string }[] };
}

class HttpStatusError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly apiStatus?: string;
  constructor(status: number, apiStatus?: string, retryAfterMs?: number) {
    super(`Gemini API returned HTTP ${status}${apiStatus ? ` (${apiStatus})` : ''}`);
    this.status = status;
    this.apiStatus = apiStatus;
    this.retryAfterMs = retryAfterMs;
  }
}

/** "37s" / "1.5s" → ms. */
export function parseRetryDelay(v: string | undefined | null): number | undefined {
  if (!v) return undefined;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(v.trim());
  if (m) return Math.ceil(Number(m[1]) * 1000);
  const secs = Number(v); // Retry-After header: seconds
  return Number.isFinite(secs) && secs >= 0 ? secs * 1000 : undefined;
}

export function createGeminiProvider(o: GeminiOptions): LLMProvider {
  if (!o.apiKey) throw new AIConfigError('GEMINI_API_KEY is not set');
  if (!o.model) throw new AIConfigError('AI_MODEL is not set');

  const doFetch = o.fetch ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const gapMs = 60_000 / Math.max(1, o.requestsPerMinute ?? 10);
  const timeoutMs = o.timeoutMs ?? 90_000;
  const retries = o.retries ?? 2;
  const rateLimitRetries = o.rateLimitRetries ?? 3;
  const backoffMs = o.backoffMs ?? 2_000;
  const maxRetryDelayMs = o.maxRetryDelayMs ?? 120_000;
  const url = `${GEMINI_ENDPOINT}/${encodeURIComponent(o.model)}:generateContent`;

  let lastRequestAt: number | undefined;
  async function paced(): Promise<void> {
    if (lastRequestAt !== undefined) {
      const wait = lastRequestAt + gapMs - now();
      if (wait > 0) await sleep(wait);
    }
    lastRequestAt = now();
  }

  async function once(body: unknown): Promise<GeminiResponse> {
    await paced();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': o.apiKey },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        let err: GeminiErrorBody = {};
        try {
          err = (await res.json()) as GeminiErrorBody;
        } catch {
          // non-JSON error body
        }
        const retryInfo = err.error?.details?.find((d) => d['@type']?.endsWith('RetryInfo'))?.retryDelay;
        throw new HttpStatusError(
          res.status,
          err.error?.status,
          parseRetryDelay(retryInfo) ?? parseRetryDelay(res.headers.get('retry-after')),
        );
      }
      return (await res.json()) as GeminiResponse;
    } catch (e) {
      if (controller.signal.aborted) throw new AIResponseError(`Gemini request timed out after ${timeoutMs}ms`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /** One logical request with retries for 429 / 5xx / network errors. */
  async function request(body: unknown): Promise<GeminiResponse> {
    let serverRetries = 0;
    let limitRetries = 0;
    for (;;) {
      try {
        return await once(body);
      } catch (e) {
        if (e instanceof HttpStatusError) {
          if (e.status === 401 || e.status === 403) throw new AIConfigError(`Gemini rejected GEMINI_API_KEY (HTTP ${e.status})`);
          if (e.status === 404) throw new AIConfigError('Gemini does not know the model set in AI_MODEL (HTTP 404)');
          if (e.status === 400 && e.apiStatus === 'FAILED_PRECONDITION') {
            throw new AIConfigError('Gemini API is not available for this key or region (FAILED_PRECONDITION)');
          }
          if (e.status === 429) {
            const delay = e.retryAfterMs ?? backoffMs * 2 ** limitRetries;
            if (delay > maxRetryDelayMs || limitRetries >= rateLimitRetries) {
              throw new AIQuotaError(`Gemini quota exhausted (HTTP 429, retry suggested in ${Math.round(delay / 1000)}s)`);
            }
            limitRetries++;
            await sleep(delay);
            continue;
          }
          if (e.status < 500) throw new AIResponseError(e.message);
        } else if (e instanceof AIResponseError || e instanceof TypeError) {
          // timeout / network error: retry like a 5xx
        } else {
          throw e;
        }
        if (serverRetries >= retries) throw e instanceof HttpStatusError ? new AIResponseError(e.message) : e;
        await sleep(backoffMs * 2 ** serverRetries);
        serverRetries++;
      }
    }
  }

  function textOf(res: GeminiResponse): string {
    if (res.promptFeedback?.blockReason) throw new AIResponseError(`Gemini blocked the prompt (${res.promptFeedback.blockReason})`);
    const cand = res.candidates?.[0];
    const text = (cand?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('');
    if (!text.trim()) throw new AIResponseError(`Gemini returned no text (finishReason ${cand?.finishReason ?? 'none'})`);
    // finishReason MAX_TOKENS etc.: the JSON is most likely cut off; the parse step reports it.
    return text;
  }

  return {
    name: 'gemini',
    async generateJSON<T>({ system, user, schema, validate }: GenerateJSONOptions<T>): Promise<T> {
      let prompt = user;
      for (let attempt = 0; ; attempt++) {
        const res = await request({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
            temperature: o.temperature ?? 0.2,
          },
        });
        const text = textOf(res);
        try {
          const value: unknown = JSON.parse(stripFence(text));
          return validate ? validate(value) : (value as T);
        } catch (e) {
          const reason = e instanceof Error ? e.message : String(e);
          // SPEC 8.4: retry once with the error message.
          if (attempt >= 1) throw new AIResponseError(`Gemini response unusable after retry: ${reason}`);
          prompt = `${user}\n\n上一次的回應無法使用：${reason}\n請只回傳一個符合 schema 的 JSON 物件。`;
        }
      }
    },
  };
}

/** Some models wrap JSON in a ```json fence even in JSON mode. */
function stripFence(text: string): string {
  const m = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(text);
  return m ? m[1]! : text;
}

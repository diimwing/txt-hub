/**
 * LLM provider abstraction (SPEC 8.1). Phase 1 implements Gemini only (`gemini.ts`).
 *
 * Never put environment variable values (API key, model name, …) into log lines or error
 * messages: the repo and its Actions logs are public.
 */

/** The subset of JSON Schema the prompts use (Gemini `responseJsonSchema` accepts it). */
export type JSONSchema = {
  type?: string | string[];
  enum?: readonly (string | null)[];
  items?: JSONSchema;
  properties?: Record<string, JSONSchema>;
  required?: readonly string[];
  description?: string;
  minItems?: number;
  maxItems?: number;
  additionalProperties?: boolean;
};

export interface GenerateJSONOptions<T> {
  system: string;
  user: string;
  schema: JSONSchema;
  /**
   * Checks the parsed value and returns it typed; throws when it does not fit. A parse or
   * validation failure is retried once with the error message appended (SPEC 8.4).
   */
  validate?: (value: unknown) => T;
}

export interface LLMProvider {
  name: string;
  /** Returns JSON that fits `schema`. Handles retries and JSON parse failures itself. */
  generateJSON<T>(opts: GenerateJSONOptions<T>): Promise<T>;
}

/** The answer for this item was unusable (bad JSON, blocked, server error after retries). */
export class AIResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIResponseError';
  }
}

/**
 * Rate limit / quota that retrying soon will not fix (e.g. the daily free-tier quota).
 * The caller stops sending requests for this run; items stay `ai: null` without counting a failure.
 */
export class AIQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIQuotaError';
  }
}

/**
 * Configuration problem (missing variable, invalid key, unknown model). Nothing will work this
 * run; the pipeline fails and reports it to Discord #系統. Messages name the variable only.
 */
export class AIConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIConfigError';
  }
}

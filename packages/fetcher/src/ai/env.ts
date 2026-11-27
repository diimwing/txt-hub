/**
 * Builds the LLM provider from environment variables (SPEC 8.1):
 * `AI_PROVIDER` (gemini | claude), `AI_MODEL`, `GEMINI_API_KEY`.
 *
 * The model name only ever comes from AI_MODEL — no default in code or config/.
 * Errors name the missing / invalid variable, never any value.
 */
import { createGeminiProvider, type GeminiOptions } from './gemini.ts';
import { AIConfigError, type LLMProvider } from './provider.ts';

export interface AISetup {
  provider: LLMProvider;
  /** Stored in `Item.ai.model`. */
  model: string;
}

type Env = Record<string, string | undefined>;

export function createProviderFromEnv(
  env: Env = process.env,
  opts: Omit<GeminiOptions, 'apiKey' | 'model'> = {},
): AISetup {
  const providerName = env.AI_PROVIDER?.trim();
  const model = env.AI_MODEL?.trim();
  if (!providerName) throw new AIConfigError('AI_PROVIDER is not set');
  if (!model) throw new AIConfigError('AI_MODEL is not set');

  switch (providerName) {
    case 'gemini': {
      const apiKey = env.GEMINI_API_KEY?.trim();
      if (!apiKey) throw new AIConfigError('GEMINI_API_KEY is not set');
      return { provider: createGeminiProvider({ ...opts, apiKey, model }), model };
    }
    case 'claude':
      throw new AIConfigError('AI_PROVIDER "claude" is not implemented yet (Phase 1 supports gemini)');
    default:
      throw new AIConfigError('AI_PROVIDER must be "gemini" or "claude"');
  }
}

/**
 * Fetcher-internal interfaces (SPEC 5.2).
 * Data types (RawItem, SourceConfig, ...) live in @txt-hub/shared — import them, never redefine.
 */
import type { RawItem, SourceConfig, SourceId } from '@txt-hub/shared';

export interface Logger {
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export interface FetchContext {
  since: Date; // last successful fetch (state.json); 7 days ago on first run
  config: SourceConfig; // from config/sources.json
  log: Logger;
}

export interface SourceFetcher {
  id: SourceId;
  /** Returns raw data, no AI. Throws on failure; the pipeline logs it and skips this source. */
  fetch(ctx: FetchContext): Promise<RawItem[]>;
}

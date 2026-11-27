import { describe, expect, it } from 'vitest';
import { SOURCE_IDS, type SourceId } from '@txt-hub/shared';
import { loadConfig } from '../src/config.ts';

const GLOBAL_KEYS = ['notify', 'ai', 'news', 'images'];

describe('config/', () => {
  it('sources.json only has known source ids or global sections', async () => {
    const { sources } = await loadConfig();
    for (const key of Object.keys(sources)) {
      expect([...SOURCE_IDS, ...GLOBAL_KEYS]).toContain(key);
    }
  });

  it('every source entry has enabled and phase', async () => {
    const { sources } = await loadConfig();
    for (const id of SOURCE_IDS) {
      const cfg = sources[id as SourceId];
      if (!cfg) continue;
      expect(typeof cfg.enabled, id).toBe('boolean');
      expect(typeof cfg.phase, id).toBe('number');
    }
  });

  it('only phase-1 sources are enabled', async () => {
    const { sources } = await loadConfig();
    for (const id of SOURCE_IDS) {
      const cfg = sources[id as SourceId];
      if (cfg?.enabled) expect(cfg.phase, id).toBe(1);
    }
  });

  it('news.excludeOutlets is a list of non-empty strings', async () => {
    const { sources } = await loadConfig();
    expect(Array.isArray(sources.news.excludeOutlets)).toBe(true);
    for (const e of sources.news.excludeOutlets) expect(typeof e === 'string' && e.trim() !== '').toBe(true);
  });

  it('ai.requestsPerMinute is a positive number', async () => {
    const { sources } = await loadConfig();
    expect(sources.ai.requestsPerMinute).toBeGreaterThan(0);
  });

  it('config does not contain an AI model name (must come from AI_MODEL env)', async () => {
    const { sources } = await loadConfig();
    expect(sources.ai).not.toHaveProperty('model');
  });

  it('keywords.json and watch.json have the expected shape', async () => {
    const { keywords, watch } = await loadConfig();
    expect(keywords.include.length).toBeGreaterThan(0);
    expect(Array.isArray(keywords.exclude)).toBe(true);
    expect(Array.isArray(watch)).toBe(true);
  });
});

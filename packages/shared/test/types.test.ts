import { describe, expect, it } from 'vitest';
import { CATEGORIES, EVENT_TYPES, LANGS, MEMBERS, PRIORITIES, SOURCE_IDS, TOPIC_KINDS, WATCH_KINDS } from '../src/index.ts';

describe('shared enumerations', () => {
  it.each([
    ['SOURCE_IDS', SOURCE_IDS],
    ['CATEGORIES', CATEGORIES],
    ['LANGS', LANGS],
    ['PRIORITIES', PRIORITIES],
    ['MEMBERS', MEMBERS],
    ['EVENT_TYPES', EVENT_TYPES],
    ['TOPIC_KINDS', TOPIC_KINDS],
    ['WATCH_KINDS', WATCH_KINDS],
  ] as const)('%s has no duplicates', (_name, values) => {
    expect(new Set(values).size).toBe(values.length);
  });

  it('matches SPEC 6 counts', () => {
    expect(SOURCE_IDS).toHaveLength(13);
    expect(CATEGORIES).toHaveLength(9);
    expect(MEMBERS).toHaveLength(5);
    expect(EVENT_TYPES).toHaveLength(8);
  });
});

/**
 * Enrich stage (SPEC 7 step 6, chapter 8): one AI call per item with `ai === null`.
 *
 * - At most `maxItems` per run; the rest wait for the next run. Official sources go first,
 *   then newest first, so a flood of news cannot push out an official announcement.
 * - Items are processed one by one, and a topic created by one item is offered to the next
 *   ones in the same run.
 * - The AI answer is checked and cleaned here, not trusted: unknown enum values, events
 *   without a valid offset, topics that do not exist… are dropped or downgraded.
 * - Failures (SPEC 8.4): bad JSON is retried once inside the provider. A failed item keeps
 *   `ai: null` and its count goes up in `failures` (state.json `aiFailures`); on the 3rd
 *   failure it gets the fallback AI and is not retried again.
 * - AIQuotaError stops the run's AI work without counting failures; AIConfigError is
 *   rethrown so the pipeline fails and reports it.
 *
 * Writing events.json / topics.json is the store and topics stages (Phase 1 step 6); this
 * stage only returns what they need.
 */
import { createHash } from 'node:crypto';
import {
  CATEGORIES,
  EVENT_TYPES,
  MEMBERS,
  PRIORITIES,
  TOPIC_KINDS,
  type Item,
  type ItemAI,
  type Member,
  type SourceId,
  type TimedEvent,
  type TopicKind,
} from '@txt-hub/shared';
import type { AISetup } from '../ai/env.ts';
import { ANSWER_SCHEMA, SYSTEM_PROMPT, buildUserPrompt, type AIAnswer } from '../ai/prompts.ts';
import { AIConfigError, AIQuotaError } from '../ai/provider.ts';
import type { Logger } from '../sources/types.ts';

export const MAX_FAILURES = 3;
export const FALLBACK_MODEL = 'fallback';
const MAX_TAGS = 10;
const MAX_SUMMARY_POINTS = 5;

export interface TopicRef {
  id: string;
  titleZh: string;
}

/** A topic the AI wants to create; the topics stage adds it to topics.json. */
export interface NewTopicProposal extends TopicRef {
  kind: TopicKind;
  itemId: string;
}

export interface EnrichOptions {
  ai: AISetup;
  /** Topics with status `active` (SPEC 8.2 input). */
  activeTopics: TopicRef[];
  /** state.json `aiFailures`; not mutated. */
  failures?: Record<string, number>;
  maxItems: number;
  summaryMinChars: number;
  now?: Date;
  log: Logger;
}

export interface EnrichStats {
  processed: number;
  failed: number;
  fallback: number;
  /** Still `ai: null` because of the per-run limit or a quota stop. */
  deferred: number;
  stoppedByQuota: boolean;
}

export interface EnrichResult {
  /** All input items, same order; enriched ones have `ai` filled in. */
  items: Item[];
  events: TimedEvent[];
  newTopics: NewTopicProposal[];
  /** The new `aiFailures` for state.json. */
  failures: Record<string, number>;
  stats: EnrichStats;
}

/** Official sources first (SPEC 5.1): they carry the time-critical announcements. */
const SOURCE_TIER: Record<SourceId, number> = {
  'jp-official': 0,
  'kr-official': 0,
  'x-official': 0,
  weverse: 0,
  'weverse-shop': 0,
  'youtube-txt': 0,
  manual: 0,
  'ig-farglory': 1,
  watch: 1,
  'youtube-hybe': 1,
  'news-tw': 2,
  'news-kr': 2,
  'news-jp': 2,
};

export function isYouTubeItem(item: Pick<Item, 'sourceId' | 'url'>): boolean {
  if (item.sourceId === 'youtube-txt' || item.sourceId === 'youtube-hybe') return true;
  if (item.sourceId !== 'manual' && item.sourceId !== 'watch') return false;
  return /^https:\/\/(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be)\//.test(item.url);
}

export function needsSummary(item: Pick<Item, 'sourceId' | 'url' | 'body'>, minChars: number): boolean {
  return !isYouTubeItem(item) && [...(item.body ?? '')].length > minChars;
}

export function fallbackAI(item: Pick<Item, 'title'>): ItemAI {
  return { category: 'announcement', priority: 'normal', titleZh: item.title, tags: [], model: FALLBACK_MODEL };
}

// ---------------------------------------------------------------------------
// Validation of the raw answer
// ---------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
const strOrNull = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : []);

/**
 * Throws when the core fields are missing or invalid (the provider then retries once).
 * Optional parts are coerced: wrong types become empty, so one bad event cannot fail the item.
 */
export function validateAnswer(v: unknown): AIAnswer {
  if (!isObj(v)) throw new Error('answer is not a JSON object');
  if (!oneOf(CATEGORIES, v.category)) throw new Error(`invalid category: ${String(v.category)}`);
  if (!oneOf(PRIORITIES, v.priority)) throw new Error(`invalid priority: ${String(v.priority)}`);
  const titleZh = strOrNull(v.titleZh);
  if (!titleZh) throw new Error('titleZh is empty');

  const events = (Array.isArray(v.events) ? v.events : []).filter(isObj).flatMap((e) => {
    if (!oneOf(EVENT_TYPES, e.type) || typeof e.startAt !== 'string') return [];
    return [{
      type: e.type,
      titleZh: strOrNull(e.titleZh) ?? '',
      startAt: e.startAt.trim(),
      endAt: strOrNull(e.endAt),
      location: strOrNull(e.location),
      url: strOrNull(e.url),
      confidence: e.confidence === 'high' ? ('high' as const) : ('low' as const),
    }];
  });

  const t = isObj(v.topic) ? v.topic : {};
  const match = oneOf(['existing', 'new', 'none'] as const, t.match) ? t.match : 'none';

  return {
    category: v.category,
    priority: v.priority,
    titleZh,
    bodyZh: strOrNull(v.bodyZh),
    summaryZh: strings(v.summaryZh),
    tags: strings(v.tags),
    members: strings(v.members).filter((m): m is Member => oneOf(MEMBERS, m)),
    events,
    topic: { match, id: strOrNull(t.id), titleZh: strOrNull(t.titleZh), kind: oneOf(TOPIC_KINDS, t.kind) ? t.kind : null },
  };
}

// ---------------------------------------------------------------------------
// Answer → ItemAI / events / topic
// ---------------------------------------------------------------------------

const OFFSET = /(?:Z|[+-]\d{2}:\d{2})$/;

/** ISO 8601 with an explicit offset (SPEC 6: times must carry a timezone). */
export function isIsoWithOffset(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) && OFFSET.test(s) && !Number.isNaN(Date.parse(s));
}

/**
 * Event id = hash of what the event is, not of the item, so the same ticket sale reported by
 * several items gets one id (the store dedupes). Times are compared as instants.
 */
export function eventId(e: Pick<TimedEvent, 'type' | 'startAt' | 'endAt' | 'location'>): string {
  const t = (s?: string) => (s ? new Date(s).toISOString() : '');
  const loc = (e.location ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  return createHash('sha1').update(`${e.type}|${t(e.startAt)}|${t(e.endAt)}|${loc}`).digest('hex').slice(0, 16);
}

/** Lower-case alphanumerics and hyphens, 3–60 chars; null when nothing usable is left. */
export function topicSlug(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return s.length >= 3 ? s : null;
}

const isHttps = (u: string | null): u is string => !!u && /^https:\/\/[^\s]+$/.test(u);

interface Converted {
  ai: ItemAI;
  events: TimedEvent[];
  topic: { kind: 'existing'; id: string } | { kind: 'new'; proposal: NewTopicProposal } | { kind: 'none'; reason?: string };
}

export function convertAnswer(
  answer: AIAnswer,
  item: Item,
  opts: { model: string; summaryMinChars: number; activeTopicIds: ReadonlySet<string> },
): Converted {
  const zh = item.lang === 'zh-TW';

  const events: TimedEvent[] = [];
  for (const e of answer.events) {
    if (!isIsoWithOffset(e.startAt)) continue;
    const endAt = e.endAt && isIsoWithOffset(e.endAt) && Date.parse(e.endAt) >= Date.parse(e.startAt) ? e.endAt : undefined;
    const ev: TimedEvent = {
      id: '',
      itemId: item.id,
      type: e.type,
      titleZh: e.titleZh || answer.titleZh,
      startAt: e.startAt,
      ...(endAt ? { endAt } : {}),
      ...(e.location ? { location: e.location } : {}),
      url: isHttps(e.url) ? e.url : item.url,
      confidence: e.confidence,
    };
    ev.id = eventId(ev);
    if (!events.some((x) => x.id === ev.id)) events.push(ev);
  }

  let topic: Converted['topic'] = { kind: 'none' };
  const t = answer.topic;
  if (t.match === 'existing') {
    topic = t.id && opts.activeTopicIds.has(t.id) ? { kind: 'existing', id: t.id } : { kind: 'none', reason: 'unknown existing topic id' };
  } else if (t.match === 'new') {
    const slug = topicSlug(t.id);
    if (slug && opts.activeTopicIds.has(slug)) topic = { kind: 'existing', id: slug };
    else if (slug && t.titleZh) topic = { kind: 'new', proposal: { id: slug, titleZh: t.titleZh, kind: t.kind ?? 'other', itemId: item.id } };
    else topic = { kind: 'none', reason: 'new topic without a usable id or title' };
  }

  const seenTags = new Set<string>();
  const tags = answer.tags.filter((tag) => {
    const k = tag.toLowerCase();
    if (k === 'txt' || k === 'tomorrow x together' || seenTags.has(k)) return false;
    seenTags.add(k);
    return true;
  });
  const members = [...new Set(answer.members)];
  const summary = needsSummary(item, opts.summaryMinChars) ? answer.summaryZh.slice(0, MAX_SUMMARY_POINTS) : [];
  const topicId = topic.kind === 'existing' ? topic.id : topic.kind === 'new' ? topic.proposal.id : undefined;

  const ai: ItemAI = {
    category: answer.category,
    priority: answer.priority,
    titleZh: zh ? item.title : answer.titleZh,
    ...(!zh && item.body && answer.bodyZh ? { bodyZh: answer.bodyZh } : {}),
    ...(summary.length ? { summaryZh: summary } : {}),
    tags: tags.slice(0, MAX_TAGS),
    // SPEC 6: omitted when it involves all members.
    ...(members.length > 0 && members.length < MEMBERS.length ? { members } : {}),
    ...(events.length ? { eventIds: events.map((e) => e.id) } : {}),
    ...(topicId ? { topicId } : {}),
    model: opts.model,
  };
  return { ai, events, topic };
}

// ---------------------------------------------------------------------------
// The stage
// ---------------------------------------------------------------------------

export async function enrichItems(items: Item[], o: EnrichOptions): Promise<EnrichResult> {
  const now = o.now ?? new Date();
  const failures: Record<string, number> = { ...(o.failures ?? {}) };
  const topics: TopicRef[] = [...o.activeTopics];
  const topicIds = new Set(topics.map((t) => t.id));
  const out = new Map<string, Item>();
  const events: TimedEvent[] = [];
  const newTopics: NewTopicProposal[] = [];
  const stats: EnrichStats = { processed: 0, failed: 0, fallback: 0, deferred: 0, stoppedByQuota: false };

  const pending = items
    .filter((i) => i.ai === null)
    .sort((a, b) => SOURCE_TIER[a.sourceId] - SOURCE_TIER[b.sourceId] || Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const batch = pending.slice(0, Math.max(0, o.maxItems));

  for (const item of batch) {
    if (stats.stoppedByQuota) break;
    try {
      const answer = await o.ai.provider.generateJSON<AIAnswer>({
        system: SYSTEM_PROMPT,
        user: buildUserPrompt({
          sourceId: item.sourceId,
          sourceLabel: item.sourceLabel,
          title: item.title,
          body: item.body,
          publishedAt: item.publishedAt,
          lang: item.lang,
          note: item.note,
          activeTopics: topics,
          now,
          needsSummary: needsSummary(item, o.summaryMinChars),
        }),
        schema: ANSWER_SCHEMA,
        validate: validateAnswer,
      });
      const c = convertAnswer(answer, item, { model: o.ai.model, summaryMinChars: o.summaryMinChars, activeTopicIds: topicIds });
      if (c.topic.kind === 'new') {
        newTopics.push(c.topic.proposal);
        topics.push({ id: c.topic.proposal.id, titleZh: c.topic.proposal.titleZh });
        topicIds.add(c.topic.proposal.id);
      } else if (c.topic.kind === 'none' && c.topic.reason) {
        o.log.info('enrich: topic ignored', { itemId: item.id, reason: c.topic.reason });
      }
      out.set(item.id, { ...item, ai: c.ai });
      events.push(...c.events.filter((e) => !events.some((x) => x.id === e.id)));
      delete failures[item.id];
      stats.processed++;
    } catch (err) {
      if (err instanceof AIConfigError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof AIQuotaError) {
        stats.stoppedByQuota = true;
        o.log.warn('enrich: AI quota reached, the rest waits for the next run', { error: message });
        break;
      }
      const count = (failures[item.id] ?? 0) + 1;
      if (count >= MAX_FAILURES) {
        delete failures[item.id];
        out.set(item.id, { ...item, ai: fallbackAI(item) });
        stats.fallback++;
        o.log.warn('enrich: giving up on item, wrote fallback', { itemId: item.id, failures: count, error: message });
      } else {
        failures[item.id] = count;
        stats.failed++;
        o.log.warn('enrich: AI failed, will retry next run', { itemId: item.id, failures: count, error: message });
      }
    }
  }

  stats.deferred = pending.length - stats.processed - stats.failed - stats.fallback;
  return { items: items.map((i) => out.get(i.id) ?? i), events, newTopics, failures, stats };
}

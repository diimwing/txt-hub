/**
 * Merging near-duplicates into one item with `relatedUrls` (dedupe stage, SPEC 7 step 4).
 *
 * Two rules share one core:
 * - **News** (SPEC 5.8): the same story from several outlets. Within 48 hours, normalized
 *   headline similarity > 0.8 → one item; the earliest is kept, the others' links go to
 *   `relatedUrls`.
 * - **Shorts** (owner decision after step 3): a YouTube channel often posts the same clip as a
 *   regular video and as a Short within minutes, with the same title. Same channel, identical
 *   title (quotes unified, emoji removed, hashtags kept), published within 1 hour → the regular
 *   video is kept and the `/shorts/` link goes to `relatedUrls`.
 *
 * Works on anything shaped like an item, so it runs before or after normalize. Pure: inputs are
 * never mutated.
 */
import type { SourceId } from '@txt-hub/shared';

export interface Mergeable {
  sourceId: SourceId;
  url: string;
  title: string;
  publishedAt: string;
  relatedUrls?: string[];
}

export interface MergeRule<T extends Mergeable> {
  /** Items this rule looks at; the others pass through untouched. */
  applies(item: T): boolean;
  /** Should `item` be folded into `primary`? */
  isDuplicate(primary: T, item: T): boolean;
  /** Orders incoming items so the one that should stay as the primary comes first. */
  compare(a: T, b: T): number;
}

export interface MergeResult<T> {
  /** Incoming items that survive, in their original order, with `relatedUrls` filled in. */
  items: T[];
  /** Copies of already stored items that gained `relatedUrls`; the store must write them back. */
  updated: T[];
}

const HOUR_MS = 60 * 60 * 1000;
const hoursApart = (a: Mergeable, b: Mergeable) =>
  Math.abs(Date.parse(a.publishedAt) - Date.parse(b.publishedAt)) / HOUR_MS;

/**
 * Folds incoming items into stored ones (`existing`, which always stay primary) and into each
 * other. Each item is compared with primaries only, not with what was merged into them, so a
 * chain of slightly different headlines cannot drift into one big cluster.
 */
export function mergeRelated<T extends Mergeable>(incoming: T[], existing: T[], rule: MergeRule<T>): MergeResult<T> {
  interface Slot { item: T; stored: boolean; changed: boolean }
  const primaries: Slot[] = existing.filter((e) => rule.applies(e)).map((item) => ({ item, stored: true, changed: false }));
  const merged = new Set<T>();
  const slotOf = new Map<T, Slot>();

  for (const x of incoming.filter((i) => rule.applies(i)).sort(rule.compare)) {
    const target = primaries.find((p) => p.item.url === x.url || rule.isDuplicate(p.item, x));
    if (!target) {
      const slot = { item: x, stored: false, changed: false };
      primaries.push(slot);
      slotOf.set(x, slot);
      continue;
    }
    merged.add(x);
    const urls = [...(target.item.relatedUrls ?? []), x.url, ...(x.relatedUrls ?? [])];
    const related = [...new Set(urls)].filter((u) => u !== target.item.url);
    if (related.length !== (target.item.relatedUrls?.length ?? 0)) {
      target.item = { ...target.item, relatedUrls: related };
      target.changed = true;
    }
  }

  return {
    items: incoming.filter((i) => !merged.has(i)).map((i) => slotOf.get(i)?.item ?? i),
    updated: primaries.filter((p) => p.stored && p.changed).map((p) => p.item),
  };
}

// ---------------------------------------------------------------------------
// News: similar headlines
// ---------------------------------------------------------------------------

export const NEWS_WINDOW_HOURS = 48;
export const NEWS_SIMILARITY = 0.8;

/** NFKC, lower case, and no punctuation, symbols (incl. emoji) or spaces. */
export function normalizeHeadline(title: string): string {
  return title.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\p{Z}\s]+/gu, '');
}

function bigrams(s: string): Map<string, number> {
  const chars = [...s];
  const out = new Map<string, number>();
  if (chars.length === 1) out.set(s, 1);
  for (let i = 0; i < chars.length - 1; i++) {
    const g = chars[i]! + chars[i + 1]!;
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/**
 * Dice coefficient over character bigrams of the normalized headlines (0–1).
 * Character-based so it works the same for Chinese, Japanese and Korean, which have no
 * (or unreliable) word boundaries.
 */
export function headlineSimilarity(a: string, b: string): number {
  const x = bigrams(normalizeHeadline(a));
  const y = bigrams(normalizeHeadline(b));
  let total = 0;
  for (const n of x.values()) total += n;
  for (const n of y.values()) total += n;
  if (total === 0) return 0;
  let common = 0;
  for (const [g, n] of x) common += Math.min(n, y.get(g) ?? 0);
  return (2 * common) / total;
}

const isNews = (s: SourceId) => s === 'news-tw' || s === 'news-kr' || s === 'news-jp';

export const newsRule: MergeRule<Mergeable> = {
  applies: (i) => isNews(i.sourceId),
  isDuplicate: (p, x) =>
    hoursApart(p, x) <= NEWS_WINDOW_HOURS && headlineSimilarity(p.title, x.title) > NEWS_SIMILARITY,
  compare: (a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt),
};

// ---------------------------------------------------------------------------
// YouTube: a Short that is a copy of a regular video
// ---------------------------------------------------------------------------

export const SHORTS_WINDOW_HOURS = 1;

export const isShortsUrl = (url: string) => /^https:\/\/(?:www\.)?youtube\.com\/shorts\//.test(url);

/**
 * Title key for Shorts matching: quotes unified and emoji removed, nothing else. Hashtags are
 * kept on purpose — "HIGHLIGHT TEASER #YEONJUN" is a member's own version, not a copy of
 * "HIGHLIGHT TEASER".
 */
export function shortsTitleKey(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}‍︎️]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const isYouTube = (s: SourceId) => s === 'youtube-txt' || s === 'youtube-hybe';

export const shortsRule: MergeRule<Mergeable> = {
  applies: (i) => isYouTube(i.sourceId),
  // Only a Short folds into a regular video, never the other way round: if the Short is already
  // stored when its regular video shows up, both stay (rare: they are usually minutes apart).
  isDuplicate: (p, x) =>
    p.sourceId === x.sourceId &&
    !isShortsUrl(p.url) &&
    isShortsUrl(x.url) &&
    hoursApart(p, x) <= SHORTS_WINDOW_HOURS &&
    shortsTitleKey(p.title) !== '' &&
    shortsTitleKey(p.title) === shortsTitleKey(x.title),
  compare: (a, b) => Number(isShortsUrl(a.url)) - Number(isShortsUrl(b.url)),
};

/** Both rules, as the dedupe stage runs them. */
export function mergeSimilar<T extends Mergeable>(incoming: T[], existing: T[]): MergeResult<T> {
  const shorts = mergeRelated(incoming, existing, shortsRule as MergeRule<T>);
  const news = mergeRelated(shorts.items, existing, newsRule as MergeRule<T>);
  return { items: news.items, updated: [...shorts.updated, ...news.updated] };
}

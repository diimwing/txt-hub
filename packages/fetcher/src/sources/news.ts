/**
 * Google News RSS search (SPEC 5.8), shared by `news-tw`, `news-kr` and `news-jp`.
 *
 * Feed: `https://news.google.com/rss/search?q=…&hl=…&gl=…&ceid=…` (RSS 2.0, up to ~100 items,
 * NOT sorted by date and may include articles months old). Each `<item>` has:
 * - `title`: "{headline} - {outlet}"
 * - `link`: a news.google.com redirect URL (the real article URL is not in the feed)
 * - `guid`: Google's stable article id
 * - `pubDate`: RFC 822 in GMT
 * - `description`: HTML that, for search feeds, only repeats the headline link and outlet name
 * - `source`: outlet name, with the outlet's site in `@url`
 *
 * Only headline, outlet, snippet and link are stored — never the article text (SPEC 5.8).
 * Keyword filtering is the pipeline's filter stage; merging similar headlines is
 * `pipeline/merge.ts` (dedupe stage).
 */
import * as cheerio from 'cheerio';
import type { NewsSourceConfig, RawItem, SourceId } from '@txt-hub/shared';
import type { HttpClient } from '../http.ts';
import { textToMarkdown } from '../markdown.ts';
import type { FetchContext, SourceFetcher } from './types.ts';

export type NewsSourceId = Extract<SourceId, 'news-tw' | 'news-kr' | 'news-jp'>;

export function searchUrl(query: string, locale: NewsSourceConfig['locale']): string {
  const p = new URLSearchParams({ q: query, hl: locale.hl, gl: locale.gl, ceid: locale.ceid });
  return `https://news.google.com/rss/search?${p.toString()}`;
}

/**
 * Search results can be indexed a while after their `pubDate`, so look back further than
 * `since` (same reasoning as YouTube). Dedupe drops the ones already stored.
 */
export const LOOKBACK_MS = 24 * 60 * 60 * 1000;

/** News is a snippet only; keep it short even if a feed ever sends more. */
export const MAX_SNIPPET_CHARS = 300;

const collapse = (s: string) => s.replace(/[\s ]+/g, ' ').trim();

/**
 * Removes the trailing " - {outlet}" Google appends to every headline. Repeated, because some
 * outlets already end their own headline with it ("… - 머니투데이 - 머니투데이").
 */
export function stripOutlet(title: string, outlet: string): string {
  let t = collapse(title);
  const o = collapse(outlet);
  while (o && t.endsWith(` - ${o}`) && t.length > o.length + 3) t = t.slice(0, -(o.length + 3)).trim();
  return t;
}

/**
 * Text of `description` that is not just the headline and outlet again.
 * Search feeds currently never have any, so this is usually undefined.
 */
export function extractSnippet(descriptionHtml: string, headline: string, outlet: string): string | undefined {
  if (!descriptionHtml.trim()) return undefined;
  const $ = cheerio.load(descriptionHtml);
  // Each linked headline (and its outlet tag) is a repeat of the title, or of related stories.
  $('a, font').remove();
  let text = collapse($.root().text());
  for (const known of [headline, outlet]) if (known) text = collapse(text.replace(known, ''));
  if (text.length < 10) return undefined;
  return textToMarkdown(text, { maxChars: MAX_SNIPPET_CHARS });
}

/**
 * True when the outlet is on the exclude list (SPEC 5.8): an entry matches the outlet name
 * (case-insensitive, whole name) or the outlet site's host, including subdomains.
 */
export function isExcludedOutlet(outlet: string, siteUrl: string | undefined, exclude: readonly string[]): boolean {
  if (exclude.length === 0) return false;
  const name = collapse(outlet).toLowerCase();
  let host = '';
  try {
    host = siteUrl ? new URL(siteUrl).hostname.toLowerCase() : '';
  } catch {
    // not a URL: match by name only
  }
  return exclude.some((raw) => {
    const e = collapse(raw).toLowerCase();
    return e !== '' && (e === name || (host !== '' && (host === e || host.endsWith(`.${e}`))));
  });
}

export interface ParseOptions {
  excludeOutlets?: readonly string[];
}

export function parseFeed(xml: string, sourceId: NewsSourceId, opts: ParseOptions = {}): RawItem[] {
  const exclude = opts.excludeOutlets ?? [];
  const $ = cheerio.load(xml, { xml: true });
  // Zero items is a normal search result; a page that is not RSS at all (error / consent page) is not.
  if ($('rss > channel').length === 0) throw new Error(`${sourceId}: response is not an RSS feed`);
  const items: RawItem[] = [];
  $('item').each((_, el) => {
    const entry = $(el);
    const source = entry.find('> source').first();
    const outlet = collapse(source.text());
    if (isExcludedOutlet(outlet, source.attr('url'), exclude)) return;
    const title = stripOutlet(entry.find('> title').first().text(), outlet);
    const link = entry.find('> link').first().text().trim();
    const guid = entry.find('> guid').first().text().trim();
    const published = Date.parse(entry.find('> pubDate').first().text().trim());
    if (!title || !/^https:\/\//.test(link) || Number.isNaN(published)) return;

    items.push({
      sourceId,
      externalId: guid || link,
      url: link,
      title,
      body: extractSnippet(entry.find('> description').first().text(), title, outlet),
      publishedAt: new Date(published).toISOString(),
      author: outlet || undefined,
    });
  });
  return items;
}

export interface NewsDeps {
  http: HttpClient;
  /** `news.excludeOutlets` from config/sources.json (a global section, not in `ctx.config`). */
  excludeOutlets?: readonly string[];
}

export function createNewsFetcher(id: NewsSourceId, deps: NewsDeps): SourceFetcher {
  return {
    id,
    async fetch(ctx: FetchContext): Promise<RawItem[]> {
      const { locale, queries } = ctx.config as NewsSourceConfig;
      if (!locale?.hl || !locale.gl || !locale.ceid) throw new Error(`${id}: locale missing in config/sources.json`);
      if (!queries?.length) throw new Error(`${id}: queries missing in config/sources.json`);

      const cutoff = ctx.since.getTime() - LOOKBACK_MS;
      const byId = new Map<string, RawItem>();
      let failed = 0;
      // Sequential: all queries hit news.google.com, and the HTTP client spaces them out anyway.
      for (const query of queries) {
        try {
          const xml = await deps.http.getText(searchUrl(query, locale));
          for (const item of parseFeed(xml, id, { excludeOutlets: deps.excludeOutlets })) {
            // The same article often comes back for several queries.
            if (Date.parse(item.publishedAt) >= cutoff && !byId.has(item.externalId)) byId.set(item.externalId, item);
          }
        } catch (err) {
          // One bad query should not drop the others. An empty result is normal for news
          // (unlike YouTube), so only request errors count here.
          failed++;
          ctx.log.warn(`${id}: query failed`, { query, error: err instanceof Error ? err.message : String(err) });
        }
      }
      if (failed === queries.length) throw new Error(`${id}: all ${failed} queries failed`);
      return [...byId.values()].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    },
  };
}

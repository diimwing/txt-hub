/**
 * txt-official.jp (SPEC 5.4). Public pages, no login.
 *
 * List page `/news`: each entry is `<a href="/news/{id}">` containing a label `<p>[ LABEL ]</p>`,
 * a date `<p>YYYY.MM.DD</p>` (JST, time unknown → 00:00), and the title as the last `<p>`.
 * Only the first page (10 entries) is server-rendered; pagination is client-side JS.
 *
 * Article page: body is in `.ck-content`; images are inline `<img>` with width/height.
 * The page's og:image is the site-wide default (og:url points at the site root), so it is
 * only used when og:url is the article itself.
 */
import * as cheerio from 'cheerio';
import type { ItemImage, JpOfficialSourceConfig, RawItem } from '@txt-hub/shared';
import type { HttpClient } from '../http.ts';
import { filterImages, type ImageRules, DEFAULT_IMAGE_RULES } from '../images.ts';
import { absoluteHttpUrl, htmlToMarkdown } from '../markdown.ts';
import type { FetchContext, SourceFetcher } from './types.ts';

export const SOURCE_ID = 'jp-official' as const;
const ARTICLE_PATH = /^\/news\/([A-Za-z0-9]+)\/?$/;
const DATE_RE = /^(\d{4})\.(\d{2})\.(\d{2})$/;
const LABEL_RE = /^\[\s*[^\]]+\s*\]$/;

export interface ListEntry {
  externalId: string;
  url: string;
  title: string;
  sourceLabel?: string;
  /** ISO 8601 with offset, time set to 00:00. */
  publishedAt: string;
}

export interface ArticleDetail {
  body?: string;
  images: ItemImage[];
}

/** "2026.11.20" + "+09:00" → "2026-11-20T00:00:00+09:00" */
export function toIsoDate(dotted: string, offset: string): string | null {
  const m = DATE_RE.exec(dotted.trim());
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T00:00:00${offset}`;
}

export function parseNewsList(html: string, pageUrl: string, offset: string): ListEntry[] {
  const $ = cheerio.load(html);
  const out: ListEntry[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const abs = absoluteHttpUrl(href, pageUrl);
    if (!abs) return;
    const u = new URL(abs);
    if (u.host !== new URL(pageUrl).host) return;
    const m = ARTICLE_PATH.exec(u.pathname);
    if (!m?.[1] || seen.has(m[1])) return;

    const texts = $(el)
      .find('p')
      .map((__, p) => $(p).text().trim())
      .get()
      .filter((t) => t && t !== 'NEW');

    let sourceLabel: string | undefined;
    let publishedAt: string | null = null;
    const rest: string[] = [];
    for (const t of texts) {
      if (!sourceLabel && LABEL_RE.test(t)) sourceLabel = t.replace(/\s+/g, ' ');
      else if (!publishedAt && DATE_RE.test(t)) publishedAt = toIsoDate(t, offset);
      else rest.push(t);
    }
    const title = rest.at(-1);
    if (!title || !publishedAt) return;

    seen.add(m[1]);
    out.push({ externalId: m[1], url: `${u.origin}/news/${m[1]}`, title, sourceLabel, publishedAt });
  });

  return out;
}

export function parseNewsDetail(html: string, pageUrl: string, rules: ImageRules = DEFAULT_IMAGE_RULES): ArticleDetail {
  const $ = cheerio.load(html);
  const content = $('.ck-content').first();

  const images: ItemImage[] = [];
  const ogUrl = $('meta[property="og:url"]').attr('content');
  const ogImage = $('meta[property="og:image"]').attr('content');
  if (ogImage && ogUrl && sameUrl(ogUrl, pageUrl)) {
    const abs = absoluteHttpUrl(ogImage, pageUrl);
    if (abs) images.push({ url: abs, kind: 'photo' });
  }
  content.find('img[src]').each((_, img) => {
    const abs = absoluteHttpUrl($(img).attr('src') ?? '', pageUrl);
    if (!abs) return;
    images.push({ url: abs, kind: 'photo', width: num($(img).attr('width')), height: num($(img).attr('height')) });
  });

  const contentHtml = content.html();
  const body = contentHtml ? htmlToMarkdown(contentHtml, { baseUrl: pageUrl }) : '';
  return { body: body || undefined, images: filterImages(images, rules) };
}

function num(v: string | undefined): number | undefined {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? n : undefined;
}

function sameUrl(a: string, b: string): boolean {
  const strip = (s: string) => new URL(s).href.replace(/\/$/, '');
  try {
    return strip(a) === strip(b);
  } catch {
    return false;
  }
}

/** JST calendar date (YYYY-MM-DD) of an instant. */
function dateInOffset(d: Date, offset: string): string {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
  const mins = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  return new Date(d.getTime() + mins * 60_000).toISOString().slice(0, 10);
}

export interface JpOfficialDeps {
  http: HttpClient;
  imageRules?: ImageRules;
}

export function createJpOfficialFetcher(deps: JpOfficialDeps): SourceFetcher {
  return {
    id: SOURCE_ID,
    async fetch(ctx: FetchContext): Promise<RawItem[]> {
      const config = ctx.config as JpOfficialSourceConfig;
      const offset = config.timezone ?? '+09:00';
      const listHtml = await deps.http.getText(config.listUrl);
      const entries = parseNewsList(listHtml, config.listUrl, offset);
      if (entries.length === 0) throw new Error('jp-official: no entries parsed from list page (layout changed?)');

      // The list only has dates, so compare by calendar date in JST: an article dated the same
      // day as `since` may have been published after the last run. Dedupe (pipeline) drops repeats.
      const sinceDate = dateInOffset(ctx.since, offset);
      const fresh = entries.filter((e) => e.publishedAt.slice(0, 10) >= sinceDate);
      if (fresh.length === entries.length) {
        ctx.log.warn('jp-official: every entry on the first page is new; older ones may be missed (only page 1 is fetched)', {
          count: entries.length,
        });
      }

      const items: RawItem[] = [];
      for (const e of fresh) {
        try {
          const detail = parseNewsDetail(await deps.http.getText(e.url), e.url, deps.imageRules);
          items.push({
            sourceId: SOURCE_ID,
            externalId: e.externalId,
            url: e.url,
            title: e.title,
            body: detail.body,
            publishedAt: e.publishedAt,
            images: detail.images.length ? detail.images : undefined,
            sourceLabel: e.sourceLabel,
          });
        } catch (err) {
          // Skip this article for now; it stays in the date window and is retried next run.
          ctx.log.warn('jp-official: article fetch failed, will retry next run', {
            externalId: e.externalId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return items;
    },
  };
}

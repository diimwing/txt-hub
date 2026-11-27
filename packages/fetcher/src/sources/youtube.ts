/**
 * YouTube channel RSS (SPEC 5.3), shared by `youtube-txt` and `youtube-hybe`.
 *
 * Feed: `https://www.youtube.com/feeds/videos.xml?channel_id={id}` (Atom, latest 15 videos,
 * Shorts included; Shorts link to `/shorts/{id}`). Each `<entry>` has `yt:videoId`, `title`,
 * `link[rel=alternate]`, `published` (with offset), `author/name`, and `media:group` with
 * `media:description` and `media:thumbnail`.
 *
 * Keyword filtering for multi-artist channels (`filterByKeywords`) is NOT done here: it is the
 * pipeline's filter stage (SPEC 7, step 5), so every source shares one implementation.
 */
import * as cheerio from 'cheerio';
import type { ItemImage, RawItem, SourceId, YouTubeSourceConfig } from '@txt-hub/shared';
import type { HttpClient } from '../http.ts';
import { filterImages, type ImageRules, DEFAULT_IMAGE_RULES } from '../images.ts';
import { textToMarkdown } from '../markdown.ts';
import type { FetchContext, SourceFetcher } from './types.ts';

export type YouTubeSourceId = Extract<SourceId, 'youtube-txt' | 'youtube-hybe'>;

export const feedUrl = (channelId: string) =>
  `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;

/**
 * Entries can show up in the feed a while after their `published` time, so look back further
 * than `since`; dedupe (pipeline) drops the ones already stored. RSS is one request either way.
 */
export const LOOKBACK_MS = 24 * 60 * 60 * 1000;

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * SPEC 5.3: RSS does not tell live streams / premieres apart, so Phase 1 guesses from the title.
 * Whole-word match so "OLIVE" or "DELIVERY" do not count. The result goes to `sourceLabel`,
 * which is only a hint for the AI.
 */
const LIVE_PATTERNS: [RegExp, string][] = [
  [/(?<![A-Za-z])LIVE(?![A-Za-z])|라이브|生配信|生放送/, '[ LIVE ]'],
  [/(?<![A-Za-z])Premiere(?![A-Za-z])/i, '[ PREMIERE ]'],
];

export function detectLiveLabel(title: string): string | undefined {
  return LIVE_PATTERNS.find(([re]) => re.test(title))?.[1];
}

export function parseFeed(
  xml: string,
  sourceId: YouTubeSourceId,
  rules: ImageRules = DEFAULT_IMAGE_RULES,
): RawItem[] {
  const $ = cheerio.load(xml, { xml: true });
  const items: RawItem[] = [];
  $('entry').each((_, el) => {
    const entry = $(el);
    const videoId = entry.find('yt\\:videoId').first().text().trim();
    const title = entry.find('> title').first().text().trim();
    const published = entry.find('> published').first().text().trim();
    if (!VIDEO_ID.test(videoId) || !title || Number.isNaN(Date.parse(published))) return;

    const link = entry.find('> link[rel="alternate"]').attr('href') ?? '';
    const url = /^https:\/\/www\.youtube\.com\//.test(link) ? link : `https://www.youtube.com/watch?v=${videoId}`;

    const description = entry.find('media\\:group > media\\:description').first().text();
    const thumb = entry.find('media\\:group > media\\:thumbnail').first();
    const image: ItemImage = {
      url: thumb.attr('url') || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      kind: 'video',
      ...dims(thumb.attr('width'), thumb.attr('height')),
    };
    const images = filterImages([image], rules);

    items.push({
      sourceId,
      externalId: videoId,
      url,
      title,
      body: description.trim() ? textToMarkdown(description) : undefined,
      publishedAt: published,
      author: entry.find('> author > name').first().text().trim() || undefined,
      images: images.length ? images : undefined,
      sourceLabel: detectLiveLabel(title),
    });
  });
  return items;
}

function dims(w?: string, h?: string): { width?: number; height?: number } {
  const width = Number(w);
  const height = Number(h);
  return width > 0 && height > 0 ? { width, height } : {};
}

export interface YouTubeDeps {
  http: HttpClient;
  imageRules?: ImageRules;
}

export function createYouTubeFetcher(id: YouTubeSourceId, deps: YouTubeDeps): SourceFetcher {
  return {
    id,
    async fetch(ctx: FetchContext): Promise<RawItem[]> {
      const { channelId } = ctx.config as YouTubeSourceConfig;
      if (!channelId) throw new Error(`${id}: channelId missing in config/sources.json`);
      const xml = await deps.http.getText(feedUrl(channelId));
      const items = parseFeed(xml, id, deps.imageRules);
      // A channel feed always has entries; none at all means the format changed or we got an error page.
      if (items.length === 0) throw new Error(`${id}: no entries parsed from RSS (format changed?)`);
      const cutoff = ctx.since.getTime() - LOOKBACK_MS;
      return items.filter((it) => Date.parse(it.publishedAt) >= cutoff);
    },
  };
}

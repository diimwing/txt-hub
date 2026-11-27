import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { YouTubeSourceConfig } from '@txt-hub/shared';
import { HttpError, type HttpClient } from '../src/http.ts';
import { textToMarkdown } from '../src/markdown.ts';
import { createYouTubeFetcher, detectLiveLabel, feedUrl, parseFeed } from '../src/sources/youtube.ts';
import type { FetchContext, Logger } from '../src/sources/types.ts';

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/youtube/${name}`, import.meta.url)), 'utf8');

// Saved 2026-11-28 from the real channel feeds.
const txtFeed = fixture('feed-txt.xml'); // TOMORROW X TOGETHER OFFICIAL, 15 entries (videos + Shorts)
const hybeFeed = fixture('feed-hybe.xml'); // HYBE LABELS, 15 entries, multi-artist

describe('parseFeed', () => {
  it('parses all 15 entries of the TXT channel', () => {
    const items = parseFeed(txtFeed, 'youtube-txt');
    expect(items).toHaveLength(15);
    expect(new Set(items.map((i) => i.externalId)).size).toBe(15);
    expect(items.every((i) => i.sourceId === 'youtube-txt')).toBe(true);
  });

  it('builds a RawItem from a regular video', () => {
    const it = parseFeed(txtFeed, 'youtube-txt').find((i) => i.externalId === 'VC_MiftgqRU');
    expect(it).toMatchObject({
      externalId: 'VC_MiftgqRU',
      url: 'https://www.youtube.com/watch?v=VC_MiftgqRU',
      title: '‘Angel Bite’ Recording Behind | TXT (투모로우바이투게더)',
      publishedAt: '2026-11-27T12:00:16+00:00',
      author: 'TOMORROW X TOGETHER OFFICIAL',
    });
    expect(it?.images).toEqual([
      // The feed spreads thumbnails over i1–i4.ytimg.com; keep whatever it gives.
      { url: 'https://i3.ytimg.com/vi/VC_MiftgqRU/hqdefault.jpg', kind: 'video', width: 480, height: 360 },
    ]);
    expect(it?.sourceLabel).toBeUndefined();
  });

  it('keeps the /shorts/ link for Shorts', () => {
    const it = parseFeed(txtFeed, 'youtube-txt').find((i) => i.externalId === 'O7z7LW-pqik');
    expect(it?.url).toBe('https://www.youtube.com/shorts/O7z7LW-pqik');
    expect(it?.title).toBe('🪩 #TXT #BEOMGYU #HUENINGKAI');
  });

  it('turns the description into simplified Markdown with line breaks and links', () => {
    const body = parseFeed(txtFeed, 'youtube-txt').find((i) => i.externalId === 'O7z7LW-pqik')?.body ?? '';
    expect(body).toMatch(/^Connect with TOMORROW X TOGETHER:\n\[https:\/\/txt\.ibighit\.com\]\(https:\/\/txt\.ibighit\.com\)\n/);
    expect(body).toContain('[https://www.tiktok.com/@txt.bighitent](https://www.tiktok.com/@txt.bighitent)\n');
    // Hashtags and in-word underscores are not escaped; blank line kept as a paragraph break.
    expect(body).toContain('\n\n#투모로우바이투게더 #TOMORROW_X_TOGETHER #TXT');
  });

  it('decodes XML entities in titles', () => {
    const titles = parseFeed(hybeFeed, 'youtube-hybe').map((i) => i.title);
    expect(titles).toContain('SANTOS BRAVOS x &TEAM - “ORIGAMI” OFFICIAL MV');
  });

  it('leaves body undefined when the description is empty', () => {
    const items = parseFeed(hybeFeed, 'youtube-hybe');
    expect(items).toHaveLength(15);
    expect(items.find((i) => i.externalId === 'tngDB-qo2A0')?.body).toBeUndefined();
  });

  it('falls back to the watch URL and i.ytimg.com thumbnail when the entry lacks them', () => {
    const xml = `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
      <entry><yt:videoId>abcdefghijk</yt:videoId><title>t</title><published>2026-11-27T00:00:00+00:00</published></entry>
      <entry><yt:videoId>bad id</yt:videoId><title>skipped</title><published>2026-11-27T00:00:00+00:00</published></entry>
    </feed>`;
    const items = parseFeed(xml, 'youtube-txt');
    expect(items).toHaveLength(1);
    expect(items[0]?.url).toBe('https://www.youtube.com/watch?v=abcdefghijk');
    expect(items[0]?.images?.[0]).toEqual({ url: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg', kind: 'video' });
  });
});

describe('detectLiveLabel', () => {
  it('flags live streams and premieres by title keyword', () => {
    expect(detectLiveLabel('TXT LIVE 🔴')).toBe('[ LIVE ]');
    expect(detectLiveLabel('투바투 라이브')).toBe('[ LIVE ]');
    expect(detectLiveLabel('TXT 生配信')).toBe('[ LIVE ]');
    expect(detectLiveLabel('MV Premiere')).toBe('[ PREMIERE ]');
  });
  it('ignores words that merely contain the keyword', () => {
    expect(detectLiveLabel('OLIVE DELIVERY')).toBeUndefined();
    expect(detectLiveLabel("'Angel Bite' Official MV")).toBeUndefined();
  });
});

describe('textToMarkdown', () => {
  it('escapes structure but keeps hashtags, line breaks and URLs', () => {
    expect(textToMarkdown('# not heading\n- not list\n*bold*\nsee https://a.example/x_y. ok\r\n\r\n\r\n#tag')).toBe(
      '\\# not heading\n\\- not list\n\\*bold\\*\nsee [https://a.example/x_y](https://a.example/x_y). ok\n\n#tag',
    );
  });
});

describe('createYouTubeFetcher', () => {
  const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const config: YouTubeSourceConfig = { enabled: true, phase: 1, channelId: 'UCtiObj3CsEAdNU6ZPWDsddQ' };
  const ctx = (since: string, cfg: YouTubeSourceConfig = config): FetchContext => ({ since: new Date(since), config: cfg, log });

  function fakeHttp(pages: Record<string, string | Error>): HttpClient & { calls: string[] } {
    const calls: string[] = [];
    return {
      calls,
      async getText(url) {
        calls.push(url);
        const page = pages[url];
        if (page === undefined) throw new HttpError(`HTTP 404 for ${url}`, 404);
        if (page instanceof Error) throw page;
        return page;
      },
    };
  }

  it('requests the channel feed once and keeps entries published within since - 24h', async () => {
    const http = fakeHttp({ [feedUrl('UCtiObj3CsEAdNU6ZPWDsddQ')]: txtFeed });
    // since 2026-11-27 12:00Z → cutoff 2026-11-26 12:00Z → entries from 11-26 12:00:35 onward (8).
    const items = await createYouTubeFetcher('youtube-txt', { http }).fetch(ctx('2026-11-27T12:00:00Z'));
    expect(http.calls).toEqual(['https://www.youtube.com/feeds/videos.xml?channel_id=UCtiObj3CsEAdNU6ZPWDsddQ']);
    expect(items.map((i) => i.externalId)).toEqual([
      'O7z7LW-pqik', 'xToKM2e80ww', 'VC_MiftgqRU', 'y8SykBefhcg', '15xwLpiPShY', 'pCToQmAMYKE', 'n0DTCuaFplY', 'tPaN9RSdTT8',
    ]);
  });

  it('returns every entry for youtube-hybe (keyword filtering happens in the pipeline)', async () => {
    const cfg: YouTubeSourceConfig = { enabled: true, phase: 1, channelId: 'UC3IZKseVpdzPSBaWxBxundA', filterByKeywords: true };
    const http = fakeHttp({ [feedUrl(cfg.channelId)]: hybeFeed });
    const items = await createYouTubeFetcher('youtube-hybe', { http }).fetch(ctx('2026-11-01T00:00:00Z', cfg));
    expect(items).toHaveLength(15);
    expect(items.every((i) => i.sourceId === 'youtube-hybe')).toBe(true);
  });

  it('throws when the feed fails or has no entries, so the pipeline records the error', async () => {
    const f = createYouTubeFetcher('youtube-txt', {
      http: fakeHttp({ [feedUrl(config.channelId)]: '<html><body>Error 500</body></html>' }),
    });
    await expect(f.fetch(ctx('2026-11-27T00:00:00Z'))).rejects.toThrow(/no entries/);
    const g = createYouTubeFetcher('youtube-txt', { http: fakeHttp({}) });
    await expect(g.fetch(ctx('2026-11-27T00:00:00Z'))).rejects.toThrow(/404/);
  });

  it('throws when channelId is missing', async () => {
    const f = createYouTubeFetcher('youtube-txt', { http: fakeHttp({}) });
    await expect(f.fetch(ctx('2026-11-27T00:00:00Z', { enabled: true, phase: 1 } as YouTubeSourceConfig))).rejects.toThrow(
      /channelId/,
    );
  });
});

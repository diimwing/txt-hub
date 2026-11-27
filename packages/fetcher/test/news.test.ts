import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { NewsSourceConfig } from '@txt-hub/shared';
import { HttpError, type HttpClient } from '../src/http.ts';
import { loadConfig } from '../src/config.ts';
import {
  createNewsFetcher,
  extractSnippet,
  isExcludedOutlet,
  parseFeed,
  searchUrl,
  stripOutlet,
} from '../src/sources/news.ts';
import type { FetchContext, Logger } from '../src/sources/types.ts';

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/news/${name}`, import.meta.url)), 'utf8');

// Saved 2026-11-28 (~04:40 Asia/Taipei) from the real Google News search feeds, one per query.
const twConcert = fixture('tw-txt-concert.xml'); // "TXT 演唱會 台灣", 50 items, newest is 2026-09
const twTaipei = fixture('tw-txt-taipei.xml'); // "TOMORROW X TOGETHER 台北", 83 items
const kr = fixture('kr-txt.xml'); // "투모로우바이투게더", 100 items
const jp = fixture('jp-txt.xml'); // "TOMORROW X TOGETHER", 92 items

const TW = { hl: 'zh-TW', gl: 'TW', ceid: 'TW:zh-Hant' };
const KR = { hl: 'ko', gl: 'KR', ceid: 'KR:ko' };

describe('searchUrl', () => {
  it('builds the SPEC 5.8 URL with an encoded query', () => {
    expect(searchUrl('TXT 演唱會 台灣', TW)).toBe(
      'https://news.google.com/rss/search?q=TXT+%E6%BC%94%E5%94%B1%E6%9C%83+%E5%8F%B0%E7%81%A3&hl=zh-TW&gl=TW&ceid=TW%3Azh-Hant',
    );
  });
});

describe('parseFeed', () => {
  it('parses every item of each fixture', () => {
    expect(parseFeed(twConcert, 'news-tw')).toHaveLength(50);
    expect(parseFeed(twTaipei, 'news-tw')).toHaveLength(83);
    expect(parseFeed(kr, 'news-kr')).toHaveLength(100);
    expect(parseFeed(jp, 'news-jp')).toHaveLength(92);
  });

  it('builds a RawItem: headline without outlet, outlet as author, guid as id, UTC time', () => {
    const [first] = parseFeed(twConcert, 'news-tw');
    expect(first).toEqual({
      sourceId: 'news-tw',
      externalId:
        'CBMiY0FVX3lxTFA2b3VjRTV3WWZPSHJYMlVmSDR0X0Q4U0Y5NTVYT2RPNzMta1hKZU02dGxncEJ5eDhjd2xqaGFpNndMNjMyUmVwTXBWd1FTZE4yMXlMUjJWMWlvVGRvTXR0dDdENA',
      url: 'https://news.google.com/rss/articles/CBMiY0FVX3lxTFA2b3VjRTV3WWZPSHJYMlVmSDR0X0Q4U0Y5NTVYT2RPNzMta1hKZU02dGxncEJ5eDhjd2xqaGFpNndMNjMyUmVwTXBWd1FTZE4yMXlMUjJWMWlvVGRvTXR0dDdENA?oc=5',
      title: 'TXT演唱會2027台灣》3月高雄連唱2天！門票價錢、搶票攻略、座位圖整理',
      body: undefined,
      publishedAt: '2026-09-09T07:00:00.000Z',
      author: 'TVBS新聞',
    });
  });

  it('stores no body: search feed descriptions only repeat the headline and outlet', () => {
    for (const [xml, id] of [[twConcert, 'news-tw'], [kr, 'news-kr'], [jp, 'news-jp']] as const) {
      expect(parseFeed(xml, id).filter((i) => i.body)).toEqual([]);
    }
  });

  it('strips an outlet suffix that appears twice', () => {
    const item = parseFeed(kr, 'news-kr').find((i) => i.title.startsWith('172만 장 돌파'));
    expect(item?.title).toBe('172만 장 돌파..투모로우바이투게더, 8연속 밀리언셀러 달성');
    expect(item?.author).toBe('머니투데이');
  });

  it('gives unique ids and Google News https links', () => {
    const items = parseFeed(jp, 'news-jp');
    expect(new Set(items.map((i) => i.externalId)).size).toBe(items.length);
    expect(items.every((i) => i.url.startsWith('https://news.google.com/rss/articles/'))).toBe(true);
  });

  it('throws on a response that is not RSS, but accepts an empty search result', () => {
    expect(() => parseFeed('<html><body>Before you continue to Google</body></html>', 'news-tw')).toThrow(/not an RSS/);
    expect(parseFeed('<?xml version="1.0"?><rss version="2.0"><channel><title>x</title></channel></rss>', 'news-tw')).toEqual([]);
  });

  it('skips items without a title, an https link or a valid date', () => {
    const date = '<pubDate>Fri, 27 Nov 2026 09:29:07 GMT</pubDate>';
    const xml = `<rss><channel>
      <item><title>ok - A</title><link>https://news.google.com/rss/articles/1</link><guid>1</guid>${date}<source url="https://a">A</source></item>
      <item><title></title><link>https://news.google.com/rss/articles/2</link><guid>2</guid>${date}</item>
      <item><title>http</title><link>http://example.com/3</link><guid>3</guid>${date}</item>
      <item><title>bad date</title><link>https://news.google.com/rss/articles/4</link><guid>4</guid><pubDate>soon</pubDate></item>
    </channel></rss>`;
    expect(parseFeed(xml, 'news-tw').map((i) => [i.externalId, i.title, i.author])).toEqual([['1', 'ok', 'A']]);
  });
});

describe('excluded outlets', () => {
  it('matches the outlet name (case-insensitive, whole name) or the site host incl. subdomains', () => {
    expect(isExcludedOutlet('Howl.Link', 'https://t.co', ['howl.link'])).toBe(true);
    expect(isExcludedOutlet('Someone', 'https://t.co', ['t.co'])).toBe(true);
    expect(isExcludedOutlet('Yahoo新聞', 'https://tw.news.yahoo.com', ['yahoo.com'])).toBe(true);
    expect(isExcludedOutlet('Yahoo新聞', 'https://tw.news.yahoo.com', ['Yahoo'])).toBe(false);
    expect(isExcludedOutlet('MHN스포츠', 'https://mhnse.com', ['hnse.com'])).toBe(false);
    expect(isExcludedOutlet('A', 'not a url', ['a'])).toBe(true);
    expect(isExcludedOutlet('A', undefined, ['', ' '])).toBe(false);
  });

  it('drops the X repost items of the real Korean feed with the real config (100 → 96)', async () => {
    const { sources } = await loadConfig();
    const kept = parseFeed(kr, 'news-kr', { excludeOutlets: sources.news.excludeOutlets });
    expect(kept).toHaveLength(96);
    expect(kept.some((i) => i.author === 'Howl.Link' || / on X\b/.test(i.title))).toBe(false);
  });
});

describe('stripOutlet / extractSnippet', () => {
  it('only strips a real " - outlet" suffix', () => {
    expect(stripOutlet('TXT 新歌 - 自由時報', '自由時報')).toBe('TXT 新歌');
    expect(stripOutlet('TXT - SOOBIN', '自由時報')).toBe('TXT - SOOBIN');
    expect(stripOutlet(' - 自由時報', '自由時報')).toBe('- 自由時報');
  });

  it('keeps extra description text as a short Markdown snippet', () => {
    const html =
      '<a href="https://x">TXT 新歌</a>&nbsp;&nbsp;<font color="#6f6f6f">自由時報</font><p>TXT 今天發布新歌，成員 *秀彬* 表示很期待。</p>';
    expect(extractSnippet(html, 'TXT 新歌', '自由時報')).toBe('TXT 今天發布新歌，成員 \\*秀彬\\* 表示很期待。');
    expect(extractSnippet(`<p>${'長'.repeat(400)}</p>`, 'x', 'y')?.length).toBe(300);
    expect(extractSnippet('<a href="https://x">TXT 新歌</a>&nbsp;<font>自由時報</font>', 'TXT 新歌', '自由時報')).toBeUndefined();
  });
});

describe('createNewsFetcher', () => {
  const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const config: NewsSourceConfig = {
    enabled: true,
    phase: 1,
    locale: TW,
    queries: ['TXT 演唱會 台灣', 'TOMORROW X TOGETHER 台北'],
  };
  const ctx = (since: string, cfg: NewsSourceConfig = config, logger: Logger = log): FetchContext => ({
    since: new Date(since),
    config: cfg,
    log: logger,
  });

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

  const twPages = {
    [searchUrl('TXT 演唱會 台灣', TW)]: twConcert,
    [searchUrl('TOMORROW X TOGETHER 台北', TW)]: twTaipei,
  };

  it('runs every query and drops articles returned by more than one', async () => {
    const http = fakeHttp(twPages);
    const items = await createNewsFetcher('news-tw', { http }).fetch(ctx('2020-01-01T00:00:00Z'));
    expect(http.calls).toEqual(Object.keys(twPages));
    // 50 + 83 items, 29 of them returned by both queries.
    expect(items).toHaveLength(104);
    expect(new Set(items.map((i) => i.externalId)).size).toBe(104);
  });

  it('keeps items published within since - 24h, newest first', async () => {
    const cfg: NewsSourceConfig = { ...config, locale: KR, queries: ['투모로우바이투게더'] };
    const http = fakeHttp({ [searchUrl('투모로우바이투게더', KR)]: kr });
    // since 11-27 00:00Z → cutoff 11-26 00:00Z: 47 of the 100 results.
    const items = await createNewsFetcher('news-kr', { http }).fetch(ctx('2026-11-27T00:00:00Z', cfg));
    expect(items).toHaveLength(47);
    expect(items.every((i) => i.publishedAt >= '2026-11-26T00:00:00.000Z')).toBe(true);
    const times = items.map((i) => i.publishedAt);
    expect(times).toEqual([...times].sort().reverse());
  });

  it('applies excludeOutlets from deps', async () => {
    const cfg: NewsSourceConfig = { ...config, locale: KR, queries: ['투모로우바이투게더'] };
    const http = fakeHttp({ [searchUrl('투모로우바이투게더', KR)]: kr });
    const items = await createNewsFetcher('news-kr', { http, excludeOutlets: ['t.co'] }).fetch(ctx('2020-01-01T00:00:00Z', cfg));
    expect(items).toHaveLength(96);
  });

  it('returns nothing (without failing) when the feeds have nothing recent', async () => {
    // On 2026-11-28 the Taiwan queries had nothing newer than 2026-10.
    const items = await createNewsFetcher('news-tw', { http: fakeHttp(twPages) }).fetch(ctx('2026-11-21T00:00:00Z'));
    expect(items).toEqual([]);
  });

  it('keeps the other queries when one fails', async () => {
    const warn = vi.fn();
    const http = fakeHttp({
      [searchUrl('TXT 演唱會 台灣', TW)]: new HttpError('HTTP 503', 503),
      [searchUrl('TOMORROW X TOGETHER 台北', TW)]: twTaipei,
    });
    const items = await createNewsFetcher('news-tw', { http }).fetch(ctx('2020-01-01T00:00:00Z', config, { ...log, warn }));
    expect(items).toHaveLength(83);
    expect(warn).toHaveBeenCalledWith('news-tw: query failed', { query: 'TXT 演唱會 台灣', error: 'HTTP 503' });
  });

  it('throws when every query fails (incl. non-RSS pages), so the pipeline records the error', async () => {
    const f = createNewsFetcher('news-tw', { http: fakeHttp({ [searchUrl('TXT 演唱會 台灣', TW)]: '<html>consent</html>' }) });
    await expect(f.fetch(ctx('2026-11-21T00:00:00Z'))).rejects.toThrow(/all 2 queries failed/);
  });

  it('throws when locale or queries are missing', async () => {
    const f = createNewsFetcher('news-tw', { http: fakeHttp({}) });
    await expect(f.fetch(ctx('2026-11-21T00:00:00Z', { ...config, queries: [] }))).rejects.toThrow(/queries/);
    await expect(f.fetch(ctx('2026-11-21T00:00:00Z', { enabled: true, phase: 1 } as NewsSourceConfig))).rejects.toThrow(
      /locale/,
    );
  });
});

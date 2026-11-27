import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { JpOfficialSourceConfig } from '@txt-hub/shared';
import { HttpError, type HttpClient } from '../src/http.ts';
import { createJpOfficialFetcher, parseNewsDetail, parseNewsList, toIsoDate } from '../src/sources/jp-official.ts';
import type { FetchContext, Logger } from '../src/sources/types.ts';

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/jp-official/${name}`, import.meta.url)), 'utf8');

const LIST_URL = 'https://txt-official.jp/news';
const listHtml = fixture('news-list.html');
const calendarHtml = fixture('news-560179981ff5.html'); // RELEASE, 2 content images
const membershipHtml = fixture('news-01c1e2ef035a.html'); // MEMBERSHIP, no content images

describe('toIsoDate', () => {
  it('converts dotted JST date to ISO with offset', () => {
    expect(toIsoDate('2026.11.20', '+09:00')).toBe('2026-11-20T00:00:00+09:00');
    expect(toIsoDate('2026/11/20', '+09:00')).toBeNull();
  });
});

describe('parseNewsList (fixture)', () => {
  const entries = parseNewsList(listHtml, LIST_URL, '+09:00');

  it('finds all 10 entries on the first page, newest first', () => {
    expect(entries).toHaveLength(10);
    const dates = entries.map((e) => e.publishedAt);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it('extracts id, absolute url, label, date and title', () => {
    for (const e of entries) {
      expect(e.externalId).toMatch(/^[0-9a-f]{12}$/);
      expect(e.url).toBe(`https://txt-official.jp/news/${e.externalId}`);
      expect(e.sourceLabel).toMatch(/^\[ .+ \]$/);
      expect(e.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\+09:00$/);
      expect(e.title.length).toBeGreaterThan(5);
      expect(e.title).not.toBe('NEW');
      expect(e.title).not.toBe(e.sourceLabel);
      expect(e.title).not.toMatch(/^\d{4}\.\d{2}\.\d{2}$/);
    }
    const calendar = entries.find((e) => e.externalId === '560179981ff5');
    expect(calendar).toMatchObject({
      sourceLabel: '[ RELEASE ]',
      publishedAt: '2026-11-26T00:00:00+09:00',
      title: '『PPULBATU 2027 CALENDAR』発売決定！11月27日(金)11:00より予約販売開始！',
    });
  });

  it('returns nothing for an unrelated page', () => {
    expect(parseNewsList('<html><a href="/profile">x</a></html>', LIST_URL, '+09:00')).toEqual([]);
  });
});

describe('parseNewsDetail (fixture)', () => {
  it('converts the article body to simplified Markdown', () => {
    const { body } = parseNewsDetail(calendarHtml, 'https://txt-official.jp/news/560179981ff5');
    expect(body).toBeDefined();
    expect(body).toContain('『PPULBATU 2027 CALENDAR』の発売が決定いたしました！');
    expect(body).toContain('**【『PPULBATU 2027 CALENDAR』予約販売概要】**');
    expect(body).toContain('[https://go.weverse.io/qt3S/4rc74a7p](https://go.weverse.io/qt3S/4rc74a7p)');
    expect(body).not.toMatch(/<[a-z][^>]*>/i); // no raw HTML
    expect(body).not.toContain('!['); // no Markdown images
    expect(body).not.toContain('ヘッダー'); // header / footer not included
    expect(body).not.toContain('サイトポリシー');
  });

  it('keeps line breaks and strips color spans / underline', () => {
    const { body } = parseNewsDetail(membershipHtml, 'https://txt-official.jp/news/01c1e2ef035a');
    // Blank lines between paragraphs (<br><br>) survive; lines inside a block stay single "\n".
    expect(body).toMatch(/^いつもTOMORROW X TOGETHERに温かいご声援をいただき、誠にありがとうございます。\n\n『/);
    expect(body).toContain('**■開催日程・会場**\n[福岡] みずほPayPayドーム福岡：2026年12月20日(日)\n[東京]');
    expect(body).toContain('2027年2月21日(日)\n\n※本企画は');
    expect(body).toContain('2026年11月20日(金)18:30～11月25日(水) 23:59まで');
    expect(body).toContain('オフライン保存');
    expect(body).not.toContain('hsl(');
    // `>` at the start of a text node is escaped so it can't become a blockquote; renders as ">>".
    expect(body).toContain('[**\\>>新規入会・更新はこちら**](https://go.weverse.io/qt3S/2ytrafph)');
    expect(body).not.toContain('\\['); // brackets are not escaped
  });

  it('takes images from the content, not the site-wide og:image', () => {
    const { images } = parseNewsDetail(calendarHtml, 'https://txt-official.jp/news/560179981ff5');
    expect(images).toEqual([
      {
        url: 'https://officialsite.cds-jp.online/prod/board/103/79/29999/d89365b3165644c78d9043a39d331b4e.webp',
        kind: 'photo',
        width: 2000,
        height: 2000,
      },
      {
        url: 'https://officialsite.cds-jp.online/prod/board/103/79/29999/4356adecfbd34711b34793aac5f5bf00.webp',
        kind: 'photo',
        width: 1500,
        height: 7469,
      },
    ]);
  });

  it('returns no images when the article has none', () => {
    const { images } = parseNewsDetail(membershipHtml, 'https://txt-official.jp/news/01c1e2ef035a');
    expect(images).toEqual([]);
  });

  it('uses og:image when og:url is the article itself', () => {
    const html = `<html><head>
      <meta property="og:url" content="https://txt-official.jp/news/abc123">
      <meta property="og:image" content="/img/hero.jpg"></head>
      <body><div class="ck-content"><p>hi</p></div></body></html>`;
    const { images } = parseNewsDetail(html, 'https://txt-official.jp/news/abc123');
    expect(images).toEqual([{ url: 'https://txt-official.jp/img/hero.jpg', kind: 'photo' }]);
  });
});

describe('createJpOfficialFetcher', () => {
  const config: JpOfficialSourceConfig = { enabled: true, phase: 1, listUrl: LIST_URL, timezone: '+09:00' };
  const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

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

  const ctx = (since: string): FetchContext => ({ since: new Date(since), config, log });

  it('fetches only entries dated on/after `since` (JST calendar date) and builds RawItems', async () => {
    const http = fakeHttp({
      [LIST_URL]: listHtml,
      'https://txt-official.jp/news/560179981ff5': calendarHtml,
    });
    const fetcher = createJpOfficialFetcher({ http });
    // 2026-11-26 10:00 JST → entries dated 11.26 and 11.27 qualify.
    const items = await fetcher.fetch(ctx('2026-11-26T01:00:00Z'));

    const expected = parseNewsList(listHtml, LIST_URL, '+09:00').filter((e) => e.publishedAt >= '2026-11-26');
    expect(http.calls).toEqual([LIST_URL, ...expected.map((e) => e.url)]);

    const calendar = items.find((i) => i.externalId === '560179981ff5');
    expect(calendar).toMatchObject({
      sourceId: 'jp-official',
      url: 'https://txt-official.jp/news/560179981ff5',
      sourceLabel: '[ RELEASE ]',
      publishedAt: '2026-11-26T00:00:00+09:00',
    });
    expect(calendar?.body).toContain('予約販売を開始');
    expect(calendar?.images).toHaveLength(2);
  });

  it('skips an article whose page fails, without failing the source', async () => {
    const http = fakeHttp({
      [LIST_URL]: listHtml,
      'https://txt-official.jp/news/560179981ff5': new HttpError('Timeout after 20000ms'),
    });
    const items = await createJpOfficialFetcher({ http }).fetch(ctx('2026-11-26T01:00:00Z'));
    expect(items.find((i) => i.externalId === '560179981ff5')).toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('article fetch failed'),
      expect.objectContaining({ externalId: '560179981ff5' }),
    );
  });

  it('throws when the list page cannot be parsed (layout change)', async () => {
    const http = fakeHttp({ [LIST_URL]: '<html><body>maintenance</body></html>' });
    await expect(createJpOfficialFetcher({ http }).fetch(ctx('2026-11-26T01:00:00Z'))).rejects.toThrow(/no entries/);
  });

  it('throws when the list page request fails', async () => {
    const http = fakeHttp({ [LIST_URL]: new HttpError('HTTP 503', 503) });
    await expect(createJpOfficialFetcher({ http }).fetch(ctx('2026-11-26T01:00:00Z'))).rejects.toThrow(/503/);
  });
});

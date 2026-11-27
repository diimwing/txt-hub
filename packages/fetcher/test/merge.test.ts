import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RawItem, SourceId } from '@txt-hub/shared';
import {
  headlineSimilarity,
  mergeSimilar,
  normalizeHeadline,
  shortsTitleKey,
  type Mergeable,
} from '../src/pipeline/merge.ts';
import { parseFeed as parseNews } from '../src/sources/news.ts';
import { parseFeed as parseYouTube } from '../src/sources/youtube.ts';

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');

type Withrelated = RawItem & { relatedUrls?: string[] };
const item = (sourceId: SourceId, url: string, title: string, publishedAt: string): Mergeable => ({
  sourceId,
  url,
  title,
  publishedAt,
});

describe('headline normalization and similarity', () => {
  it('ignores width, case, punctuation, quotes and spaces', () => {
    expect(normalizeHeadline('ＴＸＴ ‘Angel Bite’, 1억 돌파…！')).toBe('txtangelbite1억돌파');
  });

  it('scores the same story from two outlets above 0.8 and different stories well below', () => {
    expect(
      headlineSimilarity('투모로우바이투게더(TXT), ‘Angel Bite’ 리믹스 공개', '투모로우바이투게더, ‘Angel Bite’ 리믹스 공개'),
    ).toBeGreaterThan(0.8);
    expect(
      headlineSimilarity('투모로우바이투게더, 日 오리콘 15연속 1위', '투모로우바이투게더 뿔바투, 팝업 오픈…쿠키로 변신한 다섯 캐릭터'),
    ).toBeLessThan(0.5);
    expect(headlineSimilarity('', '')).toBe(0);
  });
});

describe('news merge', () => {
  const kr = parseNews(fixture('news/kr-txt.xml'), 'news-kr');
  const jp = parseNews(fixture('news/jp-txt.xml'), 'news-jp');

  it('merges the real Korean feed: 100 results → 83 stories', () => {
    const { items, updated } = mergeSimilar<Withrelated>(kr, []);
    expect(items).toHaveLength(83);
    expect(updated).toEqual([]);
    // No URL is lost: every input is either kept or listed under a kept item.
    const urls = items.flatMap((i) => [i.url, ...(i.relatedUrls ?? [])]);
    expect(new Set(urls)).toEqual(new Set(kr.map((i) => i.url)));
  });

  it('keeps the earliest report and lists the later outlets in relatedUrls', () => {
    const { items } = mergeSimilar<Withrelated>(kr, []);
    const story = items.find((i) => i.title === '투모로우바이투게더, 日 오리콘 15연속 1위…해외 아티스트 최다');
    expect(story?.author).toBe('뉴시스');
    expect(story?.publishedAt).toBe('2026-11-23T23:30:27.000Z');
    expect(story?.relatedUrls).toHaveLength(3);
    const later = kr.filter((i) => story?.relatedUrls?.includes(i.url));
    expect(later.every((i) => i.publishedAt >= story!.publishedAt)).toBe(true);
    expect(later.map((i) => i.title)).toContain('투모로우바이투게더, 日 오리콘 15개 앨범 연속 1위…해외 아티스트 신기록');
  });

  it('merges the real Japanese feed: 92 results → 79 stories', () => {
    expect(mergeSimilar(jp, []).items).toHaveLength(79);
  });

  it('does not merge similar headlines more than 48 hours apart', () => {
    const a = item('news-kr', 'https://n/1', '투모로우바이투게더, 11월 3주 한터 차트 3관왕', '2026-11-20T00:00:00Z');
    const b = item('news-kr', 'https://n/2', '투모로우바이투게더, 11월 3주 한터 차트 3관왕', '2026-11-22T00:00:01Z');
    expect(mergeSimilar([a, b], []).items).toHaveLength(2);
    const c = { ...b, publishedAt: '2026-11-21T23:59:59Z' };
    expect(mergeSimilar([a, c], []).items).toEqual([{ ...a, relatedUrls: ['https://n/2'] }]);
  });

  it('folds new reports into an already stored item and returns it as updated', () => {
    const stored = { ...item('news-kr', 'https://n/old', 'TXT, 새 앨범 발매 기념 쇼케이스 개최', '2026-11-27T00:00:00Z'), relatedUrls: ['https://n/x'] };
    const fresh = item('news-kr', 'https://n/new', 'TXT, 새 앨범 발매 기념 쇼케이스 개최!', '2026-11-27T05:00:00Z');
    const other = item('news-kr', 'https://n/other', '휴닝카이, 예능 출연 확정', '2026-11-27T05:00:00Z');
    const { items, updated } = mergeSimilar([fresh, other], [stored]);
    expect(items).toEqual([other]);
    expect(updated).toEqual([{ ...stored, relatedUrls: ['https://n/x', 'https://n/new'] }]);
    expect(stored.relatedUrls).toEqual(['https://n/x']); // input not mutated
  });

  it('does not report a stored item as updated when nothing new was added', () => {
    const stored = { ...item('news-kr', 'https://n/old', 'TXT 컴백', '2026-11-27T00:00:00Z'), relatedUrls: ['https://n/dup'] };
    const again = item('news-kr', 'https://n/dup', 'TXT 컴백', '2026-11-27T01:00:00Z');
    expect(mergeSimilar([again], [stored])).toEqual({ items: [], updated: [] });
  });

  it('leaves non-news sources alone', () => {
    const a = item('jp-official', 'https://j/1', 'TOUR 2027 チケット一般発売', '2026-11-27T00:00:00Z');
    const b = item('jp-official', 'https://j/2', 'TOUR 2027 チケット一般発売', '2026-11-27T00:00:00Z');
    expect(mergeSimilar([a, b], []).items).toEqual([a, b]);
  });
});

describe('Shorts merge', () => {
  const txt = parseYouTube(fixture('youtube/feed-txt.xml'), 'youtube-txt');
  const hybe = parseYouTube(fixture('youtube/feed-hybe.xml'), 'youtube-hybe');

  it('folds the Short of the TXT channel into its regular video (15 → 14)', () => {
    const { items } = mergeSimilar<Withrelated>(txt, []);
    expect(items).toHaveLength(14);
    const merged = items.filter((i) => i.relatedUrls);
    expect(merged.map((i) => [i.url, i.relatedUrls])).toEqual([
      ['https://www.youtube.com/watch?v=-M4DoOrHpRs', ['https://www.youtube.com/shorts/pJIUaBRdW6U']],
    ]);
  });

  it('keeps member versions (different hashtags) and Shorts without a regular video', () => {
    const { items } = mergeSimilar(txt, []);
    const shorts = items.filter((i) => i.url.includes('/shorts/'));
    expect(shorts).toHaveLength(9);
  });

  it('folds 4 Shorts of the HYBE channel (15 → 11)', () => {
    const { items } = mergeSimilar<Withrelated>(hybe, []);
    expect(items).toHaveLength(11);
    expect(items.filter((i) => i.relatedUrls).map((i) => i.url)).toEqual([
      'https://www.youtube.com/watch?v=yHYM8phxJYY',
      'https://www.youtube.com/watch?v=Wktf3K9N6fs',
      'https://www.youtube.com/watch?v=M9G4guYg-i8',
      'https://www.youtube.com/watch?v=0kKD3b2nwfQ',
    ]);
  });

  it('unifies quotes and drops emoji, but keeps hashtags', () => {
    expect(shortsTitleKey('TXT ‘Angel Bite’ 🪩✨  Teaser')).toBe("TXT 'Angel Bite' Teaser");
    expect(shortsTitleKey('HIGHLIGHT TEASER #YEONJUN')).not.toBe(shortsTitleKey('HIGHLIGHT TEASER'));
  });

  const regular = item('youtube-txt', 'https://www.youtube.com/watch?v=aaaaaaaaaaa', 'TXT ‘X’ Teaser', '2026-11-27T12:00:00Z');
  const short = item('youtube-txt', 'https://www.youtube.com/shorts/bbbbbbbbbbb', "TXT 'X' Teaser 🎬", '2026-11-27T12:03:00Z');

  it('needs the same channel and at most 1 hour apart', () => {
    expect(mergeSimilar([regular, { ...short, publishedAt: '2026-11-27T13:00:01Z' }], []).items).toHaveLength(2);
    expect(mergeSimilar([regular, { ...short, sourceId: 'youtube-hybe' }], []).items).toHaveLength(2);
    expect(mergeSimilar([short, regular], []).items).toEqual([{ ...regular, relatedUrls: [short.url] }]);
  });

  it('attaches a new Short to a stored regular video, but never folds a regular video into a Short', () => {
    expect(mergeSimilar([short], [regular])).toEqual({ items: [], updated: [{ ...regular, relatedUrls: [short.url] }] });
    expect(mergeSimilar([regular], [short])).toEqual({ items: [regular], updated: [] });
  });

  it('never merges two Shorts or two regular videos', () => {
    const short2 = { ...short, url: 'https://www.youtube.com/shorts/ccccccccccc' };
    const regular2 = { ...regular, url: 'https://www.youtube.com/watch?v=ddddddddddd' };
    expect(mergeSimilar([short, short2], []).items).toHaveLength(2);
    expect(mergeSimilar([regular, regular2], []).items).toHaveLength(2);
  });
});

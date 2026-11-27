/**
 * Shared types for fetcher and web. See SPEC.md chapter 6.
 * This is the ONLY place shared types are defined — do not duplicate them elsewhere.
 *
 * Union types are derived from `as const` arrays so that runtime code
 * (validation, AI JSON schema, UI filters) and the types never drift apart.
 */

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

export const SOURCE_IDS = [
  'youtube-txt',
  'youtube-hybe',
  'jp-official',
  'news-tw',
  'news-kr',
  'news-jp',
  'x-official',
  'ig-farglory',
  'kr-official',
  'weverse',
  'weverse-shop',
  'manual', // single URL added by the owner (5.10)
  'watch', // watched source added by the owner (5.10); paired with Item.watchId
] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export const CATEGORIES = [
  'announcement', // 官方公告
  'concert', // 演唱會・見面會・活動
  'ticketing', // 售票・抽選・登記
  'merch', // 商品・周邊・預購
  'release', // 專輯・單曲發行
  'video', // 影片・綜藝・幕後
  'live', // 直播
  'social', // 成員社群動態
  'press', // 新聞報導
] as const;
export type Category = (typeof CATEGORIES)[number];

export const LANGS = ['ko', 'ja', 'en', 'zh-TW', 'zh-CN', 'other'] as const;
export type Lang = (typeof LANGS)[number];

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const MEMBERS = ['SOOBIN', 'YEONJUN', 'BEOMGYU', 'TAEHYUN', 'HUENINGKAI'] as const;
export type Member = (typeof MEMBERS)[number];

export const EVENT_TYPES = [
  'ticket_sale', // 售票開賣
  'ticket_lottery', // 抽選・登記期間
  'preorder', // 商品預購
  'live_stream', // 直播
  'concert', // 演出日
  'release', // 發行日
  'broadcast', // 電視・網路節目播出
  'other',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const TOPIC_KINDS = ['concert', 'merch', 'release', 'fanmeeting', 'broadcast', 'other'] as const;
export type TopicKind = (typeof TOPIC_KINDS)[number];

export const WATCH_KINDS = ['youtube-channel', 'youtube-playlist', 'rss', 'page'] as const;
export type WatchKind = (typeof WATCH_KINDS)[number];

/** ISO 8601 string. Must carry a timezone offset (or `Z`). */
export type ISODateString = string;

// ---------------------------------------------------------------------------
// Fetcher output (SPEC 5.2)
// ---------------------------------------------------------------------------

export interface ItemImage {
  url: string; // remote image URL (hotlinked, never downloaded) — https only
  width?: number;
  height?: number;
  kind: 'photo' | 'video'; // video: video cover, UI overlays a play icon
  durationSec?: number;
  expiresAt?: ISODateString; // expiring CDN URLs (e.g. Instagram), see 5.9
}

/** Raw data returned by a SourceFetcher, before normalize / AI. */
export interface RawItem {
  sourceId: SourceId;
  externalId: string; // unique within the source (video ID, article ID, URL)
  url: string;
  title: string;
  body?: string; // simplified Markdown (10.8); HTML must be converted first
  publishedAt: ISODateString; // must carry a timezone offset
  author?: string;
  images?: ItemImage[]; // see 5.9
  sourceLabel?: string; // source's own label, e.g. "[ EVENT & LIVE ]" on txt-official.jp
  watchId?: string; // set when sourceId is 'watch'
  note?: string; // owner's note for manual / watch items (5.10)
}

// ---------------------------------------------------------------------------
// Stored data (SPEC 6)
// ---------------------------------------------------------------------------

export interface ItemAI {
  category: Category;
  priority: Priority;
  titleZh: string; // same as title when the original is zh-TW
  bodyZh?: string; // omitted when body is absent
  summaryZh?: string[]; // only when body > 400 chars; 3–5 points
  tags: string[]; // member names, cities, event names...
  members?: Member[]; // omitted when it involves all members
  eventIds?: string[]; // ids in events.json
  topicId?: string; // id in topics.json
  model: string; // model used to generate this
}

export interface Item {
  id: string; // first 16 hex chars of SHA-1(`${sourceId}:${externalId}`)
  sourceId: SourceId;
  watchId?: string; // when sourceId is 'watch', id in config/watch.json
  url: string;
  relatedUrls?: string[]; // other outlets' URLs after news merge; the Shorts copy of a YouTube video (5.3)
  publishedAt: ISODateString;
  fetchedAt: ISODateString; // UTC

  // original
  title: string;
  body?: string; // simplified Markdown; news has only a snippet
  author?: string;
  images?: ItemImage[]; // max 4, first one is the thumbnail
  lang: Lang;
  note?: string; // owner's note for manual / watch items (5.10)
  sourceLabel?: string; // source's own label (RawItem.sourceLabel); the AI needs it on retries too (8.2)

  // AI generated; null when AI failed (retried next run)
  ai: ItemAI | null;
}

/**
 * A topic: something that lasts a while and keeps getting follow-up news,
 * e.g. "2027 巡演 台北場". The UI "pin" pins a topic, not a single item.
 */
export interface Topic {
  id: string; // alphanumeric slug, e.g. `tour-2027-taipei`; immutable
  titleZh: string;
  kind: TopicKind;
  createdAt: ISODateString;
  lastItemAt: ISODateString;
  itemIds: string[]; // newest first
  /** Latest startAt/endAt among related events. Omitted when unknown. */
  endsAt?: ISODateString;
  status: 'active' | 'ended'; // auto-set to ended 24h after endsAt
}

export interface TimedEvent {
  id: string; // hash of event content, for dedupe
  itemId: string;
  type: EventType;
  titleZh: string;
  startAt: ISODateString; // KST/JST +09:00, Taiwan +08:00
  endAt?: ISODateString;
  location?: string;
  url: string;
  confidence: 'high' | 'low'; // low → notification shows 「時間待確認」
}

export interface SourceState {
  lastSuccessAt?: ISODateString;
  lastCursor?: string; // e.g. X since_id
  consecutiveFailures: number;
  lastError?: string;
}

export interface PipelineState {
  sources: Partial<Record<SourceId, SourceState>>; // first run / new sources have no entry
  notified: {
    items: string[]; // pushed item ids (keep latest 2000)
    reminders: string[]; // `${eventId}:${offset}`
  };
  lastAlertAt?: ISODateString;
  /** AI failures per item (itemId → count, 8.4). Removed on success or after writing the fallback. */
  aiFailures?: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Config files (config/*.json)
// ---------------------------------------------------------------------------

/** config/watch.json is `WatchSource[]` (SPEC 5.10). */
export interface WatchSource {
  id: string;
  url: string; // URL pasted by the owner
  resolvedUrl?: string; // URL actually fetched (e.g. channel RSS)
  kind: WatchKind;
  title: string;
  filterByKeywords: boolean;
  selector?: string; // page kind only: watch only this block
  note?: string;
  addedAt: ISODateString;
  endsAt?: ISODateString;
  enabled: boolean;
}

/** config/keywords.json */
export interface KeywordsConfig {
  include: string[];
  memberOnlyRequiresGroupContext: boolean;
  exclude: string[];
}

/** Fields every entry in config/sources.json has. Source-specific fields vary. */
export interface SourceConfig {
  enabled: boolean;
  phase: number;
  filterByKeywords?: boolean;
  [key: string]: unknown;
}

export interface YouTubeSourceConfig extends SourceConfig {
  channelId: string;
}

export interface JpOfficialSourceConfig extends SourceConfig {
  listUrl: string;
  extraPages?: string[];
  timezone: string; // e.g. "+09:00"
}

export interface NewsSourceConfig extends SourceConfig {
  locale: { hl: string; gl: string; ceid: string };
  queries: string[];
}

/** config/sources.json — per-source configs plus global settings. */
export type SourcesConfig = {
  [K in SourceId]?: SourceConfig;
} & {
  notify: { batchThreshold: number; siteUrl: string };
  ai: { maxItemsPerRun: number; summaryMinChars: number; requestsPerMinute: number };
  news: {
    fetchOgImage: boolean;
    /** Outlets never stored (SPEC 5.8): an outlet name (case-insensitive) or a site domain (incl. subdomains). */
    excludeOutlets: string[];
  };
  images: { maxPerItem: number; minSizePx: number; refreshExpiringWithinDays: number };
};

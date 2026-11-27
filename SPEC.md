# TXT Hub — 專案規格書

> 給 Claude Code 讀的主要規格文件。實作任何功能前先讀完相關章節。
> 規格與實作衝突時，以本文件為準；需要改規格時，先在對話中提出，確認後再改這份文件。

最後更新：2026-11-27（Phase 1 第 1 步：Node 版本、AI_MODEL、10.0 標題、5.2 型別位置、note 欄位、PipelineState Partial、pnpm run fetch）

---

## 0. 一句話說明

一個**個人用**的 TXT（TOMORROW X TOGETHER）資訊入口網站：GitHub Actions 定時從各來源抓新資訊 → AI 分類、翻譯、摘要 → 存成 JSON → 靜態網站顯示，可標記已讀/未讀；緊急資訊（開賣、預購、直播）推播到 Discord。

## 1. 目標與非目標

### 目標
- G1：一個頁面看到所有來源的新資訊，依分類篩選。
- G2：每則資訊可標記已讀/未讀，預設只看未讀。
- G3：外語內容（韓文、日文、英文）預設顯示原文，按鈕切換成繁體中文全文翻譯。
- G4：長篇公告附 AI 摘要（繁體中文，3～5 點）。
- G5：有時效的資訊（售票、預購、直播、發行）即時推播到 Discord，附「加入 Google 日曆」連結。
- G6：零伺服器、近乎零成本：GitHub Actions + GitHub Pages + 免費/低價 API。

### 非目標（第一版不做）
- 多使用者、登入系統。
- 影片字幕轉錄與翻譯（列在 Phase 5，可能不做）。
- 下載或轉存圖片、影片等媒體檔（只存網址，前端直接載入遠端圖片，見 5.9）。
- 留言、按讚等社群互動。

## 2. 使用者與使用情境

- 使用者只有一人（擁有者），主要在**電腦**上看，之後支援手機。
- 情境 A：下班回家打開網站，看到「未讀 23 則」，依分類快速掃過，重要的點進去看。
- 情境 B：上班時手機收到 Discord `#緊急通知`「售票｜台北場一般售票 12/10 12:00」，點連結加進日曆。
- 情境 C：日文公告看不懂，按「翻譯全文」直接看中文；長公告先看 AI 摘要。

## 3. 系統架構

```
┌─────────────── GitHub Actions（cron，每 30 分鐘）───────────────┐
│                                                                  │
│  fetchers/*  →  normalize  →  dedupe  →  filter  →  enrich (AI)  │
│      │                                                  │        │
│      │                                                  ▼        │
│      │                                     data/*.json（commit） │
│      │                                                  │        │
│      │                                     notify → Discord      │
│      │                                                  │        │
│      └──────────── reminders（活動前提醒）──────────────┘        │
└──────────────────────────────────────────────────────────────────┘
                               │
                               ▼  （commit 觸發部署）
┌──────────── GitHub Pages：web/（Vite + React + TS）─────────────┐
│  讀取 data/*.json → 列表、篩選、已讀狀態（localStorage）          │
└──────────────────────────────────────────────────────────────────┘
```

### 技術選型
| 層 | 選擇 | 理由 |
|---|---|---|
| 語言 | TypeScript（Node.js 26，版本寫在根目錄 `package.json` 的 `engines.node`，本機與 Actions 共用） | 抓取端和前端共用型別 |
| 套件管理 | pnpm workspace（monorepo） | `packages/shared` 放共用型別 |
| 抓取 | `rss-parser`、`cheerio`、原生 `fetch` | 輕量，不需要 headless browser（Phase 3 的 Weverse 例外） |
| AI | `LLMProvider` 介面，預設 Gemini，可換 Claude | 先用免費額度，之後換模型只改環境變數 |
| 排程 | GitHub Actions `schedule` | 免費 |
| 資料儲存 | repo 內的 JSON 檔 | 不需資料庫；Phase 4 再加 Supabase |
| 前端 | Vite + React + TypeScript | 擁有者熟悉的前端工具 |
| 部署 | GitHub Pages | 免費 |
| 推播 | Discord Webhook（手機新增網址用 Discord Bot） | 擁有者已在使用；免費；可用頻道分層管理通知 |

### Repo 公開或私人
- **預設公開 repo。** 資料都是公開資訊；公開 repo 的 Actions 不限時數；免費帳號的 GitHub Pages 只支援公開 repo。
- 所有 API key 只放在 GitHub Secrets，絕對不能寫進程式碼或 commit。
- 擁有者如果要私人 repo：前端改部署到 Cloudflare Pages（免費支援私人 repo），並注意 Actions 每月 2000 分鐘的上限。

## 4. 目錄結構

```
txt-hub/
├── CLAUDE.md                  # Claude Code 的工作規則
├── SPEC.md                    # 本文件
├── package.json               # pnpm workspace root
├── pnpm-workspace.yaml
├── config/
│   ├── sources.json           # 來源清單（開關、網址、頻率）
│   ├── keywords.json          # TXT 相關關鍵字（過濾多藝人來源用）
│   └── watch.json             # 手動新增的追蹤來源（見 5.10）
├── packages/
│   ├── shared/                # 共用型別與常數
│   │   └── src/types.ts       # Item、Category、Event 等（見第 6 章）
│   ├── fetcher/               # 抓取管線（GitHub Actions 執行）
│   │   ├── src/
│   │   │   ├── index.ts       # 進入點：跑完整管線
│   │   │   ├── sources/       # 每個來源一個檔案，實作 SourceFetcher
│   │   │   ├── pipeline/      # normalize、dedupe、filter、enrich、store
│   │   │   ├── ai/            # LLMProvider 介面、gemini.ts、claude.ts、prompts.ts
│   │   │   ├── notify/        # notifier.ts、discord-webhook.ts、calendar-link.ts
│   │   │   └── reminders.ts   # 活動前提醒
│   │   └── test/
│   │       └── fixtures/      # 各來源的範例 HTML/RSS，供測試用
│   └── web/                   # 前端
│       └── src/
├── data/                      # 管線產出，由 Actions commit
│   ├── index.json             # 最新 500 則（前端首屏用）
│   ├── items/2026-11.json     # 依月份分檔的完整資料
│   ├── events.json            # 未來的時效事件（售票、直播…）
│   ├── topics.json            # 主題（釘選追蹤用，見第 6 章 Topic）
│   ├── search/YYYY-MM.json    # 搜尋用的精簡資料（見 10.4）
│   └── state.json             # 管線狀態：各來源上次抓取時間、已通知清單
└── .github/workflows/
    ├── fetch.yml              # 每 30 分鐘：抓取 + 通知 + 提醒
    ├── add-url.yml            # 手動新增網址（workflow_dispatch，見 5.10）
    └── deploy.yml             # data/ 或 web/ 變更時部署 Pages
```

## 5. 資料來源

### 5.1 總覽與分階段

| ID | 來源 | 方法 | 階段 | 難度 | 備註 |
|---|---|---|---|---|---|
| `youtube-txt` | TXT 官方 YouTube | RSS | P1 | 低 | channel_id `UCtiObj3CsEAdNU6ZPWDsddQ` |
| `youtube-hybe` | HYBE LABELS YouTube | RSS + 關鍵字過濾 | P1 | 低 | channel_id `UC3IZKseVpdzPSBaWxBxundA`，多藝人 |
| `jp-official` | txt-official.jp | HTML 爬取 | P1 | 低 | 公開頁面，不需登入 |
| `news-tw` | Google News（繁中） | RSS 搜尋 | P1 | 低 | 用來間接取得遠雄創藝等主辦單位的消息 |
| `news-kr` | Google News（韓文） | RSS 搜尋 | P1 | 低 | |
| `news-jp` | Google News（日文） | RSS 搜尋 | P1 | 低 | |
| `x-official` | X 官方帳號 | X API（按量計費） | P2 | 中 | 需付費，見 5.5 |
| `ig-farglory` | 遠雄創藝 IG | Instagram Graph API Business Discovery | P2 | 中 | 需 IG 專業帳號，見 5.6 |
| `manual`、`watch` | 擁有者手動貼上的網址 | 依網址類型自動判斷 | P1.5 | 中 | 見 5.10 |
| `kr-official` | BIGHIT MUSIC 官網 TXT 頁 | HTML 爬取 | P2 | 待確認 | 實作前先確認頁面結構 |
| `weverse` | Weverse（公告、成員貼文、直播） | 待調查 | P3 | 高 | 見 5.7 |
| `weverse-shop` | Weverse Shop | 待調查 | P3 | 高 | 見 5.7 |

### 5.2 共用介面

```ts
// packages/fetcher/src/sources/types.ts：只放 fetcher 內部的介面（SourceFetcher、FetchContext、Logger）。
// RawItem、SourceConfig 等資料型別定義在 packages/shared/src/types.ts，這裡只 import，不重複定義。
export interface SourceFetcher {
  id: SourceId;
  /** 回傳原始資料，不做 AI 處理。失敗時丟出錯誤，由管線記錄並略過此來源。 */
  fetch(ctx: FetchContext): Promise<RawItem[]>;
}

export interface FetchContext {
  since: Date;          // 上次成功抓取時間（state.json），第一次跑時為 7 天前
  config: SourceConfig; // 來自 config/sources.json
  log: Logger;
}

export interface RawItem {
  sourceId: SourceId;
  externalId: string;   // 來源內的唯一 ID（影片 ID、文章 ID、URL）
  url: string;
  title: string;
  body?: string;        // 簡化的 Markdown（格式見 10.8「全文的資料格式」）；HTML 需先轉換
  publishedAt: string;  // ISO 8601，必須帶時區
  author?: string;
  images?: ItemImage[]; // 原文附帶的圖片，見 5.9
  sourceLabel?: string; // 來源自己的分類標籤，例如 txt-official.jp 的 "[ EVENT & LIVE ]"
  watchId?: string;     // sourceId 為 'watch' 時，對應 config/watch.json 的 id
  note?: string;        // manual／watch 的使用者備註（5.10），normalize 時帶到 Item.note
}
```

**規則：**
- 一個來源失敗，不能讓整個管線失敗。用 `Promise.allSettled`，失敗的來源記到 `state.json` 的 `errors`。
- 同一來源連續失敗 3 次，在 Discord `#系統` 發一則告警（每 24 小時最多一次）。
- 所有 HTTP 請求都要帶明確的 `User-Agent`，逾時設 20 秒，失敗最多重試 2 次（指數退避）。
- 爬 HTML 的來源，請求間隔至少 1 秒，不要並發打同一個網域。

### 5.3 YouTube（P1）

- RSS：`https://www.youtube.com/feeds/videos.xml?channel_id={CHANNEL_ID}`
- 每次回傳最新 15 部影片；`externalId` = 影片 ID。
- `youtube-hybe` 是多藝人頻道：**標題**必須符合 `config/keywords.json` 才收錄。不比對描述：描述常帶其他藝人的 hashtag，例如 CORTIS 的徵選影片描述結尾有 `#TXT`。
- 判斷直播／首播：RSS 不區分。Phase 1 先用標題關鍵字判斷（`LIVE`、`라이브`、`生配信`、`Premiere`）；之後可改用 YouTube Data API 的 `liveBroadcastContent`。
- Shorts 照常收錄，網址保留 `/shorts/{id}`。同一支影片常同時發一般版和 Shorts 版：**同頻道、標題相同（統一引號、去掉 emoji，hashtag 保留）、發布時間相差 1 小時內**，就在 dedupe 階段合併成一則，一般影片當主項目，Shorts 網址放進 `relatedUrls`（與 5.8 新聞合併共用實作）。沒有對應一般影片的 Shorts 照一般項目顯示。

### 5.4 txt-official.jp（P1）

- 列表頁：`https://txt-official.jp/news`
- 文章網址格式：`https://txt-official.jp/news/{英數ID}`，例如 `/news/560179981ff5`；`externalId` = 這段 ID。
- 列表中日期格式為 `YYYY.MM.DD`，時區視為 JST（`+09:00`），時間未知時設為 `00:00`。
- 分類標籤（例如 `[ RELEASE ]`、`[ EVENT & LIVE ]`）是標題旁的**獨立元素**，存到 `sourceLabel`，交給 AI 參考。不要從標題文字切方括號：標題本身也可能以方括號開頭，例如 `[SOOBIN's Birthday Cake] …`。
- 只抓列表第一頁（10 則）：第 2 頁以後要按 JavaScript 按鈕才會載入，網址沒有頁碼。第一頁 10 則全部在抓取範圍內時記一則 warn（可能漏掉更舊的文章）。
- 新文章要再抓內頁，取得 `body`（長公告需要摘要）。
- 也可以監看 `/schedule` 和 `/ticket`（P1 可選）。
- 實作時先把列表頁和一篇內頁存成 `test/fixtures/`，寫 parser 測試，再接真實網路。

### 5.5 X（P2）

- 帳號（實作前確認仍在使用）：`@TXT_bighit`（官方）、`@TXT_members`（成員）、`@TXT_bighit_jp`（日本官方）。
- 方法：**X 官方 API，按量付費**。讀取貼文每則約 US$0.005（以官方定價頁為準）。估算：3 個帳號每天共 30 則 → 每月約 900 則 → 約 US$4.5。
- 不使用 cookie 爬蟲或 Nitter 類工具：會綁住真實帳號，有被鎖的風險，而且常常失效。
- 用 `since_id` 只抓新貼文，避免重複計費。
- 環境變數：`X_BEARER_TOKEN`。在 X Developer Console 設定消費上限（建議 US$10/月）。

### 5.6 遠雄創藝（P1 間接、P2 直接）

遠雄創藝是台灣的演唱會主辦單位，消息主要發在 IG 和 FB。

- **P1：用新聞間接取得。** `news-tw` 查詢字串包含：
  - `TXT 演唱會 台灣`、`TOMORROW X TOGETHER 台北`、`투모로우바이투게더 대만`、`遠雄創藝 TXT`
- **P2：Instagram Graph API Business Discovery。**
  - 前提：擁有者有一個 IG 專業帳號（商業或創作者），並連結到一個 Facebook 粉專；在 Meta for Developers 建立 App，取得長效 access token。
  - 請求：`GET /{OWN_IG_USER_ID}?fields=business_discovery.username(farglory_creative){media{caption,permalink,timestamp,media_url,media_type}}`
  - 實作前先在 Graph API Explorer 實測一次，確認目前可用的欄位。
  - Token 約 60 天到期：實作 refresh，並在到期前 7 天在 Discord `#系統` 提醒。
- **FB 粉專不做：** 讀取別人粉專的公開內容需要 Meta 審核的權限，個人專案很難通過。
- 遠雄創藝會發很多其他藝人的消息：caption 必須符合 `keywords.json` 才收錄。

### 5.7 Weverse 與 Weverse Shop（P3，需要先調查）

Weverse 沒有官方公開 API。過去的非官方套件在 Weverse 改版後失效過。

**開工前先做一個調查任務（spike），產出一份 `docs/weverse-spike.md`，回答：**
1. `https://weverse.io/txt/notice` 不登入能否看到公告列表？內容是伺服器渲染，還是由 JS 呼叫 API 取得？
2. 如果需要登入：用擁有者自己的帳號，以 Playwright 登入後取得 session，能撐多久才需要重新登入？
3. 成員貼文（Artist 分頁）與直播（LIVE）能否用同樣的方式取得？
4. Weverse Shop 的 TXT 商品列表，是否有公開可讀的資料？
5. 以上每一項的風險（帳號被鎖、違反服務條款），以及建議做法。

調查結果確認之前，**不要寫任何會用擁有者 Weverse 帳號登入的程式。**

替代方案（調查失敗時）：Weverse 的重要公告和商品開賣，通常也會發在 X 官方帳號，P2 的 X 來源可以涵蓋大部分內容。

### 5.8 Google News RSS（P1）

- 網址格式：`https://news.google.com/rss/search?q={URL編碼查詢}&hl={語言}&gl={地區}&ceid={地區}:{語言}`
  - 繁中：`hl=zh-TW&gl=TW&ceid=TW:zh-Hant`
  - 韓文：`hl=ko&gl=KR&ceid=KR:ko`
  - 日文：`hl=ja&gl=JP&ceid=JP:ja`
- 查詢字串放在 `config/sources.json`，擁有者可以自行增減。
- 新聞只存標題、來源媒體、摘要片段和連結，**不抓全文**（版權考量）。
- 排除的媒體：`config/sources.json` 的 `news.excludeOutlets`，每一項是媒體名稱（`<source>` 的文字，不分大小寫、完全相同）或網站網域（`<source url>` 的網域，含子網域）。用來擋掉不是新聞的來源，例如轉載 X 貼文的網站（來源網站是 `t.co`）。
- 同一則新聞會被多家媒體報導：48 小時內，標題正規化後相似度高於 0.8 的，合併成一則，在 `relatedUrls` 列出其他媒體連結。

### 5.9 圖片與縮圖

**原則：只存圖片網址，前端直接載入遠端圖片，不下載、不轉存、不重新上傳。**

| 來源 | 取圖方式 | 注意 |
|---|---|---|
| YouTube | RSS 的 `media:thumbnail`；或直接用 `https://i.ytimg.com/vi/{videoId}/hqdefault.jpg` | `kind: 'video'`，長度 RSS 沒有，Phase 1 省略 |
| txt-official.jp | 內文的 `<img>`，最多 4 張，第一張當縮圖；`og:image` 只在 `og:url` 是文章本身時才用（目前每篇內頁的 `og:image` 都是全站分享圖） | 相對路徑要轉成絕對網址；內文沒有圖片就不顯示縮圖 |
| X | API 請求加 `expansions=attachments.media_keys`、`media.fields=url,preview_image_url,width,height,duration_ms` | 照片用 `url`，影片用 `preview_image_url` |
| Instagram | Business Discovery 的 `media_url`（照片）、`thumbnail_url`（影片，需在 fields 加上） | **CDN 網址會過期**：存 `expiresAt`（抓取時間 + 3 天），見下方 |
| Google News | RSS 通常沒有圖。可選：對每則新聞只抓原文頁的 `<head>`，取 `og:image` | 只讀 `<head>`（讀到 `</head>` 就中斷連線），不抓內文；config `news.fetchOgImage` 預設關閉 |
| Weverse | Phase 3 調查時一併確認 | |

- 一則最多存 4 張。超過的略過。
- 過濾掉明顯不是內容圖的：寬或高小於 100px、網址含 `logo`、`icon`、`avatar`、`emoji`。
- **會過期的網址**：管線每次執行時，對 `expiresAt` 在 24 小時內、且 `publishedAt` 在 14 天內的項目重新取得網址。超過 14 天的就讓它過期，前端顯示佔位圖。
- 網址必須是 `https://`。

### 5.10 手動新增網址（P1.5）

擁有者可以主動貼上自動來源沒涵蓋的網址：聯名活動、線下活動頁、其他頻道的節目等。

#### 兩種模式
| 模式 | 用途 | 結果 |
|---|---|---|
| `link`：只加這一則 | 一篇公告、一部影片、一個活動頁 | 建立一則 Item（`sourceId: 'manual'`），之後不再檢查 |
| `watch`：持續追蹤 | 一個頻道、播放清單、會更新的活動頁 | 寫入 `config/watch.json`，之後每次管線執行都檢查 |

#### 網址類型判斷（`packages/fetcher/src/manual/detect.ts`）
| 類型 | 判斷 | `link` 怎麼處理 | `watch` 怎麼處理 |
|---|---|---|---|
| YouTube 影片 | `youtube.com/watch?v=`、`youtu.be/`、`/shorts/` | oEmbed（`https://www.youtube.com/oembed?url=...&format=json`）取標題與縮圖 | 不支援，改用 `link` |
| YouTube 頻道 | `youtube.com/@handle`、`/channel/UC...` | 不支援，改用 `watch` | 抓頻道頁，從 `<link rel="alternate" type="application/rss+xml">` 取得 RSS 網址，之後照 5.3 處理 |
| YouTube 播放清單 | `list=` 參數 | 不支援，改用 `watch` | RSS：`https://www.youtube.com/feeds/videos.xml?playlist_id={id}` |
| RSS／Atom | 回應的 Content-Type 是 XML，或頁面 `<head>` 有 RSS 連結 | — | 照一般 RSS 處理 |
| X 貼文 | `x.com/*/status/*` | Phase 2 有 X API 時用 API 取得；之前只存網址和使用者填的備註 | 不支援 |
| 一般網頁 | 其他 | 讀 `og:title`、`og:description`、`og:image`、`article:published_time`；抓主要內文給 AI 翻譯與摘要 | **頁面變動追蹤**，見下方 |

#### 一般網頁的變動追蹤
- 每 6 小時檢查一次（不要每 30 分鐘打同一個網站）。
- 抽出主要內文（用 `@mozilla/readability`，或使用者指定的 CSS selector），正規化空白後算 hash，跟上次比較。
- 有變動時，建立一則新 Item：標題「頁面更新：{頁面標題}」，並請 AI 用 3 點以內說明**新增或改動了什麼**（輸入新舊兩版內文）。
- 舊版內文存在 `data/watch-snapshots/{watchId}.txt`，只保留最新一版。
- 頁面連續 3 次抓取失敗，在側欄的追蹤清單標示「無法讀取」，並在 Discord `#系統` 發一則告警。
- 可設定結束日期（`endsAt`），過了就自動停止追蹤，例如活動結束後。

#### 資料格式
```ts
// config/watch.json：WatchSource[]
export interface WatchSource {
  id: string;               // 自動產生
  url: string;              // 使用者貼上的原始網址
  resolvedUrl?: string;     // 實際抓取的網址（例如頻道的 RSS）
  kind: 'youtube-channel' | 'youtube-playlist' | 'rss' | 'page';
  title: string;            // 自動取得，可在前端改名
  filterByKeywords: boolean;// 非 TXT 專屬的來源（綜藝節目頻道）設為 true，只收錄符合 keywords.json 的內容
  selector?: string;        // page 類型可選：只看頁面中這個區塊
  note?: string;            // 使用者備註
  addedAt: string;
  endsAt?: string;
  enabled: boolean;
}
```
- `manual` 的 Item 不套用關鍵字過濾（使用者主動加的，一定要收錄）。
- `manual` 的 Item，AI 判定的 `priority` 最低為 `normal`。
- 使用者填的備註，放進 Item 的 `ai.tags` 之外，另外存 `note` 欄位，前端顯示在卡片上。

#### 兩種新增入口
**入口 A：網頁上的「新增網址」按鈕（主要）**
- 前端是靜態網站，不能直接寫入 repo，所以透過 GitHub API 觸發 workflow：
  `POST /repos/{owner}/{repo}/actions/workflows/add-url.yml/dispatches`，inputs：`url`、`mode`、`filterByKeywords`、`note`、`endsAt`。
- 需要擁有者建立一個 **fine-grained personal access token**：只授權這一個 repo，權限只開 `Actions: Read and write`。第一次使用時在前端設定頁貼上，存在 localStorage。
  - 設定頁要說明：這個 token 只存在這台電腦的瀏覽器；建議設定 90 天到期；外洩時到 GitHub 撤銷即可，影響範圍只有觸發這個 repo 的 workflow。
  - token 不能放進程式碼、URL query string 或任何會 commit 的地方。
- `add-url.yml` 執行：判斷類型 → `link` 就抓取、AI 處理、寫入 `data/`；`watch` 就寫入 `config/watch.json`，並立刻抓一次 → commit → 觸發部署。
- 前端送出後，在列表最上方顯示一張「處理中」的暫時卡片（存在 localStorage），寫明「約 1～3 分鐘後出現」；前端定時重新讀取資料時，找到同一網址的 Item 就移除暫時卡片。超過 10 分鐘還沒出現，顯示「處理失敗，查看 Actions 紀錄」連結。

**入口 B：貼到 Discord 的 `#新增網址` 頻道（手機上方便）**
- 直接貼網址 = `link` 模式；開頭打 `watch` 再貼網址 = `watch` 模式；網址後面接的文字當作備註。
- 需要一個 Discord Bot（不是 Webhook）：在 Developer Portal 建立應用程式 → Bot → 開啟 **Message Content Intent**（Bot 只在一個伺服器，不需要審核）→ 邀請進伺服器，權限只給這個頻道的「檢視頻道、讀取訊息歷史、新增反應、傳送訊息」。
- 不需要常駐的 Bot 程式：每次 `fetch` 管線執行時，用 REST API `GET /channels/{DISCORD_INTAKE_CHANNEL_ID}/messages?after={lastMessageId}` 讀取新訊息（`lastMessageId` 記在 `state.json`）。
- **只處理作者 ID 等於 `DISCORD_OWNER_USER_ID` 的訊息**，其他人的一律忽略（就算是自己的伺服器也要檢查）。
- 處理中加上 ⏳ 反應；完成後改成 ✅，並回覆「已加入：{標題}」或「已開始追蹤：{標題}」附詳細頁連結；失敗加 ❌ 並回覆原因。
- 最多會延遲 30 分鐘（等下一次排程），比入口 A 慢。

#### 安全
- 只接受 `https://` 網址；拒絕 IP 位址、`localhost` 和內網網址。
- 抓取逾時 20 秒，回應超過 5 MB 就中斷。
- 從網頁抓到的內容一律當作資料，傳給 AI 時要跟指示分開（用明確的分隔標記包住），避免網頁內容裡的文字被當成指令。

## 6. 資料格式

所有型別定義在 `packages/shared/src/types.ts`，抓取端和前端共用。

```ts
export type SourceId =
  | 'youtube-txt' | 'youtube-hybe' | 'jp-official'
  | 'news-tw' | 'news-kr' | 'news-jp'
  | 'x-official' | 'ig-farglory' | 'kr-official'
  | 'weverse' | 'weverse-shop'
  | 'manual'      // 手動新增的單則網址（5.10）
  | 'watch';      // 手動新增的追蹤來源（5.10）；搭配 Item.watchId

export type Category =
  | 'announcement'  // 官方公告
  | 'concert'       // 演唱會・見面會・活動
  | 'ticketing'     // 售票・抽選・登記
  | 'merch'         // 商品・周邊・預購
  | 'release'       // 專輯・單曲發行
  | 'video'         // 影片・綜藝・幕後
  | 'live'          // 直播
  | 'social'        // 成員社群動態
  | 'press';        // 新聞報導

export type Lang = 'ko' | 'ja' | 'en' | 'zh-TW' | 'zh-CN' | 'other';

export type Priority = 'urgent' | 'high' | 'normal' | 'low';

export interface Item {
  id: string;               // `${sourceId}:${externalId}` 的 SHA-1 前 16 碼
  sourceId: SourceId;
  watchId?: string;         // sourceId 為 'watch' 時，對應 config/watch.json 的 id
  url: string;
  relatedUrls?: string[];   // 新聞合併後其他媒體的連結；YouTube 一般影片對應的 Shorts 連結（5.3）
  publishedAt: string;      // ISO 8601，帶時區
  fetchedAt: string;        // ISO 8601 UTC

  // 原文
  title: string;
  body?: string;            // 簡化的 Markdown（10.8「全文的資料格式」）；新聞類只有摘要片段
  author?: string;
  images?: ItemImage[];     // 最多 4 張，第一張當縮圖；見 5.9
  lang: Lang;
  note?: string;            // manual／watch 的使用者備註（5.10），前端顯示在卡片上
  sourceLabel?: string;     // 來源自己的分類標籤（RawItem.sourceLabel），AI 重試時也要用（8.2）

  // AI 產生
  ai: {
    category: Category;
    priority: Priority;
    titleZh: string;        // 標題的繁中翻譯（原文是繁中時與 title 相同）
    bodyZh?: string;        // 全文繁中翻譯；body 不存在時省略
    summaryZh?: string[];   // body 超過 400 字才產生，3～5 點；YouTube 影片不產生（8.3）
    tags: string[];         // 例如成員名、城市、活動名
    members?: Member[];     // 涉及的成員；全員時省略
    eventIds?: string[];    // 從內容抽出的時效事件，對應 events.json
    topicId?: string;       // 所屬的「主題」，對應 topics.json；不屬於任何持續中的事時省略
    model: string;          // 產生時使用的模型名稱
  } | null;                 // AI 失敗時為 null，下次執行重試
}

/**
 * 主題：一件會持續一段時間、陸續有新消息的事。
 * 例如「2027 巡演 台北場」「2027 年曆組合預購」「日本粉絲見面會」。
 * 前端的「釘選」是釘選主題，不是釘選單則資訊。
 */
export interface Topic {
  id: string;               // 英數 slug，例如 `tour-2027-taipei`；建立後不可變
  titleZh: string;          // 例如「2027 巡演 台北場」
  kind: 'concert' | 'merch' | 'release' | 'fanmeeting' | 'broadcast' | 'other';
  createdAt: string;
  lastItemAt: string;       // 最新一則相關資訊的時間
  itemIds: string[];        // 由新到舊
  /** 主題結束時間：取相關事件中最晚的 startAt/endAt。未知時省略。 */
  endsAt?: string;
  status: 'active' | 'ended'; // endsAt 過後 24 小時，管線自動改成 ended
}

export interface ItemImage {
  url: string;              // 遠端圖片網址（熱連結，不下載）
  width?: number;
  height?: number;
  kind: 'photo' | 'video';  // video：影片封面，前端疊播放圖示
  durationSec?: number;     // 影片長度（有的話）
  expiresAt?: string;       // 會過期的 CDN 網址（例如 IG），見 5.9
}

export type Member = 'SOOBIN' | 'YEONJUN' | 'BEOMGYU' | 'TAEHYUN' | 'HUENINGKAI';

export type EventType =
  | 'ticket_sale'   // 售票開賣
  | 'ticket_lottery'// 抽選・登記期間
  | 'preorder'      // 商品預購
  | 'live_stream'   // 直播
  | 'concert'       // 演出日
  | 'release'       // 發行日
  | 'broadcast'     // 電視・網路節目播出
  | 'other';

export interface TimedEvent {
  id: string;               // 事件內容 hash，避免重複
  itemId: string;           // 來源 Item
  type: EventType;
  titleZh: string;          // 例如「台北場一般售票」
  startAt: string;          // ISO 8601，帶時區（KST/JST 都是 +09:00，台灣 +08:00）
  endAt?: string;           // 有期間的事件（抽選、預購）
  location?: string;
  url: string;              // 售票頁或公告頁
  confidence: 'high' | 'low'; // AI 對時間解析的把握；low 時通知上要標「時間待確認」
}

export interface PipelineState {
  sources: Partial<Record<SourceId, { // Partial：第一次執行或新來源還沒有紀錄
    lastSuccessAt?: string;
    lastCursor?: string;    // 例如 X 的 since_id
    consecutiveFailures: number;
    lastError?: string;
  }>>;
  notified: {
    items: string[];        // 已推播的 item id（保留最近 2000 筆）
    reminders: string[];    // `${eventId}:${offset}`，避免重複提醒
  };
  lastAlertAt?: string;     // 來源故障告警的時間
  /** AI 處理失敗的次數（itemId → 次數，8.4）。成功或寫入 fallback 後刪除。 */
  aiFailures?: Record<string, number>;
}
```

### 使用者狀態（前端）：已讀、收藏、釘選

```ts
// packages/web/src/store/userState.ts
export interface UserState {
  read: Record<string, string>;        // itemId → readAt ISO
  bookmarks: Record<string, {          // itemId → 收藏資訊
    at: string;                        // 收藏時間 ISO
    month: string;                     // item 的 publishedAt 年月，例如 "2026-11"，用來補載入
  }>;
  pins: Record<string, {               // topicId → 釘選資訊
    pinnedAt: string;
    seenUntil: string;                 // 使用者最後一次看過這個釘選的時間；之後的相關資訊算「新動態」
  }>;
}

export interface UserStateStore {
  get(): UserState;
  setRead(itemId: string, read: boolean): void;
  markAllRead(itemIds: string[]): void;
  setBookmark(itemId: string, on: boolean): void;
  pin(topicId: string): void;
  unpin(topicId: string): void;
  markPinSeen(topicId: string): void;
  subscribe(cb: () => void): () => void;
}
```
- Phase 1 實作 `LocalStorageUserStateStore`，key 為 `txthub:state:v1`。
- 讀寫 localStorage 都要包 try/catch；壞掉時退回記憶體內狀態，不能讓頁面掛掉。
- Phase 4 新增 `SupabaseUserStateStore`，其他程式碼不需要改。
- 提供「匯出／匯入」（JSON 檔），作為換裝置前的過渡方案。**收藏是長期資料，匯出功能 Phase 1 就要做。**
- 收藏的項目，不受 `index.json` 只保留 500 則的限制：前端依 `bookmarks[id].month` 去 `items/YYYY-MM.json` 補載入。

### 檔案大小控制
- `data/index.json`：只放最新 500 則，前端首屏只載入這個檔案。
- `data/items/YYYY-MM.json`：依 `publishedAt` 分月儲存全部資料，前端捲到底時再載入更早的月份。
- `events.json`：只保留 `startAt`（或 `endAt`）在 7 天前之後的事件。

## 7. 處理管線

`packages/fetcher/src/index.ts` 依序執行：

1. **load**：讀取 `state.json`、`config/*.json`。
2. **fetch**：並行跑所有啟用的來源（不同網域可並行，同一網域依序）。
3. **normalize**：`RawItem` → `Item`（`ai: null`），偵測語言，HTML 轉純文字，時間轉成帶時區的 ISO 字串。
4. **dedupe**：`id` 已存在於 `data/` 的略過；新聞做相似標題合併（5.8）。
5. **filter**：多藝人來源（`youtube-hybe`、`ig-farglory`、新聞）套用 `keywords.json`。
6. **enrich**：對 `ai === null` 的項目呼叫 AI（第 8 章）。一次最多處理 30 則，超過的留到下次。
6.5 **topics**：依 AI 回傳的 `topic` 更新 `topics.json`（新增主題、把 item 加進既有主題、重算 `endsAt`），並把過期主題改成 `ended`。`ended` 超過 60 天的主題從檔案移除（item 上的 `topicId` 保留）。
7. **store**：寫入 `data/`，更新 `state.json`。
8. **notify**：依第 9 章規則推播。
9. **reminders**：檢查 `events.json`，發送活動前提醒。
10. Actions 執行 `git commit` 並 push（沒有變更時不 commit）。

**本機執行：** `pnpm run fetch` 跑完整管線；`pnpm run fetch --source jp-official --dry-run` 只跑單一來源、不寫檔、不推播。開發時一律先用 `--dry-run`。
（必須寫 `pnpm run fetch`：`pnpm fetch` 是 pnpm 的內建指令，會去預先下載套件，不會執行管線。）

## 8. AI 處理

### 8.1 Provider 抽象

```ts
export interface LLMProvider {
  name: string;
  /** 回傳符合 schema 的 JSON。實作需處理重試與 JSON 解析失敗。 */
  generateJSON<T>(opts: { system: string; user: string; schema: JSONSchema }): Promise<T>;
}
```
- 環境變數：`AI_PROVIDER`（`gemini` | `claude`）、`AI_MODEL`、`GEMINI_API_KEY`、`ANTHROPIC_API_KEY`。
- **模型名稱只從環境變數 `AI_MODEL` 讀取**，不寫死在程式碼裡，`config/` 也不放預設值。擁有者從 Google AI Studio 或 Anthropic Console 挑當下的 Flash／Haiku 等級模型，設成 Actions Variable。
- 沒有設定 `AI_MODEL` 時，管線直接失敗，並在 Discord `#系統` 發一則訊息說明缺少 `AI_MODEL`（只說明缺少哪個變數，不印出任何環境變數的值）。
- Gemini 免費方案有每分鐘、每日請求上限：管線要依 429 回應的建議時間退避重試，並控制每分鐘請求數。
- 注意：Gemini 免費方案的資料可能會被用來改進 Google 的產品。這個專案只處理公開資訊，可以接受。

### 8.2 單則處理（一次呼叫完成）

輸入：`title`、`body`、`sourceId`、`sourceLabel`、`publishedAt`、今天日期（Asia/Taipei），以及**目前所有 `active` 主題的 `id` 與 `titleZh` 清單**。

輸出 JSON schema：
```json
{
  "category": "announcement | concert | ticketing | merch | release | video | live | social | press",
  "priority": "urgent | high | normal | low",
  "titleZh": "string",
  "bodyZh": "string | null",
  "summaryZh": ["string"] ,
  "tags": ["string"],
  "members": ["SOOBIN | YEONJUN | BEOMGYU | TAEHYUN | HUENINGKAI"],
  "events": [{
    "type": "ticket_sale | ticket_lottery | preorder | live_stream | concert | release | broadcast | other",
    "titleZh": "string",
    "startAt": "ISO 8601 with offset",
    "endAt": "ISO 8601 with offset | null",
    "location": "string | null",
    "url": "string | null",
    "confidence": "high | low"
  }],
  "topic": {
    "match": "existing | new | none",
    "id": "既有主題的 id，或新主題的英數 slug",
    "titleZh": "新主題才需要",
    "kind": "concert | merch | release | fanmeeting | broadcast | other"
  }
}
```

**主題判斷規則（寫進 prompt）：**
- 這則資訊和清單中某個主題講的是同一件事（同一場巡演的同一城市、同一個商品、同一張專輯）→ `existing`。
- 是一件**會持續一段時間、之後還會有後續消息**的新事情（新演出、新商品預購、新專輯）→ `new`。
- 一次性的內容（一般影片、成員日常貼文、單純的新聞轉載）→ `none`。
- 拿不準時選 `none`，不要硬套進既有主題。寧可少歸類，不要歸錯。
- 同一場巡演的不同城市是不同主題（台北場和東京場分開），方便只釘選關心的城市。

### 8.3 Prompt 要點（寫在 `ai/prompts.ts`）
- 翻譯成**台灣繁體中文**，使用台灣用語（例如「演唱會」「周邊」「預購」「抽選」）。
- 成員名維持英文大寫（SOOBIN、YEONJUN、BEOMGYU、TAEHYUN、HUENINGKAI），團名用 TXT，粉絲名用 MOA。
- 專輯名、歌名、節目名保留原文，必要時括號附中文。
- **不要補充原文沒有的資訊**；時間不明確時，`confidence` 設為 `low`。
- 韓國、日本時間都是 `+09:00`，台灣是 `+08:00`；原文沒寫時區時，依來源推斷（韓國來源 KST、日本來源 JST）。
- `priority` 規則：
  - `urgent`：72 小時內的售票、抽選截止、預購開始或截止、直播；台灣場的任何新演出公告。
  - `high`：新巡演或新演出公告（非台灣）、新專輯公告、重要官方公告。
  - `normal`：一般影片、成員貼文。
  - `low`：新聞重複報導、轉載。
- `summaryZh` 只有在原文超過 400 字時才產生；否則回傳空陣列。
- YouTube 影片（`youtube-txt`、`youtube-hybe`，以及 YouTube 類型的 `manual`／`watch`）一律不產生 `summaryZh`：說明文字大多是固定的社群連結，摘要沒有意義。說明文字仍照常翻譯。

### 8.4 失敗處理
- JSON 解析失敗：重試 1 次並附上錯誤訊息；仍失敗就把 `ai` 留成 `null`，下次再試。
- 同一則連續失敗 3 次：寫入 `ai = { category: 'announcement', priority: 'normal', titleZh: title, model: 'fallback', ... }`，不再重試。

## 9. 通知與提醒

### 9.1 Discord

#### 頻道配置（擁有者自己的私人伺服器「TXT Hub」）
| 頻道 | 用途 | 發送方式 | 建議通知設定 |
|---|---|---|---|
| `#緊急通知` | `urgent` 項目、活動前提醒 | Webhook `DISCORD_WEBHOOK_URGENT` | 所有訊息都通知 |
| `#新消息` | `high` 項目 | Webhook `DISCORD_WEBHOOK_NEWS` | 靜音，有空再看 |
| `#系統` | 來源故障、token 即將到期、處理失敗 | Webhook `DISCORD_WEBHOOK_SYSTEM` | 靜音 |
| `#新增網址` | 擁有者貼網址給系統（5.10 入口 B） | Bot 讀取 | — |

- 頻道的通知響不響，交給 Discord 自己的頻道通知設定，所以**不需要實作安靜時段**（移除原本的 quiet hours 設定）。
- 推播條件：`urgent` 送 `#緊急通知`，`high` 送 `#新消息`，且 id 不在 `state.notified.items` 中。
- 第一次執行（`state.json` 不存在）**不推播**，只建立資料，避免一次湧入大量通知。
- 一次執行中同一頻道超過 5 則：前 5 則照發，其餘合併成一則「另有 N 則新消息」並附網站連結。
- 推播模組做成介面，之後要換管道只要新增實作：
  ```ts
  export interface Notifier {
    send(channel: 'urgent' | 'news' | 'system', msg: NotifyMessage): Promise<void>;
  }
  ```
  Phase 1 只實作 `DiscordWebhookNotifier`。

#### 訊息格式（Webhook + embed）
- `POST {webhookUrl}?wait=true`，body 用 `embeds`（一則訊息最多 10 個 embed；一次只放 1 個，比較好讀）。
- `allowed_mentions: { parse: [] }`：避免內容裡的 `@everyone` 之類的文字真的去標記人。
- 文字中的 Markdown 特殊字元（`* _ ~ \` > |`）要 escape，避免原文裡的符號把格式弄亂。
- embed 欄位：
  | 欄位 | 內容 |
  |---|---|
  | `title` | `「售票」TXT 台北場一般售票`（分類名稱 + `titleZh`），最多 256 字 |
  | `url` | 網站上這則的詳細頁 `https://{pages網址}/#/item/{id}` |
  | `description` | 摘要第一點，或 `bodyZh` 前 200 字；最後一行放連結：`[開啟原文]({url}) ・ [加入 Google 日曆]({calendarUrl})` |
  | `color` | 依分類：ticketing `0xC2410C`、live `0xDC2626`、concert `0x7C3AED`、merch `0xDB2777`、release `0xD97706`、announcement `0x4F46E5`、其他 `0x64748B` |
  | `fields` | 有事件時：`時間`（台灣時間，原時區不同時附上原時區）、`地點`；`inline: true` |
  | `thumbnail.url` | `images[0].url`（有的話） |
  | `footer.text` | 來源名稱 + 語言 |
  | `timestamp` | `publishedAt` |
- `confidence: low` 的事件，時間欄位後面加「（時間待確認）」。
- Webhook 速率限制：收到 429 時依 `retry_after` 等待後重試；連續發送之間至少間隔 500ms。

### 9.2 加入日曆
- 產生 Google 日曆範本連結（點一下就開啟新增活動畫面，不需要 API 授權）：
  `https://calendar.google.com/calendar/render?action=TEMPLATE&text={標題}&dates={開始}/{結束}&details={說明與原文連結}&location={地點}`
  - `dates` 使用 UTC 格式 `YYYYMMDDTHHmmssZ`；沒有結束時間時，預設 +1 小時。
- 另外產生 `data/events.ics`（iCalendar 格式），擁有者可以訂閱。注意：Google 日曆更新訂閱的頻率很慢（可能超過半天），所以**主要提醒靠 Discord**，`.ics` 只是輔助。

### 9.3 活動前提醒
- 每次管線執行時，檢查 `events.json`：
  - `ticket_sale`、`ticket_lottery` 截止、`preorder`：開始前 24 小時、前 1 小時各提醒一次。
  - `live_stream`：開始前 1 小時提醒一次。
  - 其他類型：前 24 小時提醒一次。
- 用 `state.notified.reminders` 記錄 `${eventId}:${offset}`，避免重複。
- GitHub Actions 的排程可能延遲數分鐘到數十分鐘：提醒的判斷用「時間窗」（例如距離開始 0～90 分鐘內，且還沒發過 1 小時提醒，就發送），不要用精確的時間點比對。
- 前端和 Discord 通知的說明文字都要提醒使用者：**搶票請自己另設手機鬧鐘**，不要只依賴這個系統。

## 10. 前端

### 10.0 頁面與路由
| 路由 | 頁面 | 用途 |
|---|---|---|
| `#/` | **首頁** | 打開網站的預設頁。只放最重要的資訊和最新幾則，一眼看完 |
| `#/all` | **全部資訊** | 完整列表：篩選、搜尋、收藏、新增網址（10.1） |
| `#/pins` | **釘選** | 釘選追蹤的主題（10.5） |
| `#/bookmarks` | **收藏** | 所有收藏（F12） |
| `#/item/{id}` | **詳細內容** | 單則資訊的全文、圖片、摘要、相關資訊（10.8） |

- 用 hash 路由（GitHub Pages 不支援伺服器端路由）。篩選條件接在後面，例如 `#/all?source=yt&cat=ticketing`。
- 兩個頁面共用同一份資料和使用者狀態，切換時不重新載入。

**頁面之間的入口（不要只靠頁尾的「查看全部資訊」）：**
| 入口 | 位置 | 跳到 |
|---|---|---|
| 頂部分頁列 | 兩個頁面都有：首頁／全部資訊（附未讀數）／收藏／釘選 | 對應的頁面或區塊；目前所在的分頁加底線並設 `aria-current="page"` |
| 區塊標題的「查看全部 →」 | 首頁每個區塊 | 「重要」→ `#/all?priority=urgent`；「即將到來」→ `#/all?view=events`；「最新」→ `#/all` |
| 點任一則資訊 | 首頁與全部資訊頁的每張卡片、每一列 | `#/item/{id}` 詳細內容頁，並自動標為已讀 |
| 釘選主題 | 首頁「重要」區塊裡有新動態的釘選主題 | `#/pins` |
| 來源圖示 | 來源圖示列 | `#/all?source={group}` |
| 搜尋、新增網址按鈕 | 首頁右上角 | `#/all?focus=search`、`#/all?dialog=add-url` |
| 鍵盤 | 任何頁面 | `g h` 首頁、`g a` 全部資訊、`g b` 收藏、`/` 搜尋 |

- 首頁「最新」列表每一列分成兩個點擊區：左邊的圓點切換已讀（獨立的 `<button>`，有 `aria-label`），其餘部分是連結。
- 從首頁點進全部資訊頁後，瀏覽器的「上一頁」要能回到首頁原本的捲動位置。
- Phase 4 手機版：分頁列改成畫面底部的分頁列。

**首頁內容（由上到下）：**
1. 頂部分頁列（見下方「頁面之間的入口」），下方標題：「11/27（五）· 未讀 N 則，其中 M 則需要注意」。
2. **來源圖示列**（10.7，只出現在首頁）。
3. 兩欄：
   - 左「重要」：未讀的 `urgent` 項目（最多 3 則），加上**有新動態的釘選主題**（每個一行，顯示新動態數）。
   - 右「即將到來」：72 小時內的事件，最多 3 個。
   - 兩者都沒有時，這一列整個不顯示。
4. **最新 N 則**：精簡列表，每列只有未讀圓點、縮圖（96×54）、中文標題（單行，超過截斷）、分類、來源與時間。N 預設 8，可在設定改。點標題進到全部資訊頁的那一則；點圓點切換已讀。
5. 底部「查看全部資訊（N 則未讀）→」。

首頁**不放**：側欄、篩選器、AI 摘要、翻譯切換、收藏和釘選按鈕。這些都在全部資訊頁。

### 10.1 全部資訊頁的結構

**原則：第一屏就要看到資訊卡。** 列表上方不放任何大區塊。

- 頂部：單排標題列（Logo、分頁列、搜尋框、新增網址），高度 56px。
- 列表標題列：「最新資訊 N 則 · 未讀 M」，右側「只看未讀」切換和「全部標為已讀」。
- 側欄（由上到下）：即將到來（精簡清單，最多 3 筆）、收藏、分類、來源（附未讀數）、我追蹤的來源、成員。
- 釘選追蹤不放在這頁，改成獨立的 `#/pins` 分頁；分頁列上的「釘選」旁顯示新動態數（見 10.5）。
- 卡片：標題顯示原文（`title`）。內文最多顯示 3 行（`line-clamp`）；有 AI 摘要的長公告，卡片上顯示摘要、不顯示內文。卡片上有「閱讀全文」按鈕，點標題或「閱讀全文」都進到詳細內容頁。

畫面以設計稿為準（首頁、全部資訊、詳細內容三個畫板），檔案在 `docs/design/`，實作前先讀 `docs/design/README.md`。

### 10.2 功能需求
- F1：列表依 `publishedAt` 由新到舊排序；`urgent` 置頂（只限未讀的）。
- F2：未讀項目左側有圓點；點擊標題或「閱讀全文」進入詳細內容頁（10.8）並自動標為已讀。「開啟原文」才開新分頁到原網站。
- F3：每則有「標為已讀／未讀」的切換鈕。
- F4：「翻譯全文」按鈕切換顯示 `bodyZh`，卡片標題也跟著換成 `titleZh`；預設顯示原文。原文已是繁中時隱藏此按鈕。
- F5：有 `summaryZh` 時顯示「AI 摘要」，預設展開。
- F6：篩選：分類（單選）、來源（多選）、成員（多選）、只看未讀；篩選條件存在 URL query string，方便加入書籤。
- F7：「即將到來」區塊顯示 7 天內的事件，附倒數時間和「加入日曆」按鈕。
- F8：鍵盤快捷鍵：`j`／`k` 上下移動、`m` 切換已讀、`t` 切換翻譯、`o` 開啟原文。
- F9：前端每 5 分鐘重新抓一次 `index.json`（不重新整理頁面），有新資料時顯示「有 N 則新資訊」提示列。
- F10：時間顯示為相對時間（「2 小時前」），滑過時顯示完整的台灣時間。
- F11：**搜尋**（見 10.4）。頂部搜尋框，快捷鍵 `/` 聚焦。
- F12：**收藏**：每則卡片有收藏按鈕（星號）；左側選單有「收藏」入口，列出所有收藏，依收藏時間排序。收藏不受「只看未讀」影響。
- F13：**釘選**（見 10.5）：屬於某個主題的卡片，顯示「釘選這個主題」按鈕。
- F14：**縮圖**（見 10.6）。
- F15：**新增網址**（見 5.10）：頂部「新增網址」按鈕開啟對話框：貼上網址 → 即時顯示判斷出的類型 → 選擇「只加這一則」或「持續追蹤」→ 可選填備註、結束日期，以及「只收錄跟 TXT 有關的內容」→ 送出。
- F16：**我追蹤的來源**：側欄列出 `config/watch.json` 的項目，顯示類型、上次更新時間、狀態（正常／無法讀取），可以停止追蹤（同樣透過 workflow_dispatch）。手動新增和追蹤來源的 Item，卡片上顯示「手動新增」標籤和使用者的備註。
- F17：**來源圖示列**（見 10.7），只在首頁。全部資訊頁改用側欄的「來源」清單，每個來源附未讀數，點擊篩選。
- F18：**詳細內容頁**（見 10.8）。

### 10.3 設計方向
- 擁有者是設計師，視覺品質要好。版面、尺寸、顏色照 `docs/design/` 的設計稿；設計稿的 inline style 不要照搬，整理成 CSS 變數（token 見 `docs/design/README.md`）與元件樣式，方便之後換風格。
- 支援深色模式（跟隨系統設定）。
- 字型：繁中、韓文、日文都要能正常顯示，使用系統字型堆疊，並包含 `"Noto Sans TC", "Noto Sans KR", "Noto Sans JP"`。
- 第一版以桌面版為主（≥1024px），但版面不能在手機上壞掉（側欄在窄螢幕收合）。

### 10.4 搜尋
- 管線每次執行時產生 `data/search/YYYY-MM.json`，每則只放 `id`、`title`、`titleZh`、`bodyZh` 前 200 字、`tags`、`category`、`publishedAt`。
- 前端用 MiniSearch 建索引。中文、日文、韓文沒有空格斷詞，tokenizer 要用**二字元切分（bigram）**，英文照空白切。
- 預設搜尋最近 3 個月；搜尋結果最下方提供「搜尋更早的資料」，再載入更早月份。
- 搜尋同時比對原文和中文翻譯：用中文搜「年曆」也找得到英文的 Season's Greetings 公告。
- 搜尋條件可以和分類、來源、成員篩選並用，並寫進 URL query string（`?q=`）。

### 10.5 釘選（`#/pins`）
- 釘選的對象是**主題**（第 6 章 `Topic`），不是單則資訊。釘選後，之後同一主題的新資訊會自動出現在釘選卡片裡。
- 釘選追蹤是**獨立的分頁** `#/pins`，從頂部分頁列的「釘選」進入，不放在首頁或全部資訊頁的列表上方。
  - 版面和全部資訊頁相同：左邊顯示完整側欄（10.1），右邊主內容區由上到下是釘選卡片、資訊列表。
  - 分頁列的「釘選」旁顯示所有釘選主題的新動態總數；0 則不顯示。
  - 頁面標題「釘選追蹤」，副標「相關新消息會自動歸到這裡」。
  - 釘選卡片用格狀排列（寬螢幕多欄，窄螢幕單欄），每個釘選一張。
- **釘選卡片下方的資訊列表：**
  - 預設列出**所有釘選主題**的相關資訊，依 `publishedAt` 由新到舊。卡片樣式、點擊行為（進詳細頁並標為已讀）、已讀切換、收藏、縮圖都和全部資訊頁的卡片相同，共用同一個元件。
  - 點某張釘選卡片（卡片本身，不含卡片上的按鈕）：列表只顯示這個主題的資訊，該卡片顯示選中樣式；再點一次取消篩選，回到所有釘選主題。選中時也呼叫 `markPinSeen`。
  - 列表標題列：「N 則 · 未讀 M」，右側有「只看未讀」切換，預設關閉（行為和全部資訊頁相同）。
  - 篩選條件寫進 URL，例如 `#/pins?topic={topicId}&unread=1`（F6）。
  - 已讀狀態和全部資訊頁是同一份，在任一頁標已讀，另一頁也會同步。
  - 沒有任何釘選時，顯示說明：「在資訊卡片或詳細頁按『釘選這個主題』，之後的相關消息會出現在這裡」，不顯示列表。
- 每張釘選卡片的內容：
  - 主題名稱、最近的事件時間與倒數（例如「一般售票 12/10 12:00，剩 13 天」）。
  - 「N 則新動態」標籤：`publishedAt` 晚於 `pins[topicId].seenUntil` 的相關資訊數；0 則不顯示。
  - 「展開／收合」按鈕：展開後顯示這個主題的所有相關資訊（時間軸，由新到舊），並呼叫 `markPinSeen`。時間軸的每一項都可以點擊，進到該則的詳細頁（10.8）。
  - 「取消釘選」按鈕。
- 主題變成 `ended` 時，卡片顯示「已結束」標籤（取代「N 則新動態」），並多一個「移到收藏」按鈕（把主題的所有 item 加進收藏）。不自動取消，由使用者決定。
- 其他頁面上的釘選入口：
  - 首頁「重要」區塊：列出**有新動態**的釘選主題，每個一行，顯示主題名稱、最近事件與「N 則新動態」，點擊跳到 `#/pins`（見 10.0）。
  - 全部資訊頁與詳細內容頁：屬於某個主題的項目顯示「釘選這個主題」按鈕（F13、10.8）。
- 釘選最多 10 個；超過時提示先取消舊的。
- **限制：**Phase 1 的釘選只存在瀏覽器，管線不知道你釘選了什麼，所以釘選主題的一般新消息（`normal` 優先度）不會推播。Phase 4 改用 Supabase 後，管線可以讀取釘選清單，釘選主題的**所有**新消息都推播。

### 10.6 縮圖
- 有 `images` 的卡片，在右側顯示第一張縮圖。**所有縮圖統一 16:9、176×99**，用 `object-fit: cover` 裁切置中（直式或方形的圖會裁掉上下）。影片疊上播放圖示，有 `durationSec` 時右下角顯示長度。燈箱裡顯示原圖完整比例，不裁切。
- 超過一張時，縮圖右下角顯示「+N」。
- 點縮圖開啟燈箱，可左右切換所有圖片；燈箱內有「開啟原文」連結。`Esc` 關閉，左右方向鍵切換。
- `<img>` 一律加：`loading="lazy"`、`decoding="async"`、`referrerpolicy="no-referrer"`（部分 CDN 擋外站 referrer）、`alt`（用 `titleZh`）。
- 縮圖區塊要先固定尺寸，避免圖片載入時版面跳動。
- 圖片載入失敗或已過期（`expiresAt` 已過）：換成灰色佔位框加圖片圖示，不要顯示破圖。
- 窄螢幕（< 640px）：縮圖移到標題上方，寬度 100%，比例 16:9。
- 設定裡可以關閉縮圖（省流量，Phase 4 手機版用得到）。

### 10.7 來源圖示列
- 一排來源圖示，每個圖示右上角用紅點加數字顯示**該來源的未讀數**；0 則不顯示紅點；超過 99 顯示「99+」。
- 來源分組（同一個網站合併成一個圖示）：
  | 圖示 | 包含的 sourceId |
  |---|---|
  | YouTube | `youtube-txt`、`youtube-hybe`，以及類型為 YouTube 的 `watch` |
  | X | `x-official` |
  | Weverse | `weverse`、`weverse-shop` |
  | 官網 | `jp-official`、`kr-official` |
  | Instagram | `ig-farglory` |
  | 新聞 | `news-tw`、`news-kr`、`news-jp` |
  | 手動新增 | `manual`，以及類型為網頁、RSS 的 `watch` |
- 只顯示 `config/sources.json` 中已啟用的來源；之後的階段開啟新來源時，圖示自動出現。
- 點圖示：跳到全部資訊頁，並篩選該來源（`#/all?source={group}`）。
- 圖示檔：
  - 放在 `packages/web/public/icons/`，用 SVG。
  - YouTube、X、Instagram 可以用 `simple-icons` 套件的圖形（使用時遵守各品牌的使用規範）；Weverse、官網這類沒有現成圖示的，用網站的 favicon，或改用文字圖示（例如「W」「JP」）。
  - 不要在執行時去外部網站載入圖示（避免對方網站擋住或變更）。
  - 每個圖示都要有文字標籤（圖示下方），不能只靠圖形辨識。
- 紅點的數字要跟其他地方的未讀數一致：統一從同一個 selector 計算，不要各自計算。

### 10.8 詳細內容頁（`#/item/{id}`）
- **左欄（主內容）：**
  1. 分類、主題、來源、語言、發布時間（台灣時間）。
  2. 標題（目前顯示語言），下方用灰字顯示另一種語言的標題。
  3. 「原文／中文翻譯」切換（segmented control），預設原文；記住使用者上次的選擇（存在 localStorage）。原文是繁中時不顯示切換。
  4. AI 摘要（有的話）。
  5. 圖片：第一張大圖（16:9，可點開燈箱），下面一排縮圖。
  6. **全文**，保留段落、標題和條列。閱讀寬度最多 720px，字級 15px、行高 1.8。
  7. 頁尾：「開啟原文網頁」，以及「翻譯與摘要由 AI 產生，日期、時間、票務規定請以原文為準」。
- **右欄：**
  - 動作按鈕：收藏、釘選這個主題、標為未讀。
  - 「這則提到的時間」：這則抽出的事件（`TimedEvent`），顯示台灣時間與原時區時間、倒數、加入 Google 日曆。
  - 「同一主題的其他資訊」：時間軸，點擊進到該則的詳細頁。
  - 抓取時間與原文發布時間。
- **底部：**「← 上一則」「下一則未讀 →」。順序依進入詳細頁前的列表（保留篩選條件）；從首頁進來時依首頁「最新」列表。鍵盤 `n` 下一則未讀、`p` 上一則、`Esc` 返回列表。
- 進入詳細頁時自動標為已讀；返回列表時，回到原本的捲動位置。
- 新聞類（只有摘要片段）：全文區只顯示片段，並把「開啟原文網頁」放大成主要按鈕。
- YouTube：主內容區放影片嵌入（`youtube-nocookie.com` 的 iframe，點擊後才載入），下方是影片說明文字。

#### 全文的資料格式
- `body` 和 `bodyZh` 改存**簡化的 Markdown**：只允許段落、`##` 標題、條列、粗體、連結、換行。抓取時把 HTML 轉成這個格式（例如用 `turndown`，再移除不允許的語法）。
- 換行：段落內的換行存成 `\n`（不用標準 Markdown 的「行尾兩個空白」，避免 AI 翻譯時被吃掉）；段落之間空一行（`\n\n`）。原網頁連續兩個以上 `<br>` 視為段落分隔。
- AI 翻譯時要保留 Markdown 結構（標題、條列、換行對應原文）。
- 前端用 Markdown renderer 顯示，**關閉 raw HTML**，開啟 `breaks: true`（單一 `\n` 顯示成換行），連結一律 `target="_blank" rel="noopener noreferrer"`。
- 全文只存官方來源（官網、X、YouTube 說明、IG caption、手動新增的網頁）；新聞來源維持只存摘要片段（5.8）。
- 單則 `body` 上限 20,000 字元，超過的截斷並在結尾標示「內容過長，請開啟原文」。
- `data/index.json` 和 `data/search/` 不放全文（檔案會太大），只放前 300 字；詳細頁再從 `items/YYYY-MM.json` 載入全文。

## 11. GitHub Actions

### `fetch.yml`
```yaml
name: fetch
on:
  schedule:
    - cron: '*/30 * * * *'
  workflow_dispatch: {}
concurrency:
  group: fetch
  cancel-in-progress: false
permissions:
  contents: write
jobs:
  fetch:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version-file: package.json, cache: pnpm }  # 讀取 engines.node
      - run: pnpm install --frozen-lockfile
      - run: pnpm run fetch
        env:
          AI_PROVIDER: ${{ vars.AI_PROVIDER }}
          AI_MODEL: ${{ vars.AI_MODEL }}
          GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          DISCORD_WEBHOOK_URGENT: ${{ secrets.DISCORD_WEBHOOK_URGENT }}
          DISCORD_WEBHOOK_NEWS: ${{ secrets.DISCORD_WEBHOOK_NEWS }}
          DISCORD_WEBHOOK_SYSTEM: ${{ secrets.DISCORD_WEBHOOK_SYSTEM }}
          DISCORD_BOT_TOKEN: ${{ secrets.DISCORD_BOT_TOKEN }}
          DISCORD_INTAKE_CHANNEL_ID: ${{ secrets.DISCORD_INTAKE_CHANNEL_ID }}
          DISCORD_OWNER_USER_ID: ${{ secrets.DISCORD_OWNER_USER_ID }}
          X_BEARER_TOKEN: ${{ secrets.X_BEARER_TOKEN }}
          IG_ACCESS_TOKEN: ${{ secrets.IG_ACCESS_TOKEN }}
          IG_USER_ID: ${{ secrets.IG_USER_ID }}
      - name: commit data
        run: |
          git config user.name "txt-hub-bot"
          git config user.email "actions@users.noreply.github.com"
          git add data/
          git diff --cached --quiet || git commit -m "data: update $(date -u +%Y-%m-%dT%H:%MZ)"
          git push
```
- 排程注意事項：GitHub 排程可能延遲；公開 repo 60 天沒有活動時排程會自動停用，但本專案每次有新資料都會 commit，正常情況不會觸發。

### `deploy.yml`
- 觸發：push 到 `main`，且變更路徑包含 `data/**` 或 `packages/web/**`。
- build `packages/web`，把 `data/` 複製進產出目錄，用 `actions/deploy-pages` 部署。

## 12. 開發階段與驗收條件

### Phase 1：MVP（目標：一兩個週末）
1. 建立 monorepo、shared 型別、`CLAUDE.md`。
2. `jp-official` fetcher + fixture 測試。
3. `youtube-txt`、`youtube-hybe` fetcher。
4. `news-tw`、`news-kr`、`news-jp` fetcher + 相似標題合併。
5. AI enrich（Gemini provider）。
6. store + state + 本機 `--dry-run`。
7. Discord 通知 + 日曆連結 + 活動前提醒。
8. 前端：列表、篩選、已讀、翻譯切換、摘要、即將到來。
8.5 前端：收藏、釘選追蹤、搜尋、匯出／匯入使用者狀態。
8.6 手動新增網址：`add-url.yml`、類型判斷、`link` 與 `watch` 兩種模式、Discord `#新增網址` 入口、前端對話框與追蹤清單（5.10）。
9. GitHub Actions 兩個 workflow。

**驗收：**
- [ ] 手動觸發 `fetch` workflow 後，`data/` 有新資料，Pages 網站看得到。
- [ ] 韓文／日文項目可以切換中文翻譯；長公告有摘要。
- [ ] 標記已讀後重新整理頁面，狀態仍在。
- [ ] 偽造一則 `urgent` 測試資料，Discord `#緊急通知` 收到格式正確的 embed（縮圖、顏色、時間欄位），詳細頁連結和日曆連結都能正確開啟。
- [ ] 關掉某一個來源的網路（或給錯網址），其他來源照常運作，`state.json` 記錄錯誤。
- [ ] 連續執行兩次，不會重複推播。
- [ ] 用 fixture 模擬同一場演出的 3 則消息（公告、售票、座位圖），管線把它們歸到同一個主題；釘選後，第 4 則新消息出現時，釘選卡片顯示「1 則新動態」。
- [ ] 用中文「年曆」可以搜到英文的 Season's Greetings 公告；用韓文成員名可以搜到相關資訊。
- [ ] YouTube 和 txt-official.jp 的項目顯示縮圖；把某張圖的網址改成錯的，卡片顯示佔位框而不是破圖。
- [ ] 在網頁貼上一部其他頻道的 YouTube 影片網址，3 分鐘內出現在列表，有標題、縮圖和翻譯。
- [ ] 貼上一個 YouTube 頻道並選「持續追蹤」，勾選關鍵字過濾；該頻道之後的新影片，只有跟 TXT 有關的會出現。
- [ ] 在 `#新增網址` 貼一個網址，下次排程執行後出現在列表，訊息被加上 ✅ 並收到回覆；用其他帳號貼的網址不會被處理。
- [ ] 追蹤一個測試網頁，修改它的內容後，出現一則「頁面更新」，AI 說明了改動的地方。
- [ ] 收藏的項目在它被擠出 `index.json` 之後，收藏頁仍然看得到。

### Phase 2：社群來源
- `x-official`（X API）、`ig-farglory`（IG Business Discovery）、`kr-official`。
- 每個來源先寫 fixture 測試，再接真實 API。

### Phase 3：Weverse
- 先完成 5.7 的調查文件，擁有者確認後才實作。

### Phase 4：多裝置
- Supabase：`read_state`、`bookmarks`、`pins` 三個資料表，用 Supabase Auth 的 magic link 登入（只允許擁有者的 email）。
- 管線用 service key 讀取 `pins`：釘選主題有任何新資訊都推播（標題前加「📌 釘選」）。
- PWA：可加到手機主畫面。

### Phase 5：影片字幕（可選）
- yt-dlp 下載音訊 → 語音轉文字 API → 翻譯 → 存成字幕檔。GitHub Actions 沒有 GPU，不要在 Actions 上跑本地 Whisper 大模型。

## 13. 設定與帳號準備（擁有者手動）

| 項目 | 步驟 | 放在 |
|---|---|---|
| Gemini API key | Google AI Studio → Get API key | Secret `GEMINI_API_KEY` |
| AI 設定 | 決定 provider 與模型名稱 | Variables `AI_PROVIDER`、`AI_MODEL` |
| Discord 伺服器 | 建一個私人伺服器，開 `#緊急通知`、`#新消息`、`#系統`、`#新增網址` 四個頻道 | — |
| Discord Webhook | 頻道設定 → 整合 → Webhook → 新增 → 複製網址（前三個頻道各一個） | Secrets `DISCORD_WEBHOOK_URGENT`、`DISCORD_WEBHOOK_NEWS`、`DISCORD_WEBHOOK_SYSTEM` |
| （P1.5）Discord Bot | Developer Portal → New Application → Bot → 重設並複製 token；開啟 Message Content Intent；OAuth2 產生邀請連結加入伺服器 | Secret `DISCORD_BOT_TOKEN` |
| （P1.5）ID | Discord 設定 → 進階 → 開啟開發者模式 → 對 `#新增網址` 和自己的頭像按右鍵「複製 ID」 | Secrets `DISCORD_INTAKE_CHANNEL_ID`、`DISCORD_OWNER_USER_ID`（不是密碼，但 repo 是公開的，放 Secrets 可避免出現在執行紀錄裡） |
| GitHub Pages | Repo Settings → Pages → Source 選 GitHub Actions | — |
| Actions 權限 | Settings → Actions → General → Workflow permissions 選 Read and write | — |
| （P2）X API | X Developer Console → 建立 App → 儲值 credits → 設定消費上限 | Secret `X_BEARER_TOKEN` |
| （P2）Instagram | IG 切換成專業帳號 → 連結 FB 粉專 → Meta for Developers 建立 App → Graph API Explorer 取得 token | Secrets `IG_ACCESS_TOKEN`、`IG_USER_ID` |

## 14. 待決事項

- [ ] BIGHIT MUSIC 官網 TXT 頁的公告結構（P2 實作前確認）。
- [ ] X 官方帳號清單是否完整（P2 實作前確認）。
- [ ] Weverse 調查結果（P3）。
- [x] 前端視覺風格：設計稿已放在 `docs/design/`。

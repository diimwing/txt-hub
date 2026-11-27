# PROGRESS

## 目前進度
Phase 1 第 3 步完成。下一步：第 4 步 `news-tw`、`news-kr`、`news-jp` fetcher + 相似標題合併。

## 已完成
- **第 1 步：monorepo、shared 型別、CLAUDE.md**：建立 pnpm workspace（`packages/shared`、`packages/fetcher`、`packages/web` 空殼），照 SPEC 第 6 章寫 `packages/shared/src/types.ts`，`fetcher` 加入 `sources/types.ts` 和讀取 `config/` 的 `config.ts`。驗證：`pnpm test` 14 個測試全過（列舉不重複、數量符合 SPEC；真實 `config/` 只有已知來源 ID、只啟用 Phase 1、`ai` 區塊沒有 model）；`pnpm typecheck` 通過，並用一行故意的型別錯誤確認 `tsc` 會擋下。
- **第 2 步：`jp-official` fetcher + fixture 測試**：先把真實的列表頁和兩篇內頁存成 `packages/fetcher/test/fixtures/jp-official/`，再寫 parser（`src/sources/jp-official.ts`）、共用 HTTP client（`src/http.ts`）、HTML 轉簡化 Markdown（`src/markdown.ts`）、圖片過濾（`src/images.ts`）。驗證：`pnpm test` 38 個測試全過（fixture 解析出 10 則、分類標籤、JST 日期、Markdown 內文、內文圖片；HTTP 重試／逾時／同網域間隔／5 MB 上限；單篇內頁失敗不影響其他篇；列表解析不到時丟錯）；`pnpm typecheck` 通過；測試通過後用真實網路跑一次，抓到當天 2 篇，內文與圖片正確。
  - 補充修正：用 fixture 做前端預覽時，發現 `<br><br>`（段落間空行）被轉成單一 `\n`，段落黏在一起。已修正，並加測試（39 個測試全過）。
- **第 3 步：`youtube-txt`、`youtube-hybe` fetcher**：先把兩個頻道真實的 RSS 存成 `packages/fetcher/test/fixtures/youtube/`（2026-11-28，各 15 則，含 Shorts），再寫共用的 `src/sources/youtube.ts`（兩個來源只差 `channelId`），以及純文字轉簡化 Markdown 的 `textToMarkdown`（`src/markdown.ts`）。驗證：`pnpm test` 53 個測試全過（fixture 解析出 15 則、影片 ID 不重複、一般影片與 Shorts 的網址、作者、縮圖尺寸、XML 實體解碼、空描述、缺欄位時的備用網址；說明文字的換行／連結／hashtag；直播標題判斷不誤判 OLIVE；`since` 往前 24 小時的時間窗；RSS 失敗或解析不到時丟錯）；`pnpm typecheck` 通過；用真實網路跑一次，TXT 頻道 15 則、HYBE 頻道 1 則（`since` 設 3 天前），標題、縮圖、說明文字正確。

## 決策紀錄
### 第 1 步
- **pnpm 透過 corepack**：Node 26 沒有內建 corepack，先 `npm install -g corepack` 再 `corepack use pnpm@12.23.0`；`packageManager` 欄位鎖定版本（含 sha512）。
- **Node 版本**：`engines.node` 寫 `26.x`，Actions 用 `node-version-file: package.json` 讀取，本機與 Actions 一致。
- **測試框架用 Vitest**；TypeScript 用 7.0.2。
- **列舉型別從 `as const` 陣列推導**（`SOURCE_IDS`、`CATEGORIES` 等）：之後 AI JSON schema、前端篩選器、執行期驗證都用同一份清單，不會和型別不一致。
- **型別位置**：資料型別（`RawItem`、`SourceConfig`、`WatchSource`、`SourcesConfig`、`KeywordsConfig`）放 shared；`fetcher/src/sources/types.ts` 只放 `SourceFetcher`、`FetchContext`、`Logger`。
- **`UserState` 先不放 shared**：只有前端用到，第 8 步依 SPEC 放在 `packages/web/src/store/userState.ts`。
- **web 先不裝 Vite／React**：第 8 步才需要，避免第 1 步範圍擴大。
- **tsconfig 額外開 `noUncheckedIndexedAccess`**：解析 HTML／RSS 時，陣列和物件取值較常出現 undefined，提早由型別擋下。
- **`pnpm fetch` 改成 `pnpm run fetch`**：`pnpm fetch` 是 pnpm 內建指令（預先下載套件），不會執行自訂 script。
- **設計稿放在 `docs/design/`**（擁有者提供）：第 8 步做前端時照設計稿的版面、尺寸、顏色，樣式整理成 CSS 變數，不照搬 inline style。已寫進 CLAUDE.md 和 SPEC 10.1、10.3。
- **`#/pins` 的資訊列表重用全部資訊頁的卡片元件**：行為一致，不必維護兩套；點釘選卡片篩選時也算「看過」，呼叫 `markPinSeen`，否則篩選後仍顯示「N 則新動態」會很奇怪。
- **沒有釘選時顯示說明文字**：設計稿沒畫空狀態，我自行補上，第 8.5 步實作前可再調整。

### 第 2 步
- **txt-official.jp 的實際結構和 SPEC 5.4 描述略有不同**：
  - 分類標籤 `[ RELEASE ]` 是標題旁**獨立的元素**，不在標題文字裡；標題本身也可能以方括號開頭（例如 `[SOOBIN's Birthday Cake] …`）。parser 依元素分開取，不從標題字串切。
  - 列表頁只有第一頁（10 則）是伺服器渲染，分頁是 JavaScript 按鈕，網址沒有頁碼，所以只抓第一頁。若第一頁 10 則全部在抓取範圍內，記一則 warn（可能漏掉更舊的）。
  - 內頁的 `og:image` 是全站共用的預設圖（`og:url` 指向首頁），不是文章圖。改成只在 `og:url` 等於文章網址時才用 `og:image`，否則取內文 `.ck-content` 裡的圖片。
  - 沒有 robots.txt（回傳 404 頁面）。
- **日期比對用 JST 日曆日**：列表只有日期沒有時間，`publishedAt` 固定 00:00。若用時間點比對，當天稍晚發的文章會比 `since` 早而被漏掉；所以改成「日期 ≥ `since` 的 JST 日期」就收，重複的交給第 4 步 dedupe。代價是當天的文章每次執行都會重抓內頁（一天最多約 10 篇，每篇間隔 1 秒）。
- **單篇內頁抓取失敗就先略過**，記 warn，不讓整個來源失敗；文章還在日期範圍內，下次執行會再試。列表頁失敗或解析不到任何一則才丟錯（可能是網站改版）。
- **HTTP client 用工廠函式注入**（`createJpOfficialFetcher({ http })`），不改 SPEC 5.2 的 `FetchContext`；測試時換成假的 client，不打真實網路。
- **User-Agent 用通用字串** `txt-hub/0.1 (personal news aggregator)`，不含 GitHub 帳號或 repo 網址，避免把擁有者資訊送給外部網站。
- **4xx（429 除外）不重試**：重試也不會變好；5xx、網路錯誤、逾時照 SPEC 重試 2 次（1 秒、2 秒）。
- **Markdown 的換行用 `\n`**，不用標準 Markdown 的「行尾兩個空白」，避免 AI 翻譯時把行尾空白吃掉；前端 Markdown renderer 要開 `breaks: true`（第 8 步）。
- **連續兩個以上 `<br>` 轉成 `\n\n`（段落分隔）**：turndown 會把相鄰規則輸出的換行合併，`<br><br>` 只剩一個 `\n`。改成每個 `<br>` 先輸出佔位字元（U+E000，私用區），轉換完再依連續個數換成 `\n` 或 `\n\n`。
- **擁有者用預覽頁（fixture 資料排成前端樣子）確認了待解決 1～3**，照實作的做法寫進 SPEC。
- **Markdown 只跳脫真的會改變結構的字元**（`* _ \``、行首的 `# > - + 1.`）：turndown 預設會跳脫所有方括號，「[福岡]」會變成「\[福岡\]」，對 AI 和搜尋都是雜訊。
- **turndown 需要 DOM 型別**：fetcher 的 tsconfig 加 `lib: DOM`（只影響型別，不影響執行）。
- **開啟 `erasableSyntaxOnly`**：Node 26 可以直接執行 `.ts`，但只支援「去掉型別就能跑」的語法（不能用 enum、constructor 參數屬性）。開這個選項讓 tsc 提早擋下，之後管線可以直接用 `node` 執行，不需要 tsx。

### 第 3 步
- **兩個 YouTube 來源共用一個實作**（`createYouTubeFetcher(id, deps)`），差別只在 config 的 `channelId`。之後 `watch` 的 YouTube 頻道／播放清單（5.10）也可以重用 `parseFeed`。
- **關鍵字過濾不放在 fetcher**：SPEC 第 7 章把它列為管線的 filter 階段（第 5 步），新聞、IG 也要用，做成一份共用實作。所以 `youtube-hybe` fetcher 目前回傳頻道的全部影片，過濾等 filter 階段做好才生效。
- **時間窗是 `since` 往前 24 小時**：影片有時會比 `published` 時間晚一段才出現在 RSS；如果只收 `published ≥ since`，上次執行之後才出現、但 `published` 比上次執行早的影片會永遠漏掉。RSS 不管收幾則都只有一次請求，重複的由 dedupe 丟掉。
- **直播／首播判斷結果放在 `sourceLabel`**（`[ LIVE ]`、`[ PREMIERE ]`）：`RawItem` 沒有專用欄位，`sourceLabel` 本來就是「給 AI 參考的來源標籤」。英文關鍵字用整詞比對，避免 OLIVE、DELIVERY 誤判。fixture 裡沒有直播影片，這部分只有單元測試。
- **縮圖用 RSS 的 `media:thumbnail`**（480×360，主機名稱會是 i1～i4.ytimg.com，照原樣存）；沒有的話用 `https://i.ytimg.com/vi/{id}/hqdefault.jpg`。
- **Shorts 照原樣收錄，網址保留 `/shorts/{id}`**：SPEC 沒提，先不過濾（見「待解決」）。
- **說明文字轉 Markdown**：每個換行保留成 `\n`，空行變段落，網址轉成連結。hashtag（`#TXT`）和字中間的底線（`TOMORROW_X_TOGETHER`）不跳脫，因為它們不會改變 Markdown 結構；只有「`#` 加空白」的標題寫法才跳脫。這條規則同時套用到 jp-official 的 HTML 轉換。
- **RSS 解析不到任何一則就丟錯**：頻道 RSS 一定有影片，0 則代表格式變了或拿到錯誤頁，讓管線記錄來源失敗。

### 第 3 步之後（擁有者決定）
- **`youtube-hybe` 只比對標題**，不比對描述：CORTIS 的徵選影片（`7DEfcJ1kzGg`）描述結尾有 `#TXT`，比對描述會誤收。已改 SPEC 5.3。
- **YouTube 影片不做 AI 摘要**：TXT 頻道每支影片的說明文字幾乎都是同一段約 790 字的社群連結，超過 400 字的摘要門檻，摘要沒有意義。說明文字仍照常翻譯。已改 SPEC 第 6 章、8.3。
- **成員別名表的用途**：側欄的成員篩選用的是 AI 回傳的 `ai.members`，不直接讀 `keywords.json`。但別名表另外有兩個用途：
  - 給 filter 階段判斷「只有成員名時要有團名」。
  - 讓搜尋可以用韓文、日文、中文的成員名查到資料（第 12 章驗收條件「用韓文成員名可以搜到相關資訊」）：AI 的 `tags` 一律是英文大寫（8.3），搜「수빈」時要展開成 `SOOBIN`。
- **Shorts 關聯的可行性評估**（還沒實作）：
  - 用 fixture 檢查：TXT 頻道 10 則 Shorts 中 1 則有對應的一般影片；HYBE 頻道 7 則 Shorts 中 4 則有對應。對應的兩則**同頻道、標題相同、發布時間相差 3 秒～5 分鐘**。
  - 判斷規則：統一引號（`‘’` → `'`）、去掉 emoji 後標題完全相同，且發布時間相差 1 小時內，就當成同一支影片的兩個版本。**hashtag 要保留**：`HIGHLIGHT TEASER #YEONJUN` 是成員個人版，去掉 hashtag 會被錯配成同一支。
  - 不需要 AI，也不需要改型別：可以重用第 4 步新聞的「相似標題合併」（5.8）。一般影片當主項目，Shorts 網址放進 `relatedUrls`，網址有 `/shorts/` 就知道是 Shorts 版。
  - 沒有對應一般影片的 Shorts（大部分是成員日常短片）照一般項目顯示。
  - 「釘選卡片」那種主題層級的關聯本來就有：AI 會把同一次回歸的預告、MV、Shorts 都歸到同一個主題（6.5），釘選後一起出現在釘選卡片裡。這是更大範圍的關聯，跟上面「同一支影片的兩個版本」是兩件事，兩個可以同時存在。

## 待解決
- **第 6 步要做（擁有者決定延後）**：在 `FetchContext` 加 `isKnown(externalId)`，讓 jp-official 跳過已經存過的文章、不重抓內頁。目前管線每 30 分鐘跑一次，當天有 2 篇時一天會抓 96 次內頁，最壞（10 篇都是當天）480 次。要改 SPEC 5.2 的介面。
- **Shorts 和一般影片的關聯（擁有者決定：Shorts 要收，關聯設計先評估可行性，不要直接改）**：評估結果與建議見「決策紀錄 › 第 3 步之後」，等擁有者選方案。
- **`keywords.json` 的格式（擁有者決定：團名、成員名分成兩份清單）**：建議的格式是 `group: string[]` 和 `members: { SOOBIN: ["SOOBIN","수빈","スビン","秀彬"], … }`（以 `Member` 為 key 的別名表），等擁有者確認格式後，在做 filter 階段時一起改 config、`KeywordsConfig` 型別和測試。
- **SPEC 第 6 章 `Item.body` 的註解還寫「純文字」**：和 10.8、5.2（簡化的 Markdown）不一致，建議改成「簡化的 Markdown（10.8）；新聞類只有摘要片段」。
- **第 8 步要問**：窄螢幕時側欄「移到上方」（設計稿 README）還是「收合」（SPEC 10.3）。

## SPEC 變更
- 第 3 章技術選型：Node 版本改成 26，由 `package.json` 的 `engines.node` 統一管理。
- 5.2：程式碼註解補充資料型別定義在 shared；`RawItem` 新增 `watchId`、`note`。
- 第 6 章：`Item` 新增 `note`；`PipelineState.sources` 改成 `Partial<Record<…>>`。
- 第 7 章、第 11 章 `fetch.yml`：`pnpm fetch` 改成 `pnpm run fetch`，並說明原因。
- 8.1：模型名稱只從 `AI_MODEL` 讀取，`config/` 不放預設值；沒設定時管線失敗，並在 Discord `#系統` 說明缺少 `AI_MODEL`。
- 10.0：標題「兩個頁面」改成「頁面與路由」。
- 第 11 章 `fetch.yml`：`node-version: 22` 改成 `node-version-file: package.json`。
- 第 1 步之後、第 2 步之前（擁有者確認）：
  - 5.2：`RawItem.body` 的註解從「純文字」改成「簡化的 Markdown」，以 10.8 為準。
  - 第 10 章：小節順序改成 10.0 → 10.8；10.2 的功能清單改成 F1 → F18。只移動段落，內容沒改。
  - 10.5：依設計稿改寫，釘選追蹤是獨立分頁 `#/pins`，保留完整左側欄；時間軸項目可點擊進詳細頁；寫明首頁「重要」裡的釘選入口。
  - 10.5：釘選卡片下方加上資訊列表（擁有者選的 B 方案）：預設列出所有釘選主題的資訊，點卡片只看該主題，有「只看未讀」切換，條件寫進 URL。
  - 10.0：入口表新增「釘選主題 → `#/pins`」。
  - 10.1、10.3：設計稿位置改成 `docs/design/`，樣式整理成 CSS 變數。
- 第 2 步（擁有者確認後）：
  - 5.4：分類標籤是標題旁的獨立元素，不從標題切方括號；只抓列表第一頁，10 則全在範圍內時記 warn。
  - 5.9 表格 txt-official.jp 列：改成內文 `<img>` 最多 4 張、第一張當縮圖；`og:image` 只在 `og:url` 是文章本身時才用；沒有圖就不顯示縮圖。
  - 10.8「全文的資料格式」：段落內換行存 `\n`、段落間 `\n\n`，連續兩個以上 `<br>` 視為段落分隔；前端 renderer 開 `breaks: true`；AI 翻譯也要保留換行。
- 第 3 步：沒有修改 SPEC。
- 第 3 步之後（擁有者確認）：
  - 5.3：`youtube-hybe` 只比對標題，並說明原因。
  - 第 6 章 `summaryZh` 註解、8.3：YouTube 影片不產生摘要。

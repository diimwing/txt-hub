# PROGRESS

## 目前進度
Phase 1 第 5 步程式與測試完成，**還沒用真實的 Gemini API 跑過**（本機沒有 `GEMINI_API_KEY`，見「待解決」）。真實 API 驗證後進行第 6 步 store + state + 本機 `--dry-run`。

## 已完成
- **第 1 步：monorepo、shared 型別、CLAUDE.md**：建立 pnpm workspace（`packages/shared`、`packages/fetcher`、`packages/web` 空殼），照 SPEC 第 6 章寫 `packages/shared/src/types.ts`，`fetcher` 加入 `sources/types.ts` 和讀取 `config/` 的 `config.ts`。驗證：`pnpm test` 14 個測試全過（列舉不重複、數量符合 SPEC；真實 `config/` 只有已知來源 ID、只啟用 Phase 1、`ai` 區塊沒有 model）；`pnpm typecheck` 通過，並用一行故意的型別錯誤確認 `tsc` 會擋下。
- **第 2 步：`jp-official` fetcher + fixture 測試**：先把真實的列表頁和兩篇內頁存成 `packages/fetcher/test/fixtures/jp-official/`，再寫 parser（`src/sources/jp-official.ts`）、共用 HTTP client（`src/http.ts`）、HTML 轉簡化 Markdown（`src/markdown.ts`）、圖片過濾（`src/images.ts`）。驗證：`pnpm test` 38 個測試全過（fixture 解析出 10 則、分類標籤、JST 日期、Markdown 內文、內文圖片；HTTP 重試／逾時／同網域間隔／5 MB 上限；單篇內頁失敗不影響其他篇；列表解析不到時丟錯）；`pnpm typecheck` 通過；測試通過後用真實網路跑一次，抓到當天 2 篇，內文與圖片正確。
  - 補充修正：用 fixture 做前端預覽時，發現 `<br><br>`（段落間空行）被轉成單一 `\n`，段落黏在一起。已修正，並加測試（39 個測試全過）。
- **第 3 步：`youtube-txt`、`youtube-hybe` fetcher**：先把兩個頻道真實的 RSS 存成 `packages/fetcher/test/fixtures/youtube/`（2026-11-28，各 15 則，含 Shorts），再寫共用的 `src/sources/youtube.ts`（兩個來源只差 `channelId`），以及純文字轉簡化 Markdown 的 `textToMarkdown`（`src/markdown.ts`）。驗證：`pnpm test` 53 個測試全過（fixture 解析出 15 則、影片 ID 不重複、一般影片與 Shorts 的網址、作者、縮圖尺寸、XML 實體解碼、空描述、缺欄位時的備用網址；說明文字的換行／連結／hashtag；直播標題判斷不誤判 OLIVE；`since` 往前 24 小時的時間窗；RSS 失敗或解析不到時丟錯）；`pnpm typecheck` 通過；用真實網路跑一次，TXT 頻道 15 則、HYBE 頻道 1 則（`since` 設 3 天前），標題、縮圖、說明文字正確。
- **第 4 步：`news-tw`、`news-kr`、`news-jp` fetcher + 相似標題合併**：先把 4 個查詢真實的 Google News RSS 存成 `packages/fetcher/test/fixtures/news/`（2026-11-28；繁中 2 個查詢、韓文、日文），再寫共用的 `src/sources/news.ts`（三個來源只差 `locale` 和 `queries`），以及 dedupe 階段用的 `src/pipeline/merge.ts`（新聞相似標題合併 + YouTube Shorts 合併，共用一套核心）。驗證：`pnpm test` 85 個測試全過（fixture 解析筆數、標題去掉媒體名稱（含重複兩次的）、媒體名稱當 `author`、guid 當 ID、UTC 時間、沒有摘要時不存 body、非 RSS 頁面丟錯但空結果不算錯；多個查詢去重、單一查詢失敗不影響其他、全部失敗才丟錯；韓文 fixture 100 則合併成 83 則、日文 92 → 79，且沒有遺失任何網址；48 小時邊界；併入已存項目並回傳 `updated`；不修改輸入；Shorts：TXT 頻道 15 → 14、HYBE 15 → 11，與第 3 步評估一致，會員版 hashtag 不誤合併、跨頻道或超過 1 小時不合併）；`pnpm typecheck` 通過；用真實網路跑一次（`since` 2 天前）：news-tw 0 則、news-kr 65 則、news-jp 26 則，合併後 91 → 81 則。
  - 補充（擁有者決定）：新增排除媒體清單 `news.excludeOutlets`。驗證：`pnpm test` 89 個測試全過（名稱／網域比對、子網域、不誤擋相似名稱；真實 config 讓韓文 fixture 100 → 96，X 轉載全部排除；真實 config 格式檢查）；`pnpm typecheck` 通過；真實網路再跑一次，Howl.Link 不再出現。
- **第 5 步：AI enrich（Gemini provider）**：`src/ai/provider.ts`（`LLMProvider` 介面與三種錯誤）、`src/ai/gemini.ts`（REST API，不用 SDK）、`src/ai/env.ts`（從環境變數建立 provider）、`src/ai/prompts.ts`（system prompt、user prompt、回應 schema）、`src/pipeline/enrich.ts`（enrich 階段：排序與上限、驗證並整理 AI 回應、事件、主題、失敗計數與 fallback）。驗證：`pnpm test` 127 個測試全過（Gemini：key 只在 header、JSON mode 與 schema、略過 thought 與 code fence、JSON 或驗證失敗重試一次並附錯誤訊息、429 依 RetryInfo 等待、超過 2 分鐘的等待視為額度用完、5xx／網路錯誤重試、401／403／404 視為設定錯誤且訊息不含 key 和模型名稱、prompt 被擋或空回應、每分鐘請求數間隔；環境變數缺少時只說明變數名稱；prompt：原文與主題清單放在分隔標記內的 JSON、原文裡的分隔標記會被移除、台北時間跨日；enrich：只處理 `ai: null`、上限與排序、同一次執行中新主題給後面的項目用、同一事件只收一次、失敗計數與第 3 次 fallback、額度用完停止且不計失敗、設定錯誤往上丟、用真實的 jp-official fixture 內文判斷要不要摘要）；`pnpm typecheck` 通過。**真實 API 測試待做**。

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
- **關鍵字過濾不放在 fetcher**：SPEC 第 7 章把它列為管線的 filter 階段（第 7 章第 5 項，Phase 1 第 6 步實作），新聞、IG 也要用，做成一份共用實作。所以 `youtube-hybe` fetcher 目前回傳頻道的全部影片，過濾等 filter 階段做好才生效。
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

### 第 4 步之前（擁有者決定）
- **Shorts 關聯用第 4 步的合併方式**：照「第 3 步之後」的評估實作，已寫進 SPEC 5.3。
- **`keywords.json` 改成 `group` + `members` 別名表**：照建議的格式，做 filter 階段時（Phase 1 第 6 步，見「第 5 步之前」）一起改 config、`KeywordsConfig` 型別和測試。
- **窄螢幕側欄**：第 8 步做前端時再決定。

### 第 4 步
- **Google News RSS 的實際內容**：
  - `title` 是「標題 - 媒體名稱」，存的時候去掉後綴，媒體名稱放 `author`。有媒體自己的標題就以「 - 媒體名稱」結尾（머니투데이），所以重複去除。
  - 搜尋 RSS 的 `description` 只有標題連結和媒體名稱，**沒有摘要片段**，四個 fixture 都一樣。所以 `body` 留空；若哪天 description 有額外文字，取最多 300 字當摘要。
  - `link` 是 news.google.com 的轉址網址，RSS 裡沒有原文網址。照原樣存，瀏覽器點了會轉到原文。`externalId` 用 `guid`（Google 的文章 ID）。
  - 結果**不是依時間排序**，還會混著幾個月前的舊文章，所以一定要依 `since` 過濾。
- **時間窗是 `since` 往前 24 小時**：和 YouTube 相同理由，新聞可能晚一點才被收錄進搜尋結果。
- **同一來源的多個查詢依序執行、依 `guid` 去重**：兩個繁中查詢的 fixture 有 29 則重複。單一查詢失敗只記 warn；全部失敗才丟錯。新聞查詢 0 則是正常的（不像 YouTube），只有「回應不是 RSS」（例如 Google 的同意頁）才算失敗。
- **相似度用字元 bigram 的 Dice 係數**：SPEC 只寫「相似度高於 0.8」。中日韓文沒有可靠的斷詞，用字元 bigram 三種語言做法一致。標題正規化：NFKC（全形轉半形）、小寫、去掉標點、符號（含 emoji）和空白。
- **合併時只跟每群的主項目比對**，不跟已併入的比，避免一連串略有不同的標題串成一大群。主項目是時間最早的那則；已存在 `data/` 的項目一律當主項目，新來的併進去時回傳 `updated`，由 store（第 6 步）寫回。
- **新聞合併不限同一個來源**（三個 news 來源之間也比對），實際上不同語言的標題相似度很低，不會誤合併。
- **Shorts 只會併入一般影片**：若 Shorts 先被存下，之後才出現對應的一般影片，兩則都保留（通常只差幾分鐘，會在同一次執行出現）。
- **`merge.ts` 只匯出、還沒接進管線**：管線進入點和 dedupe 階段在第 6 步做，到時候在 dedupe 呼叫 `mergeSimilar(新項目, data/ 中 48 小時內的項目)`。
- **`news.fetchOgImage` 先不實作**：config 預設關閉，SPEC 5.9 標為可選。
- **Git Bash 下 `node_modules` 的 symlink 失效**：pnpm 偵測到虛擬 store 路徑大小寫不同（`D:` vs `d:`）而重建 `node_modules`。之後一律用 PowerShell 跑 pnpm 指令。

### 第 4 步之後（擁有者決定）
- **新增 `news.excludeOutlets`（排除的媒體）**：放在 `config/sources.json` 的全域 `news` 區塊，三個新聞來源共用。每一項可以是媒體名稱或網站網域：Howl.Link 的 `<source url>` 是 `https://t.co`（X 的短網址），用網域擋可以一併擋掉其他轉載 X 貼文的網站，所以預設是 `["Howl.Link", "t.co"]`。名稱完全相同（不分大小寫）才算，避免「Yahoo」誤擋「Yahoo新聞」；網域含子網域，但 `hnse.com` 不會擋到 `mhnse.com`。
- **在 parse 階段就丟掉**，不留到 filter 階段：被排除的根本不是新聞，也不該參與相似標題合併。`news` 是全域設定、不在 `ctx.config` 裡，所以由 `createNewsFetcher({ http, excludeOutlets })` 傳入，第 6 步管線建立 fetcher 時從 config 帶進來。
- **韓文 fixture 保留那 4 則 X 轉載**：當作排除功能的測試資料（100 → 96）。
- **新聞相似度門檻維持 0.8**：fixture 中 0.74～0.80 的組合幾乎都是同一則新聞（常見原因是一篇寫「TXT」、另一篇寫「투모로우바이투게더」），但沒有誤合併，擁有者決定照 SPEC。
- **`news-tw` 查詢字串不換**：台灣新聞本來就比較少報 TXT，2 天內 0 則是正常的，不是抓不到。

### 第 5 步之前（擁有者決定）
- **`Item` 新增 `sourceLabel`**：AI 的輸入要有來源標籤（8.2），但 AI 失敗的項目下次是從 `data/` 重試，沒有這個欄位標籤就不見了。normalize（第 6 步）時從 `RawItem` 帶過去。已改 SPEC 第 6 章。
- **AI 失敗次數記在 `state.json` 的 `aiFailures`**（itemId → 次數），成功或寫入 fallback 後刪除；不放在 `Item` 上，前端讀的資料保持乾淨。已改 SPEC 第 6 章。
- **filter 階段在第 6 步跟管線一起做**：第 12 章的第 5 步只有 AI enrich。`keywords.json` 格式也在第 6 步改。

### 第 5 步
- **Gemini 用 REST API，不裝 SDK**：只用到 `generateContent` 一個端點，自己寫比較好控制重試、逾時和錯誤訊息內容。
- **API key 放在 `x-goog-api-key` header，不放網址**；錯誤訊息也不含網址（網址裡有模型名稱）。CLAUDE.md 規定不能印出任何環境變數的值，模型名稱也算，所以錯誤訊息一律只寫「AI_MODEL」這個變數名稱。
- **結構化輸出用 `responseMimeType: application/json` + `responseJsonSchema`**（標準 JSON Schema，可以寫 `["string","null"]`）；schema 從 shared 的 `as const` 列舉產生，和型別不會不一致。所有欄位都設為 required，可以是 null 的用 null 表示，模型比較不會漏欄位。
- **`generateJSON` 多一個可選的 `validate`**：SPEC 8.1 的介面只有 `system`、`user`、`schema`。「JSON 解析失敗重試 1 次並附上錯誤訊息」（8.4）放在 provider 裡；把內容檢查（例如 `category` 不在列舉裡）也當成同一種失敗，一起重試，才不會拿到形式正確但內容錯的 JSON 就放棄。
- **三種錯誤分開處理**：
  - `AIResponseError`（這一則的回應不能用）：計入失敗次數，下次重試。
  - `AIQuotaError`（429 且建議等待超過 2 分鐘，通常是每日額度用完）：停止這次執行的 AI 處理，剩下的留到下次，**不計入失敗次數**，否則額度用完一次就會把一批項目推向 fallback。
  - `AIConfigError`（沒設變數、401／403 key 錯誤、404 模型不存在）：往上丟，讓管線失敗並在 `#系統` 通知（第 6～7 步接上）。
- **每分鐘請求數放在 `config/sources.json` 的 `ai.requestsPerMinute`，預設 10**：SPEC 8.1 只說要控制，沒有數字；不同模型的免費額度不同，放 config 方便調。只是請求間隔，不是模型名稱，不違反「config 不放模型」的規定。
- **逾時 90 秒**：翻譯長公告時輸出較長，HTTP 共用的 20 秒不夠。
- **處理順序：官方來源優先，再依發布時間由新到舊**：新聞一多（news-kr 2 天 65 則），只按時間排會把官方公告擠到下一次。分三層：官方（jp-official、youtube-txt、手動新增…）→ 多藝人來源與追蹤來源 → 新聞。
- **AI 的回應不直接信任，在 `enrich.ts` 檢查與整理**：
  - `category`、`priority`、`titleZh` 不對 → 整則重試；其他欄位不對只丟掉那一部分（例如一個事件格式錯，不影響整則）。
  - 事件的 `startAt` 一定要帶時區，否則丟掉；`endAt` 比 `startAt` 早就不存；`url` 不是 https 就改用該則資訊的網址。
  - 原文是繁中（`lang === 'zh-TW'`）時，`titleZh` 一律用原標題，不存 `bodyZh`（前端直接顯示原文）。
  - `summaryZh` 由程式決定要不要留：內文超過 `summaryMinChars` 字且不是 YouTube 才留，最多 5 點。prompt 也會告訴模型要不要產生，省輸出。
  - `members` 是全員五人時省略（SPEC 第 6 章）；`tags` 去重並去掉 TXT 本身，最多 10 個。
- **事件 ID 用事件內容的 hash**（類型、開始與結束時間（換算成同一時區比較）、地點），不含 itemId：同一場售票被官方公告和新聞各報一次時，ID 相同，store 可以去重。
- **主題的處理**：
  - `existing` 的 id 不在進行中清單裡 → 當成 `none`（寧可少歸類，8.2）。
  - `new` 的 id 整理成英數小寫與連字號的 slug（3～60 字）；和進行中的主題撞名就當成 `existing`；沒有可用的 slug 或名稱就當成 `none`。
  - 同一次執行中，前面項目建立的新主題會加入後面項目的主題清單，避免同一件事開出兩個主題。
  - enrich 只回傳 `newTopics` 提案；寫入 `topics.json`、和已結束主題撞名的處理，是第 6 步 topics 階段的事。
- **prompt 的資料區塊用 JSON**：標題、內文、使用者備註和主題清單（主題名稱也是 AI 從原文寫出來的，同樣當資料）放在 `<<<TXT_HUB_DATA_BEGIN>>>`／`<<<TXT_HUB_DATA_END>>>` 之間，原文裡如果出現這兩個標記字串會先移除，無法提早結束資料區塊。
- **給模型「現在時間」到分鐘（含星期）**，不只日期：`urgent` 的判斷是「72 小時內」。

### 第 5 步之後（擁有者決定）
- **翻譯在抓取時先做好、前端預設顯示原文**：擁有者確認照 SPEC（F4、10.8）。靜態網站沒有後端，不能在瀏覽器呼叫 AI（會暴露 API key）；先翻好也才能用中文搜尋、在 Discord 推播中文。
- **資訊卡標題顯示原文**（`title`）：SPEC 原本沒寫，已補進 10.1。卡片按「翻譯全文」時標題要不要跟著換成中文，第 8 步再確認。
- **AI 額度的估算**：目前來源每天約 50～60 則要翻（news-kr 約 30、news-jp 約 13、YouTube 5～10、日本官網 1～3，filter 前），管線每天最多可處理約 1,400 則，瓶頸是 Gemini 免費方案的每日請求上限（依模型而定，請擁有者在 AI Studio 確認）。不夠用時的調整方向：減少新聞查詢、新聞優先度再降低、多則新聞標題合成一次請求（要改 SPEC）。

## 待解決
- **第 5 步的真實 API 測試**：本機沒有設定 `AI_PROVIDER`、`AI_MODEL`、`GEMINI_API_KEY`。需要擁有者在 Windows 設定使用者環境變數（見回報），之後用 4 則真實 fixture（日本官網長公告、YouTube 影片、韓文新聞、繁中新聞）跑一次，確認翻譯品質、摘要、事件、主題判斷和實際的請求速度。
- **之後想做：追蹤大粉的帳號更新（擁有者提出，之後再做）**：大粉通常消息靈通，想把他們的帳號更新也收進來。動手前要先確認：在哪個平台（X 要走 P2 的 X API 並計費；IG 要 Business Discovery，帳號須是專業帳號）、帳號清單放哪裡（可能沿用 5.10 的 `watch`）、非官方消息在前端和通知上要不要標示「未證實」。不能用擁有者的帳號登入抓取（CLAUDE.md）。
- **新聞量與 AI 額度**：`news-kr` 一個查詢 2 天就有 65 則（合併後仍有 50 則以上），而 AI 一次最多處理 30 則（第 7 章 enrich）。enrich 已改成官方來源優先，新聞不會擠掉官方公告；但新聞量本身可能讓新聞一直排不完，filter 階段過濾後的實際量要在第 6 步再看。
- **第 6 步要做（擁有者決定延後）**：在 `FetchContext` 加 `isKnown(externalId)`，讓 jp-official 跳過已經存過的文章、不重抓內頁。目前管線每 30 分鐘跑一次，當天有 2 篇時一天會抓 96 次內頁，最壞（10 篇都是當天）480 次。要改 SPEC 5.2 的介面。
- **第 8 步要問（擁有者決定：做前端時再決定）**：窄螢幕時側欄「移到上方」（設計稿 README）還是「收合」（SPEC 10.3）。
- **第 8 步要問**：資訊卡按「翻譯全文」時，標題要不要也換成中文（卡片標題預設顯示原文，已確認）。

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
- 第 4 步（擁有者確認）：
  - 第 6 章 `Item.body` 註解：「純文字」改成「簡化的 Markdown（10.8）；新聞類只有摘要片段」，與 5.2、10.8 一致。
  - 5.3：新增 Shorts 規則（照常收錄；同頻道、標題相同、1 小時內的 Shorts 併入一般影片的 `relatedUrls`）。
  - 第 6 章 `Item.relatedUrls` 註解：補上 Shorts 連結。
- 第 4 步之後（擁有者確認）：
  - 5.8：新增「排除的媒體」（`news.excludeOutlets`，媒體名稱或網域）。
- 第 5 步之前（擁有者確認）：
  - 第 6 章 `Item`：新增 `sourceLabel`。
  - 第 6 章 `PipelineState`：新增 `aiFailures`（itemId → 失敗次數）。
- 第 5 步之後（擁有者確認）：
  - 10.1：資訊卡的標題顯示原文（`title`）。

# PROGRESS

## 目前進度
Phase 1 第 1 步完成。下一步：第 2 步 `jp-official` fetcher + fixture 測試。

## 已完成
- **第 1 步：monorepo、shared 型別、CLAUDE.md**：建立 pnpm workspace（`packages/shared`、`packages/fetcher`、`packages/web` 空殼），照 SPEC 第 6 章寫 `packages/shared/src/types.ts`，`fetcher` 加入 `sources/types.ts` 和讀取 `config/` 的 `config.ts`。驗證：`pnpm test` 14 個測試全過（列舉不重複、數量符合 SPEC；真實 `config/` 只有已知來源 ID、只啟用 Phase 1、`ai` 區塊沒有 model）；`pnpm typecheck` 通過，並用一行故意的型別錯誤確認 `tsc` 會擋下。

## 決策紀錄
- **pnpm 透過 corepack**：Node 26 沒有內建 corepack，先 `npm install -g corepack` 再 `corepack use pnpm@12.23.0`；`packageManager` 欄位鎖定版本（含 sha512）。
- **Node 版本**：`engines.node` 寫 `26.x`，Actions 用 `node-version-file: package.json` 讀取，本機與 Actions 一致。
- **測試框架用 Vitest**；TypeScript 用 7.0.2。
- **列舉型別從 `as const` 陣列推導**（`SOURCE_IDS`、`CATEGORIES` 等）：之後 AI JSON schema、前端篩選器、執行期驗證都用同一份清單，不會和型別不一致。
- **型別位置**：資料型別（`RawItem`、`SourceConfig`、`WatchSource`、`SourcesConfig`、`KeywordsConfig`）放 shared；`fetcher/src/sources/types.ts` 只放 `SourceFetcher`、`FetchContext`、`Logger`。
- **`UserState` 先不放 shared**：只有前端用到，第 8 步依 SPEC 放在 `packages/web/src/store/userState.ts`。
- **web 先不裝 Vite／React**：第 8 步才需要，避免第 1 步範圍擴大。
- **tsconfig 額外開 `noUncheckedIndexedAccess`**：解析 HTML／RSS 時，陣列和物件取值較常出現 undefined，提早由型別擋下。
- **`pnpm fetch` 改成 `pnpm run fetch`**：`pnpm fetch` 是 pnpm 內建指令（預先下載套件），不會執行自訂 script。

## 待解決
- SPEC 5.2 `RawItem.body` 的註解寫「純文字」，但 10.8 規定 `body` 存簡化的 Markdown。shared 型別已依 10.8 寫成 Markdown；需要擁有者確認後，把 5.2 的註解改成一致。

## SPEC 變更
- 第 3 章技術選型：Node 版本改成 26，由 `package.json` 的 `engines.node` 統一管理。
- 5.2：程式碼註解補充資料型別定義在 shared；`RawItem` 新增 `watchId`、`note`。
- 第 6 章：`Item` 新增 `note`；`PipelineState.sources` 改成 `Partial<Record<…>>`。
- 第 7 章、第 11 章 `fetch.yml`：`pnpm fetch` 改成 `pnpm run fetch`，並說明原因。
- 8.1：模型名稱只從 `AI_MODEL` 讀取，`config/` 不放預設值；沒設定時管線失敗，並在 Discord `#系統` 說明缺少 `AI_MODEL`。
- 10.0：標題「兩個頁面」改成「頁面與路由」。
- 第 11 章 `fetch.yml`：`node-version: 22` 改成 `node-version-file: package.json`。

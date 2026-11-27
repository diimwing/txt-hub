# 設計稿參考檔

這個資料夾是前端（`SPEC.md` 第 10 章）的設計參考，**不是可以直接執行的程式碼**。

| 檔案 | 頁面 | 路由 |
|---|---|---|
| `Home.dc.html` | 首頁 | `#/` |
| `Main.dc.html` | 全部資訊（含收藏、釘選分頁、新增網址對話框、燈箱） | `#/all`、`#/bookmarks`、`#/pins` |
| `Detail.dc.html` | 詳細內容 | `#/item/{id}` |

線上可互動版本：https://claude.ai/artifact/6migJsvUfpNjaFZiz3uC5S（擁有者帳號才能開）

## 怎麼讀這些檔案
- 這是設計畫布工具的格式，不是 React：
  - `{{ name }}` 是插值，值來自檔案最下方 `class Component` 的 `renderVals()`。
  - `<sc-for list="{{items}}" as="it">` 等於 `items.map(it => ...)`。
  - `<sc-if value="{{cond}}">` 等於 `{cond && ...}`。
  - `onClick="{{fn}}"` 是事件處理。
  - `<a href="Main.dc.html">` 是畫板之間的連結，實作時換成對應的路由。
- 檔案裡的資料（`ITEMS`、`TOPICS`、`EVENTS` 等）全部是**示意資料**，不要搬進正式程式。
- 樣式是寫在 `style` 屬性裡的 inline style，只是為了設計工具方便編輯。**實作時不要照搬 inline style**：請整理成 CSS 變數與元件樣式（`SPEC.md` 10.3）。
- 圖示是手寫的 inline SVG（線條風格，`stroke-width: 2`），可以改用同風格的圖示庫（例如 Lucide）。
- 縮圖和圖片都是灰色佔位框，實作時換成真實圖片（`SPEC.md` 5.9、10.6）。
- 來源圖示列用文字（YT、X、JP）代替官方 logo，實作時依 `SPEC.md` 10.7 替換。

## 設計 token

### 顏色
| Token | 值 | 用途 |
|---|---|---|
| `--bg` | `#F4F5F7` | 頁面背景 |
| `--surface` | `#FFFFFF` | 卡片、側欄、標題列 |
| `--surface-muted` | `#F6F7FB` | AI 摘要底色 |
| `--border` | `#E3E5EA` | 卡片邊框、分隔線 |
| `--border-strong` | `#D5D8DF` | 按鈕、輸入框邊框 |
| `--text` | `#15171C` | 主要文字 |
| `--text-2` | `#3A3F4B` | 內文 |
| `--text-muted` | `#5C6270` | 次要資訊（來源、時間） |
| `--primary` | `#2F4AC2` | 主色：連結、未讀圓點、選中狀態 |
| `--primary-hover` | `#1E3291` | 主色 hover |
| `--primary-tint` | `#EEF1FD` | 選中項目底色 |
| `--dark` | `#15171C` | 「即將到來」區塊底色 |
| `--dark-2` | `#23262E` | 深色區塊內的列 |
| `--on-dark-muted` | `#C9CDD6` | 深色區塊上的次要文字 |
| `--countdown` | `#FDBA74` | 倒數時間 |
| `--urgent` | `#C2410C` | 「緊急」標籤、緊急卡片邊框（`#F3B38D`） |
| `--badge` | `#DC2626` | 未讀數紅點 |
| `--placeholder` | `#E6E8EE` | 圖片佔位框 |
| `--note-bg` | `#FFF8E6` | 使用者備註底色 |

### 分類標籤（底色 / 文字色）
| 分類 | 底色 | 文字 |
|---|---|---|
| 售票 ticketing | `#FFEDD5` | `#9A3412` |
| 公告 announcement | `#E0E7FF` | `#3730A3` |
| 直播 live | `#FEE2E2` | `#991B1B` |
| 商品 merch | `#FCE7F3` | `#9D174D` |
| 影片 video | `#DCFCE7` | `#166534` |
| 新聞 press | `#EEF0F4` | `#334155` |
| 演出 concert | `#EDE9FE` | `#5B21B6` |
| 發行 release | `#FEF3C7` | `#92400E` |
| 社群 social | `#E0F2FE` | `#075985` |

### 字型
- `font-family: Inter, "Noto Sans TC", "Noto Sans KR", "Noto Sans JP", system-ui, sans-serif`
- 內文 14px / 行高 1.55；詳細頁全文 15px / 行高 1.85，最大寬度 720px
- 卡片標題 16px / 600；頁面標題 18px（全部資訊）、24px（首頁）、26px（詳細頁）/ 700
- 標籤、來源資訊 12px

### 尺寸與間距
- 圓角：卡片 12px、大區塊 14px、按鈕 6～8px、膠囊與紅點 999px
- 頂部標題列高度 56px；分頁底線 3px
- 內容最大寬度：全部資訊 1320px、詳細頁 1240px、首頁 1080px
- 側欄寬度 220～260px；版面用 `flex-wrap`，窄螢幕時側欄移到上方
- 卡片內距 16px 18px；卡片之間間距 16px
- 按鈕高度：一般 32px、主要 36～38px、詳細頁動作按鈕 42px
- 縮圖：列表卡片 176×99（16:9）、首頁最新列表 96×54、來源圖示 52×52（首頁）
- 點擊範圍至少 32px，主要按鈕 44px

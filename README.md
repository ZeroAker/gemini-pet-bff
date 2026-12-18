# 🐱 Gemini Pet BFF (`gemini-pet-bff`)

一個建構於 **Cloudflare Workers + TypeScript (Hono) + Vertex AI Gemini + Upstash Redis + Mem0 + GitHub Actions** 的跨裝置 AI Agent 桌寵後端與 PWA 介面。

支援 **PC / Android 無縫同步記憶與狀態**、**動態複雜度模型路由**、**每小時生理時鐘演化**、**深夜發夢記憶整理與性格成長**、**遊戲視覺認知雲端輔助（Stage A 自動框選／角色與多 Boss 辨識 + Stage B Teacher 標註蒸餾）**，以及**受安全沙盒保護的多步驟自主升級（Self-Upgrade）系統**。

> 本倉庫僅保留需 `wrangler deploy` 部署至雲端的 Cloudflare Workers 與 PWA 程式碼；Electron 桌面端、本機 GPU Vision Sidecar 與 WoW Bridge 插件統一維護於 `gemini-pet-desktop`。

---

## ✨ 核心功能亮點

### 1. 動態複雜度路由與 Agent 工具鏈
- **三級自動模型切換（支援於設定面板動態覆寫）**：根據訊息複雜度與意圖自動分派模型，並內建跨世代參數相容與自動降級備援鏈：
  - `simple`（路由器 / 網頁搜尋 / 主動關懷）：`gemini-3.5-flash-lite` → `gemini-helium` (`MINIMAL`) → `gemini-4-hydrogen`
  - `medium`（日常對話 / 工具呼叫 / 桌面反應 / 遊戲視覺）：`gemini-helium` → `gemini-4-hydrogen` → `gemini-3.5-flash-lite`
  - `complex`（深度分析 / Self-Upgrade 修復）：`gemini-4-neon` → `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.5-flash-lite`
- **多輪 Function Calling（最多 4 輪）**：完整保留 Gemini 3 / 4 工具呼叫所需的 `thoughtSignature`，並支援桌面端本機動作中斷續傳（`/v1/pet/interact/resume`）。
- **工具宣告與執行解耦**：`src/tools.ts` 專責工具 Schema 宣告與按意圖動態掛載，內建核心工具實作獨立於 `src/tools/builtin-handlers.ts`，自訂插件則由 `src/plugins/registry.ts` 統一註冊。

### 2. 跨裝置分層記憶、領域服務與深夜「發夢」系統
- **領域服務模組化（`src/services/*`）**：
  - **即時短期記憶與狀態（`src/services/redis-state.service.ts`）**：透過 Upstash Redis 保存最近 12 輪對話、好感度、活力值、無聊度、跨裝置待辦、程序性技能（Skills / SOP）、WhatsApp 通知佇列與分散式並發鎖（25s TTL）。
  - **語意長期記憶（`src/services/mem0-memory.service.ts`）**：自動檢索與非同步提煉使用者長期偏好與生活習慣（Mem0 v3）。
  - **AI 對話與螢幕主動反應（`src/services/gemini-agent.service.ts`）**：封裝 Vertex AI 呼叫、動態複雜度路由、多輪工具迴圈與桌面螢幕吐槽生成（`POST /v1/pet/screen-react`）。
  - **遊戲視覺認知與訓練標註服務（`src/services/game-vision.service.ts`）**：獨立負責 Stage A / Stage B 雲端視覺能力：
    - `POST /v1/pet/atlas/auto-calibrate`：自動框選遊戲 HUD ROI（`ACTIVE_CHAR`、`SQUAD_1..4`、`BOSS`、`BOSS_2..4`、`ZONE`、`DIALOG`）。
    - `POST /v1/pet/atlas/identify`：搭配 Google Search 辨識未知遊戲角色、多 Boss（1–4 隻同時回傳 `entities` 陣列）、NPC／物件並生成繁中知識卡，內建選單與半截頭像防呆守衛。
    - `POST /v1/pet/samples/teacher-label`：Stage B Teacher-Student 蒸餾標註（支援 WoW 與通用遊戲結構化繁中標籤）。
  - **聯網搜尋服務（`src/services/web-search.service.ts`）**：封裝 Google Search Grounding 與網頁查詢能力。
  - **相容轉發入口（`src/services.ts`）**：以 Facade 模式統一匯出各領域服務。
- **深夜發夢引擎（Cloudflare Cron Job / `src/dream.ts`）**：
  - 每日香港時間 **03:00** 由 Cloudflare Cron Trigger (`0 * * * *`) 自動執行（亦支援從 PWA「🌙 立即發夢」或 `POST /v1/pet/dream/trigger` 即時觸發）。
  - 整理當日 `dream_inbox` 對話，產出**第一人稱桌寵日記**（最多保留 60 篇）與翌日注入用的**近期近況快照**（`recent_snapshot`）。
  - **四軸性格微演化**：溫柔（`warmth`）、俏皮（`playfulness`）、吐槽（`teasing`）、詳盡（`chattiness`），每日漂移嚴格限制在 `±5` 以內，內建 Prompt Injection 過濾，並保留最近 **7 個歷史版本**支援一鍵回滾。
  - 將新發現的高價值事實非破壞性追加至 Mem0。

### 3. 生理時鐘作息系統（Cloudflare Cron）
- 每小時由 Cloudflare Cron Trigger (`0 * * * *`) 執行 `src/plugins/lifecycle.ts`。
- 依香港時區區分**平日與週末作息**（深夜睡眠回血、週末賴床、上班打氣、放工關懷）。
- 追蹤**無聊度（`boredom`）**（無互動每小時 +8，互動即歸零）與即時廣東話小動作（`activity`），超過 24 小時未互動會觸發想念狀態。

### 4. 安全沙盒化多步自主升級（Agentic Self-Upgrade）
- 當使用者透過對話要求新增／修改／刪除功能或調整 PWA 介面時，Worker 於 1 秒內派發 `workflow_dispatch` 至 GitHub Actions（`self-upgrade-runner.yml`），徹底避開 Serverless 逾時限制。
- **20 輪自主工程師 Agent（`scripts/self-upgrade.mjs`）**：
  - 內建 `list_files`、`read_file`、`search_in_file`、`write_file`、`patch_file`、`delete_file`、`run_checks`、`finish_upgrade`、`reject_upgrade` 工具，並具備舊輪次長輸出自動摺疊（Context Pruning）機制。
  - 使用 `node:https` 原生 SSE 串流搭配 **5 分鐘 Idle Watchdog**、逾時自動原地重試，與 **20 秒 Redis 即時心跳**同步給 PWA 進度面板。
- **多層核心保護防線**：
  - **白名單隔離**：僅允許修改 `src/plugins/*.ts`、`src/ui.ts` 與 `src/ui/**`（包含各功能子資料夾下的 `.ts`、`.html`、`.css`、`.js`）；核心架構檔案僅供唯讀參考。
  - **核心不可破壞**：嚴禁刪除 `src/plugins/registry.ts`、`src/plugins/lifecycle.ts`、`src/plugins/stickers.ts`、`src/ui.ts`、`src/ui/ui-module-types.ts`、`src/ui/ui-events.ts` 與 `src/ui/core/desktop-adapter.js`，禁止覆寫核心保留工具名稱與使用 `eval` / `new Function`。
  - **自動驗證閘門**：合併前強制通過跨檔 VM 沙盒 UI 契約檢查、所有內嵌 `<script>` 語法驗證與全專案 `npx tsc --noEmit`，通過後自動建分支、開 PR 並 Squash Merge 觸發 Cloudflare 部署。

### 5. 模組化 PWA 與桌面端適配介面
- 採用**按功能垂直拆分的子資料夾架構（`src/ui/<module>/`）**：每個功能模組獨立一個子資料夾（內含原生 `.html`、`.css`、`script.js` 與組裝定義檔 `service.ts`），透過 `src/ui/ui-module-types.ts` 定義統一插槽介面、`src/ui/ui-events.ts` 定義跨模組 `CustomEvent` 事件匯流排合約，最後由 `src/ui.ts` 匯總組裝輸出於根路由 `/`。
- 內建五大功能模組資料夾 + 桌面端橋接層：
  1. **`src/ui/core/`（核心骨架、聊天與桌面橋接）**：全域與動態主題樣式、頂部狀態列、聊天視窗、快捷互動列、貼圖抽屜、連線設定彈窗，以及專責 Electron IPC 整合的 `desktop-adapter.js`（透明懸浮氣泡、螢幕視覺設定、背景雲端任務中繼、WhatsApp 與本機動作）。
  2. **`src/ui/upgrade/`（🪵 Log Cabin 升級日誌面板）**：即時輪詢進度條、步驟日誌、PR 與 GitHub Actions 雙源狀態校準。
  3. **`src/ui/proactive/`（🔔 主動關懷排程面板）**：每日／固定間隔／閒置提醒規則、AI 隨機生成句子開關、主動關懷氣泡與升級完成通知。
  4. **`src/ui/care-game/`（🎮 餵食與互動小遊戲）**：香烤小魚乾／草莓蛋糕／星光特調咖啡餵食、猜拳大作戰、10 秒點擊接愛心挑戰。
  5. **`src/ui/diary-persona/`（📖 日記與性格演化面板）**：時間軸日記本、四軸性格條、共同梗標籤、對主人的印象、一鍵還原性格與手動「立即發夢」。

---

## 🔌 主要 API 端點

| 路徑 | 方法 | 說明 |
| :--- | :--- | :--- |
| `/` | `GET` | 輸出組裝後之 PWA / 桌面端前端介面 |
| `/health` | `GET` | 服務健康檢查與環境變數載入狀態 |
| `/v1/pet/interact` | `POST` | 主對話互動入口（支援文字、貼圖、螢幕上下文與工具呼叫） |
| `/v1/pet/interact/resume` | `POST` | 桌面端本機動作執行完成後回傳結果並續行對話 |
| `/v1/pet/screen-react` | `POST` | 依本機視覺觀察結果決定是否主動吐槽並生成廣東話氣泡 |
| `/v1/pet/atlas/auto-calibrate` | `POST` | 雲端自動辨識並回傳遊戲 HUD 槽位座標（Stage A） |
| `/v1/pet/atlas/identify` | `POST` | 雲端聯網辨識遊戲角色／1–4 隻 Boss／物件並回傳知識卡（Stage A） |
| `/v1/pet/samples/teacher-label` | `POST` | 雲端 Teacher 標註遊戲畫面供本地模型訓練飛輪使用（Stage B） |
| `/v1/pet/state` / `/v1/pet/lifecycle/tick` | `GET` / `POST` | 讀取狀態或觸發每小時生理時鐘更新 |
| `/v1/pet/dream/trigger` / `/v1/pet/diaries` / `/v1/pet/persona` | `POST` / `GET` | 手動發夢、查詢日記本與性格演化（含回滾） |
| `/v1/pet/proactive` / `/v1/pet/proactive/claim` | `GET` / `POST` / `PUT` | 主動關懷排程管理與去重認領 |
| `/v1/pet/upgrade/status` | `GET` | 查詢自主升級進度與心跳日誌 |

---

## 🗂️ 專案結構

```text
gemini-pet-bff/
├── .github/
│   └── workflows/
│       ├── nightly-dream.yml            # 每日 03:00 HKT 發夢記憶整理與性格演化排程
│       └── self-upgrade-runner.yml      # Agentic 自主升級遠端執行環境（含 concurrency 鎖）
├── scripts/
│   ├── nightly-dream.mjs                # 深宵反思、日記生成、性格微調與 Mem0 精煉腳本
│   └── self-upgrade.mjs                 # 20 輪多步自主寫碼、沙盒檢查、PR 與自動合併引擎
├── src/
│   ├── index.ts                         # Hono 路由掛載入口與 Cloudflare Cron Handler
│   ├── middleware/
│   │   └── auth.ts                      # Bearer Token（requireBffAuth）與桌面端（requireDesktopClient）驗證
│   ├── routes/
│   │   └── pet-interact.ts              # /v1/pet/interact 對話協同、並發鎖與狀態更新控制器
│   ├── services.ts                      # 領域服務統一匯出入口（Facade Re-export）
│   ├── services/
│   │   ├── redis-state.service.ts       # StateService：Upstash Redis 狀態、鎖、待辦、日記與技能
│   │   ├── mem0-memory.service.ts       # MemoryService：Mem0 v3 長期語意記憶檢索與寫入
│   │   ├── gemini-agent.service.ts      # GeminiService：動態複雜度路由、對話工具迴圈與主動螢幕吐槽
│   │   ├── game-vision.service.ts       # GameVisionService：遊戲 HUD 自動校準、角色/多 Boss 辨識與 Teacher 標註
│   │   └── web-search.service.ts        # WebSearchService：聯網搜尋與即時資訊查詢
│   ├── tools.ts                         # 工具 Schema 宣告、按意圖動態掛載與統一派發器
│   ├── tools/
│   │   └── builtin-handlers.ts          # 內建核心工具（時間、待辦、網頁、自我升級、Skills）實作
│   ├── dream.ts                         # 深夜發夢引擎（日記生成、性格微調與 Mem0 精煉）
│   ├── upgrader.ts                      # 自我升級任務派發器與核心保護工具清單
│   ├── types.ts                         # 全專案 TypeScript Strict 核心型別定義
│   ├── types/
│   │   └── electron-pet.d.ts            # Electron 桌面端 window.electronPet 橋接型別合約
│   ├── assets.d.ts                      # .html / .css / .js 靜態資源模組型別宣告
│   ├── ui.ts                            # PWA HTML 組裝入口（核心受保護）
│   ├── ui/                              # 按功能垂直模組化的前端子資料夾
│   │   ├── ui-module-types.ts           # UI 功能模組共用插槽介面定義（核心受保護）
│   │   ├── ui-events.ts                 # UI 跨模組 CustomEvent 事件名稱與 Payload 合約（核心受保護）
│   │   ├── core/                        # 核心骨架、聊天、貼圖、設定與 desktop-adapter.js
│   │   ├── upgrade/                     # 頂部進度條與 Log Cabin 升級日誌面板
│   │   ├── proactive/                   # 主動關懷氣泡與排程管理面板
│   │   ├── care-game/                   # 點心餵食、猜拳與 10 秒接愛心小遊戲
│   │   └── diary-persona/               # 桌寵日記時間軸與四軸性格演化面板
│   └── plugins/                         # 可由自我升級維護的後端插件沙盒
│       ├── registry.ts                  # 插件註冊表（禁止刪除）
│       ├── lifecycle.ts                 # 每小時生理時鐘作息與無聊度規則（禁止刪除）
│       ├── stickers.ts                  # 貼圖註冊表與提示目錄（禁止刪除）
│       ├── github-actions-upgrade-status.ts
│       ├── proactive-messages.ts
│       └── pet-care-game.ts
├── public/stickers/                     # 桌寵貼圖靜態資產
├── package.json
├── tsconfig.json
└── wrangler.toml
```

---

## 🛠️ 本地驗證與部署

```bash
# TypeScript 嚴格型別檢查
npx tsc --noEmit

# 部署至 Cloudflare Workers
npx wrangler deploy
```

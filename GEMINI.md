# Gemini Pet BFF — 專案架構與自我升級規範

本專案為執行於 **Cloudflare Workers**（Hono + TypeScript strict mode）的 AI 桌寵 BFF 與 PWA 前端（僅包含需 `wrangler deploy` 部署至雲端之程式碼；Electron 桌面端與本地 Python GPU Sidecar 統一存放於 `gemini-pet-desktop` repo，所有個人化本地設定與樣本統一存放於 repo 之外的 `Documents\GeminiPetWorkspace\`）。

## 目錄架構
- `src/index.ts`：Hono 路由入口、Cron 排程與全域錯誤處理（保留 `/health`、`/v1/pet/interact`、`/v1/pet/upgrade/status`、`requireBffAuth`、`requireDesktopClient`）。
- `src/middleware/auth.ts`：Bearer Token 驗證（`requireBffAuth`）與桌面端驗證（`requireDesktopClient`）。
- `src/routes/`：互動與業務路由。
- `src/services/`：Redis 狀態服務、Mem0 記憶服務、Gemini Agent 服務。
- `src/tools.ts` & `src/tools/builtin-handlers.ts`：內建核心工具與意圖路由。
- `src/upgrader.ts`：派發 GitHub Actions 自我升級工作流，並定義 `PROTECTED_CORE_TOOLS`。
- `src/plugins/`：
  - `registry.ts`：自訂插件註冊表（`CUSTOM_PLUGINS`）。**新增或刪除插件時必須同步更新此檔**。
  - `lifecycle.ts`：每小時 Cron 生理時鐘規則（必須保留 `computeNextLifecycleState`）。
  - `stickers.ts`：貼圖註冊表（必須保留 `STICKER_PACK`；不可刪除 `public/stickers/` 圖片）。
- `src/ui.ts` & `src/ui/*/`：
  - 前端依功能垂直拆分於 `src/ui/core/`、`src/ui/upgrade/`、`src/ui/proactive/`、`src/ui/care-game/`、`src/ui/diary-persona/`。
  - 每個模組包含 `.html`、`.css`、`script.js` 與組裝用 `service.ts`，由 `src/ui/ui-events.ts` 定義跨模組 CustomEvent。
  - 組裝後的 `CHAT_HTML` 必須保留 `/v1/pet/interact`、`/v1/pet/upgrade/status`、`pet_bff_token`、`pet_user_id`，以及核心 DOM ID：`#chat`、`#msgInput`、`#sendBtn`、`#upgradeBtn`。
  - **桌面適配保護**：除非需求明確涉及 Electron 桌面端，否則務必完整保留檔案中標記 `[DESKTOP-ADAPTER-ONLY]` 的區塊。
- `scripts/self-upgrade.mjs`：自我升級安全外殼與 PR 自動化腳本。

## 開發與安全鐵律
1. **後端相容性**：`src/**` 僅能使用標準 Web API（`fetch`、`URL`、`Intl`、`crypto` 等）與純 TypeScript strict mode（不可用 `any`、不可留未使用變數、不可使用 `eval` / `new Function`）。
2. **禁止無理由刪檔或刪碼**：嚴禁刪除核心基建或合約檔案（`src/index.ts`、`src/middleware/auth.ts`、`src/upgrader.ts`、`src/types.ts`、`src/types/electron-pet.d.ts`、`src/tools.ts`、`src/services.ts`、`src/ui.ts`、`src/ui/core/desktop-adapter.js`、`src/plugins/registry.ts`、`src/plugins/lifecycle.ts`、`src/plugins/stickers.ts`、`scripts/self-upgrade.mjs`、`wrangler.toml`、`package.json`、`tsconfig.json` 等）；亦禁止為了消除編譯錯誤而大段刪減既有功能程式碼。
3. **禁止觸碰機密與系統目錄**：不可讀寫 `.git/`、`node_modules/`、`.wrangler/`、`sidecar/.venv/`、`.env*`、`.dev.vars*`、`package-lock.json` 與圖片等二進位資產。
4. **禁止執行 Git / PR 指令**：檔案改完並驗證 `npx tsc --noEmit` 通過即可結束，分支、Commit、PR 與 Merge 一律由外殼腳本統一處理。
5. **驗證規範**：修改完成後請先執行 `npx tsc --noEmit` 確認零型別錯誤；若修改 `.mjs` 腳本請執行 `node --check <file>`。

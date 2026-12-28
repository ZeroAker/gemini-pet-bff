# Gemini Pet BFF — 專案架構與開發規範

本專案為執行於 **Cloudflare Workers**（Hono + TypeScript strict mode）的 AI 桌寵 BFF 與 PWA 前端（僅包含需 `wrangler deploy` 部署至雲端之程式碼；Electron 桌面端與本地 Python GPU Sidecar 統一存放於 `gemini-pet-desktop` repo，所有個人化本地設定與樣本統一存放於 repo 之外的 `Documents\GeminiPetWorkspace\`）。

## 目錄架構
- `src/index.ts`：Hono 路由入口、Cron 排程與全域錯誤處理（保留 `/health`、`/v1/pet/interact`、`requireBffAuth`、`requireDesktopClient`）。
- `src/middleware/auth.ts`：Bearer Token 驗證（`requireBffAuth`）與桌面端驗證（`requireDesktopClient`）。
- `src/routes/`：互動與業務路由。
- `src/services/`：`redis-state.service.ts`、`mem0-memory.service.ts`、`gemini-agent.service.ts`、`game-vision.service.ts`、`model-config.service.ts`、`reaction-distiller.service.ts`、`web-search.service.ts`（統一由 `src/services.ts` 轉發匯出）。
- `src/tools.ts` & `src/tools/builtin-handlers.ts`：內建核心工具與意圖路由。
- `src/plugins/`：
  - `registry.ts`：自訂插件註冊表（`CUSTOM_PLUGINS`）。**新增或刪除插件時必須同步更新此檔**。
  - `lifecycle.ts`：每小時 Cron 生理時鐘規則（必須保留 `computeNextLifecycleState`）。
  - `stickers.ts`：貼圖註冊表（必須保留 `STICKER_PACK`；不可刪除 `public/stickers/` 圖片）。
- `src/ui.ts` & `src/ui/*/`：
  - 前端依功能垂直拆分於 `src/ui/core/`、`src/ui/proactive/`、`src/ui/care-game/`、`src/ui/diary-persona/`。
  - 每個模組包含 `.html`、`.css`、`script.js` 與組裝用 `service.ts`，由 `src/ui/ui-events.ts` 定義跨模組 CustomEvent。
  - 組裝後的 `CHAT_HTML` 必須保留 `/v1/pet/interact`、`pet_bff_token`、`pet_user_id`，以及核心 DOM ID：`#chat`、`#msgInput`、`#sendBtn`。
  - **桌面適配保護**：除非需求明確涉及 Electron 桌面端，否則務必完整保留檔案中標記 `[DESKTOP-ADAPTER-ONLY]` 的區塊。

## 開發與安全鐵律
1. **後端相容性**：`src/**` 僅能使用標準 Web API（`fetch`、`URL`、`Intl`、`crypto` 等）與純 TypeScript strict mode（不可用 `any`、不可留未使用變數、不可使用 `eval` / `new Function`）。
2. **禁止無理由刪檔或刪碼**：嚴禁刪除核心基建或合約檔案（`src/index.ts`、`src/middleware/auth.ts`、`src/types.ts`、`src/types/electron-pet.d.ts`、`src/tools.ts`、`src/services.ts`、`src/ui.ts`、`src/ui/core/desktop-adapter.js`、`src/plugins/registry.ts`、`src/plugins/lifecycle.ts`、`src/plugins/stickers.ts`、`wrangler.toml`、`package.json`、`tsconfig.json` 等）；亦禁止為了消除編譯錯誤而大段刪減既有功能程式碼。
3. **禁止觸碰機密與系統目錄**：不可讀寫 `.git/`、`node_modules/`、`.wrangler/`、`sidecar/.venv/`（註：`gemini-pet-desktop/gpu-vision-sidecar.js` 仍會以此作為 `legacyVenvDir` 後備路徑，切勿刪除）、`.env*`、`.dev.vars*`、`package-lock.json` 與圖片等二進位資產。
4. **禁止執行 Git / PR 指令**：檔案改完並驗證 `npm run check` 通過即可結束。
5. **驗證規範**：修改完成後請執行 `npm run check`（包含 `npx tsc --noEmit`、`scripts/check-ui-bundle.mjs` 拼接後語法與核心錨點檢查，以及 `scripts/check-models-sync.mjs` 模型預設值一致性檢查）；若修改其他 `.mjs` 腳本請執行 `node --check <file>`；若修改 `src/types/electron-pet.d.ts` 請同步確認 `../gemini-pet-desktop/preload.js` 與 `node ../gemini-pet-desktop/scripts/check-contracts.mjs`。

## 專案 Skills（按需載入）
- `.agents/skills/bff-ui-module/SKILL.md`：修改 `src/ui/**`、`src/ui.ts` 或跨模組事件時使用。
- `.agents/skills/bff-model-and-tool/SKILL.md`：新增／修改工具插件、Gemini 模型路由或 `wrangler.toml` / `nightly-dream.yml` 模型設定時使用。

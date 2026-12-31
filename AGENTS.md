# Repository Guide for AI Agents — `gemini-pet-bff`

Cloudflare Workers (Hono + TypeScript strict mode) AI desktop-pet BFF and concatenated PWA / Electron desktop-adapter frontend. For full security rules, protected files, and project skills, see [`./GEMINI.md`](./GEMINI.md).

## Commands
- Full verification: `npm run check` (`tsc --noEmit` + `scripts/check-ui-bundle.mjs` + `scripts/check-models-sync.mjs`)
- Typecheck only: `npm run typecheck`
- UI bundle & anchors: `npm run check:ui`
- Model defaults sync: `npm run check:models`
- Modularity audit: `node C:\Users\zero0\.gemini\config\skills\ai-modular-repo\scripts\audit_repo.mjs .`

## Module Map
| Module / Path | Responsibility | Public Entry | May Import |
| :--- | :--- | :--- | :--- |
| `src/index.ts` | Hono composition root, auth middleware order, Cron entry | `src/index.ts` | `routes/*`, `middleware/*`, `ui.ts` |
| `src/middleware/auth.ts` | `requireBffAuth` & `requireDesktopClient` guards | `auth.ts` | `types.ts` |
| `src/routes/` | Domain HTTP route registrars (`pet-interact`, `pet-meta`, `pet-vision`, `pet-atlas-samples`, `pet-whatsapp`, `pet-proactive`) | per-file | `services/*`, `plugins/*`, `types.ts` |
| `src/services/redis-state/` | Upstash Redis HTTP, state/history/todos, dream, skills, signals stores | `redis-state.service.ts` | `types.ts`, `model-config.service.ts` |
| `src/services/gemini-agent/` | Vertex client, chat prompts, tool loop (`thoughtSignature`), screen reactions | `gemini-agent.service.ts` | `model-config`, `redis-state`, `tools.ts` |
| `src/services/game-vision/` | Stage A ROI calibration/identification & Stage B teacher-label | `game-vision.service.ts` | `model-config`, `types.ts` |
| `src/services/model-config.service.ts` | Model slot defaults, `isThinkingModel`, `resolveThinkingLevel` | `model-config.service.ts` | `types.ts` (narrow `ModelConfigReader`) |
| `src/services/` (other) | `mem0-memory`, `reaction-distiller`, `web-search` | `src/services.ts` (compat barrel) | `types.ts`, `redis-state` |
| `src/dream/` & `scripts/` | Nightly dream helpers, Vertex client, CLI runner | `src/dream.ts`, `scripts/nightly-dream.mjs` | specific services (never `services.ts`) |
| `src/tools.ts` & `src/tools/builtin-handlers.ts` | Core tool schemas, intent routing, built-in handlers | `tools.ts` | specific services (`redis-state`) |
| `src/plugins/proactive/` | Schedule rules, tiered store, AI text gen, CRUD, dispatch | `proactive-messages.ts` | `types.ts` |
| `src/plugins/weather/` | HKO/Open-Meteo types, tables, pure formatters, fetch client | `weather.ts` | `types.ts` |
| `src/plugins/` (core) | `registry.ts` (`CUSTOM_PLUGINS`), `lifecycle.ts`, `stickers.ts`, `pet-care-game.ts` | `registry.ts` | `types.ts` |
| `src/ui/` | Vertical UI modules (`core`, `proactive`, `care-game`, `diary-persona`) bundled by `src/ui.ts` | `<mod>/service.ts` | sibling `.html`/`.css`/`.js`, `ui-events.ts` |
| `src/types.ts` & `src/types/electron-pet.d.ts` | Leaf domain types & Electron bridge contract | leaf files | zero internal runtime imports |

## Where to Put New Code
- New HTTP endpoint → existing domain file under `src/routes/` (or a new registrar mounted from `src/index.ts`).
- New custom tool plugin → `src/plugins/<name>.ts` (or `<name>/` facade) and register in `src/plugins/registry.ts`.
- New Redis state key → appropriate `src/services/redis-state/*-store.ts`, then expose on `redis-state.service.ts`.
- New UI feature → vertical folder under `src/ui/<feature>/`; keep UI `.js` named to match the Text `globs` in `wrangler.toml` (`**/script.js`, `**/desktop-adapter*.js`, `**/core-*.js`, `**/proactive-*.js` — Wrangler 3.x matches basename globs, not `src/ui/**/*.js`).
- New model slot default → sync `wrangler.toml`, `src/services/model-config.service.ts`, and `.github/workflows/nightly-dream.yml`.

## Modularity Rules
- Target 80–350 lines per hand-written file; split before > 500 lines (> 20 KB).
- Keep dependencies acyclic (`index` → `routes` → `services`/`plugins` → `types`); import concrete services inside `tools`/`dream`/`services` instead of `src/services.ts` barrel.
- Keep `src/ui/core/desktop-adapter*.js` marked `[DESKTOP-ADAPTER-ONLY]`; each UI `.js` slice must pass standalone `node --check` (no split open blocks/IIFEs).
- Never mix structural refactors with behavior changes. Update this Module Map when adding/renaming a module.

## Known Exceptions
- `src/ui/core/` holds 20 flat files intentionally so `check-ui-bundle.mjs` (`./filename.js` regex) works without changing the bundler contract.
- `src/ui/core/styles.css` is a single CSS sheet defining the `:root` Obsidian Violet `--gp-*` tokens and theme gradients.

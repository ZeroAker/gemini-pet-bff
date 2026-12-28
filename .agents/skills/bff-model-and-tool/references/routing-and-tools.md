# Model Routing, Services & Plugins Reference

## Default Model Slots (must stay synced across 3 files)
| Env Var | TS Key (`DEFAULT_FALLBACK_MODELS`) | Default ID | Role |
| :--- | :--- | :--- | :--- |
| `MODEL_FAST` | `fast` | `gemini-3.5-flash-lite` | Router / web search / proactive |
| `MODEL_BALANCED` | `balanced` | `gemini-helium` | Chat / tool calls / desktop react / vision |
| `MODEL_DEEP` | `deep` | `gemini-4-neon` | Deep analysis |
| `MODEL_DREAMER` | `dreamer` | `gemini-helium` | Nightly dream (Cron + `nightly-dream.yml`) |

Synced files:
- `wrangler.toml` (`[vars]`)
- `src/services/model-config.service.ts` (`DEFAULT_FALLBACK_MODELS`)
- `.github/workflows/nightly-dream.yml` (`MODEL_DREAMER`)

## Thinking Level Rules (`model-config.service.ts`)
- `isThinkingModel(model)`: true for `gemini-4*`, `gemini-5*`, `gemini-helium`, `gemini-helium-*` (note: official Helium ID has **no** `-4-` prefix).
- `supportsMinimalThinking(model)`: true **only** for `gemini-helium` / `gemini-helium-*`. Other thinking models must downgrade `MINIMAL` to `LOW` via `resolveThinkingLevel()`.

## Registered Custom Plugins (`src/plugins/registry.ts`)
1. `proactiveMessagesPlugin` (`src/plugins/proactive-messages.ts`)
2. `petCareGamePlugin` (`src/plugins/pet-care-game.ts`)
3. `getWeatherPlugin` (`src/plugins/weather.ts`)

Protected core plugin files (never delete): `registry.ts`, `lifecycle.ts`, `stickers.ts`.

## Domain Services (`src/services/`, re-exported by `src/services.ts`)
- `redis-state.service.ts`: Upstash Redis state, 25s lock, todos, diaries, skills, model overrides
- `mem0-memory.service.ts`: Mem0 v3 semantic long-term memory
- `gemini-agent.service.ts`: Vertex AI calls, complexity routing, 4-round tool loop, `screen-react`
- `game-vision.service.ts`: Stage A auto-calibrate / identify / identify-batch, Stage B teacher-label
- `model-config.service.ts`: Model override sanitization, presets, thinking-level resolver
- `reaction-distiller.service.ts`: Screen reaction digest & topic ledger distillation
- `web-search.service.ts`: Google Search grounding & web query helpers

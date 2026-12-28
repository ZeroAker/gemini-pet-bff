---
name: bff-model-and-tool
description: >-
  Use this skill when adding or modifying BFF plugins/tools (src/tools.ts,
  src/tools/builtin-handlers.ts, src/plugins/**), changing Gemini model IDs or
  thinkingConfig routing (wrangler.toml, model-config.service.ts, gemini-agent.service.ts),
  or editing the nightly dream workflow (src/dream.ts, scripts/nightly-dream.mjs, nightly-dream.yml).
---

# BFF Model Routing & Tool Plugin Workflow

## Reference
- See [routing-and-tools.md](./references/routing-and-tools.md) for current model slots, thinking-level compatibility rules, registered plugins, and domain services.

## Adding or Modifying a Tool Plugin

1. Keep schema declaration and intent gating in `src/tools.ts`.
2. Put built-in core tools in `src/tools/builtin-handlers.ts`; put custom plugins under `src/plugins/<name>.ts`.
3. Whenever adding or deleting a custom plugin, **always** update `CUSTOM_PLUGINS` in `src/plugins/registry.ts`.
4. Preserve `src/plugins/lifecycle.ts` (`computeNextLifecycleState`) and `src/plugins/stickers.ts` (`STICKER_PACK` and `public/stickers/` assets).
5. Use only standard Web APIs (`fetch`, `URL`, `Intl`, `crypto`) and strict TypeScript (no `any`, no `eval` / `new Function`, no unused variables).

## Changing Model IDs or Thinking Levels

1. Update **all three** default sources together:
   - `wrangler.toml` (`MODEL_FAST`, `MODEL_BALANCED`, `MODEL_DEEP`, `MODEL_DREAMER`)
   - `src/services/model-config.service.ts` (`DEFAULT_FALLBACK_MODELS`)
   - `.github/workflows/nightly-dream.yml` (`MODEL_DREAMER`)
2. Route thinking levels through `resolveThinkingLevel()` in `src/services/model-config.service.ts`:
   - `gemini-helium` supports `MINIMAL`; other `gemini-4*` models require at least `LOW`.
3. Keep `thoughtSignature` preservation intact inside the multi-turn function-calling loop in `src/services/gemini-agent.service.ts`.

## Verification

1. Run `node scripts/check-models-sync.mjs` to confirm all model defaults agree.
2. Run `npm run check` (`tsc --noEmit` + UI bundle check + model sync check).
3. If editing `scripts/nightly-dream.mjs`, confirm `node --check scripts/nightly-dream.mjs` passes (already included in `check-ui-bundle.mjs`).

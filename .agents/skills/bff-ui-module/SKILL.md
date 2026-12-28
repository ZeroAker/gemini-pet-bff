---
name: bff-ui-module
description: >-
  Use this skill when modifying any PWA or desktop-adapter UI files in
  gemini-pet-bff (src/ui.ts, src/ui/**, src/ui/ui-events.ts, or desktop-adapter.js),
  or when diagnosing concatenated script errors, missing DOM IDs, or cross-module collisions.
---

# BFF UI Module Workflow

`src/ui.ts` concatenates all feature modules' `.css`, `.html`, and `.js` files into a **single** `<script id="ui-script">` HTML response. Because TypeScript (`tsc --noEmit`) does not check `.js` text imports, top-level redeclarations or syntax errors across modules only surface at runtime unless validated.

## Reference
- See [module-map.md](./references/module-map.md) for module order, slot contract, CustomEvent names, and protected anchors.

## Steps

1. Identify the vertical module under `src/ui/` (`core`, `proactive`, `care-game`, or `diary-persona`).
2. Keep cross-module communication on `UI_EVENTS` from `src/ui/ui-events.ts`; avoid introducing new global variable names that collide with other modules' `script.js`.
3. Wrap module-local state in an IIFE or module-prefixed identifiers (since all `script.js` files share global scope after concatenation).
4. Do **not** modify blocks marked `[DESKTOP-ADAPTER-ONLY]` in `src/ui/core/service.ts` or `src/ui/core/desktop-adapter.js` unless the task explicitly targets Electron desktop integration.
5. Keep required anchors intact: `#chat`, `#msgInput`, `#sendBtn`, `/v1/pet/interact`, `pet_bff_token`, `pet_user_id`.
6. If editing `window.electronPet` calls in `desktop-adapter.js`, also run the cross-repo check against `../gemini-pet-desktop/preload.js`.

## Verification

1. Run from `gemini-pet-bff/`:
   - `node scripts/check-ui-bundle.mjs` (verifies `[DESKTOP-ADAPTER-ONLY]`, individual `.js` syntax, concatenated `<script id="ui-script">` syntax, and required DOM/JS anchors)
   - `npm run check` (adds `tsc --noEmit` and model sync check)
2. For visual, DOM, or console debugging of the assembled page, use Chrome DevTools to inspect `#ui-script`, Console errors, and Network calls.

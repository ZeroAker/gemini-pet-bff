# UI Module Map (`gemini-pet-bff/src/ui/`)

## Assembly Order (`src/ui.ts`)
1. `core` (`moduleCore` — `desktop-adapter.js` is prepended **before** `script.js`)
2. `proactive` (`moduleProactive` — contributes `topHtml`, `modalHtml`, `styles`, `script`)
3. `care-game` (`moduleCareGame` — contributes `modalHtml`, `styles`, `script`)
4. `diary-persona` (`moduleDiaryPersona` — contributes `modalHtml`, `styles`, `script`)

All `styles` are joined into `<style id="ui-styles">`. All `script` blocks are joined verbatim into a single `<script id="ui-script">`.

## Text Import Rule (`wrangler.toml`)
`[[rules]] type = "Text"` covers `**/*.html`, `**/*.css`, `**/script.js`, and `**/desktop-adapter.js`, declared as `string` modules in `src/assets.d.ts`.

## Protected Anchors
- HTML IDs: `#chat`, `#msgInput`, `#sendBtn`
- JS tokens: `/v1/pet/interact`, `pet_bff_token`, `pet_user_id`
- Comment markers: `[DESKTOP-ADAPTER-ONLY]` in `src/ui/core/service.ts` and `src/ui/core/desktop-adapter.js`

## Cross-Module Events (`src/ui/ui-events.ts`)
- `pet:state-updated` (`PET_STATE_UPDATED`): affection, energy, boredom, mood, activity, statusNote, rawState
- `pet:proactive-bubble-shown` (`PROACTIVE_BUBBLE_SHOWN`)
- `pet:proactive-rules-updated` (`PROACTIVE_RULES_UPDATED`)
- `pet:care-action-completed` (`CARE_ACTION_COMPLETED`): action (`'feed' | 'play_game'`), summary, energy, affection

## Monolith Caution
- `src/ui/core/script.js` (~2,500 lines), `src/ui/core/desktop-adapter.js` (~2,500 lines), and `src/ui/core/styles.css` (~2,260 lines) are large. Search for target function names/selectors before reading slices rather than loading whole files.

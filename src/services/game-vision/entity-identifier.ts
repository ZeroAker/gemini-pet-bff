/**
 * Stage A single and multi-slot game entity identification via Vertex AI Vision.
 * Invariant: system prompts remain 100% static so Implicit Cache hits across slots/games.
 */
import {
  extractRawJson,
  parseBatchIdentifiedEntities,
  parseSingleIdentifiedEntity,
} from './parsers';
import type {
  BatchIdentifyCropInput,
  IdentifyGameEntitiesBatchResult,
  IdentifyGameEntityResult,
  VisionGeminiPart,
} from './types';
import type { GameVisionClient } from './vertex-client';

// Keep systemPrompt 100% static so Vertex AI Implicit Cache hits across character & boss slots
const SINGLE_IDENTIFY_SYSTEM_PROMPT = [
  'You are an expert video game encyclopaedia and visual entity identifier.',
  'You are given a cropped HUD portrait/object image (Image 1) and/or a gameplay context screenshot (Image 2) from a specific game.',
  'Verify the EXACT official Traditional Chinese (繁體中文) name, English/alternate aliases, category, and character/boss lore (use Google Search when search tools are enabled).',
  'STRICT ACCURACY RULES:',
  '1. NEVER invent or hallucinate a fake character name. If the crop is blank, a loading screen, a generic UI icon/button, a cut-off blur, or you cannot reliably identify the specific character/boss/object, set "name": "" and "confidence": 0.0.',
  '2. MENU & HALF-CROP GUARD (CRITICAL): Inspect BOTH Image 1 (cropped HUD box) AND Image 2 (full game screenshot). If Image 2 shows a full-screen menu/character-select/team-setup/inventory/map/gacha/cutscene UI where the normal live gameplay HUD squad bar is NOT shown, OR if Image 1 is misaligned/half-cropped (only showing half a portrait, split between two UI rows, or covered by menu overlays), you MUST set "name": "" and "confidence": 0.0 with reason "非正常遊玩HUD或頭像被截斷".',
  '3. For standard character/entity slots, only return confidence >= 0.85 when you are genuinely confident in the exact identity based on a clean, properly framed portrait/HUD box + roster/search verification (or exact OCR name confirmation).',
  '4. For BOSS slots (indicated in the user message), the Boss HP bar region and top area of the context screenshot may display 1 to 4 Bosses simultaneously. NEVER identify a playable party character as a Boss! Identify ALL visible Bosses (up to 4) and list EVERY Boss in the "entities" array (category="boss", exact Traditional Chinese name, weakness/mechanics lore, honest confidence), AND put the primary/first Boss in the top-level fields.',
  '5. Write "name" in official Traditional Chinese (e.g. 娜娜莉, 薄荷, 早霧, 斑蝶, 囿巢鳥). Put English/Simplified/nicknames in "aliases".',
  '6. Write "lore" in concise Traditional Chinese (under 65 chars): personality, combat role/element, weakness/mechanics, or signature trait useful for an AI desktop pet. If identity-only mode is requested in the user message, leave "lore": "".',
  '7. Valid categories: character, boss, enemy, npc, item, vehicle, location, ui.',
  'Output ONLY a single raw JSON object (no markdown fences, no extra prose):',
  '{"name": "官方繁中名稱或空字串", "category": "character|boss|...", "aliases": ["英文名或別名"], "lore": "65字內繁中設定卡片", "tags": ["2至4個小寫關鍵字"], "confidence": 0.0, "reason": "簡短繁中判斷依據", "entities": [{"name": "僅BOSS槽位多王時填入", "category": "boss", "aliases": [], "lore": "機制與弱點", "tags": ["boss"], "confidence": 0.95}]}',
].join('\n');

// Keep systemPrompt 100% static across all games & slot compositions for Implicit Cache reuse
const BATCH_IDENTIFY_SYSTEM_PROMPT = [
  'You are an expert video game encyclopaedia and multi-slot visual entity identifier.',
  'You are given a batch of cropped HUD portrait/object images from the SAME game frame, optionally followed by ONE shared full gameplay context screenshot.',
  'Cross-check all crops together so DISTINCT party portraits are NEVER mistakenly assigned the exact same character name unless they are genuinely identical duplicates.',
  'Verify EXACT official Traditional Chinese (繁體中文) names, aliases, categories, and concise lore cards (use Google Search when search tools are enabled).',
  'STRICT ACCURACY RULES:',
  '1. NEVER invent or hallucinate fake names. If a specific crop is blank, a loading screen, a generic UI icon, blurred, or misaligned/half-cropped, set its "name": "" and "confidence": 0.0 with reason "非正常遊玩HUD或頭像被截斷".',
  '2. MENU GUARD: If the shared context screenshot shows a full-screen menu/character-select/team-setup/inventory/map/gacha/cutscene UI without live gameplay HUD, set ALL crops to "name": "" and "confidence": 0.0.',
  '3. BOSS slots (slot starts with BOSS): May contain 1 to 4 Bosses simultaneously. NEVER identify a playable party character as a Boss. Put ALL visible Bosses (up to 4) in that slot\'s "entities" array and put the primary Boss in its top-level fields.',
  '4. Standard slots: Only return confidence >= 0.85 when genuinely confident based on clean portrait framing + roster/search verification (or exact OCR confirmation).',
  '5. Write "name" in official Traditional Chinese. Write "lore" in concise Traditional Chinese (under 65 chars). If identity-only mode is requested in the user message, set "lore": "".',
  '6. Valid categories: character, boss, enemy, npc, item, vehicle, location, ui.',
  'Output ONLY a single raw JSON object containing a "results" entry for EVERY requested slot (preserving exact "slot" names):',
  '{"results": [{"slot": "SQUAD_1", "name": "官方繁中名稱或空字串", "category": "character", "aliases": ["別名"], "lore": "65字內繁中設定卡", "tags": ["關鍵字"], "confidence": 0.0, "reason": "判斷依據", "entities": []}]}',
].join('\n');

export async function runIdentifyGameEntity(
  client: GameVisionClient,
  params: {
    gameName: string;
    slot?: string;
    cropBase64?: string;
    contextBase64?: string;
    ocrHint?: string;
    existingNames?: string[];
    skipLore?: boolean;
  }
): Promise<IdentifyGameEntityResult> {
  if (!client.apiKey) {
    return {
      ok: false,
      name: '',
      category: 'character',
      aliases: [],
      lore: '',
      tags: [],
      confidence: 0,
      reason: '',
      error: '找不到環境變數 GOOGLE_CLOUD_API_KEY',
    };
  }

  const isBossSlot = Boolean(params.slot && params.slot.toUpperCase().startsWith('BOSS'));
  const skipLore = Boolean(params.skipLore);
  const slotRuleHint = isBossSlot
    ? 'Slot Mode: BOSS (multi-boss allowed; populate "entities" array with up to 4 visible Bosses and NEVER label playable party characters as Bosses).'
    : 'Slot Mode: PLAYABLE_OR_ENTITY (omit "entities" array; identify the single character/entity in the crop).';
  const loreModeHint = skipLore
    ? 'Lore Mode: IDENTITY_ONLY (do not search or rewrite lore; set "lore": "").'
    : 'Lore Mode: FULL_CARD (verify official name, aliases, tags, and concise lore card using Google Search).';

  const userParts: VisionGeminiPart[] = [
    {
      text: [
        `Game: ${params.gameName}`,
        params.slot ? `HUD Slot: ${params.slot}` : '',
        slotRuleHint,
        loreModeHint,
        params.ocrHint ? `Local OCR Hint: ${params.ocrHint}` : '',
        params.existingNames && params.existingNames.length > 0
          ? `Already Registered Entities (match exact spelling if this is another angle/skin of one of them): ${params.existingNames.slice(0, 40).join(', ')}`
          : '',
        'Identify the exact game entity shown in the cropped image using the gameplay context. Return ONLY the JSON object.',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];
  if (params.cropBase64) {
    userParts.push({ inlineData: { mimeType: 'image/jpeg', data: params.cropBase64 } });
  }
  if (params.contextBase64) {
    userParts.push({ inlineData: { mimeType: 'image/jpeg', data: params.contextBase64 } });
  }

  try {
    const { modelUsed, parts } = await client.callVertex((model) => ({
      systemInstruction: { parts: [{ text: SINGLE_IDENTIFY_SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: userParts }],
      ...(skipLore ? {} : { tools: [{ google_search: {} }] }),
      generationConfig: client.buildGenerationConfig(model, skipLore),
    }));

    const rawJson = extractRawJson(parts);
    if (!rawJson) {
      return {
        ok: false,
        name: '',
        category: 'character',
        aliases: [],
        lore: '',
        tags: [],
        confidence: 0,
        reason: '',
        model_used: modelUsed,
        error: '模型未回傳合法 JSON',
      };
    }

    return parseSingleIdentifiedEntity(rawJson, isBossSlot, modelUsed);
  } catch (err) {
    return {
      ok: false,
      name: '',
      category: 'character',
      aliases: [],
      lore: '',
      tags: [],
      confidence: 0,
      reason: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runIdentifyGameEntitiesBatch(
  client: GameVisionClient,
  params: {
    gameName: string;
    crops: BatchIdentifyCropInput[];
    contextBase64?: string;
    existingNames?: string[];
    skipLore?: boolean;
  }
): Promise<IdentifyGameEntitiesBatchResult> {
  if (!client.apiKey) {
    return {
      ok: false,
      results: [],
      error: '找不到環境變數 GOOGLE_CLOUD_API_KEY',
    };
  }
  if (params.crops.length === 0) {
    return { ok: true, results: [] };
  }
  if (params.crops.length === 1) {
    const item = params.crops[0];
    const single = await runIdentifyGameEntity(client, {
      gameName: params.gameName,
      slot: item.slot,
      cropBase64: item.cropBase64,
      contextBase64: params.contextBase64,
      ocrHint: item.ocrHint,
      existingNames: params.existingNames,
      skipLore: params.skipLore,
    });
    return {
      ok: single.ok,
      results: [{ ...single, slot: item.slot }],
      model_used: single.model_used,
      ...(single.error ? { error: single.error } : {}),
    };
  }

  const skipLore = Boolean(params.skipLore);
  const slotMetaLines = params.crops.map((crop, idx) => {
    const hint = crop.ocrHint ? ` | OCR Hint: ${crop.ocrHint}` : '';
    return `- Crop #${idx + 1}: slot="${crop.slot}"${hint}`;
  });
  const loreModeHint = skipLore
    ? 'Lore Mode: IDENTITY_ONLY (do not search or rewrite lore; set "lore": "").'
    : 'Lore Mode: FULL_CARD (verify official names, aliases, tags, and concise lore cards using Google Search).';

  const userParts: VisionGeminiPart[] = [
    {
      text: [
        `Game: ${params.gameName}`,
        loreModeHint,
        params.existingNames && params.existingNames.length > 0
          ? `Already Registered Entities (match exact spelling if seen before): ${params.existingNames.slice(0, 40).join(', ')}`
          : '',
        'Requested Crops (images follow in this exact order):',
        ...slotMetaLines,
        params.contextBase64
          ? 'The FINAL image after all crops is the shared full gameplay Context Screenshot.'
          : 'No shared full gameplay Context Screenshot is attached.',
        'Return ONLY the JSON object with one result per requested slot.',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ];

  params.crops.forEach((crop, idx) => {
    userParts.push({ text: `Crop #${idx + 1} [slot=${crop.slot}]:` });
    userParts.push({ inlineData: { mimeType: 'image/jpeg', data: crop.cropBase64 } });
  });
  if (params.contextBase64) {
    userParts.push({ text: 'Shared Context Screenshot:' });
    userParts.push({ inlineData: { mimeType: 'image/jpeg', data: params.contextBase64 } });
  }

  const makeFailureResults = (msg: string, modelUsed?: string) =>
    params.crops.map((crop) => ({
      slot: crop.slot,
      ok: false,
      name: '',
      category: crop.slot.toUpperCase().startsWith('BOSS') ? 'boss' : 'character',
      aliases: [],
      lore: '',
      tags: [],
      confidence: 0,
      reason: '',
      ...(modelUsed ? { model_used: modelUsed } : {}),
      error: msg,
    }));

  try {
    const { modelUsed, parts } = await client.callVertex((model) => ({
      systemInstruction: { parts: [{ text: BATCH_IDENTIFY_SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: userParts }],
      ...(skipLore ? {} : { tools: [{ google_search: {} }] }),
      generationConfig: client.buildGenerationConfig(model, skipLore),
    }));

    const rawJson = extractRawJson(parts);
    if (!rawJson) {
      return {
        ok: false,
        results: makeFailureResults('模型未回傳合法 JSON', modelUsed),
        model_used: modelUsed,
        error: '模型未回傳合法 JSON',
      };
    }

    return {
      ok: true,
      results: parseBatchIdentifiedEntities(rawJson, params.crops, modelUsed),
      model_used: modelUsed,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      results: makeFailureResults(msg),
      error: msg,
    };
  }
}

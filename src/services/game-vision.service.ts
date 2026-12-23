import type { Env } from '../types';
import { isThinkingModel } from './model-config.service';

interface VisionGeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType: string; data: string };
}

export interface AutoCalibrateRoisResult {
  ok: boolean;
  rois: Record<string, [number, number, number, number]>;
  notes: string;
  model_used?: string;
  error?: string;
}

export interface IdentifiedGameEntityItem {
  name: string;
  category: string;
  aliases: string[];
  lore: string;
  tags: string[];
  confidence: number;
  reason?: string;
}

export interface IdentifyGameEntityResult {
  ok: boolean;
  name: string;
  category: string;
  aliases: string[];
  lore: string;
  tags: string[];
  confidence: number;
  reason: string;
  entities?: IdentifiedGameEntityItem[];
  model_used?: string;
  error?: string;
}

export interface BatchIdentifyCropInput {
  slot: string;
  cropBase64: string;
  ocrHint?: string;
}

export interface BatchIdentifySlotResult extends IdentifyGameEntityResult {
  slot: string;
}

export interface IdentifyGameEntitiesBatchResult {
  ok: boolean;
  results: BatchIdentifySlotResult[];
  model_used?: string;
  error?: string;
}

export type TeacherThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface TeacherLabelGameFrameResult {
  ok: boolean;
  label: Record<string, unknown>;
  scene_type: string;
  confidence: number;
  correction_note: string;
  thinking_level?: TeacherThinkingLevel;
  elapsed_ms?: number;
  model_used?: string;
  error?: string;
}

/**
 * Dedicated Gemini Vision service for Game HUD calibration (Stage A),
 * character/multi-boss encyclopedia identification (Stage A), and
 * Teacher-Student data flywheel annotation (Stage B).
 */
export class GameVisionService {
  private apiKey: string;
  private projectId: string;
  private location: string;
  private mediumModels: string[];

  constructor(env: Env) {
    this.apiKey = (env.GOOGLE_CLOUD_API_KEY || '').trim();
    this.projectId = (env.GCP_PROJECT_ID || '').trim();
    this.location = (env.GCP_LOCATION || 'global').trim();

    const fast = (env.MODEL_FAST || 'gemini-3.5-flash-lite').trim();
    const balanced = (env.MODEL_BALANCED || 'gemini-helium').trim();
    this.mediumModels = Array.from(new Set([balanced, 'gemini-helium', 'gemini-4-hydrogen', fast]));
  }

  private buildEndpoint(model: string): string {
    const keyParam = `key=${encodeURIComponent(this.apiKey)}`;
    if (!this.projectId) {
      return `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?${keyParam}`;
    }
    const host =
      this.location === 'global'
        ? 'https://aiplatform.googleapis.com'
        : `https://${this.location}-aiplatform.googleapis.com`;
    return `${host}/v1/projects/${this.projectId}/locations/${this.location}/publishers/google/models/${model}:generateContent?${keyParam}`;
  }

  private buildGenerationConfig(
    model: string,
    forceJson: boolean,
    thinkingLevel: TeacherThinkingLevel = 'MEDIUM'
  ): Record<string, unknown> {
    if (isThinkingModel(model)) {
      return {
        thinkingConfig: { thinkingLevel },
        ...(forceJson ? { responseMimeType: 'application/json' } : {}),
      };
    }
    return {
      temperature: 0.3,
      ...(forceJson ? { responseMimeType: 'application/json' } : {}),
    };
  }

  private async callVertex(
    buildPayload: (model: string) => Record<string, unknown>
  ): Promise<{ modelUsed: string; parts: VisionGeminiPart[] }> {
    const errors: string[] = [];

    for (const model of this.mediumModels) {
      const res = await fetch(this.buildEndpoint(model), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload(model)),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: VisionGeminiPart[] } }>;
        };
        return {
          modelUsed: model,
          parts: data.candidates?.[0]?.content?.parts ?? [],
        };
      }

      const errText = await res.text();
      errors.push(`[${model} -> ${res.status}] ${errText.slice(0, 160)}`);
      if (res.status !== 403 && res.status !== 404 && res.status !== 429) {
        break;
      }
    }

    throw new Error(`Vertex AI 視覺呼叫失敗：${errors.join(' | ')}`);
  }

  private static readonly VALID_ENTITY_CATEGORIES = new Set([
    'character',
    'boss',
    'enemy',
    'npc',
    'item',
    'vehicle',
    'location',
    'ui',
  ]);

  private static cleanIdentifiedEntity(
    src: Record<string, unknown>,
    fallbackCat: string
  ): IdentifiedGameEntityItem {
    const rawCat = typeof src.category === 'string' ? src.category.trim().toLowerCase() : fallbackCat;
    const cat = GameVisionService.VALID_ENTITY_CATEGORIES.has(rawCat) ? rawCat : fallbackCat;
    const nm = typeof src.name === 'string' ? src.name.trim().slice(0, 60) : '';
    const rc = Number(src.confidence);
    const cf = Number.isFinite(rc) ? Math.max(0, Math.min(1, Math.round(rc * 1000) / 1000)) : 0;
    const al = Array.isArray(src.aliases)
      ? src.aliases
          .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
          .map((a) => a.trim().slice(0, 40))
          .slice(0, 8)
      : [];
    const tg = Array.isArray(src.tags)
      ? src.tags
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim().toLowerCase().slice(0, 32))
          .slice(0, 6)
      : [];
    const lr = typeof src.lore === 'string' ? src.lore.trim().slice(0, 220) : '';
    const rs = typeof src.reason === 'string' ? src.reason.trim().slice(0, 140) : '';
    return {
      name: nm,
      category: cat,
      aliases: al,
      lore: lr,
      tags: tg,
      confidence: nm ? cf : 0,
      reason: rs,
    };
  }

  private static extractRawJson(parts: VisionGeminiPart[]): string | null {
    const raw = parts
      .filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join('')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    return jsonMatch ? jsonMatch[0] : null;
  }

  async autoCalibrateGameRois(params: {
    gameName: string;
    processName?: string;
    imageBase64: string;
    imageMime?: string;
  }): Promise<AutoCalibrateRoisResult> {
    if (!this.apiKey) {
      return { ok: false, rois: {}, notes: '', error: '找不到環境變數 GOOGLE_CLOUD_API_KEY' };
    }

    const mimeType = params.imageMime || 'image/jpeg';
    const systemPrompt = [
      'You are a precision game HUD layout analyzer.',
      'Given a gameplay screenshot, locate the exact normalized 0..1000 bounding boxes of ONLY the HUD regions that are CLEARLY VISIBLE in this screenshot.',
      'COORDINATE FORMAT (CRITICAL): Return each box as an object {"x1": left, "y1": top, "x2": right, "y2": bottom} where x1,x2 are horizontal percentages * 10 (0=left edge, 1000=right edge) and y1,y2 are vertical percentages * 10 (0=top edge, 1000=bottom edge).',
      'Supported HUD slots (omit any slot not clearly visible on screen):',
      '- ACTIVE_CHAR: ONLY include if the game displays a SEPARATE dedicated active-character portrait box distinct from the squad bar! If the active character is simply one of SQUAD_1..4 highlighted in the party list (like Neverness to Everness / Genshin / WuWa), OMIT ACTIVE_CHAR and only return SQUAD_1..4.',
      '- SQUAD_1, SQUAD_2, SQUAD_3, SQUAD_4: Tight character portrait/avatar boxes in the party/squad switch bar (e.g. right-side or bottom squad icons in action RPGs like Neverness to Everness / Genshin / WuWa). Order top-to-bottom or left-to-right.',
      '- BOSS: Wide top-center Boss HP bar zone covering single OR multiple (2-4) Boss bars if visible (or BOSS_2, BOSS_3, BOSS_4 for additional stacked/side-by-side Boss bars).',
      '- ZONE: Minimap header / zone name / active quest objective text box.',
      '- DIALOG: Story dialogue speaker name & subtitle box (only if dialogue is currently shown).',
      'IMPORTANT: Only include slots that are genuinely visible right now. Keep portrait boxes tightly cropped around each character avatar icon (typically 30..160 width, 40..180 height).',
      'Return ONLY valid JSON: {"rois": {"ACTIVE_CHAR": {"x1": 0, "y1": 0, "x2": 0, "y2": 0}, ...}, "notes": "簡短繁中說明框選了哪些HUD元素"}',
    ].join('\n');

    const userText = [
      `Game: ${params.gameName}`,
      params.processName ? `Process: ${params.processName}` : '',
      'Analyze this game screenshot and return tight 0..1000 {"x1","y1","x2","y2"} boxes for clearly visible HUD slots.',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const { modelUsed, parts } = await this.callVertex((model) => ({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [
          {
            role: 'user',
            parts: [
              { text: userText },
              { inlineData: { mimeType, data: params.imageBase64 } },
            ],
          },
        ],
        generationConfig: this.buildGenerationConfig(model, true),
      }));

      const rawJson = GameVisionService.extractRawJson(parts);
      if (!rawJson) {
        return { ok: false, rois: {}, notes: '', model_used: modelUsed, error: '模型未回傳合法 JSON' };
      }

      const parsed = JSON.parse(rawJson) as {
        rois?: Record<string, unknown>;
        notes?: unknown;
      };
      const allowedSlots = new Set([
        'ACTIVE_CHAR',
        'SQUAD_1',
        'SQUAD_2',
        'SQUAD_3',
        'SQUAD_4',
        'BOSS',
        'BOSS_2',
        'BOSS_3',
        'BOSS_4',
        'ZONE',
        'DIALOG',
      ]);
      const portraitSlots = new Set(['ACTIVE_CHAR', 'SQUAD_1', 'SQUAD_2', 'SQUAD_3', 'SQUAD_4']);
      const cleanRois: Record<string, [number, number, number, number]> = {};

      if (parsed.rois && typeof parsed.rois === 'object') {
        for (const [rawKey, rawVal] of Object.entries(parsed.rois)) {
          const slot = rawKey.trim().toUpperCase();
          if (!allowedSlots.has(slot)) continue;
          let x1 = -1;
          let y1 = -1;
          let x2 = -1;
          let y2 = -1;
          if (Array.isArray(rawVal) && rawVal.length === 4) {
            x1 = Number(rawVal[0]);
            y1 = Number(rawVal[1]);
            x2 = Number(rawVal[2]);
            y2 = Number(rawVal[3]);
          } else if (rawVal && typeof rawVal === 'object') {
            const obj = rawVal as Record<string, unknown>;
            x1 = Number(obj.x1);
            y1 = Number(obj.y1);
            x2 = Number(obj.x2);
            y2 = Number(obj.y2);
          }
          if (![x1, y1, x2, y2].every((n) => Number.isFinite(n))) continue;
          const ix1 = Math.max(0, Math.min(999, Math.round(x1)));
          const iy1 = Math.max(0, Math.min(999, Math.round(y1)));
          const ix2 = Math.max(1, Math.min(1000, Math.round(x2)));
          const iy2 = Math.max(1, Math.min(1000, Math.round(y2)));
          const bw = ix2 - ix1;
          const bh = iy2 - iy1;
          if (bw < 10 || bh < 10) continue;
          if (portraitSlots.has(slot) && (bw > 350 || bh > 350)) continue;
          cleanRois[slot] = [ix1, iy1, ix2, iy2];
        }
      }

      return {
        ok: true,
        rois: cleanRois,
        notes: typeof parsed.notes === 'string' ? parsed.notes.trim().slice(0, 200) : '',
        model_used: modelUsed,
      };
    } catch (err) {
      return {
        ok: false,
        rois: {},
        notes: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async identifyGameEntity(params: {
    gameName: string;
    slot?: string;
    cropBase64?: string;
    contextBase64?: string;
    ocrHint?: string;
    existingNames?: string[];
    skipLore?: boolean;
  }): Promise<IdentifyGameEntityResult> {
    if (!this.apiKey) {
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
    // Keep systemPrompt 100% static so Vertex AI Implicit Cache hits across character & boss slots
    const systemPrompt = [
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
      const { modelUsed, parts } = await this.callVertex((model) => ({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: userParts }],
        ...(skipLore ? {} : { tools: [{ google_search: {} }] }),
        generationConfig: this.buildGenerationConfig(model, skipLore),
      }));

      const rawJson = GameVisionService.extractRawJson(parts);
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

      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const defaultCat = isBossSlot ? 'boss' : 'character';
      const primary = GameVisionService.cleanIdentifiedEntity(parsed, defaultCat);
      const multiEntities =
        isBossSlot && Array.isArray(parsed.entities)
          ? parsed.entities
              .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
              .slice(0, 4)
              .map((item) => GameVisionService.cleanIdentifiedEntity(item, defaultCat))
              .filter((item) => item.name.length > 0)
          : undefined;

      const effectivePrimary =
        !primary.name && multiEntities && multiEntities.length > 0 ? multiEntities[0] : primary;

      return {
        ok: true,
        name: effectivePrimary.name,
        category: effectivePrimary.category,
        aliases: effectivePrimary.aliases,
        lore: effectivePrimary.lore,
        tags: effectivePrimary.tags,
        confidence: effectivePrimary.confidence,
        reason: effectivePrimary.reason || primary.reason || '',
        ...(multiEntities && multiEntities.length > 0 ? { entities: multiEntities } : {}),
        model_used: modelUsed,
      };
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

  async identifyGameEntitiesBatch(params: {
    gameName: string;
    crops: BatchIdentifyCropInput[];
    contextBase64?: string;
    existingNames?: string[];
    skipLore?: boolean;
  }): Promise<IdentifyGameEntitiesBatchResult> {
    if (!this.apiKey) {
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
      const single = await this.identifyGameEntity({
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
    // Keep systemPrompt 100% static across all games & slot compositions for Implicit Cache reuse
    const systemPrompt = [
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

    try {
      const { modelUsed, parts } = await this.callVertex((model) => ({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: userParts }],
        ...(skipLore ? {} : { tools: [{ google_search: {} }] }),
        generationConfig: this.buildGenerationConfig(model, skipLore),
      }));

      const rawJson = GameVisionService.extractRawJson(parts);
      if (!rawJson) {
        return {
          ok: false,
          results: params.crops.map((crop) => ({
            slot: crop.slot,
            ok: false,
            name: '',
            category: crop.slot.toUpperCase().startsWith('BOSS') ? 'boss' : 'character',
            aliases: [],
            lore: '',
            tags: [],
            confidence: 0,
            reason: '',
            model_used: modelUsed,
            error: '模型未回傳合法 JSON',
          })),
          model_used: modelUsed,
          error: '模型未回傳合法 JSON',
        };
      }

      const parsed = JSON.parse(rawJson) as { results?: unknown };
      const rawResults = Array.isArray(parsed.results) ? parsed.results : [];
      const resultBySlot = new Map<string, Record<string, unknown>>();
      for (const entry of rawResults) {
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        const slotKey = typeof rec.slot === 'string' ? rec.slot.trim().toUpperCase() : '';
        if (slotKey && !resultBySlot.has(slotKey)) {
          resultBySlot.set(slotKey, rec);
        }
      }

      const results: BatchIdentifySlotResult[] = params.crops.map((crop) => {
        const slotUpper = crop.slot.trim().toUpperCase();
        const isBossSlot = slotUpper.startsWith('BOSS');
        const defaultCat = isBossSlot ? 'boss' : 'character';
        const matched = resultBySlot.get(slotUpper);

        if (!matched) {
          return {
            slot: crop.slot,
            ok: false,
            name: '',
            category: defaultCat,
            aliases: [],
            lore: '',
            tags: [],
            confidence: 0,
            reason: '',
            model_used: modelUsed,
            error: '批次辨識未回傳此槽位結果',
          };
        }

        const primary = GameVisionService.cleanIdentifiedEntity(matched, defaultCat);
        const multiEntities =
          isBossSlot && Array.isArray(matched.entities)
            ? matched.entities
                .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
                .slice(0, 4)
                .map((item) => GameVisionService.cleanIdentifiedEntity(item, defaultCat))
                .filter((item) => item.name.length > 0)
            : undefined;
        const effectivePrimary =
          !primary.name && multiEntities && multiEntities.length > 0 ? multiEntities[0] : primary;

        return {
          slot: crop.slot,
          ok: true,
          name: effectivePrimary.name,
          category: effectivePrimary.category,
          aliases: effectivePrimary.aliases,
          lore: effectivePrimary.lore,
          tags: effectivePrimary.tags,
          confidence: effectivePrimary.confidence,
          reason: effectivePrimary.reason || primary.reason || '',
          ...(multiEntities && multiEntities.length > 0 ? { entities: multiEntities } : {}),
          model_used: modelUsed,
        };
      });

      return {
        ok: true,
        results,
        model_used: modelUsed,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        results: params.crops.map((crop) => ({
          slot: crop.slot,
          ok: false,
          name: '',
          category: crop.slot.toUpperCase().startsWith('BOSS') ? 'boss' : 'character',
          aliases: [],
          lore: '',
          tags: [],
          confidence: 0,
          reason: '',
          error: msg,
        })),
        error: msg,
      };
    }
  }

  async teacherLabelGameFrame(params: {
    gameId: string;
    gameName: string;
    imageBase64: string;
    isWow?: boolean;
    groundTruthHints?: string;
    studentDraft?: string;
    manualHint?: string;
    thinkingLevel?: TeacherThinkingLevel;
  }): Promise<TeacherLabelGameFrameResult> {
    const rawLevel = String(params.thinkingLevel || 'MEDIUM').trim().toUpperCase();
    const thinkingLevel: TeacherThinkingLevel =
      rawLevel === 'LOW' || rawLevel === 'HIGH' ? rawLevel : 'MEDIUM';

    if (!this.apiKey) {
      return {
        ok: false,
        label: {},
        scene_type: 'other',
        confidence: 0,
        correction_note: '',
        thinking_level: thinkingLevel,
        error: '找不到環境變數 GOOGLE_CLOUD_API_KEY',
      };
    }

    const isWow = Boolean(params.isWow);
    const systemPrompt = isWow
      ? [
          'You are a gold-standard Teacher Vision Annotator generating high-precision training labels for a local 9B Vision-Language Model watching World of Warcraft.',
          'LANGUAGE RULE: Write zone_name, visual_scene, highlight_event, and summary STRICTLY in Traditional Chinese (繁體中文). NEVER use Simplified Chinese.',
          'GROUND TRUTH RULE: If VERIFIED IN-GAME TELEMETRY (GeminiPetBridge) is provided, NEVER contradict or waste text repeating raw HP%/resource%/zone numbers in visual_scene. Focus your visual intelligence on writing a high-value `visual_scene` (15-65 chars prioritized by: danger/AoE/ground effects > burst spells/boss phase > mounts/party formation > open UI numbers/AH prices; keep empty or minimal if plain static standing) and fusing both into a single vivid, companion-worthy `summary` centered on the most dramatic or notable focal point.',
          'HUMAN SUPPLEMENT RULE (HIGHEST PRIORITY): If HUMAN SUPPLEMENTARY NOTE is provided by the user, treat it as authoritative ground truth (e.g. exact character/boss/mechanic/scene detail) and accurately reflect it in the label.',
          'IGNORE NON-GAMEPLAY OVERLAYS: NEVER transcribe or mention UID, player ID, server/channel ID, build/version watermarks, FPS/ping/latency counters, system clock, or routine keybind prompts (e.g. WASD/F/Esc).',
          'KEYWORDS & PACING RULE: Always populate 2-5 concise lowercase keywords in label.keywords, plus game_scene_mode (boss_fight|combat|story_dialogue|cutscene|gacha_menu|exploration|driving|loading|menu|other) and tension (low|mid|high).',
          'Return ONLY valid JSON:',
          '{"label": {"scene_mode": "combat|dungeon_raid|city_idle|open_world_travel|auction_house|dead_ghost|loot_roll|menu_bag|loading_or_charselect|other", "game_scene_mode": "boss_fight|combat|story_dialogue|cutscene|gacha_menu|exploration|driving|loading|menu|other", "tension": "low|mid|high", "zone_name": "", "player_self": {"name": "", "hp_pct": -1, "resource_pct": -1, "status": "normal|low_hp|casting|dead_ghost|drinking_eating|mounted|afk_idle|unknown"}, "pet": {"present": false, "hp_pct": -1, "status": "none|normal|low_hp|dead"}, "target_entity": {"name": "", "kind": "none|boss|elite|rare|mob|friendly_npc|player", "hp_pct": -1, "target_of_target": ""}, "group_mode": "solo|party_5|raid|unknown", "highlight_event": "", "visual_scene": "高價值3D戰場動態或開啟介面描述", "summary": "以最有故事感焦點為核心的繁中一句摘要", "keywords": ["wow", "地區或目標名", "場景"], "mood_hint": "idle|happy|caring|thinking|excited|surprised|teasing"}, "scene_type": "combat|exploration|boss|city|ui|other", "confidence": 0.92, "correction_note": "簡短說明修正了本地模型什麼誤判或遺漏（無則留空）"}',
        ].join('\n')
      : [
          'You are a gold-standard Teacher Vision Annotator generating high-precision training labels for a local 9B Vision-Language Model watching gameplay screenshots.',
          'LANGUAGE RULE: Write visible_evidence and summary STRICTLY in Traditional Chinese (繁體中文). NEVER use Simplified Chinese, English sentences, or filler like "畫面顯示使用者正在...".',
          'GROUND TRUTH RULE: If VERIFIED GAME VISUAL ATLAS entities ([ACTIVE_CHAR], [SQUAD], bosses, lore) are provided as background reference, ALWAYS identify the currently controlled character by their exact official name (NEVER describe a recognized character generically like "紅髮貓耳少女" or omit who is being controlled when an active character is clearly shown in combat/exploration). Even if [ACTIVE_CHAR] is not explicitly tagged, cross-check the 3D character on screen against the [SQUAD] roster & lore provided.',
          'HUMAN SUPPLEMENT RULE (HIGHEST PRIORITY): If HUMAN SUPPLEMENTARY NOTE is provided by the user, treat it as authoritative ground truth (e.g. exact active character name, skill/mechanic, or scene context) and accurately reflect it in visible_evidence, summary, and keywords.',
          'IGNORE NON-GAMEPLAY OVERLAYS: NEVER transcribe, quote, or mention UID, account/player ID, server/channel ID, version/beta watermarks, FPS/ping/latency counters, system clock, or routine keybind button prompts.',
          'LABEL QUALITY: Prioritize the single most dramatic, transitional, or companion-worthy focal point (avoid bland static scenery checklists). In visible_evidence, list 2-4 concrete, literal visual facts actually visible. In summary, synthesize into 1-2 dense Traditional Chinese sentences (under 150 chars). Also classify game_scene_mode and tension (low|mid|high).',
          'Set confidence < 0.70 if the screenshot is a blurry transition, black/loading screen, or ambiguous menu.',
          'Return ONLY valid JSON:',
          '{"label": {"visible_evidence": ["具體畫面事實1", "具體畫面事實2"], "summary": "高密度繁中事實摘要（150字內）", "keywords": ["2至4個小寫關鍵字"], "mood_hint": "idle|happy|caring|thinking|excited|surprised|teasing", "game_scene_mode": "boss_fight|combat|story_dialogue|cutscene|gacha_menu|exploration|driving|loading|menu|other", "tension": "low|mid|high", "should_react": true}, "scene_type": "combat|exploration|dialogue|driving|boss|menu|cutscene|other", "confidence": 0.92, "correction_note": "簡短說明修正了本地模型什麼誤判或補強了什麼細節"}',
        ].join('\n');

    const userText = [
      `Game: ${params.gameName} (${params.gameId})`,
      params.groundTruthHints ? `VERIFIED STAGE-A GROUND TRUTH (BACKGROUND REFERENCE):\n${params.groundTruthHints.slice(0, 1500)}` : '',
      params.manualHint ? `HUMAN SUPPLEMENTARY NOTE (HIGHEST PRIORITY — MUST OBEY):\n${params.manualHint.slice(0, 600)}` : '',
      params.studentDraft ? `LOCAL 9B STUDENT DRAFT (spot and fix any errors or generic descriptions):\n${params.studentDraft.slice(0, 600)}` : '',
      'Inspect the screenshot carefully and output the gold-standard JSON annotation.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const t0 = Date.now();
    try {
      const { modelUsed, parts } = await this.callVertex((model) => ({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [
          {
            role: 'user',
            parts: [
              { text: userText },
              { inlineData: { mimeType: 'image/jpeg', data: params.imageBase64 } },
            ],
          },
        ],
        generationConfig: this.buildGenerationConfig(model, true, thinkingLevel),
      }));
      const elapsedMs = Math.max(0, Date.now() - t0);

      const rawJson = GameVisionService.extractRawJson(parts);
      if (!rawJson) {
        return {
          ok: false,
          label: {},
          scene_type: 'other',
          confidence: 0,
          correction_note: '',
          thinking_level: thinkingLevel,
          elapsed_ms: elapsedMs,
          model_used: modelUsed,
          error: 'Teacher 模型未回傳合法 JSON',
        };
      }

      const parsed = JSON.parse(rawJson) as {
        label?: unknown;
        scene_type?: unknown;
        confidence?: unknown;
        correction_note?: unknown;
      };
      const labelObj =
        parsed.label && typeof parsed.label === 'object' && !Array.isArray(parsed.label)
          ? (parsed.label as Record<string, unknown>)
          : {};
      const validScenes = new Set([
        'combat',
        'exploration',
        'dialogue',
        'driving',
        'boss',
        'city',
        'menu',
        'ui',
        'cutscene',
        'other',
      ]);
      const rawScene = typeof parsed.scene_type === 'string' ? parsed.scene_type.trim().toLowerCase() : 'other';
      const sceneType = validScenes.has(rawScene) ? rawScene : 'other';
      const rawConf = Number(parsed.confidence);
      const confidence = Number.isFinite(rawConf) ? Math.max(0, Math.min(1, Math.round(rawConf * 1000) / 1000)) : 0;
      const correctionNote = typeof parsed.correction_note === 'string' ? parsed.correction_note.trim().slice(0, 180) : '';

      return {
        ok: Object.keys(labelObj).length > 0,
        label: labelObj,
        scene_type: sceneType,
        confidence: Object.keys(labelObj).length > 0 ? confidence : 0,
        correction_note: correctionNote,
        thinking_level: thinkingLevel,
        elapsed_ms: elapsedMs,
        model_used: modelUsed,
      };
    } catch (err) {
      return {
        ok: false,
        label: {},
        scene_type: 'other',
        confidence: 0,
        correction_note: '',
        thinking_level: thinkingLevel,
        elapsed_ms: Math.max(0, Date.now() - t0),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

/**
 * Pure JSON extraction and validation parsers for game vision responses.
 * Contains no HTTP or storage I/O.
 */
import type {
  BatchIdentifyCropInput,
  BatchIdentifySlotResult,
  IdentifiedGameEntityItem,
  IdentifyGameEntityResult,
  TeacherThinkingLevel,
  TeacherLabelGameFrameResult,
  VisionGeminiPart,
} from './types';

const VALID_ENTITY_CATEGORIES = new Set([
  'character',
  'boss',
  'enemy',
  'npc',
  'item',
  'vehicle',
  'location',
  'ui',
]);

const ALLOWED_ROI_SLOTS = new Set([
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

const PORTRAIT_ROI_SLOTS = new Set(['ACTIVE_CHAR', 'SQUAD_1', 'SQUAD_2', 'SQUAD_3', 'SQUAD_4']);

const VALID_TEACHER_SCENES = new Set([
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

export function extractRawJson(parts: VisionGeminiPart[]): string | null {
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

export function cleanIdentifiedEntity(
  src: Record<string, unknown>,
  fallbackCat: string
): IdentifiedGameEntityItem {
  const rawCat = typeof src.category === 'string' ? src.category.trim().toLowerCase() : fallbackCat;
  const cat = VALID_ENTITY_CATEGORIES.has(rawCat) ? rawCat : fallbackCat;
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

export function parseCalibratedRois(rawJson: string): {
  rois: Record<string, [number, number, number, number]>;
  notes: string;
} {
  const parsed = JSON.parse(rawJson) as { rois?: Record<string, unknown>; notes?: unknown };
  const cleanRois: Record<string, [number, number, number, number]> = {};

  if (parsed.rois && typeof parsed.rois === 'object') {
    for (const [rawKey, rawVal] of Object.entries(parsed.rois)) {
      const slot = rawKey.trim().toUpperCase();
      if (!ALLOWED_ROI_SLOTS.has(slot)) continue;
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
      if (PORTRAIT_ROI_SLOTS.has(slot) && (bw > 350 || bh > 350)) continue;
      cleanRois[slot] = [ix1, iy1, ix2, iy2];
    }
  }

  return {
    rois: cleanRois,
    notes: typeof parsed.notes === 'string' ? parsed.notes.trim().slice(0, 200) : '',
  };
}

export function parseSingleIdentifiedEntity(
  rawJson: string,
  isBossSlot: boolean,
  modelUsed: string
): IdentifyGameEntityResult {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const defaultCat = isBossSlot ? 'boss' : 'character';
  const primary = cleanIdentifiedEntity(parsed, defaultCat);
  const multiEntities =
    isBossSlot && Array.isArray(parsed.entities)
      ? parsed.entities
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .slice(0, 4)
          .map((item) => cleanIdentifiedEntity(item, defaultCat))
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
}

export function parseBatchIdentifiedEntities(
  rawJson: string,
  crops: BatchIdentifyCropInput[],
  modelUsed: string
): BatchIdentifySlotResult[] {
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

  return crops.map((crop) => {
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

    const primary = cleanIdentifiedEntity(matched, defaultCat);
    const multiEntities =
      isBossSlot && Array.isArray(matched.entities)
        ? matched.entities
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .slice(0, 4)
            .map((item) => cleanIdentifiedEntity(item, defaultCat))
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
}

export function parseTeacherLabel(
  rawJson: string,
  thinkingLevel: TeacherThinkingLevel,
  elapsedMs: number,
  modelUsed: string
): TeacherLabelGameFrameResult {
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
  const rawScene = typeof parsed.scene_type === 'string' ? parsed.scene_type.trim().toLowerCase() : 'other';
  const sceneType = VALID_TEACHER_SCENES.has(rawScene) ? rawScene : 'other';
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
}

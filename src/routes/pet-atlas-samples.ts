/**
 * Game Atlas calibration/identification routes and teacher-label sample route
 * (`/v1/pet/atlas/*`, `/v1/pet/samples/teacher-label`) with SHA-256 Redis caching.
 */
import type { Hono } from 'hono';
import { GameVisionService, resolveEffectiveEnvForUser, StateService } from '../services';
import type { Env } from '../types';

const ATLAS_ID_POS_CACHE_TTL_SEC = 604800; // 7 日（高置信辨識結果）
const ATLAS_ID_NEG_CACHE_TTL_SEC = 3600; // 1 小時（負快取，防止菜單／半截圖重複燒錢同時減低誤殺）
const ATLAS_ID_BATCH_MAX_CROPS = 6;

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function buildAtlasIdentifyCacheKey(params: {
  gameName: string;
  slot?: string;
  skipLore: boolean;
  primaryImageBase64: string;
  imageKind: 'crop' | 'context';
  ocrHint?: string;
}): Promise<string> {
  const slotKind = params.slot && params.slot.toUpperCase().startsWith('BOSS') ? 'boss' : 'entity';
  const loreMode = params.skipLore ? 'id' : 'full';
  const imageHash = await sha256Hex(params.primaryImageBase64);
  const seed = [
    params.gameName.trim().toLowerCase(),
    slotKind,
    loreMode,
    `${params.imageKind}:${imageHash}`,
    (params.ocrHint || '').trim().toLowerCase(),
  ].join('|');
  const keyHash = await sha256Hex(seed);
  return `atlas_id:${keyHash.slice(0, 24)}`;
}

function getAtlasCacheTtlSec(result: { ok: boolean; name?: string; confidence?: number }): number | null {
  if (!result.ok) return null;
  const isPositive =
    typeof result.name === 'string' &&
    result.name.trim().length > 0 &&
    typeof result.confidence === 'number' &&
    result.confidence >= 0.5;
  return isPositive ? ATLAS_ID_POS_CACHE_TTL_SEC : ATLAS_ID_NEG_CACHE_TTL_SEC;
}

export function registerPetAtlasSamplesRoutes(app: Hono<{ Bindings: Env }>): void {
  app.post('/v1/pet/atlas/auto-calibrate', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      body = await c.req.json<Record<string, unknown>>();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const gameName = typeof body.game_name === 'string' ? body.game_name.trim().slice(0, 80) : '';
    const processName = typeof body.process_name === 'string' ? body.process_name.trim().slice(0, 64) : undefined;
    const imageBase64 = typeof body.image_base64 === 'string' ? body.image_base64.trim() : '';
    const imageMime =
      body.image_mime === 'image/png' || body.image_mime === 'image/webp' ? body.image_mime : 'image/jpeg';

    if (!gameName || !imageBase64 || imageBase64.length > 4_000_000) {
      return c.json({ ok: false, error: 'Missing or oversized game_name / image_base64' }, 400);
    }

    const userId =
      (typeof body.uid === 'string' && body.uid.trim()) ||
      c.req.query('uid') ||
      'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
    const visionSvc = new GameVisionService(effectiveEnv);
    const res = await visionSvc.autoCalibrateGameRois({
      gameName,
      processName,
      imageBase64,
      imageMime,
    });
    return c.json(res);
  });

  app.post('/v1/pet/atlas/identify', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      body = await c.req.json<Record<string, unknown>>();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const gameName = typeof body.game_name === 'string' ? body.game_name.trim().slice(0, 80) : '';
    const slot = typeof body.slot === 'string' ? body.slot.trim().slice(0, 24) : undefined;
    const cropBase64 = typeof body.crop_base64 === 'string' ? body.crop_base64.trim() : '';
    const contextBase64 = typeof body.context_base64 === 'string' ? body.context_base64.trim() : '';
    const ocrHint = typeof body.ocr_hint === 'string' ? body.ocr_hint.trim().slice(0, 200) : undefined;
    const forceRefresh = Boolean(body.force_refresh);
    const skipLore = Boolean(body.skip_lore);
    const existingNames = Array.isArray(body.existing_names)
      ? body.existing_names
          .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          .map((n) => n.trim().slice(0, 60))
          .slice(0, 40)
      : undefined;

    if (!gameName || (!cropBase64 && !contextBase64)) {
      return c.json({ ok: false, error: 'Missing game_name or image payload' }, 400);
    }
    if (cropBase64.length > 1_500_000 || contextBase64.length > 3_500_000) {
      return c.json({ ok: false, error: 'Image payload too large' }, 400);
    }

    const userId =
      (typeof body.uid === 'string' && body.uid.trim()) ||
      c.req.query('uid') ||
      'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const cacheKey = await buildAtlasIdentifyCacheKey({
      gameName,
      slot,
      skipLore,
      primaryImageBase64: cropBase64 || contextBase64,
      imageKind: cropBase64 ? 'crop' : 'context',
      ocrHint,
    });

    if (!forceRefresh) {
      const cached = await stateSvc.getCachedJson<Record<string, unknown>>(cacheKey);
      if (cached && cached.ok === true) {
        return c.json({ ...cached, cached: true });
      }
    }

    const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
    const visionSvc = new GameVisionService(effectiveEnv);
    const res = await visionSvc.identifyGameEntity({
      gameName,
      slot,
      cropBase64: cropBase64 || undefined,
      contextBase64: contextBase64 || undefined,
      ocrHint,
      existingNames,
      skipLore,
    });

    const ttlSec = getAtlasCacheTtlSec(res);
    if (ttlSec !== null) {
      c.executionCtx.waitUntil(stateSvc.setCachedJson(cacheKey, res, ttlSec).catch(() => {}));
    }

    return c.json({ ...res, cached: false });
  });

  app.post('/v1/pet/atlas/identify-batch', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      body = await c.req.json<Record<string, unknown>>();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const gameName = typeof body.game_name === 'string' ? body.game_name.trim().slice(0, 80) : '';
    const contextBase64 = typeof body.context_base64 === 'string' ? body.context_base64.trim() : '';
    const forceRefresh = Boolean(body.force_refresh);
    const skipLore = Boolean(body.skip_lore);
    const existingNames = Array.isArray(body.existing_names)
      ? body.existing_names
          .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          .map((n) => n.trim().slice(0, 60))
          .slice(0, 40)
      : undefined;

    if (!gameName) {
      return c.json({ ok: false, error: 'Missing game_name' }, 400);
    }
    if (contextBase64.length > 3_500_000) {
      return c.json({ ok: false, error: 'context_base64 too large' }, 400);
    }

    const rawCrops = Array.isArray(body.crops) ? body.crops : [];
    if (rawCrops.length === 0 || rawCrops.length > ATLAS_ID_BATCH_MAX_CROPS) {
      return c.json(
        { ok: false, error: `crops must be a non-empty array (max ${ATLAS_ID_BATCH_MAX_CROPS})` },
        400
      );
    }

    const crops: Array<{ slot: string; cropBase64: string; ocrHint?: string }> = [];
    for (const rawItem of rawCrops) {
      if (!rawItem || typeof rawItem !== 'object') {
        return c.json({ ok: false, error: 'Invalid crop entry' }, 400);
      }
      const item = rawItem as Record<string, unknown>;
      const slot = typeof item.slot === 'string' ? item.slot.trim().slice(0, 24) : '';
      const cropBase64 = typeof item.crop_base64 === 'string' ? item.crop_base64.trim() : '';
      const ocrHint = typeof item.ocr_hint === 'string' ? item.ocr_hint.trim().slice(0, 200) : undefined;
      if (!slot || !cropBase64) {
        return c.json({ ok: false, error: 'Each crop requires slot and crop_base64' }, 400);
      }
      if (cropBase64.length > 1_500_000) {
        return c.json({ ok: false, error: `crop_base64 too large for slot ${slot}` }, 400);
      }
      crops.push({ slot, cropBase64, ocrHint });
    }

    const userId =
      (typeof body.uid === 'string' && body.uid.trim()) ||
      c.req.query('uid') ||
      'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);

    const cacheKeys = await Promise.all(
      crops.map((crop) =>
        buildAtlasIdentifyCacheKey({
          gameName,
          slot: crop.slot,
          skipLore,
          primaryImageBase64: crop.cropBase64,
          imageKind: 'crop',
          ocrHint: crop.ocrHint,
        })
      )
    );
    const cachedEntries = forceRefresh
      ? cacheKeys.map(() => null)
      : await Promise.all(
          cacheKeys.map((key) => stateSvc.getCachedJson<Record<string, unknown>>(key))
        );

    const finalResults: Array<Record<string, unknown> | null> = crops.map(() => null);
    const missIndices: number[] = [];
    const misses: Array<{ slot: string; cropBase64: string; ocrHint?: string }> = [];

    for (let i = 0; i < crops.length; i += 1) {
      const cached = cachedEntries[i];
      if (cached && cached.ok === true) {
        finalResults[i] = { ...cached, slot: crops[i].slot, cached: true };
      } else {
        missIndices.push(i);
        misses.push(crops[i]);
      }
    }

    const cacheHits = crops.length - misses.length;
    if (misses.length === 0) {
      return c.json({
        ok: true,
        results: finalResults,
        cache_hits: cacheHits,
        misses_processed: 0,
        all_cached: true,
        model_used: null,
      });
    }

    const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
    const visionSvc = new GameVisionService(effectiveEnv);
    const batchRes = await visionSvc.identifyGameEntitiesBatch({
      gameName,
      crops: misses,
      contextBase64: contextBase64 || undefined,
      existingNames,
      skipLore,
    });

    const cacheWrites: Promise<unknown>[] = [];
    for (let m = 0; m < misses.length; m += 1) {
      const origIdx = missIndices[m];
      const slotResult = batchRes.results[m];
      if (slotResult) {
        finalResults[origIdx] = { ...slotResult, cached: false };
        const ttlSec = getAtlasCacheTtlSec(slotResult);
        if (ttlSec !== null) {
          const { slot: _omitSlot, ...cacheablePayload } = slotResult;
          cacheWrites.push(
            stateSvc.setCachedJson(cacheKeys[origIdx], cacheablePayload, ttlSec).catch(() => {})
          );
        }
      } else {
        finalResults[origIdx] = {
          slot: misses[m].slot,
          ok: false,
          cached: false,
          name: '',
          category: misses[m].slot.toUpperCase().startsWith('BOSS') ? 'boss' : 'character',
          aliases: [],
          lore: '',
          tags: [],
          confidence: 0,
          reason: '',
          error: batchRes.error || '批次辨識未回傳此槽位結果',
        };
      }
    }

    if (cacheWrites.length > 0) {
      c.executionCtx.waitUntil(Promise.all(cacheWrites));
    }

    return c.json({
      ok: batchRes.ok,
      results: finalResults,
      cache_hits: cacheHits,
      misses_processed: misses.length,
      all_cached: false,
      model_used: batchRes.model_used || null,
      ...(batchRes.error ? { error: batchRes.error } : {}),
    });
  });

  app.post('/v1/pet/samples/teacher-label', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      body = await c.req.json<Record<string, unknown>>();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }
    const gameId = typeof body.game_id === 'string' ? body.game_id.trim().slice(0, 40) : '';
    const gameName = typeof body.game_name === 'string' ? body.game_name.trim().slice(0, 80) : gameId;
    const imageBase64 = typeof body.image_base64 === 'string' ? body.image_base64.trim() : '';
    const isWow = Boolean(body.is_wow);
    const groundTruthHints =
      typeof body.ground_truth_hints === 'string' ? body.ground_truth_hints.trim().slice(0, 1600) : undefined;
    const studentDraft =
      typeof body.student_draft === 'string' ? body.student_draft.trim().slice(0, 700) : undefined;
    const manualHint =
      typeof body.manual_hint === 'string' ? body.manual_hint.trim().slice(0, 600) : undefined;
    const rawThinking = typeof body.thinking_level === 'string' ? body.thinking_level.trim().toUpperCase() : '';
    const thinkingLevel: 'LOW' | 'MEDIUM' | 'HIGH' | undefined =
      rawThinking === 'LOW' || rawThinking === 'MEDIUM' || rawThinking === 'HIGH' ? rawThinking : undefined;

    if (!gameId || !imageBase64 || imageBase64.length > 3_500_000) {
      return c.json({ ok: false, error: 'Missing or oversized game_id / image_base64' }, 400);
    }

    const userId =
      (typeof body.uid === 'string' && body.uid.trim()) ||
      c.req.query('uid') ||
      'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
    const visionSvc = new GameVisionService(effectiveEnv);
    const res = await visionSvc.teacherLabelGameFrame({
      gameId,
      gameName,
      imageBase64,
      isWow,
      groundTruthHints,
      studentDraft,
      manualHint,
      thinkingLevel,
    });
    return c.json(res);
  });
}

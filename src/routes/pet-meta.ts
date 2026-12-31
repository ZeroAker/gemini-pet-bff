/**
 * Public diagnostic/sticker routes, core pet metadata routes, lifecycle helper,
 * dream trigger, and per-user model configuration endpoints.
 */
import type { Hono } from 'hono';
import { DreamService } from '../dream';
import { computeNextLifecycleState } from '../plugins/lifecycle';
import { petCareGamePlugin } from '../plugins/pet-care-game';
import {
  getStickerById,
  getUserStickers,
  STICKER_PACK_VERSION,
  toStickerPayload,
} from '../plugins/stickers';
import {
  GeminiService,
  getDefaultModelConfig,
  mergeEffectiveModelConfig,
  RECOMMENDED_MODEL_PRESETS,
  resolveEffectiveEnvForUser,
  sanitizeModelConfigOverrides,
  sanitizeModelId,
  StateService,
} from '../services';
import type { Env, PetState } from '../types';

export function getHongKongHour(now: Date): number {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Hong_Kong',
    hour: '2-digit',
    hour12: false,
  }).format(now);
  const parsed = Number.parseInt(hourStr, 10);
  return Number.isNaN(parsed) ? 0 : parsed % 24;
}

export async function runLifecycleTick(userId: string, stateSvc: StateService): Promise<PetState> {
  const current = await stateSvc.getPetState(userId);
  const now = new Date();
  const lastActiveMs = Date.parse(current.last_active_at || current.updated_at);
  const hoursSinceLastActive = Number.isNaN(lastActiveMs)
    ? 0
    : Math.max(0, (now.getTime() - lastActiveMs) / 3_600_000);

  try {
    const next = computeNextLifecycleState(current, {
      now,
      hkHour: getHongKongHour(now),
      hoursSinceLastActive,
    });
    await stateSvc.savePetState(userId, next);
    return next;
  } catch (err) {
    console.error(`[Lifecycle:${userId}] 規則執行異常，保留原狀態:`, err);
    return current;
  }
}

export async function runScheduledJob(env: Env): Promise<void> {
  const stateSvc = new StateService(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
  const hkHour = getHongKongHour(new Date());
  const users = await stateSvc.getActiveUsers();
  const targets = users.length > 0 ? users : ['zero_main'];
  await Promise.all(targets.map((uid) => runLifecycleTick(uid, stateSvc)));
  if (hkHour === 3) {
    const dreamResults = await Promise.all(
      targets.map(async (uid) => {
        const effectiveEnv = await resolveEffectiveEnvForUser(env, stateSvc, uid);
        return new DreamService(effectiveEnv).processUser(uid, stateSvc, { force: false });
      })
    );
    console.log('[Cron:NightlyDream]', JSON.stringify(dreamResults));
  }
}

export function registerPublicMetaRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get('/v1/stickers', (c) =>
    c.json({
      ok: true,
      pack_version: STICKER_PACK_VERSION,
      stickers: getUserStickers().map((s) => ({
        id: s.id,
        url: s.url,
        label: s.label,
        category: s.category,
        moods: s.moods ?? [],
      })),
    })
  );

  app.get('/test-models', async (c) => {
    try {
      const geminiSvc = new GeminiService(c.env);
      const results = await geminiSvc.probeModels();
      return c.json({
        location: c.env.GCP_LOCATION || 'global',
        project: c.env.GCP_PROJECT_ID || '(auto)',
        results,
      });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/test-gemini', async (c) => {
    try {
      const q = c.req.query('q') || '打個招呼';
      const now = new Date().toISOString();
      const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
      const geminiSvc = new GeminiService(c.env);
      const res = await geminiSvc.generateReply({
        userId: 'test_user',
        userMessage: q,
        devicePlatform: 'android',
        state: {
          affection: 50,
          energy: 80,
          mood: 'idle',
          status_note: '測試模式',
          last_device: 'android',
          last_active_at: now,
          updated_at: now,
        },
        memories: [],
        history: [],
        stateSvc,
        waitUntil: (p) => c.executionCtx.waitUntil(p),
      });
      return c.json({ ok: true, query: q, result: res });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

export function registerPetMetaRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get('/v1/pet/state', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const [state, latestReactions] = await Promise.all([
      stateSvc.getPetState(userId),
      stateSvc.getScreenReactions(userId, { sinceTs: Date.now() - 24 * 3_600_000, limit: 1 }),
    ]);
    const lastReactionTs = latestReactions.length > 0 ? latestReactions[latestReactions.length - 1].ts : 0;
    return c.json({ ok: true, pet_state: state, last_reaction_ts: lastReactionTs });
  });

  app.get('/v1/pet/history', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const turns = await stateSvc.getRecentHistory(userId);
    const history = turns.map((t) => {
      const st = t.sticker ? getStickerById(t.sticker) : undefined;
      return {
        role: t.role === 'assistant' ? 'bot' : 'user',
        text: t.content || '',
        meta: t.meta || '',
        time: typeof t.ts === 'number' ? t.ts : null,
        sticker: st ? toStickerPayload(st) : null,
        quoted_reaction: t.quoted_reaction
          ? {
              id: t.quoted_reaction.id,
              ts: t.quoted_reaction.ts,
              app_identity: t.quoted_reaction.app_identity,
              reply: t.quoted_reaction.reply,
            }
          : null,
        quoted_message: t.quoted_message
          ? {
              role: t.quoted_message.role,
              text: t.quoted_message.text,
              ...(typeof t.quoted_message.ts === 'number' ? { ts: t.quoted_message.ts } : {}),
            }
          : null,
      };
    });
    return c.json({ ok: true, count: history.length, history });
  });

  app.post('/v1/pet/lifecycle/tick', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const next = await runLifecycleTick(userId, stateSvc);
    return c.json({ ok: true, pet_state: next });
  });

  app.post('/v1/pet/care', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      body = await c.req.json<Record<string, unknown>>();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const userId =
      (typeof body.uid === 'string' && body.uid.trim()) ||
      c.req.query('uid') ||
      'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);

    const locked = await stateSvc.acquireLock(userId);
    if (!locked) {
      return c.json({ ok: false, error: '裝置狀態同步中，請稍候再試' }, 429);
    }

    try {
      const result = await petCareGamePlugin.execute(body, { userId, stateSvc });
      return c.json(result);
    } finally {
      await stateSvc.releaseLock(userId);
    }
  });

  app.get('/v1/pet/diaries', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const limitRaw = Number.parseInt(c.req.query('limit') || '30', 10);
    const limit = Number.isNaN(limitRaw) ? 30 : limitRaw;
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const diaries = await stateSvc.getDiaries(userId, limit);
    return c.json({ ok: true, count: diaries.length, diaries });
  });

  app.get('/v1/pet/skills', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const skillMap = await stateSvc.getSkills(userId);
    const skills = Object.values(skillMap);
    return c.json({ ok: true, count: skills.length, skills });
  });

  app.get('/v1/pet/persona', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const profile = await stateSvc.getDreamProfile(userId);
    return c.json({
      ok: true,
      persona: profile.persona,
      recent_snapshot: profile.recent_snapshot,
      last_dream_date: profile.last_dream_date || null,
      history_count: profile.persona_history.length,
      updated_at: profile.updated_at,
    });
  });

  app.post('/v1/pet/persona/rollback', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const result = await stateSvc.rollbackPersona(userId);
    return c.json(result);
  });

  app.post('/v1/pet/dream/trigger', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const force = c.req.query('force') === 'true';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
    const dreamSvc = new DreamService(effectiveEnv);

    try {
      const result = await dreamSvc.processUser(userId, stateSvc, { force });
      if (!result.ok) {
        return c.json({ ok: false, error: result.error || '發夢執行失敗' }, 500);
      }
      return c.json({
        ...result,
        status: result.skipped ? 'skipped' : 'completed',
        engine: 'cloudflare-workers',
      });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.get('/v1/pet/models/config', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const defaults = getDefaultModelConfig(c.env);
    const overrides = (await stateSvc.getModelConfig(userId)) || {};
    const effective = mergeEffectiveModelConfig(c.env, overrides);
    return c.json({
      ok: true,
      uid: userId,
      defaults,
      overrides,
      effective,
      presets: RECOMMENDED_MODEL_PRESETS,
    });
  });

  app.put('/v1/pet/models/config', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      body = await c.req.json<Record<string, unknown>>();
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const userId =
      (typeof body.uid === 'string' && body.uid.trim()) ||
      c.req.query('uid') ||
      'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const defaults = getDefaultModelConfig(c.env);

    if (body.reset === true) {
      await stateSvc.resetModelConfig(userId);
      return c.json({ ok: true, reset: true, uid: userId, defaults, overrides: {}, effective: defaults });
    }

    const rawOverrides =
      body.overrides && typeof body.overrides === 'object' ? body.overrides : body;
    const cleanOverrides = sanitizeModelConfigOverrides(rawOverrides);
    const prunedOverrides = {
      ...(cleanOverrides.fast && cleanOverrides.fast !== defaults.fast ? { fast: cleanOverrides.fast } : {}),
      ...(cleanOverrides.balanced && cleanOverrides.balanced !== defaults.balanced ? { balanced: cleanOverrides.balanced } : {}),
      ...(cleanOverrides.deep && cleanOverrides.deep !== defaults.deep ? { deep: cleanOverrides.deep } : {}),
      ...(cleanOverrides.dreamer && cleanOverrides.dreamer !== defaults.dreamer ? { dreamer: cleanOverrides.dreamer } : {}),
    };

    const saved = await stateSvc.saveModelConfig(userId, prunedOverrides);
    const effective = mergeEffectiveModelConfig(c.env, saved);
    return c.json({ ok: true, uid: userId, defaults, overrides: saved, effective });
  });

  app.post('/v1/pet/models/probe', async (c) => {
    let body: Record<string, unknown> = {};
    try {
      body = await c.req.json<Record<string, unknown>>();
    } catch {
      body = {};
    }

    const userId =
      (typeof body.uid === 'string' && body.uid.trim()) ||
      c.req.query('uid') ||
      'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
    const geminiSvc = new GeminiService(effectiveEnv);

    const requestedModels = Array.isArray(body.models)
      ? body.models.map((item) => sanitizeModelId(item)).filter((m): m is string => Boolean(m))
      : undefined;

    try {
      const results = await geminiSvc.probeModels(requestedModels);
      return c.json({ ok: true, location: effectiveEnv.GCP_LOCATION || 'global', results });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });
}

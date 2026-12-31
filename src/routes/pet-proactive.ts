/**
 * Proactive schedule routes (`/v1/pet/proactive` GET/POST/PUT and
 * `/v1/pet/proactive/claim`), guarded by per-user Redis proactive locks.
 */
import type { Context, Hono } from 'hono';
import {
  claimProactiveRuleTriggerForApi,
  getProactiveScheduleForApi,
  setProactiveScheduleForApi,
} from '../plugins/proactive-messages';
import { StateService } from '../services';
import type { Env } from '../types';

async function handleSetProactiveSchedule(c: Context<{ Bindings: Env }>): Promise<Response> {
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

  const locked = await stateSvc.acquireProactiveLock(userId);
  if (!locked) {
    return c.json({ ok: false, error: '主動排程同步中，請稍候再試' }, 429);
  }

  try {
    const store = await setProactiveScheduleForApi(userId, stateSvc, {
      globalEnabled: body.globalEnabled,
      timezone: body.timezone,
      rules: body.rules,
    });
    return c.json({
      ok: true,
      userId: store.userId,
      globalEnabled: store.globalEnabled,
      timezone: store.timezone,
      updatedAt: store.updatedAt,
      rules: store.rules,
    });
  } finally {
    await stateSvc.releaseProactiveLock(userId);
  }
}

export function registerPetProactiveRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get('/v1/pet/proactive', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const store = await getProactiveScheduleForApi(userId, stateSvc);
    return c.json({
      ok: true,
      userId: store.userId,
      globalEnabled: store.globalEnabled,
      timezone: store.timezone,
      updatedAt: store.updatedAt,
      rules: store.rules,
    });
  });

  app.post('/v1/pet/proactive', handleSetProactiveSchedule);
  app.put('/v1/pet/proactive', handleSetProactiveSchedule);

  app.post('/v1/pet/proactive/claim', async (c) => {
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
    const ruleId = typeof body.ruleId === 'string' ? body.ruleId.trim() : '';
    if (!ruleId) {
      return c.json({ ok: false, error: 'Missing ruleId' }, 400);
    }

    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const locked = await stateSvc.acquireProactiveLock(userId);
    if (!locked) {
      return c.json({ ok: false, claimed: false, error: '排程觸發檢查中，請稍候再試' }, 429);
    }

    try {
      const suppressRuleIds = Array.isArray(body.suppressRuleIds)
        ? body.suppressRuleIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : undefined;
      const result = await claimProactiveRuleTriggerForApi(userId, stateSvc, {
        ruleId,
        suppressRuleIds,
        timezone: typeof body.timezone === 'string' ? body.timezone : undefined,
        force: Boolean(body.force),
      });
      return c.json({
        ok: true,
        claimed: result.claimed,
        reason: result.reason || null,
        userId: result.store.userId,
        globalEnabled: result.store.globalEnabled,
        timezone: result.store.timezone,
        updatedAt: result.store.updatedAt,
        rules: result.store.rules,
      });
    } finally {
      await stateSvc.releaseProactiveLock(userId);
    }
  });
}

/**
 * Desktop-only WhatsApp alert routes (`/v1/pet/whatsapp/event`,
 * `/v1/pet/whatsapp/alerts`, `/v1/pet/whatsapp/alerts/ack`).
 */
import type { Hono } from 'hono';
import { StateService } from '../services';
import type { Env } from '../types';

export function registerPetWhatsappRoutes(app: Hono<{ Bindings: Env }>): void {
  app.post('/v1/pet/whatsapp/event', async (c) => {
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
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const type = body.type;
    const sender = typeof body.sender === 'string' ? body.sender.trim().slice(0, 60) : '';
    const groupName = typeof body.group_name === 'string' ? body.group_name.trim().slice(0, 80) : undefined;
    const ts = typeof body.ts === 'number' && Number.isFinite(body.ts) ? body.ts : Date.now();

    if (!id || !sender || (type !== 'dm' && type !== 'group_mention' && type !== 'group_reply')) {
      return c.json({ ok: false, error: 'Missing or invalid WhatsApp alert fields' }, 400);
    }

    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    await stateSvc.pushWhatsAppAlert(userId, {
      id,
      type,
      sender,
      ...(groupName ? { group_name: groupName } : {}),
      ts,
    });

    return c.json({ ok: true });
  });

  app.get('/v1/pet/whatsapp/alerts', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const alerts = await stateSvc.getWhatsAppAlerts(userId);
    return c.json({ ok: true, count: alerts.length, alerts });
  });

  app.post('/v1/pet/whatsapp/alerts/ack', async (c) => {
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
    const ids = Array.isArray(body.ids)
      ? body.ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : undefined;

    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    await stateSvc.ackWhatsAppAlerts(userId, ids);
    return c.json({ ok: true });
  });
}

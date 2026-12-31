/**
 * Auxiliary signals and per-user override store backed by Upstash Redis.
 * Owns keys: proactive:*, wa_alerts:*, reactions:*, topic_ledger:*, and model_config:*.
 */
import type {
  ModelConfigOverrides,
  ScreenReactionRecord,
  TopicLedgerEntry,
  WhatsAppAlert,
} from '../../types';
import { sanitizeModelConfigOverrides } from '../model-config.service';
import type { RedisClient } from './redis-client';

export class SignalsStore {
  constructor(private readonly redis: RedisClient) {}

  async getProactiveStore<T = unknown>(userId: string): Promise<T | null> {
    const raw = await this.redis.command<string | null>(['GET', `proactive:${userId}`]);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async saveProactiveStore(userId: string, store: unknown): Promise<void> {
    await this.redis.command(['SET', `proactive:${userId}`, JSON.stringify(store)]);
  }

  async getWhatsAppAlerts(userId: string): Promise<WhatsAppAlert[]> {
    const raw = await this.redis.command<string | null>(['GET', `wa_alerts:${userId}`]);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as WhatsAppAlert[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async pushWhatsAppAlert(userId: string, alert: WhatsAppAlert): Promise<void> {
    const current = await this.getWhatsAppAlerts(userId);
    if (current.some((item) => item.id === alert.id)) return;
    const next = [...current, alert].slice(-20);
    await this.redis.command(['SET', `wa_alerts:${userId}`, JSON.stringify(next), 'EX', 86400]);
  }

  async ackWhatsAppAlerts(userId: string, ids?: string[]): Promise<void> {
    if (!ids || ids.length === 0) {
      await this.redis.command(['DEL', `wa_alerts:${userId}`]);
      return;
    }
    const idSet = new Set(ids);
    const current = await this.getWhatsAppAlerts(userId);
    const remaining = current.filter((item) => !idSet.has(item.id));
    if (remaining.length === 0) {
      await this.redis.command(['DEL', `wa_alerts:${userId}`]);
    } else {
      await this.redis.command(['SET', `wa_alerts:${userId}`, JSON.stringify(remaining), 'EX', 86400]);
    }
  }

  async getScreenReactions(
    userId: string,
    options: { sinceTs?: number; limit?: number } = {}
  ): Promise<ScreenReactionRecord[]> {
    const raw = await this.redis.command<string | null>(['GET', `reactions:${userId}`]);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as ScreenReactionRecord[];
      if (!Array.isArray(parsed)) return [];
      const cutoff = Date.now() - 48 * 3_600_000;
      const sinceTs = typeof options.sinceTs === 'number' && Number.isFinite(options.sinceTs)
        ? Math.max(cutoff, options.sinceTs)
        : cutoff;
      const filtered = parsed.filter(
        (item) =>
          item &&
          typeof item.id === 'string' &&
          typeof item.ts === 'number' &&
          item.ts >= sinceTs &&
          typeof item.reply === 'string' &&
          item.reply.trim().length > 0
      );
      const limit = typeof options.limit === 'number' && options.limit > 0
        ? Math.min(120, Math.round(options.limit))
        : 120;
      return filtered.slice(-limit);
    } catch {
      return [];
    }
  }

  async appendScreenReaction(
    userId: string,
    record: ScreenReactionRecord
  ): Promise<ScreenReactionRecord> {
    const current = await this.getScreenReactions(userId, { limit: 120 });
    const existingIdx = current.findIndex((item) => item.id === record.id);
    if (existingIdx >= 0) {
      return current[existingIdx];
    }
    // Near-duplicate guard: avoid double-logging same reply within 10s
    const dup = current.find(
      (item) => Math.abs(item.ts - record.ts) <= 10_000 && item.reply === record.reply
    );
    if (dup) {
      return dup;
    }
    const next = [...current, record].slice(-120);
    await this.redis.command(['SET', `reactions:${userId}`, JSON.stringify(next), 'EX', 172800]);
    return record;
  }

  async findScreenReactionById(
    userId: string,
    reactionId: string
  ): Promise<ScreenReactionRecord | null> {
    const id = String(reactionId || '').trim();
    if (!id) return null;
    const list = await this.getScreenReactions(userId, { limit: 120 });
    return list.find((item) => item.id === id) ?? null;
  }

  async markScreenReactionEngaged(
    userId: string,
    reactionId: string
  ): Promise<ScreenReactionRecord | null> {
    const id = String(reactionId || '').trim();
    if (!id) return null;
    const list = await this.getScreenReactions(userId, { limit: 120 });
    const idx = list.findIndex((item) => item.id === id);
    if (idx < 0) return null;
    const target = list[idx];
    const updated: ScreenReactionRecord = {
      ...target,
      user_engaged: true,
      reply_count: (target.reply_count || 0) + 1,
    };
    list[idx] = updated;
    await this.redis.command(['SET', `reactions:${userId}`, JSON.stringify(list), 'EX', 172800]);
    return updated;
  }

  async getTopicLedger(userId: string): Promise<Record<string, TopicLedgerEntry>> {
    const raw = await this.redis.command<string | null>(['GET', `topic_ledger:${userId}`]);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, TopicLedgerEntry>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed;
    } catch {
      return {};
    }
  }

  async saveTopicLedger(
    userId: string,
    ledger: Record<string, TopicLedgerEntry>
  ): Promise<void> {
    const entries = Object.entries(ledger)
      .sort((a, b) => Date.parse(b[1].last_seen_at || '') - Date.parse(a[1].last_seen_at || ''))
      .slice(0, 80);
    const trimmed = Object.fromEntries(entries);
    await this.redis.command(['SET', `topic_ledger:${userId}`, JSON.stringify(trimmed), 'EX', 1209600]);
  }

  async getModelConfig(userId: string): Promise<ModelConfigOverrides | null> {
    const raw = await this.redis.command<string | null>(['GET', `model_config:${userId}`]);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const sanitized = sanitizeModelConfigOverrides(parsed);
      return Object.keys(sanitized).length > 0 ? sanitized : null;
    } catch {
      return null;
    }
  }

  async saveModelConfig(
    userId: string,
    overrides: ModelConfigOverrides
  ): Promise<ModelConfigOverrides> {
    const clean = sanitizeModelConfigOverrides(overrides);
    const hasAnyOverride = Boolean(
      clean.fast || clean.balanced || clean.deep || clean.dreamer
    );
    if (!hasAnyOverride) {
      await this.resetModelConfig(userId);
      return {};
    }
    const next: ModelConfigOverrides = {
      ...clean,
      updated_at: new Date().toISOString(),
    };
    await this.redis.command(['SET', `model_config:${userId}`, JSON.stringify(next)]);
    return next;
  }

  async resetModelConfig(userId: string): Promise<void> {
    await this.redis.command(['DEL', `model_config:${userId}`]);
  }
}

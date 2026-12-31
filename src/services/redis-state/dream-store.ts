/**
 * Nightly dream inbox, persona profile, diary history, and rollback store.
 * Owns keys: dream_inbox:*, dream_profile:*, diaries:*, and exports createDefaultPersona.
 */
import type { DreamInboxItem, DreamProfile, PetDiaryEntry, PetPersona } from '../../types';
import type { RedisClient } from './redis-client';

export function createDefaultPersona(nowIso = new Date().toISOString()): PetPersona {
  return {
    traits: {
      warmth: 70,
      playfulness: 65,
      teasing: 35,
      chattiness: 55,
    },
    inside_jokes: [],
    speech_habits: [],
    bond_note: '仲喺度慢慢了解主人嘅生活習慣同喜好。',
    updated_at: nowIso,
  };
}

export class DreamStore {
  constructor(private readonly redis: RedisClient) {}

  async appendDreamInbox(userId: string, items: DreamInboxItem[]): Promise<void> {
    if (items.length === 0) return;
    const serialized = items.map((item) =>
      JSON.stringify({
        role: item.role,
        content: item.content.slice(0, 1000),
        ts: item.ts,
      })
    );
    await this.redis.command(['RPUSH', `dream_inbox:${userId}`, ...serialized]);
    await this.redis.command(['EXPIRE', `dream_inbox:${userId}`, 604800]);
  }

  async getDreamInboxRaw(userId: string): Promise<string[]> {
    const res = await this.redis.command<string[] | null>(['LRANGE', `dream_inbox:${userId}`, 0, -1]);
    return Array.isArray(res) ? res : [];
  }

  async trimDreamInbox(userId: string, startIndex: number): Promise<void> {
    if (startIndex <= 0) return;
    await this.redis.command(['LTRIM', `dream_inbox:${userId}`, startIndex, -1]);
  }

  async getDreamProfile(userId: string): Promise<DreamProfile> {
    const nowIso = new Date().toISOString();
    const fallback: DreamProfile = {
      persona: createDefaultPersona(nowIso),
      persona_history: [],
      recent_snapshot: '',
      last_processed_ts: 0,
      updated_at: nowIso,
    };

    const raw = await this.redis.command<string | null>(['GET', `dream_profile:${userId}`]);
    if (!raw) return fallback;

    try {
      const parsed = JSON.parse(raw) as Partial<DreamProfile>;
      const persona = parsed.persona ?? fallback.persona;
      return {
        ...fallback,
        ...parsed,
        persona: {
          ...fallback.persona,
          ...persona,
          traits: {
            ...fallback.persona.traits,
            ...(persona.traits ?? {}),
          },
          inside_jokes: Array.isArray(persona.inside_jokes) ? persona.inside_jokes.slice(0, 5) : [],
          speech_habits: Array.isArray(persona.speech_habits) ? persona.speech_habits.slice(0, 4) : [],
        },
        persona_history: Array.isArray(parsed.persona_history) ? parsed.persona_history.slice(0, 7) : [],
        recent_snapshot: typeof parsed.recent_snapshot === 'string' ? parsed.recent_snapshot : '',
        last_processed_ts: typeof parsed.last_processed_ts === 'number' ? parsed.last_processed_ts : 0,
      };
    } catch {
      return fallback;
    }
  }

  async saveDreamProfile(userId: string, profile: DreamProfile): Promise<void> {
    await this.redis.command(['SET', `dream_profile:${userId}`, JSON.stringify(profile)]);
  }

  async getDiaries(userId: string, limit = 30): Promise<PetDiaryEntry[]> {
    const raw = await this.redis.command<string | null>(['GET', `diaries:${userId}`]);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as PetDiaryEntry[];
      return Array.isArray(parsed) ? parsed.slice(0, Math.max(1, Math.min(limit, 60))) : [];
    } catch {
      return [];
    }
  }

  async saveDiaries(userId: string, diaries: PetDiaryEntry[]): Promise<void> {
    await this.redis.command(['SET', `diaries:${userId}`, JSON.stringify(diaries.slice(0, 60))]);
  }

  async rollbackPersona(userId: string): Promise<{
    ok: boolean;
    message: string;
    persona: PetPersona;
    remaining_history: number;
  }> {
    const profile = await this.getDreamProfile(userId);
    if (profile.persona_history.length === 0) {
      return {
        ok: false,
        message: '目前未有可還原嘅舊性格版本',
        persona: profile.persona,
        remaining_history: 0,
      };
    }

    const [previous, ...rest] = profile.persona_history;
    const nowIso = new Date().toISOString();
    const updated: DreamProfile = {
      ...profile,
      persona: { ...previous, updated_at: nowIso },
      persona_history: rest,
      updated_at: nowIso,
    };
    await this.saveDreamProfile(userId, updated);

    return {
      ok: true,
      message: '已成功還原至上一版性格設定',
      persona: updated.persona,
      remaining_history: rest.length,
    };
  }
}

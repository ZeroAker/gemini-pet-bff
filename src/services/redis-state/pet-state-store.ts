/**
 * Core pet runtime state store backed by Upstash Redis.
 * Owns keys: lock:*, lock:proactive:*, state:*, active_users, history:*,
 * todos:*, pet_care:*, and interact_ctx:* continuation contexts.
 */
import type { ChatTurn, PetCareMeta, PetState, TodoItem } from '../../types';
import type { RedisClient } from './redis-client';

export class PetStateStore {
  constructor(private readonly redis: RedisClient) {}

  async acquireLock(userId: string): Promise<boolean> {
    return this.redis.acquireNamedLock(`lock:${userId}`, 25);
  }

  async releaseLock(userId: string): Promise<void> {
    await this.redis.releaseNamedLock(`lock:${userId}`);
  }

  async acquireProactiveLock(userId: string): Promise<boolean> {
    return this.redis.acquireNamedLock(`lock:proactive:${userId}`, 15);
  }

  async releaseProactiveLock(userId: string): Promise<void> {
    await this.redis.releaseNamedLock(`lock:proactive:${userId}`);
  }

  async getPetState(userId: string): Promise<PetState> {
    const now = new Date().toISOString();
    const fallback: PetState = {
      affection: 50,
      energy: 80,
      mood: 'idle',
      status_note: '精神不錯，等緊主人搵我',
      last_device: 'unknown',
      last_active_at: now,
      updated_at: now,
    };

    const raw = await this.redis.command<string | null>(['GET', `state:${userId}`]);
    if (!raw) return fallback;

    const parsed = JSON.parse(raw) as Partial<PetState>;
    return {
      ...fallback,
      ...parsed,
      mood: parsed.mood || fallback.mood,
      status_note: parsed.status_note || fallback.status_note,
      last_active_at: parsed.last_active_at || parsed.updated_at || now,
      updated_at: parsed.updated_at || now,
    };
  }

  async registerActiveUser(userId: string): Promise<void> {
    await this.redis.command(['SADD', 'active_users', userId]);
  }

  async getActiveUsers(): Promise<string[]> {
    const res = await this.redis.command<string[] | null>(['SMEMBERS', 'active_users']);
    return Array.isArray(res) ? res : [];
  }

  async savePetState(userId: string, state: PetState): Promise<void> {
    await this.redis.command(['SET', `state:${userId}`, JSON.stringify(state)]);
  }

  async getRecentHistory(userId: string): Promise<ChatTurn[]> {
    const raw = await this.redis.command<string | null>(['GET', `history:${userId}`]);
    return raw ? (JSON.parse(raw) as ChatTurn[]) : [];
  }

  async appendHistory(userId: string, turns: ChatTurn[]): Promise<void> {
    const current = await this.getRecentHistory(userId);
    const updated = [...current, ...turns].slice(-50);
    await this.redis.command(['SET', `history:${userId}`, JSON.stringify(updated)]);
  }

  async getTodos(userId: string): Promise<TodoItem[]> {
    const raw = await this.redis.command<string | null>(['GET', `todos:${userId}`]);
    return raw ? (JSON.parse(raw) as TodoItem[]) : [];
  }

  async saveTodos(userId: string, todos: TodoItem[]): Promise<void> {
    await this.redis.command(['SET', `todos:${userId}`, JSON.stringify(todos)]);
  }

  async getCareMeta(userId: string): Promise<PetCareMeta> {
    const fallback: PetCareMeta = {
      totalFedCount: 0,
      totalGamesPlayed: 0,
      lastFedAt: null,
      lastGameAt: null,
      history: [],
      updatedAt: new Date().toISOString(),
    };
    const raw = await this.redis.command<string | null>(['GET', `pet_care:${userId}`]);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as Partial<PetCareMeta>;
      return {
        totalFedCount: typeof parsed.totalFedCount === 'number' ? parsed.totalFedCount : 0,
        totalGamesPlayed: typeof parsed.totalGamesPlayed === 'number' ? parsed.totalGamesPlayed : 0,
        lastFedAt: typeof parsed.lastFedAt === 'string' ? parsed.lastFedAt : null,
        lastGameAt: typeof parsed.lastGameAt === 'string' ? parsed.lastGameAt : null,
        history: Array.isArray(parsed.history) ? parsed.history.slice(-20) : [],
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : fallback.updatedAt,
      };
    } catch {
      return fallback;
    }
  }

  async saveCareMeta(userId: string, meta: PetCareMeta): Promise<void> {
    const trimmed: PetCareMeta = {
      ...meta,
      history: meta.history.slice(-20),
      updatedAt: new Date().toISOString(),
    };
    await this.redis.command(['SET', `pet_care:${userId}`, JSON.stringify(trimmed)]);
  }

  async saveInteractContinuation<T>(userId: string, continuationId: string, state: T): Promise<void> {
    await this.redis.command(['SET', `interact_ctx:${userId}:${continuationId}`, JSON.stringify(state), 'EX', 300]);
  }

  async consumeInteractContinuation<T>(userId: string, continuationId: string): Promise<T | null> {
    const key = `interact_ctx:${userId}:${continuationId}`;
    const raw = await this.redis.command<string | null>(['GET', key]);
    if (!raw) return null;
    await this.redis.command(['DEL', key]);
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
}

/**
 * Public facade for Upstash Redis-backed pet state persistence (`StateService`).
 * Delegates domain operations to focused stores under `./redis-state/` while
 * preserving every existing method signature, Redis key format, and re-export.
 */
import type {
  ChatTurn,
  DreamInboxItem,
  DreamProfile,
  ModelConfigOverrides,
  PetCareMeta,
  PetDiaryEntry,
  PetPersona,
  PetSkill,
  PetState,
  ScreenReactionRecord,
  TodoItem,
  TopicLedgerEntry,
  WhatsAppAlert,
} from '../types';
import { DreamStore } from './redis-state/dream-store';
import { PetStateStore } from './redis-state/pet-state-store';
import { RedisClient } from './redis-state/redis-client';
import { SignalsStore } from './redis-state/signals-store';
import { SkillsStore } from './redis-state/skills-store';

export { createDefaultPersona } from './redis-state/dream-store';

export class StateService {
  private readonly redis: RedisClient;
  private readonly petState: PetStateStore;
  private readonly dream: DreamStore;
  private readonly skills: SkillsStore;
  private readonly signals: SignalsStore;

  constructor(url: string, token: string) {
    this.redis = new RedisClient(url, token);
    this.petState = new PetStateStore(this.redis);
    this.dream = new DreamStore(this.redis);
    this.skills = new SkillsStore(this.redis);
    this.signals = new SignalsStore(this.redis);
  }

  acquireLock(userId: string): Promise<boolean> {
    return this.petState.acquireLock(userId);
  }

  releaseLock(userId: string): Promise<void> {
    return this.petState.releaseLock(userId);
  }

  getPetState(userId: string): Promise<PetState> {
    return this.petState.getPetState(userId);
  }

  registerActiveUser(userId: string): Promise<void> {
    return this.petState.registerActiveUser(userId);
  }

  getActiveUsers(): Promise<string[]> {
    return this.petState.getActiveUsers();
  }

  savePetState(userId: string, state: PetState): Promise<void> {
    return this.petState.savePetState(userId, state);
  }

  getRecentHistory(userId: string): Promise<ChatTurn[]> {
    return this.petState.getRecentHistory(userId);
  }

  appendHistory(userId: string, turns: ChatTurn[]): Promise<void> {
    return this.petState.appendHistory(userId, turns);
  }

  getTodos(userId: string): Promise<TodoItem[]> {
    return this.petState.getTodos(userId);
  }

  saveTodos(userId: string, todos: TodoItem[]): Promise<void> {
    return this.petState.saveTodos(userId, todos);
  }

  getCareMeta(userId: string): Promise<PetCareMeta> {
    return this.petState.getCareMeta(userId);
  }

  saveCareMeta(userId: string, meta: PetCareMeta): Promise<void> {
    return this.petState.saveCareMeta(userId, meta);
  }

  appendDreamInbox(userId: string, items: DreamInboxItem[]): Promise<void> {
    return this.dream.appendDreamInbox(userId, items);
  }

  getDreamInboxRaw(userId: string): Promise<string[]> {
    return this.dream.getDreamInboxRaw(userId);
  }

  trimDreamInbox(userId: string, startIndex: number): Promise<void> {
    return this.dream.trimDreamInbox(userId, startIndex);
  }

  getDreamProfile(userId: string): Promise<DreamProfile> {
    return this.dream.getDreamProfile(userId);
  }

  saveDreamProfile(userId: string, profile: DreamProfile): Promise<void> {
    return this.dream.saveDreamProfile(userId, profile);
  }

  getDiaries(userId: string, limit = 30): Promise<PetDiaryEntry[]> {
    return this.dream.getDiaries(userId, limit);
  }

  saveDiaries(userId: string, diaries: PetDiaryEntry[]): Promise<void> {
    return this.dream.saveDiaries(userId, diaries);
  }

  rollbackPersona(userId: string): Promise<{
    ok: boolean;
    message: string;
    persona: PetPersona;
    remaining_history: number;
  }> {
    return this.dream.rollbackPersona(userId);
  }

  getSkills(userId: string): Promise<Record<string, PetSkill>> {
    return this.skills.getSkills(userId);
  }

  saveSkills(userId: string, skills: Record<string, PetSkill>): Promise<void> {
    return this.skills.saveSkills(userId, skills);
  }

  getSkill(userId: string, name: string): Promise<PetSkill | null> {
    return this.skills.getSkill(userId, name);
  }

  upsertSkill(
    userId: string,
    skill: Omit<PetSkill, 'updated_at'>
  ): Promise<{ ok: boolean; skill?: PetSkill; error?: string }> {
    return this.skills.upsertSkill(userId, skill);
  }

  patchSkill(
    userId: string,
    name: string,
    search: string,
    replace: string
  ): Promise<{ ok: boolean; skill?: PetSkill; error?: string }> {
    return this.skills.patchSkill(userId, name, search, replace);
  }

  deleteSkill(
    userId: string,
    name: string
  ): Promise<{ ok: boolean; deleted?: boolean; error?: string }> {
    return this.skills.deleteSkill(userId, name);
  }

  acquireProactiveLock(userId: string): Promise<boolean> {
    return this.petState.acquireProactiveLock(userId);
  }

  releaseProactiveLock(userId: string): Promise<void> {
    return this.petState.releaseProactiveLock(userId);
  }

  getProactiveStore<T = unknown>(userId: string): Promise<T | null> {
    return this.signals.getProactiveStore<T>(userId);
  }

  saveProactiveStore(userId: string, store: unknown): Promise<void> {
    return this.signals.saveProactiveStore(userId, store);
  }

  getWhatsAppAlerts(userId: string): Promise<WhatsAppAlert[]> {
    return this.signals.getWhatsAppAlerts(userId);
  }

  pushWhatsAppAlert(userId: string, alert: WhatsAppAlert): Promise<void> {
    return this.signals.pushWhatsAppAlert(userId, alert);
  }

  ackWhatsAppAlerts(userId: string, ids?: string[]): Promise<void> {
    return this.signals.ackWhatsAppAlerts(userId, ids);
  }

  saveInteractContinuation<T>(userId: string, continuationId: string, state: T): Promise<void> {
    return this.petState.saveInteractContinuation<T>(userId, continuationId, state);
  }

  consumeInteractContinuation<T>(userId: string, continuationId: string): Promise<T | null> {
    return this.petState.consumeInteractContinuation<T>(userId, continuationId);
  }

  getCachedJson<T>(key: string): Promise<T | null> {
    return this.redis.getCachedJson<T>(key);
  }

  setCachedJson<T>(key: string, value: T, ttlSec: number): Promise<void> {
    return this.redis.setCachedJson<T>(key, value, ttlSec);
  }

  getCounter(key: string): Promise<number> {
    return this.redis.getCounter(key);
  }

  incrementCounter(key: string, ttlSec = 172800): Promise<number> {
    return this.redis.incrementCounter(key, ttlSec);
  }

  getScreenReactions(
    userId: string,
    options: { sinceTs?: number; limit?: number } = {}
  ): Promise<ScreenReactionRecord[]> {
    return this.signals.getScreenReactions(userId, options);
  }

  appendScreenReaction(
    userId: string,
    record: ScreenReactionRecord
  ): Promise<ScreenReactionRecord> {
    return this.signals.appendScreenReaction(userId, record);
  }

  findScreenReactionById(
    userId: string,
    reactionId: string
  ): Promise<ScreenReactionRecord | null> {
    return this.signals.findScreenReactionById(userId, reactionId);
  }

  markScreenReactionEngaged(
    userId: string,
    reactionId: string
  ): Promise<ScreenReactionRecord | null> {
    return this.signals.markScreenReactionEngaged(userId, reactionId);
  }

  getTopicLedger(userId: string): Promise<Record<string, TopicLedgerEntry>> {
    return this.signals.getTopicLedger(userId);
  }

  saveTopicLedger(userId: string, ledger: Record<string, TopicLedgerEntry>): Promise<void> {
    return this.signals.saveTopicLedger(userId, ledger);
  }

  getModelConfig(userId: string): Promise<ModelConfigOverrides | null> {
    return this.signals.getModelConfig(userId);
  }

  saveModelConfig(
    userId: string,
    overrides: ModelConfigOverrides
  ): Promise<ModelConfigOverrides> {
    return this.signals.saveModelConfig(userId, overrides);
  }

  resetModelConfig(userId: string): Promise<void> {
    return this.signals.resetModelConfig(userId);
  }
}

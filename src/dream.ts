/**
 * Nightly dream reflection service entrypoint used by Cloudflare Workers Cron and manual trigger routes.
 * Public API preserved: DreamService, DreamProcessResult.
 * Invariant: imports concrete services directly (not src/services.ts barrel) to stay acyclic.
 */
import { callDreamVertex, resolveDreamCandidateModels } from './dream/dream-client';
import {
  applyDreamModelOutput,
  type DreamProcessResult,
  getHongKongDate,
  MAX_DIARIES,
  MAX_INBOX_FOR_LLM,
  parseDreamInbox,
} from './dream/dream-helpers';
import { MemoryService } from './services/mem0-memory.service';
import {
  clusterReactionsToSessions,
  updateTopicLedgerAndSelectPromotions,
} from './services/reaction-distiller.service';
import type { StateService } from './services/redis-state.service';
import type { DreamInboxItem, Env } from './types';

export type { DreamProcessResult };

export class DreamService {
  private apiKey: string;
  private projectId: string;
  private location: string;
  private memorySvc: MemoryService;
  private candidateModels: string[];

  constructor(env: Env) {
    this.apiKey = (env.GOOGLE_CLOUD_API_KEY || '').trim();
    this.projectId = (env.GCP_PROJECT_ID || '').trim();
    this.location = (env.GCP_LOCATION || 'global').trim();
    this.memorySvc = new MemoryService((env.MEM0_API_KEY || '').trim());

    const primary = (env.MODEL_DREAMER || 'gemini-helium').trim();
    this.candidateModels = resolveDreamCandidateModels(primary);
  }

  private async fetchMem0Context(userId: string, stateSvc: StateService): Promise<string[]> {
    try {
      const snapshot = await this.memorySvc.syncSnapshot(userId, stateSvc, {
        maxAgeMs: 6 * 3_600_000,
        timeoutMs: 4000,
      });
      return snapshot?.memories ?? [];
    } catch {
      return [];
    }
  }

  private async addRefinedMem0(
    userId: string,
    stateSvc: StateService,
    facts: string[],
    dateStr: string
  ): Promise<void> {
    if (facts.length === 0) return;
    try {
      const summary = `【${dateStr} 夜間提煉的主人長期特徵與偏好】\n- ${facts.join('\n- ')}`;
      const ok = await this.memorySvc.addMemory(userId, [{ role: 'user', content: summary }], {
        signal: AbortSignal.timeout(4000),
      });
      if (ok) {
        await this.memorySvc.appendFactsToSnapshot(userId, stateSvc, facts);
      }
    } catch {
      // 非破壞性寫入失敗不中斷發夢流程
    }
  }

  async processUser(
    userId: string,
    stateSvc: StateService,
    options: { force?: boolean } = {}
  ): Promise<DreamProcessResult> {
    if (!this.apiKey) {
      return { ok: false, userId, error: '缺少環境變數 GOOGLE_CLOUD_API_KEY' };
    }

    const todayHK = getHongKongDate();
    const force = Boolean(options.force);

    const [profile, rawInbox, allRecentReactions] = await Promise.all([
      stateSvc.getDreamProfile(userId),
      stateSvc.getDreamInboxRaw(userId),
      stateSvc.getScreenReactions(userId, { sinceTs: Date.now() - 36 * 3_600_000, limit: 120 }),
    ]);

    const parsedInbox = parseDreamInbox(rawInbox);
    let newMessages: DreamInboxItem[] = parsedInbox.filter((m) => (m.ts || 0) > (profile.last_processed_ts || 0));
    const newReactions = allRecentReactions.filter(
      (r) => r.ts > (profile.last_reaction_processed_ts || 0)
    );
    const reactionsForDream = newReactions.length > 0 ? newReactions : force ? allRecentReactions : [];
    const activitySessions = clusterReactionsToSessions(reactionsForDream);
    let usedHistoryFallback = false;

    if (newMessages.length === 0 && activitySessions.length === 0) {
      if (!force) {
        return {
          ok: true,
          userId,
          skipped: true,
          reason: '自上次發夢後無新對話亦無新畫面反應，跳過本次反思',
        };
      }
      const recentHistory = await stateSvc.getRecentHistory(userId);
      if (recentHistory.length === 0) {
        return {
          ok: true,
          userId,
          skipped: true,
          reason: '收件箱、畫面反應與近期對話皆為空，無法強制發夢',
        };
      }
      newMessages = recentHistory.map((h, i) => ({
        role: h.role,
        content: String(h.content || '').slice(0, 1000),
        ts: Date.now() - (recentHistory.length - i) * 1000,
      }));
      usedHistoryFallback = true;
    }

    const [petState, todos, existingDiaries, mem0Memories, existingTopicLedger] = await Promise.all([
      stateSvc.getPetState(userId),
      stateSvc.getTodos(userId),
      stateSvc.getDiaries(userId, MAX_DIARIES),
      this.fetchMem0Context(userId, stateSvc),
      stateSvc.getTopicLedger(userId),
    ]);

    const slicedMessages = newMessages.slice(-MAX_INBOX_FOR_LLM);
    const { result, modelUsed } = await callDreamVertex({
      apiKey: this.apiKey,
      projectId: this.projectId,
      location: this.location,
      candidateModels: this.candidateModels,
      contextPayload: {
        date_hk: todayHK,
        pet_state: petState,
        current_persona: profile.persona,
        previous_recent_snapshot: profile.recent_snapshot,
        active_todos: todos.filter((t) => !t.done).slice(0, 15),
        existing_mem0_memories: mem0Memories,
        todays_conversations: slicedMessages.map((m) => ({
          role: m.role,
          content: m.content.slice(0, 300),
        })),
        todays_activity_sessions: activitySessions.map((s) => ({
          app_identity: s.app_identity,
          time_range_hk: `${s.start_hm}-${s.end_hm}`,
          duration_min: s.duration_min,
          reaction_count: s.reaction_count,
          engaged_count: s.engaged_count,
          verified_entities: s.verified_entities,
          consensus_keywords: s.consensus_keywords,
          highlights: s.highlights,
        })),
      },
    });

    const nowIso = new Date().toISOString();
    const applied = applyDreamModelOutput({
      result,
      modelUsed,
      profile,
      existingDiaries,
      todayHK,
      nowIso,
      usedHistoryFallback,
      newMessages,
      newReactionsTs: newReactions.map((r) => r.ts),
    });
    if (!applied.ok) {
      return { ok: false, userId, error: applied.error };
    }

    const { nextLedger, promotedFacts } = updateTopicLedgerAndSelectPromotions({
      existingLedger: existingTopicLedger,
      sessions: activitySessions,
      dreamRecurringTopics: applied.dreamRecurringTopics,
      todayHK,
      nowIso,
    });

    await Promise.all([
      stateSvc.saveDreamProfile(userId, applied.nextProfile),
      stateSvc.saveDiaries(userId, applied.nextDiaries),
      stateSvc.saveTopicLedger(userId, nextLedger),
    ]);

    const mem0FactsToWrite = Array.from(new Set([...applied.refinedFacts, ...promotedFacts])).slice(0, 8);
    if (mem0FactsToWrite.length > 0) {
      await this.addRefinedMem0(userId, stateSvc, mem0FactsToWrite, todayHK);
    }

    if (!usedHistoryFallback && rawInbox.length > 0) {
      await stateSvc.trimDreamInbox(userId, rawInbox.length);
    }

    return {
      ok: true,
      userId,
      model_used: modelUsed,
      diary_title: applied.diaryEntry.title,
      refined_count: applied.refinedFacts.length,
      promoted_topics_count: promotedFacts.length,
      sessions_count: activitySessions.length,
    };
  }

  async runForAllUsers(
    stateSvc: StateService,
    options: { force?: boolean } = {}
  ): Promise<DreamProcessResult[]> {
    const active = await stateSvc.getActiveUsers();
    const targets = active.length > 0 ? active : ['zero_main'];
    const results: DreamProcessResult[] = [];
    for (const uid of targets) {
      try {
        results.push(await this.processUser(uid, stateSvc, options));
      } catch (err) {
        results.push({
          ok: false,
          userId: uid,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return results;
  }
}

/**
 * Screen reaction routes (`/v1/pet/screen-react`, `/v1/pet/reactions/log`,
 * `/v1/pet/reactions`). Desktop-only auth middlewares are registered in `src/index.ts`.
 */
import type { Hono } from 'hono';
import { getBotStickerById, getStickerById, toStickerPayload } from '../plugins/stickers';
import {
  GeminiService,
  MemoryService,
  resolveEffectiveEnvForUser,
  StateService,
} from '../services';
import type {
  Env,
  GameSceneMode,
  PetEmotion,
  SceneTension,
  ScreenAssistType,
  ScreenReactionRecord,
  ScreenSceneType,
} from '../types';

const VALID_SCREEN_SCENE_TYPES = new Set<ScreenSceneType>([
  'wow',
  'game_atlas',
  'terminal',
  'coding_ide',
  'video',
  'reading_docs',
  'shopping_compare',
  'chat_social',
  'general_other',
]);
const VALID_GAME_SCENE_MODES = new Set<GameSceneMode>([
  'boss_fight',
  'combat',
  'story_dialogue',
  'cutscene',
  'gacha_menu',
  'exploration',
  'driving',
  'loading',
  'menu',
  'other',
]);
const VALID_SCENE_TENSIONS = new Set<SceneTension>(['low', 'mid', 'high']);
const VALID_SCREEN_ASSIST_TYPES = new Set<ScreenAssistType>([
  'none',
  'web_search',
  'explain_error',
  'summarize',
  'game_guide',
]);
const VALID_PET_EMOTIONS = new Set<PetEmotion>(['idle', 'happy', 'thinking', 'sleepy', 'caring']);

function sanitizeKeywordList(val: unknown): string[] | undefined {
  return Array.isArray(val)
    ? val
        .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        .map((k) => k.trim().toLowerCase().slice(0, 32))
        .slice(0, 5)
    : undefined;
}

function sanitizeEvidenceList(val: unknown): string[] | undefined {
  return Array.isArray(val)
    ? val
        .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
        .map((e) => e.trim().slice(0, 90))
        .slice(0, 4)
    : undefined;
}

function pickLowerEnum<T extends string>(raw: unknown, allowed: Set<T>): T | undefined {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return allowed.has(val as T) ? (val as T) : undefined;
}

export function registerPetVisionRoutes(app: Hono<{ Bindings: Env }>): void {
  app.post('/v1/pet/screen-react', async (c) => {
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
    const summary = typeof body.summary === 'string' ? body.summary.trim().slice(0, 800) : '';
    const visibleEvidence = sanitizeEvidenceList(body.visible_evidence);
    const rawStyle = body.style_override && typeof body.style_override === 'object'
      ? (body.style_override as Record<string, unknown>)
      : undefined;
    const styleOverride = rawStyle
      ? {
          cantonese_style_rule:
            typeof rawStyle.cantonese_style_rule === 'string'
              ? rawStyle.cantonese_style_rule.trim().slice(0, 2400) || undefined
              : undefined,
          screen_reaction_extra_rule:
            typeof rawStyle.screen_reaction_extra_rule === 'string'
              ? rawStyle.screen_reaction_extra_rule.trim().slice(0, 900) || undefined
              : undefined,
        }
      : undefined;
    const appTitle = typeof body.app_title === 'string' ? body.app_title.trim().slice(0, 120) : undefined;
    const appIdentity = typeof body.app_identity === 'string' ? body.app_identity.trim().slice(0, 140) : undefined;
    const processName = typeof body.process_name === 'string' ? body.process_name.trim().slice(0, 64) : undefined;
    const moodHint = typeof body.mood_hint === 'string' ? body.mood_hint.trim().slice(0, 30) : undefined;
    const sensitivity =
      body.sensitivity === 'quiet' || body.sensitivity === 'chatty' ? body.sensitivity : 'balanced';
    const reactionModel = body.reaction_model === 'fast' ? 'fast' : 'balanced';
    const force = Boolean(body.force);
    const scoutEvent = typeof body.scout_event === 'string' ? body.scout_event.trim().slice(0, 40) : undefined;
    const triggerSource = typeof body.trigger_source === 'string' ? body.trigger_source.trim().slice(0, 32) : undefined;
    const sceneType = pickLowerEnum(body.scene_type, VALID_SCREEN_SCENE_TYPES);
    const ocrExcerpt = typeof body.ocr_excerpt === 'string' ? body.ocr_excerpt.trim().slice(0, 600) || undefined : undefined;
    const stateDelta = typeof body.state_delta === 'string' ? body.state_delta.trim().slice(0, 200) || undefined : undefined;
    const gameSceneMode = pickLowerEnum(body.game_scene_mode, VALID_GAME_SCENE_MODES);
    const tension = pickLowerEnum(body.tension, VALID_SCENE_TENSIONS);
    const rawFrameAgeSec = Number(body.frame_age_sec);
    const frameAgeSec = Number.isFinite(rawFrameAgeSec) && rawFrameAgeSec >= 0 ? Math.min(120, rawFrameAgeSec) : undefined;
    const rawStaySec = Number(body.stay_sec);
    const staySec = Number.isFinite(rawStaySec) && rawStaySec >= 0 ? Math.min(86400, Math.round(rawStaySec)) : undefined;
    const keywords = sanitizeKeywordList(body.keywords);
    const matchedKeywords = sanitizeKeywordList(body.matched_keywords);
    const continuity =
      body.continuity === 'same_task' || body.continuity === 'returned_to_task' || body.continuity === 'new_task'
        ? body.continuity
        : undefined;
    const rawReturnedSec = Number(body.returned_after_sec);
    const returnedAfterSec =
      Number.isFinite(rawReturnedSec) && rawReturnedSec >= 0 ? Math.min(86400, Math.round(rawReturnedSec)) : undefined;
    const recentMemory = Array.isArray(body.recent_memory)
      ? body.recent_memory
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .slice(-6)
          .map((item) => ({
            age_sec:
              typeof item.age_sec === 'number' && Number.isFinite(item.age_sec) && item.age_sec >= 0
                ? Math.min(86400, Math.round(item.age_sec))
                : 0,
            app_title: typeof item.app_title === 'string' ? item.app_title.trim().slice(0, 100) : undefined,
            summary: typeof item.summary === 'string' ? item.summary.trim().slice(0, 180) : undefined,
            keywords: sanitizeKeywordList(item.keywords),
            reply: typeof item.reply === 'string' ? item.reply.trim().slice(0, 100) : undefined,
          }))
      : undefined;

    if (!summary) {
      return c.json({ ok: false, error: 'Missing summary' }, 400);
    }

    // Zero-LLM pre-filter: block OS shell popups (Alt-Tab / tray overflow) even from older desktop clients
    if (!force) {
      const noiseHaystack = `${processName || ''} ${appTitle || ''} ${appIdentity || ''} ${summary}`.toLowerCase();
      const isOsNoise =
        /shellexperiencehost|startmenuexperiencehost|searchhost|textinputhost|lockapp|系統盤溢位|system tray overflow|工作切換介面|工作切換 \(explorer|task switching/.test(
          noiseHaystack
        );
      if (isOsNoise) {
        return c.json({
          ok: true,
          should_react: false,
          reply: '',
          emotion: 'idle',
          sticker: null,
          filtered_reason: 'os_shell_noise',
        });
      }
    }

    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const memorySvc = new MemoryService(c.env.MEM0_API_KEY);
    const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
    const geminiSvc = new GeminiService(effectiveEnv);
    const memQuery = [appIdentity || appTitle || '', ...(keywords || []), summary.slice(0, 80)]
      .filter(Boolean)
      .join(' ')
      .slice(0, 140);
    const [state, dreamProfile, recentChatHistory, memories] = await Promise.all([
      stateSvc.getPetState(userId),
      stateSvc.getDreamProfile(userId),
      stateSvc.getRecentHistory(userId),
      memorySvc.getMemoriesFromSnapshot(userId, memQuery, {
        stateSvc,
        limit: 2,
        allowLazySync: false,
      }),
    ]);

    const reaction = await geminiSvc.generateScreenReaction({
      state,
      dreamProfile,
      recentChatHistory,
      memories,
      appTitle,
      appIdentity,
      processName,
      visibleEvidence,
      summary,
      keywords,
      continuity,
      matchedKeywords,
      returnedAfterSec,
      moodHint,
      staySec,
      recentMemory,
      sensitivity,
      force,
      styleOverride,
      reactionModel,
      scoutEvent,
      frameAgeSec,
      triggerSource,
      sceneType,
      ocrExcerpt,
      stateDelta,
      gameSceneMode,
      tension,
    });

    const stickerItem = getBotStickerById(reaction.sticker);
    let reactionId: string | null = null;
    let reactionTs: number | null = null;
    if (reaction.should_react && reaction.reply.trim()) {
      const nowTs = Date.now();
      reactionId = `rx_${nowTs}_${crypto.randomUUID().slice(0, 8)}`;
      reactionTs = nowTs;
      const record: ScreenReactionRecord = {
        id: reactionId,
        ts: nowTs,
        source: 'cloud',
        app_identity: (appIdentity || appTitle || processName || '電腦畫面').slice(0, 80),
        ...(appTitle ? { app_title: appTitle } : {}),
        ...(processName ? { process_name: processName } : {}),
        summary: summary.slice(0, 220),
        ...(visibleEvidence && visibleEvidence.length > 0 ? { visible_evidence: visibleEvidence } : {}),
        ...(keywords && keywords.length > 0 ? { keywords } : {}),
        ...(typeof staySec === 'number' ? { stay_sec: staySec } : {}),
        reply: reaction.reply.trim().slice(0, 140),
        emotion: reaction.emotion,
        sticker: stickerItem ? stickerItem.id : null,
        ...(sceneType ? { scene_type: sceneType } : {}),
        ...(reaction.assist_type && reaction.assist_type !== 'none' ? { assist_type: reaction.assist_type } : {}),
        ...(gameSceneMode ? { game_scene_mode: gameSceneMode } : {}),
        ...(tension ? { tension } : {}),
        user_engaged: false,
        reply_count: 0,
      };
      c.executionCtx.waitUntil(
        Promise.all([
          stateSvc.registerActiveUser(userId),
          stateSvc.appendScreenReaction(userId, record),
        ])
      );
    }
    return c.json({
      ok: true,
      should_react: reaction.should_react,
      reply: reaction.reply,
      emotion: reaction.emotion,
      sticker: stickerItem ? toStickerPayload(stickerItem) : null,
      assist_type: reaction.assist_type,
      quick_action: reaction.quick_action,
      reaction_id: reactionId,
      reaction_ts: reactionTs,
      model_used: reaction.model_used || null,
      latency_ms: reaction.latency_ms ?? null,
    });
  });

  app.post('/v1/pet/reactions/log', async (c) => {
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
    const reply = typeof body.reply === 'string' ? body.reply.trim().slice(0, 140) : '';
    const summary = typeof body.summary === 'string' ? body.summary.trim().slice(0, 220) : '';
    if (!reply) {
      return c.json({ ok: false, error: 'Missing reply' }, 400);
    }

    const rawEmotion = typeof body.emotion === 'string' ? body.emotion.trim() : 'caring';
    const emotion: PetEmotion = VALID_PET_EMOTIONS.has(rawEmotion as PetEmotion) ? (rawEmotion as PetEmotion) : 'caring';
    const appIdentity = typeof body.app_identity === 'string' ? body.app_identity.trim().slice(0, 80) : '';
    const appTitle = typeof body.app_title === 'string' ? body.app_title.trim().slice(0, 120) : '';
    const processName = typeof body.process_name === 'string' ? body.process_name.trim().slice(0, 64) : '';
    const visibleEvidence = sanitizeEvidenceList(body.visible_evidence);
    const keywords = sanitizeKeywordList(body.keywords);
    const rawStaySec = Number(body.stay_sec);
    const staySec = Number.isFinite(rawStaySec) && rawStaySec >= 0 ? Math.min(86400, Math.round(rawStaySec)) : undefined;
    const rawTs = Number(body.ts);
    const nowTs = Number.isFinite(rawTs) && rawTs > 0 && Math.abs(Date.now() - rawTs) < 86_400_000
      ? Math.round(rawTs)
      : Date.now();
    const id =
      typeof body.id === 'string' && /^rx_[a-zA-Z0-9_-]{4,40}$/.test(body.id.trim())
        ? body.id.trim()
        : `rx_${nowTs}_${crypto.randomUUID().slice(0, 8)}`;

    const logSceneType = pickLowerEnum(body.scene_type, VALID_SCREEN_SCENE_TYPES);
    const logAssistType = pickLowerEnum(body.assist_type, VALID_SCREEN_ASSIST_TYPES);
    const logGameSceneMode = pickLowerEnum(body.game_scene_mode, VALID_GAME_SCENE_MODES);
    const logTension = pickLowerEnum(body.tension, VALID_SCENE_TENSIONS);

    const record: ScreenReactionRecord = {
      id,
      ts: nowTs,
      source: body.source === 'cloud' ? 'cloud' : 'local',
      app_identity: appIdentity || appTitle || processName || '電腦畫面',
      ...(appTitle ? { app_title: appTitle } : {}),
      ...(processName ? { process_name: processName } : {}),
      summary: summary || reply,
      ...(visibleEvidence && visibleEvidence.length > 0 ? { visible_evidence: visibleEvidence } : {}),
      ...(keywords && keywords.length > 0 ? { keywords } : {}),
      ...(typeof staySec === 'number' ? { stay_sec: staySec } : {}),
      reply,
      emotion,
      sticker: typeof body.sticker === 'string' && body.sticker.trim() ? body.sticker.trim().slice(0, 40) : null,
      ...(logSceneType ? { scene_type: logSceneType } : {}),
      ...(logAssistType && logAssistType !== 'none' ? { assist_type: logAssistType } : {}),
      ...(logGameSceneMode ? { game_scene_mode: logGameSceneMode } : {}),
      ...(logTension ? { tension: logTension } : {}),
      user_engaged: false,
      reply_count: 0,
    };

    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    await stateSvc.registerActiveUser(userId);
    const saved = await stateSvc.appendScreenReaction(userId, record);

    return c.json({ ok: true, reaction_id: saved.id, reaction_ts: saved.ts });
  });

  // Method A：跨裝置同步（凡持有 BFF_ACCESS_TOKEN 嘅裝置皆可檢視最近 24h 反應並 Quote 回覆）
  app.get('/v1/pet/reactions', async (c) => {
    const userId = c.req.query('uid') || 'zero_main';
    const rawHours = Number(c.req.query('hours') || 24);
    const hours = Number.isFinite(rawHours) ? Math.max(1, Math.min(48, Math.round(rawHours))) : 24;
    const rawLimit = Number(c.req.query('limit') || 30);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(60, Math.round(rawLimit))) : 30;
    const sinceTs = Date.now() - hours * 3_600_000;

    const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
    const items = await stateSvc.getScreenReactions(userId, { sinceTs, limit });
    const reactions = [...items].reverse().map((item) => {
      const st = item.sticker ? getStickerById(item.sticker) : undefined;
      return {
        id: item.id,
        ts: item.ts,
        source: item.source,
        app_identity: item.app_identity,
        app_title: item.app_title || '',
        summary: item.summary,
        keywords: item.keywords || [],
        reply: item.reply,
        emotion: item.emotion,
        sticker: st ? toStickerPayload(st) : null,
        user_engaged: Boolean(item.user_engaged),
        reply_count: item.reply_count || 0,
      };
    });

    return c.json({ ok: true, hours, count: reactions.length, reactions });
  });
}

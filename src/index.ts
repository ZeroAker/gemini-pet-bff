import { Hono } from 'hono';
import { DreamService } from './dream';
import { requireBffAuth, requireDesktopClient } from './middleware/auth';
import { computeNextLifecycleState } from './plugins/lifecycle';
import { petCareGamePlugin } from './plugins/pet-care-game';
import {
  claimProactiveRuleTriggerForApi,
  getProactiveScheduleForApi,
  setProactiveScheduleForApi,
} from './plugins/proactive-messages';
import { getBotStickerById, getStickerById, getUserStickers, STICKER_PACK_VERSION, toStickerPayload } from './plugins/stickers';
import { handlePetInteract, handlePetInteractResume } from './routes/pet-interact';
import {
  GameVisionService,
  GeminiService,
  getDefaultModelConfig,
  MemoryService,
  mergeEffectiveModelConfig,
  RECOMMENDED_MODEL_PRESETS,
  resolveEffectiveEnvForUser,
  sanitizeModelConfigOverrides,
  sanitizeModelId,
  StateService,
} from './services';
import type {
  Env,
  GameSceneMode,
  PetEmotion,
  PetState,
  SceneTension,
  ScreenAssistType,
  ScreenReactionRecord,
  ScreenSceneType,
} from './types';
import { CHAT_HTML } from './ui';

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

const app = new Hono<{ Bindings: Env }>();

function getHongKongHour(now: Date): number {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Hong_Kong',
    hour: '2-digit',
    hour12: false,
  }).format(now);
  const parsed = Number.parseInt(hourStr, 10);
  return Number.isNaN(parsed) ? 0 : parsed % 24;
}

async function runLifecycleTick(userId: string, stateSvc: StateService): Promise<PetState> {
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

app.get('/', (c) => c.html(CHAT_HTML));

app.onError((err, c) => {
  return c.json(
    {
      reply: `⚠️ 診斷錯誤：${err.message || String(err)}`,
      action: { emotion: 'thinking' },
    },
    200
  );
});

app.get('/health', (c) =>
  c.json({
    status: 'ok',
    service: 'gemini-pet-bff',
    loaded_env_keys: Object.keys(c.env),
  })
);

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

// 統一掛載 Bearer Token 認證中介軟體
app.use('/v1/pet/*', requireBffAuth);

// 桌面專屬端點強制鎖定只限授權 Desktop Client
app.use('/v1/pet/interact/resume', requireDesktopClient);
app.use('/v1/pet/screen-react', requireDesktopClient);
app.use('/v1/pet/reactions/log', requireDesktopClient);
app.use('/v1/pet/atlas/*', requireDesktopClient);
app.use('/v1/pet/samples/*', requireDesktopClient);
app.use('/v1/pet/whatsapp/*', requireDesktopClient);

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
  const visibleEvidence = Array.isArray(body.visible_evidence)
    ? body.visible_evidence
        .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
        .map((e) => e.trim().slice(0, 90))
        .slice(0, 4)
    : undefined;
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
  const rawSceneType = typeof body.scene_type === 'string' ? body.scene_type.trim().toLowerCase() : '';
  const sceneType = VALID_SCREEN_SCENE_TYPES.has(rawSceneType as ScreenSceneType)
    ? (rawSceneType as ScreenSceneType)
    : undefined;
  const ocrExcerpt = typeof body.ocr_excerpt === 'string' ? body.ocr_excerpt.trim().slice(0, 600) || undefined : undefined;
  const stateDelta = typeof body.state_delta === 'string' ? body.state_delta.trim().slice(0, 200) || undefined : undefined;
  const rawGameSceneMode = typeof body.game_scene_mode === 'string' ? body.game_scene_mode.trim().toLowerCase() : '';
  const gameSceneMode = VALID_GAME_SCENE_MODES.has(rawGameSceneMode as GameSceneMode)
    ? (rawGameSceneMode as GameSceneMode)
    : undefined;
  const rawTension = typeof body.tension === 'string' ? body.tension.trim().toLowerCase() : '';
  const tension = VALID_SCENE_TENSIONS.has(rawTension as SceneTension) ? (rawTension as SceneTension) : undefined;
  const rawFrameAgeSec = Number(body.frame_age_sec);
  const frameAgeSec = Number.isFinite(rawFrameAgeSec) && rawFrameAgeSec >= 0 ? Math.min(120, rawFrameAgeSec) : undefined;
  const rawStaySec = Number(body.stay_sec);
  const staySec = Number.isFinite(rawStaySec) && rawStaySec >= 0 ? Math.min(86400, Math.round(rawStaySec)) : undefined;
  const sanitizeKeywordList = (val: unknown): string[] | undefined =>
    Array.isArray(val)
      ? val
          .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          .map((k) => k.trim().toLowerCase().slice(0, 32))
          .slice(0, 5)
      : undefined;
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

  const validEmotions = new Set<PetEmotion>(['idle', 'happy', 'thinking', 'sleepy', 'caring']);
  const rawEmotion = typeof body.emotion === 'string' ? body.emotion.trim() : 'caring';
  const emotion: PetEmotion = validEmotions.has(rawEmotion as PetEmotion) ? (rawEmotion as PetEmotion) : 'caring';
  const appIdentity = typeof body.app_identity === 'string' ? body.app_identity.trim().slice(0, 80) : '';
  const appTitle = typeof body.app_title === 'string' ? body.app_title.trim().slice(0, 120) : '';
  const processName = typeof body.process_name === 'string' ? body.process_name.trim().slice(0, 64) : '';
  const visibleEvidence = Array.isArray(body.visible_evidence)
    ? body.visible_evidence
        .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
        .map((e) => e.trim().slice(0, 90))
        .slice(0, 4)
    : undefined;
  const keywords = Array.isArray(body.keywords)
    ? body.keywords
        .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        .map((k) => k.trim().toLowerCase().slice(0, 32))
        .slice(0, 5)
    : undefined;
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

  const rawLogSceneType = typeof body.scene_type === 'string' ? body.scene_type.trim().toLowerCase() : '';
  const logSceneType = VALID_SCREEN_SCENE_TYPES.has(rawLogSceneType as ScreenSceneType)
    ? (rawLogSceneType as ScreenSceneType)
    : undefined;
  const rawLogAssistType = typeof body.assist_type === 'string' ? body.assist_type.trim().toLowerCase() : '';
  const logAssistType = VALID_SCREEN_ASSIST_TYPES.has(rawLogAssistType as ScreenAssistType)
    ? (rawLogAssistType as ScreenAssistType)
    : undefined;
  const rawLogGameSceneMode = typeof body.game_scene_mode === 'string' ? body.game_scene_mode.trim().toLowerCase() : '';
  const logGameSceneMode = VALID_GAME_SCENE_MODES.has(rawLogGameSceneMode as GameSceneMode)
    ? (rawLogGameSceneMode as GameSceneMode)
    : undefined;
  const rawLogTension = typeof body.tension === 'string' ? body.tension.trim().toLowerCase() : '';
  const logTension = VALID_SCENE_TENSIONS.has(rawLogTension as SceneTension)
    ? (rawLogTension as SceneTension)
    : undefined;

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

  return c.json({
    ok: true,
    reaction_id: saved.id,
    reaction_ts: saved.ts,
  });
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

  return c.json({
    ok: true,
    hours,
    count: reactions.length,
    reactions,
  });
});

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

// 查詢桌寵日記本
app.get('/v1/pet/diaries', async (c) => {
  const userId = c.req.query('uid') || 'zero_main';
  const limitRaw = Number.parseInt(c.req.query('limit') || '30', 10);
  const limit = Number.isNaN(limitRaw) ? 30 : limitRaw;
  const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
  const diaries = await stateSvc.getDiaries(userId, limit);
  return c.json({ ok: true, count: diaries.length, diaries });
});

// 查詢已儲存的程序性技能（Skills / SOP）
app.get('/v1/pet/skills', async (c) => {
  const userId = c.req.query('uid') || 'zero_main';
  const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
  const skillMap = await stateSvc.getSkills(userId);
  const skills = Object.values(skillMap);
  return c.json({ ok: true, count: skills.length, skills });
});

// 查詢目前性格演化狀態與近期近況快照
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

// 一鍵還原至上一版性格
app.post('/v1/pet/persona/rollback', async (c) => {
  const userId = c.req.query('uid') || 'zero_main';
  const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
  const result = await stateSvc.rollbackPersona(userId);
  return c.json(result);
});

// 手動觸發一次「發夢」反思與日記生成（直接於 Cloudflare Workers 執行）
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
    return c.json({
      ok: true,
      reset: true,
      uid: userId,
      defaults,
      overrides: {},
      effective: defaults,
    });
  }

  const rawOverrides =
    body.overrides && typeof body.overrides === 'object' ? body.overrides : body;
  const cleanOverrides = sanitizeModelConfigOverrides(rawOverrides);
  // 若使用者填入的值與系統預設相同，則不存為多餘覆寫，保持設定精簡
  const prunedOverrides = {
    ...(cleanOverrides.fast && cleanOverrides.fast !== defaults.fast ? { fast: cleanOverrides.fast } : {}),
    ...(cleanOverrides.balanced && cleanOverrides.balanced !== defaults.balanced
      ? { balanced: cleanOverrides.balanced }
      : {}),
    ...(cleanOverrides.deep && cleanOverrides.deep !== defaults.deep ? { deep: cleanOverrides.deep } : {}),
    ...(cleanOverrides.upgrader && cleanOverrides.upgrader !== defaults.upgrader
      ? { upgrader: cleanOverrides.upgrader }
      : {}),
    ...(cleanOverrides.dreamer && cleanOverrides.dreamer !== defaults.dreamer
      ? { dreamer: cleanOverrides.dreamer }
      : {}),
  };

  const saved = await stateSvc.saveModelConfig(userId, prunedOverrides);
  const effective = mergeEffectiveModelConfig(c.env, saved);
  return c.json({
    ok: true,
    uid: userId,
    defaults,
    overrides: saved,
    effective,
  });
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
    return c.json({
      ok: true,
      location: effectiveEnv.GCP_LOCATION || 'global',
      results,
    });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      500
    );
  }
});

app.get('/v1/pet/upgrade/status', async (c) => {
  const userId = c.req.query('uid') || 'zero_main';
  const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
  const status = await stateSvc.getUpgradeStatus(userId);

  if (!status) {
    return c.json({ status: 'idle', logs: [] });
  }

  const ageMs = Date.now() - Date.parse(status.updated_at);
  const isStale = status.status === 'running' && ageMs > 1_200_000;

  return c.json({
    ...status,
    elapsed_sec: status.started_at ? Math.floor((Date.now() - Date.parse(status.started_at)) / 1000) : 0,
    is_stale: isStale,
  });
});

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

async function handleSetProactiveSchedule(c: {
  req: {
    query: (k: string) => string | undefined;
    json: <T>() => Promise<T>;
  };
  env: Env;
  json: (data: unknown, status?: number) => Response;
}): Promise<Response> {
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

app.post('/v1/pet/proactive', (c) => handleSetProactiveSchedule(c as never));
app.put('/v1/pet/proactive', (c) => handleSetProactiveSchedule(c as never));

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

app.post('/v1/pet/interact', handlePetInteract);
app.post('/v1/pet/interact/resume', handlePetInteractResume);

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const stateSvc = new StateService(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
    const hkHour = getHongKongHour(new Date());

    const job = (async () => {
      const users = await stateSvc.getActiveUsers();
      const targets = users.length > 0 ? users : ['zero_main'];
      await Promise.all(targets.map((uid) => runLifecycleTick(uid, stateSvc)));

      // 每日香港時間 03:00 自動執行深夜「發夢」記憶整理與性格演化（支援各用戶自訂模型覆寫）
      if (hkHour === 3) {
        const dreamResults = await Promise.all(
          targets.map(async (uid) => {
            const effectiveEnv = await resolveEffectiveEnvForUser(env, stateSvc, uid);
            const dreamSvc = new DreamService(effectiveEnv);
            return dreamSvc.processUser(uid, stateSvc, { force: false });
          })
        );
        console.log('[Cron:NightlyDream]', JSON.stringify(dreamResults));
      }
    })();
    ctx.waitUntil(job);
  },
};

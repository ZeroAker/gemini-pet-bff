import type { Context } from 'hono';
import { isDesktopClientAuthorized } from '../middleware/auth';
import {
  getBotStickerById,
  getStickerById,
  toStickerPayload,
} from '../plugins/stickers';
import {
  buildDailyReactionSummaryForPrompt,
  formatHongKongHm,
  GeminiService,
  MemoryService,
  resolveEffectiveEnvForUser,
  shouldPersistMemoryTurn,
  StateService,
} from '../services';
import type { AgentTurnOutcome } from '../services/gemini-agent.service';
import type {
  Env,
  InteractRequest,
  InteractResumeRequest,
  LocalActionResult,
  PetState,
  PetStyleOverride,
  QuotedMessageRef,
  QuotedReactionRef,
  ScreenContextPayload,
  ScreenReactionRecord,
} from '../types';

// 暫時停用電腦操控權限（含工具與 resume 入口）；待功能完善後改回 true 即可重新啟用
const DESKTOP_CONTROL_ENABLED = false;

function sanitizeStyleOverride(raw: unknown): PetStyleOverride | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const cantonese =
    typeof src.cantonese_style_rule === 'string' ? src.cantonese_style_rule.trim().slice(0, 2400) : '';
  const screenExtra =
    typeof src.screen_reaction_extra_rule === 'string' ? src.screen_reaction_extra_rule.trim().slice(0, 900) : '';
  const chatExtra =
    typeof src.chat_extra_rule === 'string' ? src.chat_extra_rule.trim().slice(0, 900) : '';
  if (!cantonese && !screenExtra && !chatExtra) return undefined;
  return {
    ...(cantonese ? { cantonese_style_rule: cantonese } : {}),
    ...(screenExtra ? { screen_reaction_extra_rule: screenExtra } : {}),
    ...(chatExtra ? { chat_extra_rule: chatExtra } : {}),
  };
}

function sanitizeScreenContext(raw: unknown): ScreenContextPayload | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const source = src.source === 'cloud_vision' ? 'cloud_vision' : 'local_vlm';
  const appTitle = typeof src.app_title === 'string' ? src.app_title.trim().slice(0, 120) : undefined;
  const summary = typeof src.summary === 'string' ? src.summary.trim().slice(0, 1200) : undefined;
  const allowedMime =
    src.image_mime === 'image/jpeg' || src.image_mime === 'image/png' || src.image_mime === 'image/webp'
      ? src.image_mime
      : undefined;
  const imageBase64 =
    typeof src.image_base64 === 'string' &&
    src.image_base64.length > 0 &&
    src.image_base64.length <= 2_000_000 &&
    allowedMime
      ? src.image_base64
      : undefined;

  if (!summary && !imageBase64) return undefined;
  return {
    source,
    ...(appTitle ? { app_title: appTitle } : {}),
    ...(summary ? { summary } : {}),
    ...(imageBase64 && allowedMime ? { image_base64: imageBase64, image_mime: allowedMime } : {}),
  };
}

function resolveQuotedReaction(
  body: InteractRequest,
  recentReactions: ScreenReactionRecord[]
): QuotedReactionRef | undefined {
  const targetId =
    (typeof body.quoted_reaction_id === 'string' && body.quoted_reaction_id.trim()) ||
    (typeof body.quoted_reaction?.id === 'string' && body.quoted_reaction.id.trim()) ||
    '';

  if (targetId) {
    const matched = recentReactions.find((r) => r.id === targetId);
    if (matched) {
      return {
        id: matched.id,
        ts: matched.ts,
        app_identity: matched.app_identity,
        reply: matched.reply,
        summary: matched.summary,
        visible_evidence: matched.visible_evidence,
      };
    }
  }

  const raw = body.quoted_reaction;
  if (!raw || typeof raw !== 'object') return undefined;
  const reply = typeof raw.reply === 'string' ? raw.reply.trim().slice(0, 140) : '';
  if (!reply) return undefined;
  const appIdentity = typeof raw.app_identity === 'string' ? raw.app_identity.trim().slice(0, 80) : '電腦畫面';
  const ts =
    typeof raw.ts === 'number' && Number.isFinite(raw.ts) && raw.ts > 0
      ? Math.round(raw.ts)
      : Date.now();
  const summary = typeof raw.summary === 'string' ? raw.summary.trim().slice(0, 220) : undefined;
  return {
    id: targetId || `rx_inline_${ts}`,
    ts,
    app_identity: appIdentity || '電腦畫面',
    reply,
    ...(summary ? { summary } : {}),
  };
}

function sanitizeQuotedMessage(raw: unknown): QuotedMessageRef | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const text = typeof src.text === 'string' ? src.text.trim().slice(0, 240) : '';
  if (!text) return undefined;
  const role: 'user' | 'bot' = src.role === 'user' ? 'user' : 'bot';
  const rawTs = Number(src.ts);
  const ts = Number.isFinite(rawTs) && rawTs > 0 ? Math.round(rawTs) : undefined;
  return {
    role,
    text,
    ...(ts ? { ts } : {}),
  };
}

async function finalizePetInteractReply(params: {
  c: Context<{ Bindings: Env }>;
  userId: string;
  devicePlatform: string;
  rawContent: string;
  userStickerId?: string;
  quotedReaction?: QuotedReactionRef;
  quotedMessage?: QuotedMessageRef;
  state: PetState;
  outcome: Extract<AgentTurnOutcome, { kind: 'completed' }>;
  stateSvc: StateService;
  memorySvc: MemoryService;
}) {
  const {
    c,
    userId,
    devicePlatform,
    rawContent,
    userStickerId,
    quotedReaction,
    quotedMessage,
    state,
    outcome,
    stateSvc,
    memorySvc,
  } = params;
  const userStickerItem = getStickerById(userStickerId);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const careToolUsed = Boolean(outcome.meta?.tools_used?.includes('manage_pet_care_game'));
  const latestState = careToolUsed ? await stateSvc.getPetState(userId) : state;

  const nextState: PetState = careToolUsed
    ? {
        ...latestState,
        last_device: devicePlatform,
        last_active_at: nowIso,
        updated_at: nowIso,
      }
    : {
        ...state,
        affection: Math.min(100, Math.max(0, state.affection + outcome.affection_delta)),
        energy: Math.max(10, state.energy - 1),
        mood: outcome.emotion,
        status_note: '啱啱同主人傾完計',
        last_device: devicePlatform,
        last_active_at: nowIso,
        updated_at: nowIso,
      };

  const botStickerItem = getBotStickerById(outcome.sticker);
  const botStickerPayload = botStickerItem ? toStickerPayload(botStickerItem) : null;

  const botMetaParts: string[] = [];
  if (outcome.meta?.model_used) botMetaParts.push(outcome.meta.model_used);
  if (outcome.meta?.tools_used && outcome.meta.tools_used.length > 0) {
    botMetaParts.push(`工具: ${outcome.meta.tools_used.join(', ')}`);
  }
  const botMetaStr = botMetaParts.join(' · ');

  const storedQuote: QuotedReactionRef | undefined = quotedReaction
    ? {
        id: quotedReaction.id,
        ts: quotedReaction.ts,
        app_identity: quotedReaction.app_identity,
        reply: quotedReaction.reply,
      }
    : undefined;
  const storedQuotedMsg: QuotedMessageRef | undefined = !storedQuote && quotedMessage ? quotedMessage : undefined;

  const newTurns = [
    {
      role: 'user' as const,
      content: rawContent,
      sticker: userStickerId,
      ts: nowMs,
      ...(storedQuote ? { quoted_reaction: storedQuote } : {}),
      ...(storedQuotedMsg ? { quoted_message: storedQuotedMsg } : {}),
    },
    {
      role: 'assistant' as const,
      content: outcome.reply,
      sticker: botStickerItem?.id,
      ts: nowMs + 1,
      meta: botMetaStr || undefined,
    },
  ];

  const userReadableTurn = `${userStickerItem ? `[傳送貼圖：${userStickerItem.label}] ` : ''}${rawContent}`.trim();
  const botReadableTurn = `${botStickerItem ? `[傳送貼圖：${botStickerItem.label}] ` : ''}${outcome.reply}`.trim();
  const dreamUserTurn = quotedReaction
    ? `[引用桌面反應 @${formatHongKongHm(quotedReaction.ts)}｜${quotedReaction.app_identity}${quotedReaction.summary ? `：${quotedReaction.summary.slice(0, 90)}` : ''}｜桌寵當時講過：「${quotedReaction.reply}」] 主人回覆：${userReadableTurn}`
    : storedQuotedMsg
      ? `[引用${storedQuotedMsg.role === 'user' ? '主人之前' : '桌寵之前'}說過：「${storedQuotedMsg.text.slice(0, 100)}」] 主人回覆：${userReadableTurn}`
      : userReadableTurn;

  const backgroundTasks: Promise<unknown>[] = [
    stateSvc.registerActiveUser(userId),
    stateSvc.savePetState(userId, nextState),
    stateSvc.appendHistory(userId, newTurns),
    stateSvc.appendDreamInbox(userId, [
      { role: 'user', content: dreamUserTurn, ts: nowMs },
      { role: 'assistant', content: botReadableTurn, ts: nowMs + 1 },
    ]),
  ];
  if (shouldPersistMemoryTurn(rawContent)) {
    backgroundTasks.push(
      memorySvc.addMemory(userId, [
        { role: 'user', content: dreamUserTurn },
        { role: 'assistant', content: botReadableTurn },
      ])
    );
  }
  if (quotedReaction?.id && !quotedReaction.id.startsWith('rx_inline_')) {
    backgroundTasks.push(stateSvc.markScreenReactionEngaged(userId, quotedReaction.id));
  }

  c.executionCtx.waitUntil(Promise.all(backgroundTasks));

  return c.json({
    reply: outcome.reply,
    sticker: botStickerPayload,
    action: { emotion: outcome.emotion },
    pet_state: nextState,
    quoted_reaction: storedQuote || null,
    quoted_message: storedQuotedMsg || null,
    meta: outcome.meta,
  });
}

export async function handlePetInteract(c: Context<{ Bindings: Env }>) {
  let body: InteractRequest;
  try {
    body = await c.req.json<InteractRequest>();
  } catch {
    return c.json({ reply: '⚠️ 診斷錯誤：Request Body 不是合法的 JSON 格式' }, 200);
  }

  const userId = body.user_id || 'default_user';
  const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
  const memorySvc = new MemoryService(c.env.MEM0_API_KEY);
  const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
  const geminiSvc = new GeminiService(effectiveEnv);

  const locked = await stateSvc.acquireLock(userId);
  if (!locked) {
    return c.json({ reply: '⚠️ 診斷錯誤：裝置鎖定中，請稍候再試' }, 200);
  }

  const rawContent = typeof body.input?.content === 'string' ? body.input.content.trim() : '';
  const userStickerItem = getStickerById(body.input?.sticker_id);
  const userStickerId = userStickerItem && userStickerItem.enabled ? userStickerItem.id : undefined;

  if (!rawContent && !userStickerId) {
    await stateSvc.releaseLock(userId);
    return c.json({ reply: '⚠️ 診斷錯誤：訊息內容與貼圖不可同時為空' }, 200);
  }

  const searchableText = rawContent || `[傳送貼圖：${userStickerItem!.label}（${userStickerItem!.meaning}）]`;

  const isDesktopClient = isDesktopClientAuthorized(c);
  if (
    !isDesktopClient &&
    (body.capabilities?.desktop_actions || body.capabilities?.desktop_gui || body.screen_context !== undefined)
  ) {
    await stateSvc.releaseLock(userId);
    return c.json(
      { reply: '⛔ 安全攔截：電腦操控與畫面感知功能僅限授權 Desktop Client 使用' },
      403
    );
  }

  try {
    const [state, history, memories, dreamProfile, skills, recentReactions] = await Promise.all([
      stateSvc.getPetState(userId),
      stateSvc.getRecentHistory(userId),
      memorySvc.getMemoriesFromSnapshot(userId, searchableText, {
        stateSvc,
        limit: 5,
        allowLazySync: true,
        timeoutMs: 2000,
      }),
      stateSvc.getDreamProfile(userId),
      stateSvc.getSkills(userId),
      stateSvc.getScreenReactions(userId, { sinceTs: Date.now() - 48 * 3_600_000, limit: 80 }),
    ]);

    const quotedReaction = resolveQuotedReaction(body, recentReactions);
    const quotedMessage = quotedReaction ? undefined : sanitizeQuotedMessage(body.quoted_message);
    const dailyReactionSummary = buildDailyReactionSummaryForPrompt(recentReactions);
    const screenContext = isDesktopClient ? sanitizeScreenContext(body.screen_context) : undefined;
    const styleOverride = isDesktopClient ? sanitizeStyleOverride(body.style_override) : undefined;
    const hasDesktopCapabilities = Boolean(DESKTOP_CONTROL_ENABLED && isDesktopClient && body.capabilities?.desktop_actions);
    const hasGuiCapabilities = Boolean(hasDesktopCapabilities && body.capabilities?.desktop_gui);

    const outcome = await geminiSvc.generateReply({
      userId,
      userMessage: rawContent,
      userStickerId,
      devicePlatform: body.device.platform,
      deviceContext: body.device.context,
      state,
      memories,
      history,
      dreamProfile,
      skills,
      quotedReaction,
      quotedMessage,
      dailyReactionSummary,
      screenContext,
      styleOverride,
      hasDesktopCapabilities,
      hasGuiCapabilities,
      stateSvc,
      waitUntil: (p) => c.executionCtx.waitUntil(p),
    });

    if (outcome.kind === 'pending_local_actions') {
      return c.json({
        status: 'pending_local_actions',
        continuation_id: outcome.continuation_id,
        actions: outcome.actions,
        action: { emotion: 'thinking' },
      });
    }

    return finalizePetInteractReply({
      c,
      userId,
      devicePlatform: body.device.platform,
      rawContent,
      userStickerId,
      quotedReaction,
      quotedMessage,
      state,
      outcome,
      stateSvc,
      memorySvc,
    });
  } finally {
    await stateSvc.releaseLock(userId);
  }
}

export async function handlePetInteractResume(c: Context<{ Bindings: Env }>) {
  if (!DESKTOP_CONTROL_ENABLED) {
    return c.json({ ok: false, disabled: true, reply: '⛔ 電腦操控功能暫時停用中' }, 403);
  }

  let body: InteractResumeRequest;
  try {
    body = await c.req.json<InteractResumeRequest>();
  } catch {
    return c.json({ reply: '⚠️ 診斷錯誤：Request Body 不是合法的 JSON 格式' }, 200);
  }

  const userId = body.user_id || 'default_user';
  const continuationId = typeof body.continuation_id === 'string' ? body.continuation_id.trim() : '';
  const actionResults: LocalActionResult[] = Array.isArray(body.action_results) ? body.action_results : [];
  if (!continuationId) {
    return c.json({ reply: '⚠️ 診斷錯誤：缺少 continuation_id' }, 200);
  }

  const stateSvc = new StateService(c.env.UPSTASH_REDIS_REST_URL, c.env.UPSTASH_REDIS_REST_TOKEN);
  const memorySvc = new MemoryService(c.env.MEM0_API_KEY);
  const effectiveEnv = await resolveEffectiveEnvForUser(c.env, stateSvc, userId);
  const geminiSvc = new GeminiService(effectiveEnv);

  const locked = await stateSvc.acquireLock(userId);
  if (!locked) {
    return c.json({ reply: '⚠️ 診斷錯誤：裝置鎖定中，請稍候再試' }, 200);
  }

  try {
    const state = await stateSvc.getPetState(userId);
    const outcome = await geminiSvc.resumeReply({
      userId,
      continuationId,
      actionResults,
      stateSvc,
      waitUntil: (p) => c.executionCtx.waitUntil(p),
    });

    if (outcome.kind === 'pending_local_actions') {
      return c.json({
        status: 'pending_local_actions',
        continuation_id: outcome.continuation_id,
        actions: outcome.actions,
        action: { emotion: 'thinking' },
      });
    }

    return finalizePetInteractReply({
      c,
      userId,
      devicePlatform: body.device?.platform || state.last_device || 'windows',
      rawContent: outcome.userMessage || '',
      userStickerId: outcome.userStickerId,
      state,
      outcome,
      stateSvc,
      memorySvc,
    });
  } finally {
    await stateSvc.releaseLock(userId);
  }
}

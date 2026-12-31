/**
 * Thin facade for Gemini chat, multi-turn tool-calling agent, model probing, and screen reactions.
 * Public API preserved: GeminiService, AgentTurnOutcome, sanitizeQuickAction.
 * Invariant: delegates thinking-level routing to vertex-client and thoughtSignature retention to agent-loop.
 */
import type {
  ChatTurn,
  DreamProfile,
  Env,
  LocalActionResult,
  PetSkill,
  PetState,
  PetStyleOverride,
  QuotedMessageRef,
  QuotedReactionRef,
  RouteDecision,
  ScreenContextPayload,
} from '../types';
import {
  buildResumeToolResponseParts,
  routeComplexity,
  runAgentLoop,
} from './gemini-agent/agent-loop';
import { buildChatSystemPrompt, buildChatUserContents } from './gemini-agent/chat-prompt';
import { executeScreenReaction, type ScreenReactionResult } from './gemini-agent/screen-reaction';
import {
  sanitizeQuickAction,
  type ScreenReactionParams,
} from './gemini-agent/screen-reaction-prompt';
import {
  type AgentTurnOutcome,
  GeminiVertexClient,
  type SavedContinuationPayload,
} from './gemini-agent/vertex-client';
import type { StateService } from './redis-state.service';

export { sanitizeQuickAction };
export type { AgentTurnOutcome };

export class GeminiService {
  private env: Env;
  private client: GeminiVertexClient;

  constructor(env: Env) {
    this.env = env;
    this.client = new GeminiVertexClient(env);
  }

  async probeModels(
    customModels?: string[]
  ): Promise<Array<{ model: string; ok: boolean; status: number; latency_ms: number; detail?: string }>> {
    return this.client.probeModels(customModels);
  }

  async generateReply(params: {
    userId: string;
    userMessage: string;
    devicePlatform: string;
    deviceContext?: string;
    state: PetState;
    memories: string[];
    history: ChatTurn[];
    stateSvc: StateService;
    dreamProfile?: DreamProfile;
    skills?: Record<string, PetSkill>;
    userStickerId?: string;
    quotedReaction?: QuotedReactionRef;
    quotedMessage?: QuotedMessageRef;
    dailyReactionSummary?: string;
    screenContext?: ScreenContextPayload;
    styleOverride?: PetStyleOverride;
    hasDesktopCapabilities?: boolean;
    hasGuiCapabilities?: boolean;
    waitUntil?: (p: Promise<unknown>) => void;
  }): Promise<AgentTurnOutcome> {
    if (!this.client.apiKey) {
      throw new Error('找不到環境變數 GOOGLE_CLOUD_API_KEY');
    }

    const hasDesktopCapabilities = Boolean(params.hasDesktopCapabilities);
    const hasGuiCapabilities = Boolean(hasDesktopCapabilities && params.hasGuiCapabilities);
    const baseRoute = await routeComplexity(
      this.client,
      params.userMessage,
      Boolean(params.userStickerId),
      hasDesktopCapabilities
    );
    const hasScreenContext = Boolean(params.screenContext?.summary || params.screenContext?.image_base64);
    const route: RouteDecision =
      hasScreenContext && baseRoute.tier === 'simple'
        ? { ...baseRoute, tier: 'medium', reason: `${baseRoute.reason} + screen_context` }
        : baseRoute;

    const skillList = params.skills ? Object.values(params.skills) : [];
    const systemPrompt = buildChatSystemPrompt({
      route,
      devicePlatform: params.devicePlatform,
      deviceContext: params.deviceContext,
      state: params.state,
      memories: params.memories,
      history: params.history,
      dreamProfile: params.dreamProfile,
      skills: skillList,
      dailyReactionSummary: params.dailyReactionSummary,
      styleOverride: params.styleOverride,
    });
    const contents = buildChatUserContents({
      history: params.history,
      userMessage: params.userMessage,
      userStickerId: params.userStickerId,
      quotedReaction: params.quotedReaction,
      quotedMessage: params.quotedMessage,
      screenContext: params.screenContext,
    });

    return runAgentLoop(this.client, this.env, {
      userId: params.userId,
      stateSvc: params.stateSvc,
      systemPrompt,
      contents,
      route,
      toolsUsed: [],
      startStep: 0,
      maxSteps: hasDesktopCapabilities ? 10 : 4,
      hasDesktopCapabilities,
      hasGuiCapabilities,
      hasSavedSkills: skillList.length > 0,
      userMessage: params.userMessage,
      userStickerId: params.userStickerId,
      waitUntil: params.waitUntil,
    });
  }

  async resumeReply(params: {
    userId: string;
    continuationId: string;
    actionResults: LocalActionResult[];
    stateSvc: StateService;
    waitUntil?: (p: Promise<unknown>) => void;
  }): Promise<AgentTurnOutcome> {
    if (!this.client.apiKey) {
      throw new Error('找不到環境變數 GOOGLE_CLOUD_API_KEY');
    }

    const saved = await params.stateSvc.consumeInteractContinuation<SavedContinuationPayload>(
      params.userId,
      params.continuationId
    );
    if (!saved) {
      throw new Error('本機操作續接憑證已過期或無效，請重新傳送訊息');
    }

    const toolResponseParts = buildResumeToolResponseParts(saved, params.actionResults);
    const nextContents = [...saved.contents, { role: 'user' as const, parts: toolResponseParts }];

    return runAgentLoop(this.client, this.env, {
      userId: params.userId,
      stateSvc: params.stateSvc,
      systemPrompt: saved.systemPrompt,
      contents: nextContents,
      route: saved.route,
      toolsUsed: saved.toolsUsed,
      startStep: saved.step + 1,
      maxSteps: saved.maxSteps,
      hasDesktopCapabilities: saved.hasDesktopCapabilities,
      hasGuiCapabilities: Boolean(saved.hasGuiCapabilities),
      hasSavedSkills: saved.hasSavedSkills,
      userMessage: saved.userMessage,
      userStickerId: saved.userStickerId,
      waitUntil: params.waitUntil,
    });
  }

  async generateScreenReaction(params: ScreenReactionParams): Promise<ScreenReactionResult> {
    return executeScreenReaction(this.client, params);
  }
}

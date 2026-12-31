/**
 * Multi-turn tool-calling agent loop, complexity router call, and local-action continuation helpers.
 * Invariant: model parts (including thoughtSignature) MUST be pushed verbatim into contents
 * on every function-calling turn so Gemini 3/4 tool continuations remain valid.
 */
import {
  DESKTOP_TOOL_NAMES,
  executeAgentTool,
  getToolDeclarationsForIntent,
} from '../../tools';
import type {
  ComplexityTier,
  Env,
  LocalActionResult,
  PendingLocalAction,
  RouteDecision,
} from '../../types';
import type { StateService } from '../redis-state.service';
import {
  buildRouterPrompt,
  parseStructuredReply,
  routeComplexityByHeuristic,
} from './chat-prompt';
import type {
  AgentTurnOutcome,
  GeminiContent,
  GeminiPart,
  GeminiVertexClient,
  SavedContinuationPayload,
} from './vertex-client';

export interface AgentLoopParams {
  userId: string;
  stateSvc: StateService;
  systemPrompt: string;
  contents: GeminiContent[];
  route: RouteDecision;
  toolsUsed: string[];
  startStep: number;
  maxSteps: number;
  hasDesktopCapabilities: boolean;
  hasGuiCapabilities: boolean;
  hasSavedSkills: boolean;
  userMessage: string;
  userStickerId?: string;
  waitUntil?: (p: Promise<unknown>) => void;
}

export async function routeComplexity(
  client: GeminiVertexClient,
  userMessage: string,
  hasSticker = false,
  hasDesktopCapabilities = false
): Promise<RouteDecision> {
  const heuristic = routeComplexityByHeuristic(userMessage, hasSticker, hasDesktopCapabilities);
  if (heuristic) return heuristic;

  const trimmed = userMessage.trim();
  try {
    const { parts } = await client.callVertex(client.models.simple, (model) => ({
      contents: [{ role: 'user', parts: [{ text: buildRouterPrompt(trimmed) }] }],
      generationConfig: client.buildGenerationConfig(model, {
        tier: 'simple',
        forceJson: true,
        isRouter: true,
      }),
    }));

    const raw = parts
      .filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join('');
    const parsed = JSON.parse(raw) as Partial<RouteDecision>;
    const tier: ComplexityTier =
      parsed.tier === 'complex' || parsed.tier === 'medium' || parsed.tier === 'simple'
        ? parsed.tier
        : 'medium';

    return {
      tier,
      needsTools: Boolean(parsed.needsTools) || tier !== 'simple',
      reason: parsed.reason || '模型分類',
    };
  } catch {
    return { tier: 'medium', needsTools: true, reason: '路由預設降級' };
  }
}

export function buildResumeToolResponseParts(
  saved: SavedContinuationPayload,
  actionResults: LocalActionResult[]
): GeminiPart[] {
  const resultByCallId = new Map<string, Record<string, unknown>>();
  for (const item of actionResults) {
    if (item && typeof item.call_id === 'string') {
      resultByCallId.set(item.call_id, item.result || {});
    }
  }

  return saved.callOrder.map((entry) => {
    const rawResponse =
      saved.serverResponses[entry.callId] ??
      resultByCallId.get(entry.callId) ??
      { ok: false, error: '桌面端未回傳此動作結果' };

    let cleanResponse = rawResponse;
    let responseParts:
      | Array<{ inlineData: { mimeType: string; displayName?: string; data: string } }>
      | undefined;

    if (
      rawResponse &&
      typeof rawResponse.image_base64 === 'string' &&
      rawResponse.image_base64.length > 0 &&
      rawResponse.image_base64.length <= 2_000_000 &&
      (rawResponse.image_mime === 'image/jpeg' || rawResponse.image_mime === 'image/png')
    ) {
      const displayName = rawResponse.image_mime === 'image/png' ? 'screen.png' : 'screen.jpg';
      responseParts = [
        {
          inlineData: {
            mimeType: rawResponse.image_mime,
            displayName,
            data: rawResponse.image_base64,
          },
        },
      ];
      const { image_base64: _dropped, ...rest } = rawResponse;
      cleanResponse = {
        ...rest,
        image_ref: { $ref: displayName },
        note: '已附上最新螢幕截圖（請以 0-1000 正規化座標定位目標）',
      };
    }

    return {
      functionResponse: {
        name: entry.name,
        response: cleanResponse,
        ...(responseParts ? { parts: responseParts } : {}),
      },
    };
  });
}

export async function runAgentLoop(
  client: GeminiVertexClient,
  env: Env,
  loopParams: AgentLoopParams
): Promise<AgentTurnOutcome> {
  const toolDeclarations = getToolDeclarationsForIntent(
    loopParams.userMessage,
    loopParams.route.tier,
    loopParams.hasSavedSkills,
    loopParams.hasDesktopCapabilities,
    loopParams.hasGuiCapabilities
  );
  const candidateModels =
    loopParams.route.tier === 'simple' ? client.models.medium : client.models[loopParams.route.tier];
  let lastModelUsed = candidateModels[0];

  for (let step = loopParams.startStep; step < loopParams.maxSteps; step++) {
    const attachTools = loopParams.route.needsTools && step < loopParams.maxSteps - 1;
    const forceJson = !loopParams.route.needsTools;

    const { modelUsed, parts } = await client.callVertex(candidateModels, (model) => {
      const payload: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: loopParams.systemPrompt }] },
        contents: loopParams.contents,
        generationConfig: client.buildGenerationConfig(model, {
          tier: loopParams.route.tier,
          forceJson,
        }),
      };
      if (attachTools) {
        payload.tools = [{ functionDeclarations: toolDeclarations }];
      }
      return payload;
    });

    lastModelUsed = modelUsed;

    const functionCalls = parts.filter((p) => p.functionCall);
    if (functionCalls.length === 0) {
      const finalText = parts
        .filter((p) => !p.thought && p.text)
        .map((p) => p.text)
        .join('');
      const parsed = parseStructuredReply(finalText);
      return {
        kind: 'completed',
        userMessage: loopParams.userMessage,
        userStickerId: loopParams.userStickerId,
        ...parsed,
        meta: {
          complexity: loopParams.route.tier,
          model_used: lastModelUsed,
          tools_used: loopParams.toolsUsed,
        },
      };
    }

    // 完整保留模型回傳的 parts（包含 Gemini 3/4 工具呼叫必備的 thoughtSignature）
    loopParams.contents.push({ role: 'model', parts });

    const callOrder: Array<{ index: number; callId: string; name: string }> = [];
    const pendingActions: PendingLocalAction[] = [];
    const serverCalls: Array<{ callId: string; name: string; args: Record<string, unknown> }> = [];

    functionCalls.forEach((fc, idx) => {
      const call = fc.functionCall!;
      const callId = `call_${step}_${idx}`;
      loopParams.toolsUsed.push(call.name);
      callOrder.push({ index: idx, callId, name: call.name });
      if (loopParams.hasDesktopCapabilities && DESKTOP_TOOL_NAMES.has(call.name)) {
        pendingActions.push({ call_id: callId, tool: call.name, args: call.args || {} });
      } else {
        serverCalls.push({ callId, name: call.name, args: call.args || {} });
      }
    });

    const serverResponses: Record<string, Record<string, unknown>> = {};
    await Promise.all(
      serverCalls.map(async (sc) => {
        const result = await executeAgentTool(sc.name, sc.args, {
          userId: loopParams.userId,
          stateSvc: loopParams.stateSvc,
          env,
          waitUntil: loopParams.waitUntil,
        });
        serverResponses[sc.callId] = result;
      })
    );

    if (pendingActions.length > 0) {
      const continuationId = crypto.randomUUID();
      const strippedContents: GeminiContent[] = loopParams.contents.map((c) => ({
        role: c.role,
        parts: c.parts
          .filter((p) => !p.inlineData)
          .map((p) =>
            p.functionResponse?.parts
              ? {
                  functionResponse: {
                    name: p.functionResponse.name,
                    response: p.functionResponse.response,
                  },
                }
              : p
          ),
      }));
      const savedPayload: SavedContinuationPayload = {
        systemPrompt: loopParams.systemPrompt,
        contents: strippedContents,
        route: loopParams.route,
        toolsUsed: loopParams.toolsUsed,
        step,
        maxSteps: loopParams.maxSteps,
        hasDesktopCapabilities: loopParams.hasDesktopCapabilities,
        hasGuiCapabilities: loopParams.hasGuiCapabilities,
        hasSavedSkills: loopParams.hasSavedSkills,
        userMessage: loopParams.userMessage,
        userStickerId: loopParams.userStickerId,
        totalCalls: callOrder.length,
        callOrder,
        serverResponses,
      };
      await loopParams.stateSvc.saveInteractContinuation(
        loopParams.userId,
        continuationId,
        savedPayload
      );
      return {
        kind: 'pending_local_actions',
        continuation_id: continuationId,
        actions: pendingActions,
      };
    }

    const toolResponseParts: GeminiPart[] = callOrder.map((entry) => ({
      functionResponse: {
        name: entry.name,
        response: serverResponses[entry.callId] ?? { ok: false, error: '工具執行異常' },
      },
    }));

    loopParams.contents.push({ role: 'user', parts: toolResponseParts });
  }

  throw new Error('Agent 思考步驟超過上限，請簡化問題後再試');
}

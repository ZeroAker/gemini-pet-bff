/**
 * Vertex AI Gemini REST client for chat/agent/screen-reaction turns.
 * Exports model tier routing, endpoint building, thinkingConfig assembly, and model probing.
 * Invariant: all thinkingConfig levels MUST route through resolveThinkingLevel().
 */
import type { ComplexityTier, Env, PendingLocalAction, PetStructuredReply, RouteDecision } from '../../types';
import { isThinkingModel, resolveThinkingLevel } from '../model-config.service';

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
    parts?: Array<{ inlineData: { mimeType: string; displayName?: string; data: string } }>;
  };
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

export type AgentTurnOutcome =
  | ({
      kind: 'completed';
      userMessage?: string;
      userStickerId?: string;
    } & PetStructuredReply)
  | {
      kind: 'pending_local_actions';
      continuation_id: string;
      actions: PendingLocalAction[];
    };

export interface SavedContinuationPayload {
  systemPrompt: string;
  contents: GeminiContent[];
  route: RouteDecision;
  toolsUsed: string[];
  step: number;
  maxSteps: number;
  hasDesktopCapabilities: boolean;
  hasGuiCapabilities: boolean;
  hasSavedSkills: boolean;
  userMessage: string;
  userStickerId?: string;
  totalCalls: number;
  callOrder: Array<{ index: number; callId: string; name: string }>;
  serverResponses: Record<string, Record<string, unknown>>;
}

export interface GenerationConfigOptions {
  tier: ComplexityTier;
  forceJson: boolean;
  isRouter?: boolean;
  preferMinimal?: boolean;
}

export class GeminiVertexClient {
  readonly apiKey: string;
  readonly projectId: string;
  readonly location: string;
  readonly models: Record<ComplexityTier, string[]>;
  private readonly dreamerModel: string;

  constructor(env: Env) {
    this.apiKey = (env.GOOGLE_CLOUD_API_KEY || '').trim();
    this.projectId = (env.GCP_PROJECT_ID || '').trim();
    this.location = (env.GCP_LOCATION || 'global').trim();
    this.dreamerModel = (env.MODEL_DREAMER || 'gemini-helium').trim();

    const fast = (env.MODEL_FAST || 'gemini-3.5-flash-lite').trim();
    const balanced = (env.MODEL_BALANCED || 'gemini-helium').trim();
    const deep = (env.MODEL_DEEP || 'gemini-4-neon').trim();

    // 採用 Gemini 3.5 Flash-Lite / Helium / 4 Neon 現役分層主路徑與自動備援鏈
    this.models = {
      simple: Array.from(new Set([fast, balanced, 'gemini-helium', 'gemini-4-hydrogen'])),
      medium: Array.from(new Set([balanced, 'gemini-helium', 'gemini-4-hydrogen', fast])),
      complex: Array.from(new Set([deep, 'gemini-4-neon', balanced, 'gemini-helium', 'gemini-4-hydrogen', fast])),
    };
  }

  buildEndpoint(model: string): string {
    const keyParam = `key=${encodeURIComponent(this.apiKey)}`;
    if (!this.projectId) {
      return `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?${keyParam}`;
    }
    const host =
      this.location === 'global'
        ? 'https://aiplatform.googleapis.com'
        : `https://${this.location}-aiplatform.googleapis.com`;
    return `${host}/v1/projects/${this.projectId}/locations/${this.location}/publishers/google/models/${model}:generateContent?${keyParam}`;
  }

  // 依模型世代自動產生合規的 generationConfig（相容 Gemini Helium、Gemini 4 與 3.5）
  buildGenerationConfig(model: string, options: GenerationConfigOptions): Record<string, unknown> {
    if (isThinkingModel(model)) {
      const preferred =
        options.isRouter || options.preferMinimal
          ? 'MINIMAL'
          : options.tier === 'simple'
            ? 'LOW'
            : options.tier === 'medium'
              ? 'MEDIUM'
              : 'HIGH';
      const thinkingLevel = resolveThinkingLevel(model, preferred);

      return {
        thinkingConfig: { thinkingLevel },
        ...(options.preferMinimal && options.forceJson ? { maxOutputTokens: 420 } : {}),
        ...(options.forceJson ? { responseMimeType: 'application/json' } : {}),
      };
    }

    // Gemini 3.5 等輕量系列
    return {
      temperature: options.isRouter ? 0 : options.tier === 'complex' ? 0.4 : options.preferMinimal ? 0.72 : 0.75,
      ...(options.isRouter ? { maxOutputTokens: 120 } : options.preferMinimal && options.forceJson ? { maxOutputTokens: 360 } : {}),
      ...(options.forceJson ? { responseMimeType: 'application/json' } : {}),
    };
  }

  async callVertex(
    candidateModels: string[],
    buildPayload: (model: string) => Record<string, unknown>,
    options?: { timeoutMs?: number }
  ): Promise<{ modelUsed: string; parts: GeminiPart[] }> {
    const errors: string[] = [];

    for (const model of candidateModels) {
      const fetchInit: RequestInit = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload(model)),
        ...(options?.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
      };
      const res = await fetch(this.buildEndpoint(model), fetchInit);

      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
        };
        return {
          modelUsed: model,
          parts: data.candidates?.[0]?.content?.parts ?? [],
        };
      }

      const errText = await res.text();
      errors.push(`[${model} -> ${res.status}] ${errText.slice(0, 160)}`);
      if (res.status !== 403 && res.status !== 404 && res.status !== 429) {
        break;
      }
    }

    throw new Error(`Vertex AI 呼叫失敗：${errors.join(' | ')}`);
  }

  async probeModels(
    customModels?: string[]
  ): Promise<Array<{ model: string; ok: boolean; status: number; latency_ms: number; detail?: string }>> {
    if (!this.apiKey) throw new Error('找不到環境變數 GOOGLE_CLOUD_API_KEY');
    const allModels =
      Array.isArray(customModels) && customModels.length > 0
        ? Array.from(new Set(customModels.map((m) => m.trim()).filter(Boolean))).slice(0, 8)
        : Array.from(
            new Set([
              ...this.models.simple,
              ...this.models.medium,
              ...this.models.complex,
              this.dreamerModel,
            ])
          );

    return Promise.all(
      allModels.map(async (model) => {
        const startedAt = Date.now();
        try {
          const res = await fetch(this.buildEndpoint(model), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
              generationConfig: this.buildGenerationConfig(model, {
                tier: 'simple',
                forceJson: false,
                isRouter: true,
              }),
            }),
          });
          const latencyMs = Math.max(0, Date.now() - startedAt);
          if (res.ok) return { model, ok: true, status: res.status, latency_ms: latencyMs };
          return {
            model,
            ok: false,
            status: res.status,
            latency_ms: latencyMs,
            detail: (await res.text()).slice(0, 180),
          };
        } catch (err) {
          return {
            model,
            ok: false,
            status: 0,
            latency_ms: Math.max(0, Date.now() - startedAt),
            detail: err instanceof Error ? err.message : String(err),
          };
        }
      })
    );
  }
}

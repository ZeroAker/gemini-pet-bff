/**
 * Vertex AI REST client shared by GameVisionService submodules.
 * Handles model fallback chain, endpoint construction, and thinkingConfig assembly.
 */
import type { Env } from '../../types';
import { isThinkingModel } from '../model-config.service';
import type { TeacherThinkingLevel, VisionGeminiPart } from './types';

export class GameVisionClient {
  readonly apiKey: string;
  private readonly projectId: string;
  private readonly location: string;
  private readonly mediumModels: string[];

  constructor(env: Env) {
    this.apiKey = (env.GOOGLE_CLOUD_API_KEY || '').trim();
    this.projectId = (env.GCP_PROJECT_ID || '').trim();
    this.location = (env.GCP_LOCATION || 'global').trim();

    const fast = (env.MODEL_FAST || 'gemini-3.5-flash-lite').trim();
    const balanced = (env.MODEL_BALANCED || 'gemini-helium').trim();
    this.mediumModels = Array.from(new Set([balanced, 'gemini-helium', 'gemini-4-hydrogen', fast]));
  }

  private buildEndpoint(model: string): string {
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

  buildGenerationConfig(
    model: string,
    forceJson: boolean,
    thinkingLevel: TeacherThinkingLevel = 'MEDIUM'
  ): Record<string, unknown> {
    if (isThinkingModel(model)) {
      return {
        thinkingConfig: { thinkingLevel },
        ...(forceJson ? { responseMimeType: 'application/json' } : {}),
      };
    }
    return {
      temperature: 0.3,
      ...(forceJson ? { responseMimeType: 'application/json' } : {}),
    };
  }

  async callVertex(
    buildPayload: (model: string) => Record<string, unknown>
  ): Promise<{ modelUsed: string; parts: VisionGeminiPart[] }> {
    const errors: string[] = [];

    for (const model of this.mediumModels) {
      const res = await fetch(this.buildEndpoint(model), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload(model)),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: VisionGeminiPart[] } }>;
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

    throw new Error(`Vertex AI 視覺呼叫失敗：${errors.join(' | ')}`);
  }
}

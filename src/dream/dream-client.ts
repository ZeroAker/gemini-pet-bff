/**
 * Vertex AI client helper for nightly DreamService reflection calls.
 * Handles model fallback chain, thinkingConfig selection, and JSON response unwrapping.
 */
import { isThinkingModel } from '../services/model-config.service';
import { buildDreamSystemPrompt, type DreamModelOutput } from './dream-helpers';

export function resolveDreamCandidateModels(primaryModel: string): string[] {
  return Array.from(
    new Set(
      [
        primaryModel,
        'gemini-helium',
        'gemini-4-hydrogen',
        'gemini-4-neon',
        'gemini-3.5-flash-lite',
      ].filter(Boolean)
    )
  );
}

export function buildDreamVertexEndpoint(
  projectId: string,
  location: string,
  model: string,
  apiKey: string
): string {
  const keyParam = `key=${encodeURIComponent(apiKey)}`;
  if (!projectId) {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?${keyParam}`;
  }
  const host =
    location === 'global'
      ? 'https://aiplatform.googleapis.com'
      : `https://${location}-aiplatform.googleapis.com`;
  return `${host}/v1/projects/${projectId}/locations/${location}/publishers/google/models/${model}:generateContent?${keyParam}`;
}

export async function callDreamVertex(params: {
  apiKey: string;
  projectId: string;
  location: string;
  candidateModels: string[];
  contextPayload: Record<string, unknown>;
}): Promise<{ result: DreamModelOutput; modelUsed: string }> {
  const systemPrompt = buildDreamSystemPrompt();
  const userPrompt = JSON.stringify(params.contextPayload);
  const errors: string[] = [];

  for (const model of params.candidateModels) {
    const generationConfig = isThinkingModel(model)
      ? {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: 'MEDIUM' },
        }
      : {
          responseMimeType: 'application/json',
          temperature: 0.4,
        };

    try {
      const res = await fetch(
        buildDreamVertexEndpoint(params.projectId, params.location, model, params.apiKey),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig,
          }),
        }
      );

      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ thought?: boolean; text?: string }> } }>;
        };
        const rawText = (data.candidates?.[0]?.content?.parts ?? [])
          .filter((p) => !p.thought && p.text)
          .map((p) => p.text ?? '')
          .join('')
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();

        if (!rawText) throw new Error('模型回傳空白');
        return { result: JSON.parse(rawText) as DreamModelOutput, modelUsed: model };
      }

      const errText = await res.text();
      errors.push(`[${model} -> ${res.status}] ${errText.slice(0, 140)}`);
      if (res.status !== 403 && res.status !== 404 && res.status !== 429) {
        break;
      }
    } catch (err) {
      errors.push(`[${model}] ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(`所有發夢模型皆失敗：${errors.join(' | ')}`);
}

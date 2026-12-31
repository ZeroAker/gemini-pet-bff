/**
 * Screen-reaction execution and JSON response validation via Vertex AI.
 * Invariant: returns a silent no-reaction payload on parse failure or timeout.
 */
import { getBotStickerById } from '../../plugins/stickers';
import type { PetEmotion, ScreenAssistType, ScreenReactionQuickAction } from '../../types';
import {
  buildScreenReactionPrompts,
  sanitizeQuickAction,
  type ScreenReactionParams,
  VALID_ASSIST_TYPES,
} from './screen-reaction-prompt';
import type { GeminiVertexClient } from './vertex-client';

export interface ScreenReactionResult {
  should_react: boolean;
  reply: string;
  emotion: PetEmotion;
  sticker: string | null;
  assist_type: ScreenAssistType;
  quick_action: ScreenReactionQuickAction | null;
  model_used?: string;
  latency_ms?: number;
}

function emptyReaction(extras?: { model_used?: string; latency_ms?: number }): ScreenReactionResult {
  return {
    should_react: false,
    reply: '',
    emotion: 'idle',
    sticker: null,
    assist_type: 'none',
    quick_action: null,
    ...extras,
  };
}

export async function executeScreenReaction(
  client: GeminiVertexClient,
  params: ScreenReactionParams
): Promise<ScreenReactionResult> {
  if (!client.apiKey) {
    throw new Error('找不到環境變數 GOOGLE_CLOUD_API_KEY');
  }

  const { systemPrompt, userText } = buildScreenReactionPrompts(params);
  const t0 = Date.now();
  try {
    const targetModels = params.reactionModel === 'fast' ? client.models.simple : client.models.medium;
    const { modelUsed, parts } = await client.callVertex(
      targetModels,
      (model) => ({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userText }] }],
        generationConfig: client.buildGenerationConfig(model, {
          tier: 'simple',
          forceJson: true,
          preferMinimal: true,
        }),
      }),
      { timeoutMs: 4800 }
    );
    const latencyMs = Math.max(0, Date.now() - t0);

    const raw = parts
      .filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join('')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return emptyReaction({ model_used: modelUsed, latency_ms: latencyMs });
    }

    const parsed = JSON.parse(jsonMatch[0]) as {
      should_react?: boolean;
      reply?: string;
      emotion?: string;
      sticker?: string | null;
      assist_type?: string;
      quick_action?: unknown;
    };
    const reply = typeof parsed.reply === 'string' ? parsed.reply.trim().slice(0, 140) : '';
    const shouldReact = Boolean(parsed.should_react) && reply.length > 0;
    const validEmotions: PetEmotion[] = ['idle', 'happy', 'thinking', 'sleepy', 'caring'];
    const emotion: PetEmotion = validEmotions.includes(parsed.emotion as PetEmotion)
      ? (parsed.emotion as PetEmotion)
      : 'caring';
    const sticker = getBotStickerById(parsed.sticker)?.id ?? null;
    const rawAssist = typeof parsed.assist_type === 'string' ? parsed.assist_type.trim().toLowerCase() : 'none';
    let assistType: ScreenAssistType = VALID_ASSIST_TYPES.has(rawAssist as ScreenAssistType)
      ? (rawAssist as ScreenAssistType)
      : 'none';
    const quickAction = shouldReact ? sanitizeQuickAction(parsed.quick_action) : null;
    if (!quickAction && assistType !== 'none') {
      assistType = 'none';
    }

    return {
      should_react: shouldReact,
      reply,
      emotion,
      sticker,
      assist_type: shouldReact ? assistType : 'none',
      quick_action: quickAction,
      model_used: modelUsed,
      latency_ms: latencyMs,
    };
  } catch {
    return emptyReaction({ latency_ms: Math.max(0, Date.now() - t0) });
  }
}

import type { EffectiveModelConfig, Env, ModelConfigOverrides, ModelSlotKey } from '../types';
import type { StateService } from './redis-state.service';

export const DEFAULT_FALLBACK_MODELS: EffectiveModelConfig = {
  fast: 'gemini-3.5-flash-lite',
  balanced: 'gemini-helium',
  deep: 'gemini-4-neon',
  upgrader: 'gemini-4-neon',
  dreamer: 'gemini-helium',
};

export interface ModelPresetOption {
  id: string;
  label: string;
  tier: 'fast' | 'balanced' | 'deep';
  priceHint: string;
}

export const RECOMMENDED_MODEL_PRESETS: ModelPresetOption[] = [
  {
    id: 'gemini-helium',
    label: 'Gemini Helium（推薦主力 · 高速省 Token）',
    tier: 'balanced',
    priceHint: '$1.50 / $7.50',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon（深度編碼與複雜推演）',
    tier: 'deep',
    priceHint: '$3.00 / $15.00',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon（旗艦長程推理）',
    tier: 'deep',
    priceHint: '$4.00 / $20.00',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen（上一代均衡主力）',
    tier: 'balanced',
    priceHint: '$1.50 / $7.50',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite（極速低成本）',
    tier: 'fast',
    priceHint: '$0.30 / $2.50',
  },
];

const MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{1,79}$/i;

export function sanitizeModelId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!MODEL_ID_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizeModelConfigOverrides(raw: unknown): ModelConfigOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: ModelConfigOverrides = {};
  const keys: ModelSlotKey[] = ['fast', 'balanced', 'deep', 'upgrader', 'dreamer'];
  for (const key of keys) {
    const clean = sanitizeModelId(src[key]);
    if (clean) {
      out[key] = clean;
    }
  }
  if (typeof src.updated_at === 'string' && src.updated_at.trim()) {
    out.updated_at = src.updated_at.trim();
  }
  return out;
}

/**
 * 判斷模型是否支援 Vertex AI Gemini 4 / Helium 世代的 thinkingConfig.thinkingLevel。
 * 注意：Gemini Helium 官方 Model ID 為 `gemini-helium`（不帶 `-4-` 前綴）。
 */
export function isThinkingModel(model: string): boolean {
  const m = String(model || '').trim().toLowerCase();
  return m.startsWith('gemini-4') || m.startsWith('gemini-5') || m === 'gemini-helium' || m.startsWith('gemini-helium-');
}

/**
 * 判斷模型是否支援 `MINIMAL` 思考層級（Gemini Helium 支援 MINIMAL；其餘 Gemini 4 最低為 LOW）。
 */
export function supportsMinimalThinking(model: string): boolean {
  const m = String(model || '').trim().toLowerCase();
  return m === 'gemini-helium' || m.startsWith('gemini-helium-');
}

export function resolveThinkingLevel(
  model: string,
  preferred: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH'
): 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' {
  if (preferred === 'MINIMAL' && !supportsMinimalThinking(model)) {
    return 'LOW';
  }
  return preferred;
}

export function getDefaultModelConfig(env: Env): EffectiveModelConfig {
  return {
    fast: (env.MODEL_FAST || DEFAULT_FALLBACK_MODELS.fast).trim(),
    balanced: (env.MODEL_BALANCED || DEFAULT_FALLBACK_MODELS.balanced).trim(),
    deep: (env.MODEL_DEEP || DEFAULT_FALLBACK_MODELS.deep).trim(),
    upgrader: (env.MODEL_UPGRADER || DEFAULT_FALLBACK_MODELS.upgrader).trim(),
    dreamer: (env.MODEL_DREAMER || DEFAULT_FALLBACK_MODELS.dreamer).trim(),
  };
}

export function mergeEffectiveModelConfig(
  env: Env,
  overrides: ModelConfigOverrides | null | undefined
): EffectiveModelConfig {
  const defaults = getDefaultModelConfig(env);
  if (!overrides) return defaults;
  return {
    fast: sanitizeModelId(overrides.fast) || defaults.fast,
    balanced: sanitizeModelId(overrides.balanced) || defaults.balanced,
    deep: sanitizeModelId(overrides.deep) || defaults.deep,
    upgrader: sanitizeModelId(overrides.upgrader) || defaults.upgrader,
    dreamer: sanitizeModelId(overrides.dreamer) || defaults.dreamer,
  };
}

export function applyModelOverridesToEnv(
  env: Env,
  overrides: ModelConfigOverrides | null | undefined
): Env {
  const effective = mergeEffectiveModelConfig(env, overrides);
  return {
    ...env,
    MODEL_FAST: effective.fast,
    MODEL_BALANCED: effective.balanced,
    MODEL_DEEP: effective.deep,
    MODEL_UPGRADER: effective.upgrader,
    MODEL_DREAMER: effective.dreamer,
  };
}

export async function resolveEffectiveEnvForUser(
  env: Env,
  stateSvc: StateService,
  userId: string
): Promise<Env> {
  try {
    const overrides = await stateSvc.getModelConfig(userId);
    if (!overrides) return env;
    return applyModelOverridesToEnv(env, overrides);
  } catch {
    return env;
  }
}

/**
 * Optional Vertex AI Gemini generator for AI-authored proactive care messages.
 * Falls back cleanly to the rule's static message if credentials or fetch fail.
 */
import { asTrimmedString, type ProactiveRule } from './proactive-schedule';

interface GeminiCandidatePart {
  text?: string;
}

interface GeminiCandidate {
  content?: {
    parts?: GeminiCandidatePart[];
  };
}

interface GeminiGenerateContentResponse {
  candidates?: GeminiCandidate[];
}

function extractEnvString(ctx: { userId: string }, keys: string[]): string {
  const raw = ctx as unknown as Record<string, unknown>;
  for (const key of keys) {
    const direct = asTrimmedString(raw[key]);
    if (direct) return direct;
  }
  if (raw.env && typeof raw.env === 'object') {
    const envRec = raw.env as Record<string, unknown>;
    for (const key of keys) {
      const envVal = asTrimmedString(envRec[key]);
      if (envVal) return envVal;
    }
  }
  const g = globalThis as unknown as Record<string, unknown>;
  for (const key of keys) {
    const gVal = asTrimmedString(g[key]);
    if (gVal) return gVal;
  }
  return '';
}

function extractGeminiApiKey(ctx: { userId: string }, args: Record<string, unknown>): string {
  const fromArgs = asTrimmedString(args.gemini_api_key ?? args.api_key);
  if (fromArgs) return fromArgs;
  return extractEnvString(ctx, [
    'geminiApiKey',
    'apiKey',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GOOGLE_CLOUD_API_KEY',
    'GEMINI_KEY',
    'API_KEY',
  ]);
}

export async function generateAiCareSentence(
  rule: ProactiveRule,
  localTimeInfo: { dateStr: string; timeStr: string },
  ctx: { userId: string },
  args: Record<string, unknown>
): Promise<{ message: string; aiGeneratedSuccess: boolean }> {
  const fallbackMessage = rule.message || rule.title || '主人～記得抖一抖飲啖水啦！🐾';
  const apiKey = extractGeminiApiKey(ctx, args);
  if (!apiKey) {
    return { message: fallbackMessage, aiGeneratedSuccess: false };
  }

  const scheduleLabel =
    rule.scheduleType === 'daily'
      ? `每日定時 (${rule.time})`
      : rule.scheduleType === 'once'
        ? `單次鬧鐘／提醒 (${rule.date ? `${rule.date} ` : ''}${rule.time})`
        : rule.scheduleType === 'interval'
          ? `每 ${rule.intervalMinutes} 分鐘週期提醒`
          : `閒置滿 ${rule.intervalMinutes} 分鐘關懷`;

  const prompt = [
    '你係一隻溫暖、貼心、有活力嘅 AI 桌寵，而家要主動關心主人。',
    `目前時間：${localTimeInfo.dateStr} ${localTimeInfo.timeStr}`,
    `關懷類型：${scheduleLabel}`,
    `主題標題：${rule.title}`,
    `參考提示或備用句子：${fallbackMessage}`,
    '語言鐵律：全程必須使用「香港繁體中文」＋自然地道香港廣東話口語（嚴禁簡體字、嚴禁國語詞彙如「的/在/嗎/吧/哦/喔」、嚴禁生硬疊字語尾如「架啦/啦嗎/喎咩」；每句最多只用 1 個自然語氣助詞如「喎/啦/呀/㗎」，「㗎」切勿寫錯成「架」）。',
    '請根據上述主題與參考提示，即時創作一句自然可愛、唔重複嘅廣東話主動關懷句子（約 20～55 字，可配 1～2 個貼切 Emoji）。',
    '直接輸出嗰句俾主人嘅話，唔好加引號或任何額外說明。',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const projectId = extractEnvString(ctx, ['GCP_PROJECT_ID']);
    const location = extractEnvString(ctx, ['GCP_LOCATION']) || 'global';
    const model = extractEnvString(ctx, ['MODEL_FAST']) || 'gemini-3.5-flash-lite';
    const keyParam = `key=${encodeURIComponent(apiKey)}`;
    const host =
      location === 'global'
        ? 'https://aiplatform.googleapis.com'
        : `https://${location}-aiplatform.googleapis.com`;
    const endpoint = projectId
      ? `${host}/v1/projects/${projectId}/locations/${location}/publishers/google/models/${model}:generateContent?${keyParam}`
      : `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?${keyParam}`;

    const isThinking =
      model.startsWith('gemini-4') || model.startsWith('gemini-5') || model === 'gemini-helium';
    const generationConfig: Record<string, unknown> = isThinking
      ? {
          thinkingConfig: { thinkingLevel: model === 'gemini-helium' ? 'MINIMAL' : 'LOW' },
        }
      : {
          temperature: 0.9,
          maxOutputTokens: 150,
        };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { message: fallbackMessage, aiGeneratedSuccess: false };
    }

    const data = (await res.json()) as GeminiGenerateContentResponse;
    const firstCandidate = Array.isArray(data.candidates) ? data.candidates[0] : undefined;
    const parts = firstCandidate?.content?.parts;
    const firstPart = Array.isArray(parts) ? parts[0] : undefined;
    const generatedText = asTrimmedString(firstPart?.text);

    if (generatedText.length > 0) {
      return { message: generatedText, aiGeneratedSuccess: true };
    }
    return { message: fallbackMessage, aiGeneratedSuccess: false };
  } catch {
    return { message: fallbackMessage, aiGeneratedSuccess: false };
  } finally {
    clearTimeout(timer);
  }
}

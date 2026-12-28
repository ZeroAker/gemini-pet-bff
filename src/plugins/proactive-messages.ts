import type { PluginContext, PluginTool } from '../types';

export type ScheduleType = 'daily' | 'once' | 'interval' | 'idle';

export interface ProactiveRule {
  id: string;
  title: string;
  message: string;
  scheduleType: ScheduleType;
  time: string;
  date?: string;
  intervalMinutes: number;
  enabled: boolean;
  aiGenerated: boolean;
  createdAt: string;
  lastTriggeredAt: string | null;
  completedAt?: string | null;
}

export interface ProactiveUserStore {
  userId: string;
  globalEnabled: boolean;
  timezone: string;
  lastInteractionAt: string;
  updatedAt: string;
  rules: ProactiveRule[];
}

interface KvNamespaceLike {
  get: (key: string) => Promise<string | null>;
  put: (key: string, value: string) => Promise<unknown>;
}

interface CacheLike {
  match: (request: Request | string) => Promise<Response | undefined>;
  put: (request: Request | string, response: Response) => Promise<void>;
}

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

interface DueNotificationItem extends ProactiveRule {
  originalMessage?: string;
  aiGeneratedSuccess?: boolean;
}

const MEMORY_STORE = new Map<string, ProactiveUserStore>();
const DEFAULT_TIMEZONE = 'Asia/Taipei';
const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const DATE_PATTERN = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/;
const LOCAL_DATETIME_PATTERN = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s]+([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on') return true;
    if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') return false;
  }
  return fallback;
}

function asPositiveInt(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(1, Math.min(10080, Math.round(value)));
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      return Math.max(1, Math.min(10080, Math.round(parsed)));
    }
  }
  return fallback;
}

function normalizeTime(raw: string, fallback = '09:00'): string {
  const match = TIME_PATTERN.exec(raw.trim());
  if (!match) return fallback;
  const hh = (match[1] ?? '09').padStart(2, '0');
  const mm = (match[2] ?? '00').padStart(2, '0');
  return `${hh}:${mm}`;
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const match = DATE_PATTERN.exec(dateStr.trim());
  if (!match) return dateStr;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return dt.toISOString().slice(0, 10);
}

function normalizeDate(raw: string, fallbackDateStr = ''): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallbackDateStr;
  const lower = trimmed.toLowerCase();
  if (fallbackDateStr) {
    if (lower === 'today' || trimmed === '今天' || trimmed === '今日') {
      return fallbackDateStr;
    }
    if (lower === 'tomorrow' || trimmed === '明天' || trimmed === '明日' || trimmed === '聽日') {
      return addDaysToDateStr(fallbackDateStr, 1);
    }
    if (trimmed === '後天' || trimmed === '後日') {
      return addDaysToDateStr(fallbackDateStr, 2);
    }
  }
  const match = DATE_PATTERN.exec(trimmed);
  if (!match) return fallbackDateStr;
  const yyyy = match[1] ?? '1970';
  const mmNum = Number(match[2]);
  const ddNum = Number(match[3]);
  if (mmNum < 1 || mmNum > 12 || ddNum < 1 || ddNum > 31) return fallbackDateStr;
  const mm = String(mmNum).padStart(2, '0');
  const dd = String(ddNum).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function normalizeScheduleType(
  raw: string,
  hasExplicitTime: boolean,
  hasExplicitInterval: boolean,
  hasExplicitDateOrDelay = false
): ScheduleType {
  const lower = raw.trim().toLowerCase();
  if (lower === 'daily' || lower === 'interval' || lower === 'idle') {
    return lower;
  }
  if (
    lower === 'once' ||
    lower === 'one_time' ||
    lower === 'one-time' ||
    lower === 'onetime' ||
    lower === 'single'
  ) {
    return 'once';
  }
  if (hasExplicitDateOrDelay) return 'once';
  if (hasExplicitTime && !hasExplicitInterval) return 'daily';
  if (hasExplicitInterval) return 'interval';
  return 'daily';
}

function getZonedDateTime(date: Date, timeZone: string): { dateStr: string; timeStr: string; minutesOfDay: number } {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }
  const year = map.year ?? '1970';
  const month = (map.month ?? '01').padStart(2, '0');
  const day = (map.day ?? '01').padStart(2, '0');
  const rawHour = Number(map.hour ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute ?? '0');

  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return {
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${hh}:${mm}`,
    minutesOfDay: hour * 60 + minute,
  };
}

function parseTimeToMinutes(timeStr: string): number {
  const normalized = normalizeTime(timeStr, '09:00');
  const [hh, mm] = normalized.split(':');
  return Number(hh ?? 9) * 60 + Number(mm ?? 0);
}

function parseOnceDateTime(
  args: Record<string, unknown>,
  timezone: string,
  now: Date
): { date: string; time: string } {
  const zonedNow = getZonedDateTime(now, timezone);

  const rawDelay = args.delay_minutes ?? args.delayMinutes ?? args.in_minutes;
  if (rawDelay !== undefined && rawDelay !== null && String(rawDelay).trim() !== '') {
    const parsedDelay = Number(String(rawDelay).trim());
    if (Number.isFinite(parsedDelay) && parsedDelay > 0) {
      const clampedDelay = Math.max(1, Math.min(525600, Math.round(parsedDelay)));
      const target = new Date(now.getTime() + clampedDelay * 60_000);
      const zonedTarget = getZonedDateTime(target, timezone);
      return { date: zonedTarget.dateStr, time: zonedTarget.timeStr };
    }
  }

  const rawDatetime = asTrimmedString(args.datetime ?? args.target_at ?? args.targetAt);
  if (rawDatetime) {
    const localMatch = LOCAL_DATETIME_PATTERN.exec(rawDatetime);
    if (localMatch) {
      const yyyy = localMatch[1] ?? '1970';
      const mm = String(Number(localMatch[2])).padStart(2, '0');
      const dd = String(Number(localMatch[3])).padStart(2, '0');
      const hh = String(Number(localMatch[4])).padStart(2, '0');
      const min = String(Number(localMatch[5])).padStart(2, '0');
      return { date: `${yyyy}-${mm}-${dd}`, time: `${hh}:${min}` };
    }
    const parsedIso = new Date(rawDatetime);
    if (!Number.isNaN(parsedIso.getTime())) {
      const zonedTarget = getZonedDateTime(parsedIso, timezone);
      return { date: zonedTarget.dateStr, time: zonedTarget.timeStr };
    }
  }

  const rawTime = asTrimmedString(args.time);
  const resolvedTime = normalizeTime(rawTime, zonedNow.timeStr);
  const rawDate = asTrimmedString(args.date);
  if (rawDate) {
    const resolvedDate = normalizeDate(rawDate, zonedNow.dateStr);
    return { date: resolvedDate, time: resolvedTime };
  }

  const targetMinutes = parseTimeToMinutes(resolvedTime);
  const resolvedDate =
    targetMinutes > zonedNow.minutesOfDay
      ? zonedNow.dateStr
      : addDaysToDateStr(zonedNow.dateStr, 1);
  return { date: resolvedDate, time: resolvedTime };
}

function findRuleByIdOrTitle(rules: ProactiveRule[], query: string): ProactiveRule | undefined {
  const exact = rules.find((r) => r.id === query || r.title === query);
  if (exact) return exact;
  const lower = query.trim().toLowerCase();
  if (!lower) return undefined;
  const ciMatches = rules.filter((r) => r.title.trim().toLowerCase() === lower);
  if (ciMatches.length === 1) return ciMatches[0];
  return undefined;
}

function isKvLike(candidate: unknown): candidate is KvNamespaceLike {
  if (!candidate || typeof candidate !== 'object') return false;
  const rec = candidate as Record<string, unknown>;
  return typeof rec.get === 'function' && typeof rec.put === 'function';
}

function extractKvFromContext(ctx: { userId: string }): KvNamespaceLike | null {
  const raw = ctx as unknown as Record<string, unknown>;
  const directCandidates = [raw.kv, raw.store, raw.PET_KV, raw.KV];
  for (const item of directCandidates) {
    if (isKvLike(item)) return item;
  }
  if (raw.env && typeof raw.env === 'object') {
    const envRec = raw.env as Record<string, unknown>;
    for (const val of Object.values(envRec)) {
      if (isKvLike(val)) return val;
    }
  }
  return null;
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

async function generateAiCareSentence(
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

function getWorkersCache(): CacheLike | null {
  const g = globalThis as unknown as {
    caches?: { default?: CacheLike };
  };
  if (g.caches && g.caches.default) {
    return g.caches.default;
  }
  return null;
}

function buildStorageKey(userId: string): string {
  return `pet_proactive_messages_v1:${userId || 'default'}`;
}

function buildCacheUrl(userId: string): string {
  return `https://proactive-store.internal/v1/${encodeURIComponent(userId || 'default')}`;
}

function createDefaultRules(nowIso: string): ProactiveRule[] {
  return [
    {
      id: 'daily-morning',
      title: '每日早安問候',
      message: '早安主人！新的一天開始囉，今天有什麼計畫想跟我分享嗎？☀️',
      scheduleType: 'daily',
      time: '09:00',
      intervalMinutes: 60,
      enabled: true,
      aiGenerated: false,
      createdAt: nowIso,
      lastTriggeredAt: null,
    },
    {
      id: 'idle-care',
      title: '閒置關懷提醒',
      message: '主人忙了好一陣子呢，記得站起來伸個懶腰、喝口水休息一下喔！🐾',
      scheduleType: 'idle',
      time: '00:00',
      intervalMinutes: 120,
      enabled: true,
      aiGenerated: false,
      createdAt: nowIso,
      lastTriggeredAt: null,
    },
  ];
}

function createInitialStore(userId: string): ProactiveUserStore {
  const nowIso = new Date().toISOString();
  return {
    userId,
    globalEnabled: true,
    timezone: DEFAULT_TIMEZONE,
    lastInteractionAt: nowIso,
    updatedAt: nowIso,
    rules: createDefaultRules(nowIso),
  };
}

function sanitizeStore(raw: unknown, userId: string): ProactiveUserStore {
  if (!raw || typeof raw !== 'object') {
    return createInitialStore(userId);
  }
  const obj = raw as Record<string, unknown>;
  const nowIso = new Date().toISOString();
  const rawRules = Array.isArray(obj.rules) ? obj.rules : [];
  const timezone = asTrimmedString(obj.timezone) || DEFAULT_TIMEZONE;
  const rules: ProactiveRule[] = [];

  for (const item of rawRules) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = asTrimmedString(r.id) || crypto.randomUUID().slice(0, 8);
    const scheduleType = normalizeScheduleType(asTrimmedString(r.scheduleType), true, false);
    const title = asTrimmedString(r.title) || '主動關懷提醒';
    const message = asTrimmedString(r.message) || title;
    const time = normalizeTime(asTrimmedString(r.time), '09:00');
    const intervalMinutes = asPositiveInt(r.intervalMinutes, 60);
    const enabled = asBoolean(r.enabled, true);
    const aiGenerated = asBoolean(r.aiGenerated ?? r.ai_generated, false);
    const createdAt = asTrimmedString(r.createdAt) || nowIso;
    const lastTriggeredAt = asTrimmedString(r.lastTriggeredAt) || null;
    const completedAt = asTrimmedString(r.completedAt) || null;
    let normalizedDate: string | undefined;
    if (scheduleType === 'once') {
      const createdDate = new Date(createdAt);
      const fallbackDate = getZonedDateTime(
        Number.isNaN(createdDate.getTime()) ? new Date() : createdDate,
        timezone
      ).dateStr;
      normalizedDate = normalizeDate(asTrimmedString(r.date), fallbackDate);
    }
    rules.push({
      id,
      title,
      message,
      scheduleType,
      time,
      ...(normalizedDate ? { date: normalizedDate } : {}),
      intervalMinutes,
      enabled,
      aiGenerated,
      createdAt,
      lastTriggeredAt,
      ...(scheduleType === 'once' || completedAt ? { completedAt } : {}),
    });
  }

  return {
    userId: asTrimmedString(obj.userId) || userId,
    globalEnabled: asBoolean(obj.globalEnabled, true),
    timezone,
    lastInteractionAt: asTrimmedString(obj.lastInteractionAt) || nowIso,
    updatedAt: asTrimmedString(obj.updatedAt) || nowIso,
    rules,
  };
}

function extractStateSvcFromContext(ctx: { userId: string }): {
  getProactiveStore?: <T = unknown>(userId: string) => Promise<T | null>;
  saveProactiveStore?: (userId: string, store: unknown) => Promise<void>;
} | null {
  const raw = ctx as unknown as {
    stateSvc?: {
      getProactiveStore?: <T = unknown>(userId: string) => Promise<T | null>;
      saveProactiveStore?: (userId: string, store: unknown) => Promise<void>;
    };
  };
  if (raw?.stateSvc && typeof raw.stateSvc.getProactiveStore === 'function') {
    return raw.stateSvc;
  }
  return null;
}

async function loadUserStore(userId: string, ctx: { userId: string }): Promise<ProactiveUserStore> {
  const stateSvc = extractStateSvcFromContext(ctx);
  if (stateSvc?.getProactiveStore) {
    try {
      const redisRaw = await stateSvc.getProactiveStore<unknown>(userId);
      if (redisRaw) {
        const parsed = sanitizeStore(redisRaw, userId);
        MEMORY_STORE.set(userId, parsed);
        return parsed;
      }
    } catch {
      // fallback to kv / cache / memory
    }
  }

  const key = buildStorageKey(userId);
  const kv = extractKvFromContext(ctx);
  if (kv) {
    try {
      const rawText = await kv.get(key);
      if (rawText) {
        const parsed = sanitizeStore(JSON.parse(rawText), userId);
        MEMORY_STORE.set(userId, parsed);
        return parsed;
      }
    } catch {
      // fallback to cache or memory
    }
  }

  const cache = getWorkersCache();
  if (cache) {
    try {
      const cachedRes = await cache.match(buildCacheUrl(userId));
      if (cachedRes) {
        const rawText = await cachedRes.text();
        const parsed = sanitizeStore(JSON.parse(rawText), userId);
        MEMORY_STORE.set(userId, parsed);
        return parsed;
      }
    } catch {
      // fallback to memory
    }
  }

  const existing = MEMORY_STORE.get(userId);
  if (existing) {
    return existing;
  }

  const initial = createInitialStore(userId);
  await saveUserStore(initial, ctx);
  return initial;
}

async function saveUserStore(store: ProactiveUserStore, ctx: { userId: string }): Promise<void> {
  store.updatedAt = new Date().toISOString();
  MEMORY_STORE.set(store.userId, store);

  const stateSvc = extractStateSvcFromContext(ctx);
  if (stateSvc?.saveProactiveStore) {
    try {
      await stateSvc.saveProactiveStore(store.userId, store);
    } catch {
      // ignore redis write failure and continue fallback writes
    }
  }

  const serialized = JSON.stringify(store);

  const cache = getWorkersCache();
  if (cache) {
    try {
      const res = new Response(serialized, {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'max-age=31536000',
        },
      });
      await cache.put(buildCacheUrl(store.userId), res);
    } catch {
      // ignore cache write failure
    }
  }

  const kv = extractKvFromContext(ctx);
  if (kv) {
    try {
      await kv.put(buildStorageKey(store.userId), serialized);
    } catch {
      // ignore kv write failure
    }
  }
}

export const proactiveMessagesPlugin: PluginTool = {
  declaration: {
    name: 'manage_proactive_messages',
    description:
      '管理主動訊息、鬧鐘與提醒排程（支援單次鬧鐘/提醒 once 與每日定時 daily / 週期 interval / 閒置 idle）（add/list/toggle/toggle_ai/delete/check_due）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          description: 'add | list | toggle | toggle_ai | delete | check_due',
        },
        rule_id: {
          type: 'STRING',
          description: '排程 ID 或標題（toggle 留空或 global 表總開關）',
        },
        title: {
          type: 'STRING',
          description: '排程標題（add 用）',
        },
        message: {
          type: 'STRING',
          description: '提醒內容或 AI 生成提示（add 用）',
        },
        schedule_type: {
          type: 'STRING',
          description: 'once（單次鬧鐘／提醒，觸發一次後自動完成並停用）| daily（每日固定時間）| interval（固定間隔分鐘）| idle（閒置分鐘）',
        },
        date: {
          type: 'STRING',
          description: '單次日期 YYYY-MM-DD（once 選填；支援 today/tomorrow；若未填且 time 未過則預設今日，已過則順延明日）',
        },
        time: {
          type: 'STRING',
          description: '目標時間 HH:mm（once / daily 用）',
        },
        datetime: {
          type: 'STRING',
          description: '單次日期時間 YYYY-MM-DD HH:mm 或 ISO 字串（once 選填，可取代 date + time）',
        },
        delay_minutes: {
          type: 'STRING',
          description: '幾分鐘後觸發的單次提醒（once 選填，正整數，例如 15 表示 15 分鐘後）',
        },
        interval_minutes: {
          type: 'STRING',
          description: '間隔或閒置分鐘數（interval / idle 用，正整數）',
        },
        enabled: {
          type: 'STRING',
          description: 'true | false（啟用狀態）',
        },
        ai_generated: {
          type: 'STRING',
          description: 'true | false（AI 隨機生成）',
        },
        timezone: {
          type: 'STRING',
          description: '時區，預設 Asia/Taipei',
        },
        idle_minutes: {
          type: 'STRING',
          description: '目前閒置分鐘數（check_due 選填）',
        },
        mark_triggered: {
          type: 'STRING',
          description: 'true | false（check_due 標記已觸發，預設 true）',
        },
      },
      required: ['action'],
    },
  },
  async execute(args: Record<string, unknown>, ctx: PluginContext): Promise<Record<string, unknown>> {
    const userId = asTrimmedString(ctx?.userId) || 'default_user';
    const action = asTrimmedString(args.action).toLowerCase();

    if (!action || !['add', 'list', 'toggle', 'toggle_ai', 'delete', 'check_due'].includes(action)) {
      return {
        ok: false,
        error: '無效的 action 參數，請使用 add、list、toggle、toggle_ai、delete 或 check_due。',
      };
    }

    const store = await loadUserStore(userId, ctx);
    const tzArg = asTrimmedString(args.timezone);
    if (tzArg) {
      store.timezone = tzArg;
    }

    if (action === 'list') {
      const zonedNow = getZonedDateTime(new Date(), store.timezone);
      return {
        ok: true,
        action: 'list',
        userId: store.userId,
        globalEnabled: store.globalEnabled,
        timezone: store.timezone,
        localDate: zonedNow.dateStr,
        localTime: zonedNow.timeStr,
        lastInteractionAt: store.lastInteractionAt,
        total: store.rules.length,
        rules: store.rules,
      };
    }

    if (action === 'add') {
      const rawTime = asTrimmedString(args.time);
      const rawDate = asTrimmedString(args.date);
      const rawDatetime = asTrimmedString(args.datetime ?? args.target_at ?? args.targetAt);
      const rawDelay = args.delay_minutes ?? args.delayMinutes ?? args.in_minutes;
      const hasDelay = rawDelay !== undefined && rawDelay !== null && String(rawDelay).trim() !== '';
      const rawInterval = args.interval_minutes ?? args.intervalMinutes;
      const rawScheduleType = asTrimmedString(args.schedule_type ?? args.scheduleType);
      const scheduleType = normalizeScheduleType(
        rawScheduleType,
        rawTime.length > 0,
        rawInterval !== undefined && rawInterval !== '',
        rawDate.length > 0 || rawDatetime.length > 0 || hasDelay
      );

      const defaultTitleMap: Record<ScheduleType, string> = {
        daily: '每日定時問候',
        once: '單次鬧鐘提醒',
        interval: '週期定時提醒',
        idle: '閒置關懷提醒',
      };
      const defaultMsgMap: Record<ScheduleType, string> = {
        daily: '嗨主人！到了我們約定的時間囉，今天一切都順利嗎？✨',
        once: '⏰ 主人！約定好的單次鬧鐘／提醒時間到啦！',
        interval: '主人～已經過了一段時間囉，記得喝口水、放鬆一下眼睛喔！💧',
        idle: '主人好久不見～忙完的話隨時來跟我聊聊天喔！🐾',
      };

      const now = new Date();
      const nowIso = now.toISOString();
      const rawTitle = asTrimmedString(args.title);
      const rawMessage = asTrimmedString(args.message);
      const title = rawTitle || (rawMessage ? rawMessage.slice(0, 20) : defaultTitleMap[scheduleType]);
      const message = rawMessage || rawTitle || defaultMsgMap[scheduleType];

      let time = normalizeTime(rawTime, scheduleType === 'daily' ? '09:00' : '00:00');
      let onceDate: string | undefined;
      if (scheduleType === 'once') {
        const resolvedOnce = parseOnceDateTime(args, store.timezone, now);
        onceDate = resolvedOnce.date;
        time = resolvedOnce.time;
      }

      const intervalMinutes = asPositiveInt(rawInterval, scheduleType === 'idle' ? 120 : 60);
      const enabled = asBoolean(args.enabled, true);
      const aiGenerated = asBoolean(args.ai_generated ?? args.aiGenerated, false);
      const customId = asTrimmedString(args.rule_id ?? args.id);
      const id = customId || `rule-${crypto.randomUUID().slice(0, 8)}`;

      const newRule: ProactiveRule = {
        id,
        title,
        message,
        scheduleType,
        time,
        ...(onceDate ? { date: onceDate } : {}),
        intervalMinutes,
        enabled,
        aiGenerated,
        createdAt: nowIso,
        lastTriggeredAt: null,
        ...(scheduleType === 'once' ? { completedAt: null } : {}),
      };

      const existingIdx = store.rules.findIndex((r) => r.id === id);
      if (existingIdx >= 0) {
        store.rules[existingIdx] = newRule;
      } else {
        store.rules.push(newRule);
      }
      store.lastInteractionAt = nowIso;
      await saveUserStore(store, ctx);

      return {
        ok: true,
        action: 'add',
        globalEnabled: store.globalEnabled,
        timezone: store.timezone,
        rule: newRule,
        total: store.rules.length,
        rules: store.rules,
      };
    }

    if (action === 'toggle_ai') {
      const ruleId = asTrimmedString(args.rule_id ?? args.ruleId ?? args.id ?? args.title);
      if (!ruleId) {
        return {
          ok: false,
          action: 'toggle_ai',
          error: '請提供欲切換 AI 隨機生成設定的 rule_id。',
          rules: store.rules,
        };
      }

      const targetRule = findRuleByIdOrTitle(store.rules, ruleId);
      if (!targetRule) {
        return {
          ok: false,
          action: 'toggle_ai',
          error: `找不到 ID 或標題為「${ruleId}」的排程。`,
          globalEnabled: store.globalEnabled,
          rules: store.rules,
        };
      }

      const rawAiVal = args.ai_generated ?? args.aiGenerated ?? args.enabled;
      const hasExplicitAi = rawAiVal !== undefined && rawAiVal !== '';
      targetRule.aiGenerated = hasExplicitAi
        ? asBoolean(rawAiVal, !targetRule.aiGenerated)
        : !targetRule.aiGenerated;
      store.lastInteractionAt = new Date().toISOString();
      await saveUserStore(store, ctx);

      return {
        ok: true,
        action: 'toggle_ai',
        target: 'rule_ai',
        globalEnabled: store.globalEnabled,
        rule: targetRule,
        rules: store.rules,
      };
    }

    if (action === 'toggle') {
      const ruleId = asTrimmedString(args.rule_id ?? args.ruleId ?? args.id ?? args.title);
      const hasExplicitEnabled = args.enabled !== undefined && args.enabled !== '';
      const rawAiVal = args.ai_generated ?? args.aiGenerated;
      const hasExplicitAi = rawAiVal !== undefined && rawAiVal !== '';

      if (!ruleId || ruleId.toLowerCase() === 'global' || ruleId.toLowerCase() === 'all') {
        store.globalEnabled = hasExplicitEnabled
          ? asBoolean(args.enabled, !store.globalEnabled)
          : !store.globalEnabled;
        store.lastInteractionAt = new Date().toISOString();
        await saveUserStore(store, ctx);
        return {
          ok: true,
          action: 'toggle',
          target: 'global',
          globalEnabled: store.globalEnabled,
          rules: store.rules,
        };
      }

      const targetRule = findRuleByIdOrTitle(store.rules, ruleId);
      if (!targetRule) {
        return {
          ok: false,
          action: 'toggle',
          error: `找不到 ID 或標題為「${ruleId}」的排程。`,
          globalEnabled: store.globalEnabled,
          rules: store.rules,
        };
      }

      if (hasExplicitAi && !hasExplicitEnabled) {
        targetRule.aiGenerated = asBoolean(rawAiVal, !targetRule.aiGenerated);
      } else {
        const nextEnabled = hasExplicitEnabled
          ? asBoolean(args.enabled, !targetRule.enabled)
          : !targetRule.enabled;
        targetRule.enabled = nextEnabled;
        if (nextEnabled && targetRule.scheduleType === 'once') {
          targetRule.completedAt = null;
          targetRule.lastTriggeredAt = null;
          const zonedNow = getZonedDateTime(new Date(), store.timezone);
          const targetMinutes = parseTimeToMinutes(targetRule.time);
          const curDate = normalizeDate(targetRule.date || '', '');
          if (!curDate || curDate < zonedNow.dateStr || (curDate === zonedNow.dateStr && targetMinutes <= zonedNow.minutesOfDay)) {
            targetRule.date =
              targetMinutes > zonedNow.minutesOfDay
                ? zonedNow.dateStr
                : addDaysToDateStr(zonedNow.dateStr, 1);
          }
        }
        if (hasExplicitAi) {
          targetRule.aiGenerated = asBoolean(rawAiVal, targetRule.aiGenerated);
        }
      }

      store.lastInteractionAt = new Date().toISOString();
      await saveUserStore(store, ctx);

      return {
        ok: true,
        action: 'toggle',
        target: 'rule',
        globalEnabled: store.globalEnabled,
        rule: targetRule,
        rules: store.rules,
      };
    }

    if (action === 'delete') {
      const ruleId = asTrimmedString(args.rule_id ?? args.ruleId ?? args.id ?? args.title);
      if (!ruleId) {
        return {
          ok: false,
          action: 'delete',
          error: '請提供欲刪除的 rule_id 或標題。',
          rules: store.rules,
        };
      }

      if (ruleId.toLowerCase() === 'all') {
        const deletedCount = store.rules.length;
        store.rules = [];
        store.lastInteractionAt = new Date().toISOString();
        await saveUserStore(store, ctx);
        return {
          ok: true,
          action: 'delete',
          deletedId: 'all',
          deletedCount,
          rules: store.rules,
        };
      }

      const targetRule = findRuleByIdOrTitle(store.rules, ruleId);
      if (!targetRule) {
        return {
          ok: false,
          action: 'delete',
          error: `找不到 ID 或標題為「${ruleId}」的排程。`,
          rules: store.rules,
        };
      }

      store.rules = store.rules.filter((r) => r.id !== targetRule.id);

      store.lastInteractionAt = new Date().toISOString();
      await saveUserStore(store, ctx);
      return {
        ok: true,
        action: 'delete',
        deletedId: targetRule.id,
        deletedTitle: targetRule.title,
        remainingCount: store.rules.length,
        rules: store.rules,
      };
    }

    // action === 'check_due'
    const now = new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const zonedNow = getZonedDateTime(now, store.timezone);
    const markTriggered = asBoolean(args.mark_triggered ?? args.markTriggered, true);

    const explicitIdleRaw = args.idle_minutes ?? args.idleMinutes;
    let effectiveIdleMinutes: number;
    if (explicitIdleRaw !== undefined && explicitIdleRaw !== '') {
      effectiveIdleMinutes = Math.max(0, Number(explicitIdleRaw) || 0);
    } else {
      const lastActiveMs = Date.parse(store.lastInteractionAt);
      effectiveIdleMinutes = Number.isFinite(lastActiveMs)
        ? Math.max(0, (nowMs - lastActiveMs) / 60000)
        : 0;
    }

    if (!store.globalEnabled) {
      return {
        ok: true,
        action: 'check_due',
        globalEnabled: false,
        hasDue: false,
        dueCount: 0,
        dueRules: [],
        checkedAt: nowIso,
        timezone: store.timezone,
        localDate: zonedNow.dateStr,
        localTime: zonedNow.timeStr,
      };
    }

    let storeMutated = false;
    const matchedRules: ProactiveRule[] = [];

    for (const rule of store.rules) {
      if (!rule.enabled) continue;

      if (rule.scheduleType === 'once') {
        if (!rule.lastTriggeredAt && !rule.completedAt) {
          const targetMinutes = parseTimeToMinutes(rule.time);
          const ruleDate = normalizeDate(rule.date || '', zonedNow.dateStr);
          const isDue =
            zonedNow.dateStr > ruleDate ||
            (zonedNow.dateStr === ruleDate && zonedNow.minutesOfDay >= targetMinutes);
          if (isDue) {
            matchedRules.push(rule);
            if (markTriggered) {
              rule.lastTriggeredAt = nowIso;
              rule.completedAt = nowIso;
              rule.enabled = false;
              storeMutated = true;
            }
          }
        }
      } else if (rule.scheduleType === 'daily') {
        const targetMinutes = parseTimeToMinutes(rule.time);
        const diffMinutes = zonedNow.minutesOfDay - targetMinutes;
        const withinDailyWindow = diffMinutes >= 0 && diffMinutes <= 180;

        let alreadyTriggeredToday = false;
        if (rule.lastTriggeredAt) {
          const lastDate = new Date(rule.lastTriggeredAt);
          if (!Number.isNaN(lastDate.getTime())) {
            const zonedLast = getZonedDateTime(lastDate, store.timezone);
            if (zonedLast.dateStr === zonedNow.dateStr) {
              alreadyTriggeredToday = true;
            }
          }
        }

        if (withinDailyWindow && !alreadyTriggeredToday) {
          matchedRules.push(rule);
          if (markTriggered) {
            rule.lastTriggeredAt = nowIso;
            storeMutated = true;
          }
        }
      } else if (rule.scheduleType === 'interval') {
        const intervalMs = rule.intervalMinutes * 60 * 1000;
        const refIso = rule.lastTriggeredAt || rule.createdAt;
        const refMs = Date.parse(refIso);
        if (!Number.isFinite(refMs) || nowMs - refMs >= intervalMs) {
          matchedRules.push(rule);
          if (markTriggered) {
            rule.lastTriggeredAt = nowIso;
            storeMutated = true;
          }
        }
      } else if (rule.scheduleType === 'idle') {
        const cooldownMs = rule.intervalMinutes * 60 * 1000;
        const lastTrigMs = rule.lastTriggeredAt ? Date.parse(rule.lastTriggeredAt) : 0;
        const cooldownPassed = !lastTrigMs || !Number.isFinite(lastTrigMs) || nowMs - lastTrigMs >= cooldownMs;

        if (effectiveIdleMinutes >= rule.intervalMinutes && cooldownPassed) {
          matchedRules.push(rule);
          if (markTriggered) {
            rule.lastTriggeredAt = nowIso;
            storeMutated = true;
          }
        }
      }
    }

    if (storeMutated) {
      await saveUserStore(store, ctx);
    }

    const dueRules: DueNotificationItem[] = [];
    for (const rule of matchedRules) {
      if (rule.aiGenerated) {
        const genResult = await generateAiCareSentence(rule, zonedNow, ctx, args);
        dueRules.push({
          ...rule,
          message: genResult.message,
          originalMessage: rule.message,
          aiGeneratedSuccess: genResult.aiGeneratedSuccess,
        });
      } else {
        dueRules.push({
          ...rule,
          originalMessage: rule.message,
          aiGeneratedSuccess: false,
        });
      }
    }

    return {
      ok: true,
      action: 'check_due',
      globalEnabled: store.globalEnabled,
      hasDue: dueRules.length > 0,
      dueCount: dueRules.length,
      dueRules,
      effectiveIdleMinutes: Math.round(effectiveIdleMinutes),
      checkedAt: nowIso,
      timezone: store.timezone,
      localDate: zonedNow.dateStr,
      localTime: zonedNow.timeStr,
    };
  },
};

export async function getProactiveScheduleForApi(
  userId: string,
  stateSvc: PluginContext['stateSvc']
): Promise<ProactiveUserStore> {
  return loadUserStore(userId, { userId, stateSvc } as PluginContext);
}

export async function setProactiveScheduleForApi(
  userId: string,
  stateSvc: PluginContext['stateSvc'],
  payload: {
    globalEnabled?: unknown;
    timezone?: unknown;
    rules?: unknown;
  }
): Promise<ProactiveUserStore> {
  const ctx = { userId, stateSvc } as PluginContext;
  const current = await loadUserStore(userId, ctx);
  const nextRaw: Record<string, unknown> = {
    userId,
    globalEnabled: payload.globalEnabled !== undefined ? payload.globalEnabled : current.globalEnabled,
    timezone: asTrimmedString(payload.timezone) || current.timezone || DEFAULT_TIMEZONE,
    lastInteractionAt: current.lastInteractionAt,
    updatedAt: new Date().toISOString(),
    rules: Array.isArray(payload.rules) ? payload.rules : current.rules,
  };
  const nextStore = sanitizeStore(nextRaw, userId);
  await saveUserStore(nextStore, ctx);
  return nextStore;
}

export async function claimProactiveRuleTriggerForApi(
  userId: string,
  stateSvc: PluginContext['stateSvc'],
  payload: {
    ruleId: string;
    suppressRuleIds?: string[];
    timezone?: string;
    force?: boolean;
  }
): Promise<{
  claimed: boolean;
  reason?: string;
  store: ProactiveUserStore;
  rule?: ProactiveRule;
}> {
  const ctx = { userId, stateSvc } as PluginContext;
  const store = await loadUserStore(userId, ctx);
  const rule = store.rules.find((r) => r.id === payload.ruleId);
  const force = Boolean(payload.force);

  if (!rule) {
    return { claimed: false, reason: 'rule_not_found', store };
  }
  if (!force && !store.globalEnabled) {
    return { claimed: false, reason: 'global_disabled', store, rule };
  }
  if (!force && !rule.enabled) {
    return { claimed: false, reason: 'rule_disabled', store, rule };
  }

  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const tz = asTrimmedString(payload.timezone) || store.timezone || DEFAULT_TIMEZONE;
  const GLOBAL_PROACTIVE_COOLDOWN_MS = 3 * 60 * 1000;

  if (!force) {
    if (rule.scheduleType === 'once') {
      if (rule.lastTriggeredAt || rule.completedAt) {
        return { claimed: false, reason: 'already_triggered_once', store, rule };
      }
      const zonedNow = getZonedDateTime(now, tz);
      const targetMinutes = parseTimeToMinutes(rule.time);
      const ruleDate = normalizeDate(rule.date || '', zonedNow.dateStr);
      const isDue =
        zonedNow.dateStr > ruleDate ||
        (zonedNow.dateStr === ruleDate && zonedNow.minutesOfDay >= targetMinutes);
      if (!isDue) {
        return { claimed: false, reason: 'not_due_yet', store, rule };
      }
    } else {
      for (const r of store.rules) {
        if (!r.lastTriggeredAt) continue;
        const prevMs = Date.parse(r.lastTriggeredAt);
        if (!Number.isNaN(prevMs) && nowMs - prevMs >= 0 && nowMs - prevMs < GLOBAL_PROACTIVE_COOLDOWN_MS) {
          return { claimed: false, reason: 'global_proactive_cooldown', store, rule };
        }
      }
    }

    if (rule.scheduleType === 'daily') {
      const todayStr = getZonedDateTime(now, tz).dateStr;
      if (rule.lastTriggeredAt) {
        const parsedLast = new Date(rule.lastTriggeredAt);
        if (!Number.isNaN(parsedLast.getTime())) {
          const lastDateStr = getZonedDateTime(parsedLast, tz).dateStr;
          if (lastDateStr === todayStr) {
            return { claimed: false, reason: 'already_triggered_today', store, rule };
          }
        }
      }
    } else if (rule.scheduleType === 'interval') {
      const intervalMs = (rule.intervalMinutes || 60) * 60000;
      const refMs = Date.parse(rule.lastTriggeredAt || rule.createdAt || nowIso);
      if (!Number.isNaN(refMs) && nowMs - refMs < intervalMs) {
        return { claimed: false, reason: 'interval_cooldown', store, rule };
      }
    } else if (rule.scheduleType === 'idle') {
      const needIdleMs = (rule.intervalMinutes || 120) * 60000;
      const lastTrigMs = rule.lastTriggeredAt ? Date.parse(rule.lastTriggeredAt) : 0;
      if (lastTrigMs && !Number.isNaN(lastTrigMs) && nowMs - lastTrigMs < needIdleMs) {
        return { claimed: false, reason: 'idle_cooldown', store, rule };
      }
    }
  }

  rule.lastTriggeredAt = nowIso;
  if (rule.scheduleType === 'once') {
    rule.completedAt = nowIso;
    rule.enabled = false;
  }
  if (Array.isArray(payload.suppressRuleIds) && payload.suppressRuleIds.length > 0) {
    const suppressSet = new Set(payload.suppressRuleIds.map((id) => asTrimmedString(id)).filter(Boolean));
    for (const r of store.rules) {
      if (r.id !== rule.id && r.scheduleType !== 'once' && suppressSet.has(r.id)) {
        r.lastTriggeredAt = nowIso;
      }
    }
  }
  await saveUserStore(store, ctx);
  return { claimed: true, store, rule };
}

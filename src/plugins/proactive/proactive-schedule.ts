/**
 * Pure types, date/time normalization, rule lookup, and store sanitization
 * for proactive messages and scheduled reminders (zero fetch or storage I/O).
 */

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

export interface DueNotificationItem extends ProactiveRule {
  originalMessage?: string;
  aiGeneratedSuccess?: boolean;
}

export const DEFAULT_TIMEZONE = 'Asia/Taipei';
const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const DATE_PATTERN = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/;
const LOCAL_DATETIME_PATTERN = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s]+([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

export function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on') return true;
    if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') return false;
  }
  return fallback;
}

export function asPositiveInt(value: unknown, fallback: number): number {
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

export function normalizeTime(raw: string, fallback = '09:00'): string {
  const match = TIME_PATTERN.exec(raw.trim());
  if (!match) return fallback;
  const hh = (match[1] ?? '09').padStart(2, '0');
  const mm = (match[2] ?? '00').padStart(2, '0');
  return `${hh}:${mm}`;
}

export function addDaysToDateStr(dateStr: string, days: number): string {
  const match = DATE_PATTERN.exec(dateStr.trim());
  if (!match) return dateStr;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return dt.toISOString().slice(0, 10);
}

export function normalizeDate(raw: string, fallbackDateStr = ''): string {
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

export function normalizeScheduleType(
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

export function getZonedDateTime(date: Date, timeZone: string): { dateStr: string; timeStr: string; minutesOfDay: number } {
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

export function parseTimeToMinutes(timeStr: string): number {
  const normalized = normalizeTime(timeStr, '09:00');
  const [hh, mm] = normalized.split(':');
  return Number(hh ?? 9) * 60 + Number(mm ?? 0);
}

export function parseOnceDateTime(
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

export function findRuleByIdOrTitle(rules: ProactiveRule[], query: string): ProactiveRule | undefined {
  const exact = rules.find((r) => r.id === query || r.title === query);
  if (exact) return exact;
  const lower = query.trim().toLowerCase();
  if (!lower) return undefined;
  const ciMatches = rules.filter((r) => r.title.trim().toLowerCase() === lower);
  if (ciMatches.length === 1) return ciMatches[0];
  return undefined;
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

export function createInitialStore(userId: string): ProactiveUserStore {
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

export function sanitizeStore(raw: unknown, userId: string): ProactiveUserStore {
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

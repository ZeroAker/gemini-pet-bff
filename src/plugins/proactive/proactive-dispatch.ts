/**
 * Due-rule evaluation (`check_due`) and REST API helpers for proactive schedules:
 * reading, replacing, and atomically claiming triggered rules with cooldown guards.
 */
import type { PluginContext } from '../../types';
import { generateAiCareSentence } from './proactive-ai';
import {
  asBoolean,
  asTrimmedString,
  DEFAULT_TIMEZONE,
  getZonedDateTime,
  normalizeDate,
  parseTimeToMinutes,
  sanitizeStore,
  type DueNotificationItem,
  type ProactiveRule,
  type ProactiveUserStore,
} from './proactive-schedule';
import { loadUserStore, saveUserStore } from './proactive-store';

export async function executeProactiveCheckDue(
  args: Record<string, unknown>,
  ctx: PluginContext,
  store: ProactiveUserStore
): Promise<Record<string, unknown>> {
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
}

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

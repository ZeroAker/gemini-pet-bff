/**
 * CRUD action handlers for `manage_proactive_messages`:
 * list, add, toggle_ai, toggle, and delete.
 */
import type { PluginContext } from '../../types';
import {
  addDaysToDateStr,
  asBoolean,
  asPositiveInt,
  asTrimmedString,
  findRuleByIdOrTitle,
  getZonedDateTime,
  normalizeDate,
  normalizeScheduleType,
  normalizeTime,
  parseOnceDateTime,
  parseTimeToMinutes,
  type ProactiveRule,
  type ProactiveUserStore,
  type ScheduleType,
} from './proactive-schedule';
import { saveUserStore } from './proactive-store';

export async function executeProactiveCrudAction(
  action: 'list' | 'add' | 'toggle_ai' | 'toggle' | 'delete',
  args: Record<string, unknown>,
  ctx: PluginContext,
  store: ProactiveUserStore
): Promise<Record<string, unknown>> {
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

  // action === 'delete'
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

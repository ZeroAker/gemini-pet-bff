/**
 * Proactive messages plugin facade (`manage_proactive_messages`).
 * Re-exports all public types and schedule API helpers while delegating
 * parsing, persistence, AI generation, CRUD, and dispatch to `./proactive/`.
 */
import type { PluginContext, PluginTool } from '../types';
import { executeProactiveCrudAction } from './proactive/proactive-crud';
import { executeProactiveCheckDue } from './proactive/proactive-dispatch';
import { asTrimmedString } from './proactive/proactive-schedule';
import { loadUserStore } from './proactive/proactive-store';

export type { ProactiveRule, ProactiveUserStore, ScheduleType } from './proactive/proactive-schedule';
export {
  claimProactiveRuleTriggerForApi,
  getProactiveScheduleForApi,
  setProactiveScheduleForApi,
} from './proactive/proactive-dispatch';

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

    if (action === 'check_due') {
      return executeProactiveCheckDue(args, ctx, store);
    }
    return executeProactiveCrudAction(
      action as 'list' | 'add' | 'toggle_ai' | 'toggle' | 'delete',
      args,
      ctx,
      store
    );
  },
};

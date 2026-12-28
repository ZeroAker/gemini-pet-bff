import type { PetEmotion, PetState } from '../types';

/**
 * 前端 UI 模組間標準 CustomEvent 事件名稱常數
 * 各子模組可透過 `window.dispatchEvent(new CustomEvent(UI_EVENTS.XXX, { detail }))`
 * 與 `window.addEventListener(UI_EVENTS.XXX, handler)` 解耦跨模組通訊。
 */
export const UI_EVENTS = {
  /** 桌寵核心狀態（好感度、活力、無聊度、心情）更新完成 */
  PET_STATE_UPDATED: 'pet:state-updated',
  /** 主動關懷或系統氣泡通知觸發 */
  PROACTIVE_BUBBLE_SHOWN: 'pet:proactive-bubble-shown',
  /** 主動關懷或鬧鐘排程由對話工具更新 */
  PROACTIVE_RULES_UPDATED: 'pet:proactive-rules-updated',
  /** 照護餵食或小遊戲互動完成 */
  CARE_ACTION_COMPLETED: 'pet:care-action-completed',
} as const;

export type UiEventName = (typeof UI_EVENTS)[keyof typeof UI_EVENTS];

export interface PetStateUpdatedDetail {
  affection: number;
  energy: number;
  boredom: number;
  mood: PetEmotion;
  activity: string;
  statusNote: string;
  rawState?: PetState;
}

export interface CareActionCompletedDetail {
  action: 'feed' | 'play_game';
  summary: string;
  energy: number;
  affection: number;
}

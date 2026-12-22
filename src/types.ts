import type { StateService } from './services';
export interface Env {
  GOOGLE_CLOUD_API_KEY: string;
  GCP_PROJECT_ID?: string;
  GCP_LOCATION?: string;
  GEMINI_MODEL?: string;
  MODEL_FAST?: string;
  MODEL_BALANCED?: string;
  MODEL_DEEP?: string;
  MODEL_UPGRADER?: string;
  MODEL_DREAMER?: string;
  GITHUB_TOKEN?: string;
  GITHUB_OWNER?: string;
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
  UPSTASH_REDIS_REST_URL: string;
  UPSTASH_REDIS_REST_TOKEN: string;
  MEM0_API_KEY: string;
  BFF_ACCESS_TOKEN: string;
  DESKTOP_IPC_SECRET?: string;
}

export type ComplexityTier = 'simple' | 'medium' | 'complex';

export type PetEmotion = 'idle' | 'happy' | 'thinking' | 'sleepy' | 'caring';

export type ScreenSceneType =
  | 'wow'
  | 'game_atlas'
  | 'terminal'
  | 'coding_ide'
  | 'video'
  | 'reading_docs'
  | 'shopping_compare'
  | 'chat_social'
  | 'general_other';

export type ScreenAssistType = 'none' | 'web_search' | 'explain_error' | 'summarize' | 'game_guide';

export type GameSceneMode =
  | 'boss_fight'
  | 'combat'
  | 'story_dialogue'
  | 'cutscene'
  | 'gacha_menu'
  | 'exploration'
  | 'driving'
  | 'loading'
  | 'menu'
  | 'other';

export type SceneTension = 'low' | 'mid' | 'high';

export interface ScreenReactionQuickAction {
  label: string;
  prompt: string;
}

export interface RouteDecision {
  tier: ComplexityTier;
  needsTools: boolean;
  reason: string;
}

export interface StickerPayload {
  id: string;
  url: string;
  label: string;
}

export interface ScreenContextPayload {
  source?: 'local_vlm' | 'cloud_vision';
  app_title?: string;
  summary?: string;
  image_base64?: string;
  image_mime?: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface PetStyleOverride {
  cantonese_style_rule?: string;
  screen_reaction_extra_rule?: string;
  chat_extra_rule?: string;
}

export interface QuotedReactionRef {
  id: string;
  ts: number;
  app_identity: string;
  reply: string;
  summary?: string;
  visible_evidence?: string[];
}

export interface QuotedMessageRef {
  role: 'user' | 'bot';
  text: string;
  ts?: number;
}

export interface ScreenReactionRecord {
  id: string;
  ts: number;
  source: 'cloud' | 'local';
  app_identity: string;
  app_title?: string;
  process_name?: string;
  summary: string;
  visible_evidence?: string[];
  keywords?: string[];
  stay_sec?: number;
  reply: string;
  emotion: PetEmotion;
  sticker?: string | null;
  scene_type?: ScreenSceneType;
  assist_type?: ScreenAssistType;
  game_scene_mode?: GameSceneMode;
  tension?: SceneTension;
  user_engaged: boolean;
  reply_count: number;
}

export interface TopicLedgerEntry {
  key: string;
  label: string;
  category: 'game' | 'app' | 'entity' | 'topic';
  dates: string[];
  engaged_count: number;
  total_reactions: number;
  promoted_to_mem0?: boolean;
  promoted_at?: string;
  last_seen_at: string;
}

export interface ReactionSessionDigest {
  app_identity: string;
  start_ts: number;
  end_ts: number;
  start_hm: string;
  end_hm: string;
  duration_min: number;
  reaction_count: number;
  engaged_count: number;
  verified_entities: string[];
  consensus_keywords: string[];
  highlights: Array<{
    hm: string;
    summary: string;
    engaged: boolean;
    pet_reply?: string;
  }>;
}

export interface InteractRequest {
  user_id: string;
  device: {
    platform: 'android' | 'windows' | 'macos';
    context?: string;
  };
  input: {
    type: 'text' | 'sticker';
    content: string;
    sticker_id?: string;
  };
  quoted_reaction_id?: string;
  quoted_reaction?: Partial<QuotedReactionRef>;
  quoted_message?: Partial<QuotedMessageRef>;
  screen_context?: ScreenContextPayload;
  style_override?: PetStyleOverride;
  capabilities?: {
    desktop_actions?: boolean;
    desktop_gui?: boolean;
  };
}

export interface PendingLocalAction {
  call_id: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface LocalActionResult {
  call_id: string;
  tool: string;
  result: Record<string, unknown>;
}

export interface InteractResumeRequest {
  user_id: string;
  continuation_id: string;
  device: {
    platform: 'android' | 'windows' | 'macos';
    context?: string;
  };
  action_results: LocalActionResult[];
}

export interface PetState {
  affection: number;
  energy: number;
  mood: PetEmotion;
  status_note: string;
  last_device: string;
  last_active_at: string;
  updated_at: string;
  extra?: Record<string, unknown>;
}

export interface LifecycleContext {
  now: Date;
  hkHour: number;
  hoursSinceLastActive: number;
}

export interface PetStructuredReply {
  reply: string;
  sticker?: string | null;
  emotion: PetEmotion;
  affection_delta: number;
  meta?: {
    complexity: ComplexityTier;
    model_used: string;
    tools_used: string[];
  };
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  sticker?: string;
  ts?: number;
  meta?: string;
  quoted_reaction?: QuotedReactionRef;
  quoted_message?: QuotedMessageRef;
}

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
  created_at: string;
}

export interface PetSkill {
  name: string;        // 限小寫英文、數字與連字號 ^[a-z0-9-]{2,40}$
  description: string; // 80 字內精簡簡介（用於 System Prompt 目錄）
  content: string;     // Markdown SOP 內容（最多 2000 字）
  tags?: string[];     // 最多 5 個標籤
  updated_at: string;
}

export interface UpgradeStatus {
  status: 'running' | 'pr_created' | 'merged' | 'rejected' | 'failed';
  step?: string;
  request: string;
  summary?: string;
  pr_url?: string;
  actions_url?: string;
  changed_files?: string[];
  logs?: string[];
  error?: string;
  started_at?: string;
  updated_at: string;
}

// 發夢記憶整理、日記與性格演化型別
export interface DreamInboxItem {
  role: 'user' | 'assistant';
  content: string;
  ts: number;
}

export interface PersonaTraits {
  warmth: number;      // 貼心溫柔度 0-100
  playfulness: number; // 俏皮撒嬌度 0-100
  teasing: number;     // 吐槽幽默度 0-100
  chattiness: number;  // 話多詳盡度 0-100
}

export interface PetPersona {
  traits: PersonaTraits;
  inside_jokes: string[];
  speech_habits: string[];
  bond_note: string;
  updated_at: string;
}

export interface PetDiaryEntry {
  date: string; // YYYY-MM-DD (HKT)
  mood: PetEmotion;
  title: string;
  content: string;
  highlights: string[];
  model_used: string;
  created_at: string;
}

export interface DreamProfile {
  persona: PetPersona;
  persona_history: PetPersona[];
  recent_snapshot: string;
  last_dream_date?: string;
  last_processed_ts: number;
  last_reaction_processed_ts?: number;
  updated_at: string;
}

export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<string, { type: string; description: string }>;
    required?: string[];
  };
}

export interface CareLogEntry {
  id: string;
  type: 'feed' | 'game';
  itemOrGame: string;
  energyDelta: number;
  affectionDelta: number;
  energyAfter: number;
  affectionAfter: number;
  summary: string;
  timestamp: string;
}

export interface PetCareMeta {
  totalFedCount: number;
  totalGamesPlayed: number;
  lastFedAt: string | null;
  lastGameAt: string | null;
  history: CareLogEntry[];
  updatedAt: string;
}

export interface PluginContext {
  userId: string;
  stateSvc: StateService;
}

export interface PluginTool {
  declaration: ToolDeclaration;
  execute: (args: Record<string, unknown>, ctx: PluginContext) => Promise<Record<string, unknown>>;
}

export type WhatsAppAlertType = 'dm' | 'group_mention' | 'group_reply';

export interface WhatsAppAlert {
  id: string;
  type: WhatsAppAlertType;
  sender: string;
  group_name?: string;
  ts: number;
}

export type ModelSlotKey = 'fast' | 'balanced' | 'deep' | 'upgrader' | 'dreamer';

export interface ModelConfigOverrides {
  fast?: string;
  balanced?: string;
  deep?: string;
  upgrader?: string;
  dreamer?: string;
  updated_at?: string;
}

export interface EffectiveModelConfig {
  fast: string;
  balanced: string;
  deep: string;
  upgrader: string;
  dreamer: string;
}



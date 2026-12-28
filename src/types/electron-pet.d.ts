export type DesktopWindowLayer = 'top' | 'normal';
export type DesktopGazeTrackingMode = 'global' | 'hover' | 'off';
export type DesktopOutfitMode = 'default' | 'xmas';

export interface DesktopDisplaySettings {
  avatarScale: number;
  bubbleScale: number;
  windowLayer?: DesktopWindowLayer;
  gazeTrackingMode?: DesktopGazeTrackingMode;
  gazeRadius?: number;
  outfitMode?: DesktopOutfitMode;
  xmasMustache?: boolean;
}

export interface WhatsAppStatusPayload {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl?: string;
  accountName?: string;
  error?: string;
}

export interface WhatsAppAlertPayload {
  id: string;
  type: 'dm' | 'group_mention' | 'group_reply';
  sender: string;
  group_name?: string;
  ts: number;
}

export type ProactiveVisionSensitivity = 'quiet' | 'balanced' | 'chatty';
export type VisionResolutionPreset = '540p' | '720p' | '900p' | '1080p' | '1440p' | '2160p';
export type VisionCropMode = 'active_window' | 'full_monitor';
export type VisionReactionModel = 'balanced' | 'fast' | 'local';
export type VisionCompanionMode = 'off' | 'standard';

export interface VisionAppHintRule {
  match_process: string[];
  match_path?: string[];
  match_title?: string[];
  display_name: string;
  tags: string[];
  focus_prompt: string | string[];
}

export interface ScreenVisionConfig {
  ollamaUrl: string;
  model: string;
  resolution?: VisionResolutionPreset;
  cropMode?: VisionCropMode;
  reactionModel?: VisionReactionModel;
  allowCloudFallback: boolean;
  companionMode?: VisionCompanionMode;
  proactiveEnabled?: boolean;
  proactiveCooldownSec?: number;
  proactiveSensitivity?: ProactiveVisionSensitivity;
  privacyKeywords: string[];
  appHintsFilePath?: string;
  appHintsError?: string;
  vlmPromptsFilePath?: string;
  vlmPromptsError?: string;
  petStyleFilePath?: string;
  petStyleError?: string;
  appHints?: VisionAppHintRule[];
}

export type ScreenTaskContinuity = 'same_task' | 'returned_to_task' | 'new_task';

export interface ScreenMemoryEntry {
  age_sec: number;
  app_title?: string;
  summary?: string;
  keywords?: string[];
  reply?: string;
}

export interface ProactiveVisionCandidate {
  ok: boolean;
  should_react?: boolean;
  source?: string;
  bypass_cooldown?: boolean;
  captured_at_ms?: number;
  frame_age_ms?: number;
  scout_event?: string;
  scout_reason?: string;
  app_title?: string;
  app_identity?: string;
  process_name?: string;
  visible_evidence?: string[];
  summary?: string;
  keywords?: string[];
  continuity?: ScreenTaskContinuity;
  matched_keywords?: string[];
  returned_after_sec?: number;
  mood_hint?: string;
  stay_sec?: number;
  recent_memory?: ScreenMemoryEntry[];
  elapsed_ms?: number;
}

export interface DesktopActionsConfig {
  enabled: boolean;
  guiEnabled?: boolean;
  workspaceDir: string;
}

export interface DesktopActionItem {
  call_id: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface DesktopActionResult {
  call_id: string;
  tool: string;
  result: Record<string, unknown>;
}

export interface DesktopActionProgressPayload {
  call_id: string;
  tool: string;
  status: 'running' | 'done' | 'failed';
  result?: Record<string, unknown>;
}

export interface ScreenVisionStatus {
  online: boolean;
  modelReady: boolean;
  model: string;
  ollamaUrl?: string;
  availableModels?: string[];
  error?: string;
}

export interface ScreenContextResult {
  ok: boolean;
  blocked?: boolean;
  reason?: string;
  error?: string;
  source?: 'local_vlm' | 'cloud_vision';
  app_title?: string;
  visible_evidence?: string[];
  summary?: string;
  image_base64?: string;
  image_mime?: 'image/jpeg' | 'image/png' | 'image/webp';
  elapsed_ms?: number;
}

export interface AtlasAutomationJob {
  job_id: string;
  type: 'auto_calibrate' | 'auto_identify' | 'teacher_label';
  game_id: string;
  game_name: string;
  process_name?: string;
  slot?: string;
  image_base64?: string;
  image_mime?: string;
  crop_base64?: string;
  context_base64?: string;
  ocr_hint?: string;
  existing_names?: string[];
  is_wow?: boolean;
  ground_truth_hints?: string;
  student_draft?: string;
  manual_hint?: string;
  thinking_level?: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface ProactiveOutcomePayload {
  log_id?: string;
  frame_id?: string;
  status: string;
  reason?: string;
  reply?: string;
  model_used?: string;
  latency_ms?: number;
  reaction_id?: string;
}

export interface ElectronPetBridge {
  isElectron: boolean;
  setExpanded: (expanded: boolean) => void;
  setIgnoreMouseEvents: (ignore: boolean) => void;
  ensureOnTop: () => void;
  moveWindowBy: (dx: number, dy: number) => void;
  setWindowLayer: (layer: DesktopWindowLayer) => void;
  setAlwaysOnTop: (isTop: boolean, level?: string) => void;
  openExternal: (url: string) => void;
  saveServerUrl: (url: string) => Promise<{ ok: boolean; url: string }>;
  openUrlSetup: () => void;
  getSettings: () => Promise<DesktopDisplaySettings>;
  saveSettings: (settings: DesktopDisplaySettings) => Promise<DesktopDisplaySettings>;
  resetSettings: () => Promise<DesktopDisplaySettings>;
  openSettings: () => void;
  loadLive2dBundle?: () => Promise<{
    ok: boolean;
    jsText?: string;
    wasmBytes?: Uint8Array | ArrayBuffer;
    rigBytes?: Uint8Array | ArrayBuffer;
    reason?: string;
    error?: string;
  }>;
  onCursorGaze?: (cb: (gaze: { x: number; y: number }) => void) => () => void;
  waConnect: () => Promise<WhatsAppStatusPayload>;
  waDisconnect: () => Promise<WhatsAppStatusPayload>;
  waGetStatus: () => Promise<WhatsAppStatusPayload>;
  onWaStatus: (cb: (payload: WhatsAppStatusPayload) => void) => () => void;
  onWaAlert: (cb: (alert: WhatsAppAlertPayload) => void) => () => void;
  onTogglePanel: (cb: () => void) => () => void;
  onDisplaySettings: (cb: (settings: DesktopDisplaySettings) => void) => () => void;
  captureScreenContext: (opts?: { mode?: 'local_vlm' | 'cloud_vision'; userPrompt?: string }) => Promise<ScreenContextResult>;
  checkVisionStatus: () => Promise<ScreenVisionStatus>;
  getVisionConfig: () => Promise<ScreenVisionConfig | null>;
  saveVisionConfig: (cfg: Partial<ScreenVisionConfig>) => Promise<ScreenVisionConfig | null>;
  openVisionHintsFile?: () => Promise<{ ok: boolean; filePath?: string; created?: boolean; error?: string }>;
  reloadVisionHintsFile?: () => Promise<ScreenVisionConfig | null>;
  openVlmPromptsFile?: () => Promise<{ ok: boolean; filePath?: string; created?: boolean; error?: string }>;
  openPetStyleFile?: () => Promise<{ ok: boolean; filePath?: string; created?: boolean; error?: string }>;
  getPetStylePrompt?: () => Promise<{
    ok: boolean;
    filePath?: string;
    error?: string;
    style?: {
      cantonese_style_rule?: string;
      screen_reaction_extra_rule?: string;
      chat_extra_rule?: string;
    };
  } | null>;
  testProactiveVision: () => Promise<ProactiveVisionCandidate & { error?: string; reason?: string }>;
  generateLocalScreenReaction?: (payload: Record<string, unknown>) => Promise<{
    ok: boolean;
    should_react?: boolean;
    reply?: string;
    emotion?: string;
    sticker?: null;
    elapsed_ms?: number;
    error?: string;
  }>;
  reportProactiveOutcome?: (payload: ProactiveOutcomePayload) => Promise<{ ok?: boolean; error?: string }>;
  onProactiveVisionCandidate: (cb: (candidate: ProactiveVisionCandidate) => void) => () => void;
  onVisionConfigUpdated: (cb: (cfg: ScreenVisionConfig) => void) => () => void;
  onGamePerfMode?: (cb: (payload: { active: boolean; process?: string }) => void) => () => void;
  onAtlasJob?: (cb: (job: AtlasAutomationJob) => void) => () => void;
  completeAtlasJob?: (jobId: string, result: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  // Gated behind DESKTOP_CONTROL_ENABLED in gemini-pet-desktop/preload.js & main.js
  executeDesktopActions?: (actions: DesktopActionItem[]) => Promise<DesktopActionResult[]>;
  getActionsConfig?: () => Promise<DesktopActionsConfig | null>;
  saveActionsConfig?: (cfg: Partial<DesktopActionsConfig>) => Promise<DesktopActionsConfig | null>;
  onActionProgress?: (cb: (payload: DesktopActionProgressPayload) => void) => () => void;
}

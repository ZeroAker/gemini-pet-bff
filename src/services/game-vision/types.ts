/**
 * Shared types for GameVisionService (Stage A HUD calibration, entity identification, Stage B teacher labeling).
 * Leaf module with zero imports.
 */

export interface VisionGeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType: string; data: string };
}

export interface AutoCalibrateRoisResult {
  ok: boolean;
  rois: Record<string, [number, number, number, number]>;
  notes: string;
  model_used?: string;
  error?: string;
}

export interface IdentifiedGameEntityItem {
  name: string;
  category: string;
  aliases: string[];
  lore: string;
  tags: string[];
  confidence: number;
  reason?: string;
}

export interface IdentifyGameEntityResult {
  ok: boolean;
  name: string;
  category: string;
  aliases: string[];
  lore: string;
  tags: string[];
  confidence: number;
  reason: string;
  entities?: IdentifiedGameEntityItem[];
  model_used?: string;
  error?: string;
}

export interface BatchIdentifyCropInput {
  slot: string;
  cropBase64: string;
  ocrHint?: string;
}

export interface BatchIdentifySlotResult extends IdentifyGameEntityResult {
  slot: string;
}

export interface IdentifyGameEntitiesBatchResult {
  ok: boolean;
  results: BatchIdentifySlotResult[];
  model_used?: string;
  error?: string;
}

export type TeacherThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface TeacherLabelGameFrameResult {
  ok: boolean;
  label: Record<string, unknown>;
  scene_type: string;
  confidence: number;
  correction_note: string;
  thinking_level?: TeacherThinkingLevel;
  elapsed_ms?: number;
  model_used?: string;
  error?: string;
}

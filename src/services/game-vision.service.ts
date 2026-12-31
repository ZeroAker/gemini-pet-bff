/**
 * Thin facade for dedicated Gemini Vision services: Stage A HUD calibration,
 * single/multi-slot game entity encyclopedia identification, and Stage B teacher labeling.
 * Public API preserved: GameVisionService and all result/input types.
 */
import type { Env } from '../types';
import {
  runIdentifyGameEntitiesBatch,
  runIdentifyGameEntity,
} from './game-vision/entity-identifier';
import { runAutoCalibrateGameRois } from './game-vision/roi-calibrator';
import { runTeacherLabelGameFrame } from './game-vision/teacher-labeler';
import type {
  AutoCalibrateRoisResult,
  BatchIdentifyCropInput,
  BatchIdentifySlotResult,
  IdentifiedGameEntityItem,
  IdentifyGameEntitiesBatchResult,
  IdentifyGameEntityResult,
  TeacherLabelGameFrameResult,
  TeacherThinkingLevel,
} from './game-vision/types';
import { GameVisionClient } from './game-vision/vertex-client';

export type {
  AutoCalibrateRoisResult,
  BatchIdentifyCropInput,
  BatchIdentifySlotResult,
  IdentifiedGameEntityItem,
  IdentifyGameEntitiesBatchResult,
  IdentifyGameEntityResult,
  TeacherLabelGameFrameResult,
  TeacherThinkingLevel,
};

export class GameVisionService {
  private client: GameVisionClient;

  constructor(env: Env) {
    this.client = new GameVisionClient(env);
  }

  async autoCalibrateGameRois(params: {
    gameName: string;
    processName?: string;
    imageBase64: string;
    imageMime?: string;
  }): Promise<AutoCalibrateRoisResult> {
    return runAutoCalibrateGameRois(this.client, params);
  }

  async identifyGameEntity(params: {
    gameName: string;
    slot?: string;
    cropBase64?: string;
    contextBase64?: string;
    ocrHint?: string;
    existingNames?: string[];
    skipLore?: boolean;
  }): Promise<IdentifyGameEntityResult> {
    return runIdentifyGameEntity(this.client, params);
  }

  async identifyGameEntitiesBatch(params: {
    gameName: string;
    crops: BatchIdentifyCropInput[];
    contextBase64?: string;
    existingNames?: string[];
    skipLore?: boolean;
  }): Promise<IdentifyGameEntitiesBatchResult> {
    return runIdentifyGameEntitiesBatch(this.client, params);
  }

  async teacherLabelGameFrame(params: {
    gameId: string;
    gameName: string;
    imageBase64: string;
    isWow?: boolean;
    groundTruthHints?: string;
    studentDraft?: string;
    manualHint?: string;
    thinkingLevel?: TeacherThinkingLevel;
  }): Promise<TeacherLabelGameFrameResult> {
    return runTeacherLabelGameFrame(this.client, params);
  }
}

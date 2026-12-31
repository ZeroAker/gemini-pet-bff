/**
 * Stage B Teacher-Student gameplay frame annotation via Vertex AI Vision.
 * Supports separate gold-standard prompts for World of Warcraft and general games.
 */
import { extractRawJson, parseTeacherLabel } from './parsers';
import type { TeacherLabelGameFrameResult, TeacherThinkingLevel } from './types';
import type { GameVisionClient } from './vertex-client';

const WOW_TEACHER_SYSTEM_PROMPT = [
  'You are a gold-standard Teacher Vision Annotator generating high-precision training labels for a local 9B Vision-Language Model watching World of Warcraft.',
  'LANGUAGE RULE: Write zone_name, visual_scene, highlight_event, and summary STRICTLY in Traditional Chinese (繁體中文). NEVER use Simplified Chinese.',
  'GROUND TRUTH RULE: If VERIFIED IN-GAME TELEMETRY (GeminiPetBridge) is provided, NEVER contradict or waste text repeating raw HP%/resource%/zone numbers in visual_scene. Focus your visual intelligence on writing a high-value `visual_scene` (15-65 chars prioritized by: danger/AoE/ground effects > burst spells/boss phase > mounts/party formation > open UI numbers/AH prices; keep empty or minimal if plain static standing) and fusing both into a single vivid, companion-worthy `summary` centered on the most dramatic or notable focal point.',
  'HUMAN SUPPLEMENT RULE (HIGHEST PRIORITY): If HUMAN SUPPLEMENTARY NOTE is provided by the user, treat it as authoritative ground truth (e.g. exact character/boss/mechanic/scene detail) and accurately reflect it in the label.',
  'IGNORE NON-GAMEPLAY OVERLAYS: NEVER transcribe or mention UID, player ID, server/channel ID, build/version watermarks, FPS/ping/latency counters, system clock, or routine keybind prompts (e.g. WASD/F/Esc).',
  'KEYWORDS & PACING RULE: Always populate 2-5 concise lowercase keywords in label.keywords, plus game_scene_mode (boss_fight|combat|story_dialogue|cutscene|gacha_menu|exploration|driving|loading|menu|other) and tension (low|mid|high).',
  'Return ONLY valid JSON:',
  '{"label": {"scene_mode": "combat|dungeon_raid|city_idle|open_world_travel|auction_house|dead_ghost|loot_roll|menu_bag|loading_or_charselect|other", "game_scene_mode": "boss_fight|combat|story_dialogue|cutscene|gacha_menu|exploration|driving|loading|menu|other", "tension": "low|mid|high", "zone_name": "", "player_self": {"name": "", "hp_pct": -1, "resource_pct": -1, "status": "normal|low_hp|casting|dead_ghost|drinking_eating|mounted|afk_idle|unknown"}, "pet": {"present": false, "hp_pct": -1, "status": "none|normal|low_hp|dead"}, "target_entity": {"name": "", "kind": "none|boss|elite|rare|mob|friendly_npc|player", "hp_pct": -1, "target_of_target": ""}, "group_mode": "solo|party_5|raid|unknown", "highlight_event": "", "visual_scene": "高價值3D戰場動態或開啟介面描述", "summary": "以最有故事感焦點為核心的繁中一句摘要", "keywords": ["wow", "地區或目標名", "場景"], "mood_hint": "idle|happy|caring|thinking|excited|surprised|teasing"}, "scene_type": "combat|exploration|boss|city|ui|other", "confidence": 0.92, "correction_note": "簡短說明修正了本地模型什麼誤判或遺漏（無則留空）"}',
].join('\n');

const GENERIC_TEACHER_SYSTEM_PROMPT = [
  'You are a gold-standard Teacher Vision Annotator generating high-precision training labels for a local 9B Vision-Language Model watching gameplay screenshots.',
  'LANGUAGE RULE: Write visible_evidence and summary STRICTLY in Traditional Chinese (繁體中文). NEVER use Simplified Chinese, English sentences, or filler like "畫面顯示使用者正在...".',
  'GROUND TRUTH RULE: If VERIFIED GAME VISUAL ATLAS entities ([ACTIVE_CHAR], [SQUAD], bosses, lore) are provided as background reference, ALWAYS identify the currently controlled character by their exact official name (NEVER describe a recognized character generically like "紅髮貓耳少女" or omit who is being controlled when an active character is clearly shown in combat/exploration). Even if [ACTIVE_CHAR] is not explicitly tagged, cross-check the 3D character on screen against the [SQUAD] roster & lore provided.',
  'HUMAN SUPPLEMENT RULE (HIGHEST PRIORITY): If HUMAN SUPPLEMENTARY NOTE is provided by the user, treat it as authoritative ground truth (e.g. exact active character name, skill/mechanic, or scene context) and accurately reflect it in visible_evidence, summary, and keywords.',
  'IGNORE NON-GAMEPLAY OVERLAYS: NEVER transcribe, quote, or mention UID, account/player ID, server/channel ID, version/beta watermarks, FPS/ping/latency counters, system clock, or routine keybind button prompts.',
  'LABEL QUALITY: Prioritize the single most dramatic, transitional, or companion-worthy focal point (avoid bland static scenery checklists). In visible_evidence, list 2-4 concrete, literal visual facts actually visible. In summary, synthesize into 1-2 dense Traditional Chinese sentences (under 150 chars). Also classify game_scene_mode and tension (low|mid|high).',
  'Set confidence < 0.70 if the screenshot is a blurry transition, black/loading screen, or ambiguous menu.',
  'Return ONLY valid JSON:',
  '{"label": {"visible_evidence": ["具體畫面事實1", "具體畫面事實2"], "summary": "高密度繁中事實摘要（150字內）", "keywords": ["2至4個小寫關鍵字"], "mood_hint": "idle|happy|caring|thinking|excited|surprised|teasing", "game_scene_mode": "boss_fight|combat|story_dialogue|cutscene|gacha_menu|exploration|driving|loading|menu|other", "tension": "low|mid|high", "should_react": true}, "scene_type": "combat|exploration|dialogue|driving|boss|menu|cutscene|other", "confidence": 0.92, "correction_note": "簡短說明修正了本地模型什麼誤判或補強了什麼細節"}',
].join('\n');

export async function runTeacherLabelGameFrame(
  client: GameVisionClient,
  params: {
    gameId: string;
    gameName: string;
    imageBase64: string;
    isWow?: boolean;
    groundTruthHints?: string;
    studentDraft?: string;
    manualHint?: string;
    thinkingLevel?: TeacherThinkingLevel;
  }
): Promise<TeacherLabelGameFrameResult> {
  const rawLevel = String(params.thinkingLevel || 'MEDIUM').trim().toUpperCase();
  const thinkingLevel: TeacherThinkingLevel =
    rawLevel === 'LOW' || rawLevel === 'HIGH' ? rawLevel : 'MEDIUM';

  if (!client.apiKey) {
    return {
      ok: false,
      label: {},
      scene_type: 'other',
      confidence: 0,
      correction_note: '',
      thinking_level: thinkingLevel,
      error: '找不到環境變數 GOOGLE_CLOUD_API_KEY',
    };
  }

  const systemPrompt = params.isWow ? WOW_TEACHER_SYSTEM_PROMPT : GENERIC_TEACHER_SYSTEM_PROMPT;
  const userText = [
    `Game: ${params.gameName} (${params.gameId})`,
    params.groundTruthHints ? `VERIFIED STAGE-A GROUND TRUTH (BACKGROUND REFERENCE):\n${params.groundTruthHints.slice(0, 1500)}` : '',
    params.manualHint ? `HUMAN SUPPLEMENTARY NOTE (HIGHEST PRIORITY — MUST OBEY):\n${params.manualHint.slice(0, 600)}` : '',
    params.studentDraft ? `LOCAL 9B STUDENT DRAFT (spot and fix any errors or generic descriptions):\n${params.studentDraft.slice(0, 600)}` : '',
    'Inspect the screenshot carefully and output the gold-standard JSON annotation.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const t0 = Date.now();
  try {
    const { modelUsed, parts } = await client.callVertex((model) => ({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [
        {
          role: 'user',
          parts: [
            { text: userText },
            { inlineData: { mimeType: 'image/jpeg', data: params.imageBase64 } },
          ],
        },
      ],
      generationConfig: client.buildGenerationConfig(model, true, thinkingLevel),
    }));
    const elapsedMs = Math.max(0, Date.now() - t0);

    const rawJson = extractRawJson(parts);
    if (!rawJson) {
      return {
        ok: false,
        label: {},
        scene_type: 'other',
        confidence: 0,
        correction_note: '',
        thinking_level: thinkingLevel,
        elapsed_ms: elapsedMs,
        model_used: modelUsed,
        error: 'Teacher 模型未回傳合法 JSON',
      };
    }

    return parseTeacherLabel(rawJson, thinkingLevel, elapsedMs, modelUsed);
  } catch (err) {
    return {
      ok: false,
      label: {},
      scene_type: 'other',
      confidence: 0,
      correction_note: '',
      thinking_level: thinkingLevel,
      elapsed_ms: Math.max(0, Date.now() - t0),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Stage A HUD ROI auto-calibration using Vertex AI Vision.
 * Locates normalized 0..1000 bounding boxes for clearly visible HUD slots.
 */
import { extractRawJson, parseCalibratedRois } from './parsers';
import type { AutoCalibrateRoisResult } from './types';
import type { GameVisionClient } from './vertex-client';

const CALIBRATE_SYSTEM_PROMPT = [
  'You are a precision game HUD layout analyzer.',
  'Given a gameplay screenshot, locate the exact normalized 0..1000 bounding boxes of ONLY the HUD regions that are CLEARLY VISIBLE in this screenshot.',
  'COORDINATE FORMAT (CRITICAL): Return each box as an object {"x1": left, "y1": top, "x2": right, "y2": bottom} where x1,x2 are horizontal percentages * 10 (0=left edge, 1000=right edge) and y1,y2 are vertical percentages * 10 (0=top edge, 1000=bottom edge).',
  'Supported HUD slots (omit any slot not clearly visible on screen):',
  '- ACTIVE_CHAR: ONLY include if the game displays a SEPARATE dedicated active-character portrait box distinct from the squad bar! If the active character is simply one of SQUAD_1..4 highlighted in the party list (like Neverness to Everness / Genshin / WuWa), OMIT ACTIVE_CHAR and only return SQUAD_1..4.',
  '- SQUAD_1, SQUAD_2, SQUAD_3, SQUAD_4: Tight character portrait/avatar boxes in the party/squad switch bar (e.g. right-side or bottom squad icons in action RPGs like Neverness to Everness / Genshin / WuWa). Order top-to-bottom or left-to-right.',
  '- BOSS: Wide top-center Boss HP bar zone covering single OR multiple (2-4) Boss bars if visible (or BOSS_2, BOSS_3, BOSS_4 for additional stacked/side-by-side Boss bars).',
  '- ZONE: Minimap header / zone name / active quest objective text box.',
  '- DIALOG: Story dialogue speaker name & subtitle box (only if dialogue is currently shown).',
  'IMPORTANT: Only include slots that are genuinely visible right now. Keep portrait boxes tightly cropped around each character avatar icon (typically 30..160 width, 40..180 height).',
  'Return ONLY valid JSON: {"rois": {"ACTIVE_CHAR": {"x1": 0, "y1": 0, "x2": 0, "y2": 0}, ...}, "notes": "簡短繁中說明框選了哪些HUD元素"}',
].join('\n');

export async function runAutoCalibrateGameRois(
  client: GameVisionClient,
  params: {
    gameName: string;
    processName?: string;
    imageBase64: string;
    imageMime?: string;
  }
): Promise<AutoCalibrateRoisResult> {
  if (!client.apiKey) {
    return { ok: false, rois: {}, notes: '', error: '找不到環境變數 GOOGLE_CLOUD_API_KEY' };
  }

  const mimeType = params.imageMime || 'image/jpeg';
  const userText = [
    `Game: ${params.gameName}`,
    params.processName ? `Process: ${params.processName}` : '',
    'Analyze this game screenshot and return tight 0..1000 {"x1","y1","x2","y2"} boxes for clearly visible HUD slots.',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const { modelUsed, parts } = await client.callVertex((model) => ({
      systemInstruction: { parts: [{ text: CALIBRATE_SYSTEM_PROMPT }] },
      contents: [
        {
          role: 'user',
          parts: [
            { text: userText },
            { inlineData: { mimeType, data: params.imageBase64 } },
          ],
        },
      ],
      generationConfig: client.buildGenerationConfig(model, true),
    }));

    const rawJson = extractRawJson(parts);
    if (!rawJson) {
      return { ok: false, rois: {}, notes: '', model_used: modelUsed, error: '模型未回傳合法 JSON' };
    }

    const { rois, notes } = parseCalibratedRois(rawJson);
    return { ok: true, rois, notes, model_used: modelUsed };
  } catch (err) {
    return {
      ok: false,
      rois: {},
      notes: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

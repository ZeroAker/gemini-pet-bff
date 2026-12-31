/**
 * Weather plugin entry point (thin facade).
 * Exports `getWeatherPlugin`, routing Hong Kong queries to HKO Open Data with
 * Open-Meteo fallback, and global city queries directly to Open-Meteo.
 */
import type { PluginTool } from '../types';
import { queryHongKongObservatory, queryOpenMeteoWeather } from './weather/weather-client';
import { asTrimmedString, matchHongKongTarget } from './weather/weather-format';

export const getWeatherPlugin: PluginTool = {
  declaration: {
    name: 'get_weather',
    description:
      '雙引擎即時天氣查詢工具：查詢香港（自動優先呼叫香港天文台 HKO Open Data API 取得分區氣溫、濕度、天氣狀況與生效中警告）或全球城市（透過 Open-Meteo Geocoding 與 Forecast API 取得即時氣溫、體感溫度、濕度、風速與天氣狀況）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        location: {
          type: 'STRING',
          description: '欲查詢的城市或地區名稱（如「香港」、「旺角」、「沙田」、「東京」、「倫敦」、「Taipei」等）',
        },
      },
      required: ['location'],
    },
  },
  async execute(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const rawLocation = asTrimmedString(args.location) || '香港';
    const hkMatch = matchHongKongTarget(rawLocation);

    if (hkMatch.isHongKong) {
      try {
        return await queryHongKongObservatory(
          rawLocation,
          hkMatch.stationCandidates,
          hkMatch.matchedDistrict
        );
      } catch (hkoErr) {
        // 若香港天文台 API 暫時無法連線，自動降級使用 Open-Meteo 查詢香港天氣
        try {
          const fallback = await queryOpenMeteoWeather('Hong Kong');
          return {
            ...fallback,
            fallback_from: 'hko_open_data',
            hko_warning: hkoErr instanceof Error ? hkoErr.message : String(hkoErr),
          };
        } catch (fallbackErr) {
          return {
            ok: false,
            location_query: rawLocation,
            error: `查詢香港天氣失敗：${hkoErr instanceof Error ? hkoErr.message : String(hkoErr)}（備援亦失敗：${fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)}）`,
          };
        }
      }
    }

    try {
      return await queryOpenMeteoWeather(rawLocation);
    } catch (err) {
      return {
        ok: false,
        location_query: rawLocation,
        error: `查詢「${rawLocation}」天氣失敗：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  },
};

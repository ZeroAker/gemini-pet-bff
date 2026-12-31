/**
 * Pure weather parsing and response formatting helpers (zero fetch/I/O).
 * Handles location normalization, Hong Kong station matching, wind direction,
 * and HKO / Open-Meteo payload projection into tool output objects.
 */
import {
  GLOBAL_CITY_QUERY_ALIASES,
  HK_DISTRICT_STATION_ALIASES,
  HK_GENERAL_KEYWORDS,
  HKO_ICON_DESCRIPTIONS,
  WMO_WEATHER_DESCRIPTIONS,
} from './weather-tables';
import type {
  HkoFlwResponse,
  HkoRhrreadResponse,
  HkoTempItem,
  HkoWarnsumResponse,
  HongKongTargetMatch,
  OpenMeteoForecastResponse,
  OpenMeteoGeoResult,
} from './weather.types';

export function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function cleanLocationQuery(rawLocation: string): string {
  return rawLocation
    .trim()
    .replace(/(天氣|氣溫|溫度|幾度|weather|forecast|now|即時|而家|現在)/gi, '')
    .trim();
}

export function buildCityCandidateQueries(rawLocation: string): string[] {
  const cleaned = cleanLocationQuery(rawLocation);
  const aliasTarget = GLOBAL_CITY_QUERY_ALIASES[cleaned];
  return Array.from(
    new Set([cleaned, ...(aliasTarget ? [aliasTarget] : [])].filter((q) => q.length > 0))
  );
}

export function matchHongKongTarget(rawLocation: string): HongKongTargetMatch {
  const cleaned = cleanLocationQuery(rawLocation);

  if (!cleaned) {
    return {
      isHongKong: true,
      matchedDistrict: null,
      stationCandidates: ['香港天文台', '京士柏'],
    };
  }

  const lower = cleaned.toLowerCase();

  for (const entry of HK_DISTRICT_STATION_ALIASES) {
    for (const kw of entry.keywords) {
      if (lower === kw || lower.includes(kw)) {
        return {
          isHongKong: true,
          matchedDistrict: cleaned,
          stationCandidates: entry.stationCandidates,
        };
      }
    }
  }

  if (HK_GENERAL_KEYWORDS.has(lower) || lower.startsWith('香港') || lower.includes('hong kong')) {
    return {
      isHongKong: true,
      matchedDistrict: null,
      stationCandidates: ['香港天文台', '京士柏'],
    };
  }

  return {
    isHongKong: false,
    matchedDistrict: null,
    stationCandidates: [],
  };
}

export function describeWindDirection(deg?: number): string {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return '';
  const dirs = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return `${dirs[idx] ?? '北'}風 (${Math.round(deg)}°)`;
}

export function formatHkoWeatherResponse(params: {
  rawLocation: string;
  stationCandidates: string[];
  matchedDistrict: string | null;
  rhr: HkoRhrreadResponse | null;
  flw: HkoFlwResponse | null;
  warnsum: HkoWarnsumResponse | null;
  updatedAtFallback: string;
}): Record<string, unknown> {
  const { rawLocation, stationCandidates, matchedDistrict, rhr, flw, warnsum, updatedAtFallback } = params;

  const tempList = Array.isArray(rhr?.temperature?.data) ? rhr.temperature.data : [];
  let selectedStationTemp: HkoTempItem | undefined;

  for (const candidate of stationCandidates) {
    selectedStationTemp = tempList.find((t) => t.place === candidate && typeof t.value === 'number');
    if (selectedStationTemp) break;
  }
  if (!selectedStationTemp && matchedDistrict) {
    selectedStationTemp = tempList.find(
      (t) =>
        typeof t.place === 'string' &&
        (matchedDistrict.includes(t.place) || t.place.includes(matchedDistrict)) &&
        typeof t.value === 'number'
    );
  }
  const hkoHqTemp = tempList.find((t) => t.place === '香港天文台' && typeof t.value === 'number') ?? tempList[0];
  const primaryTemp = selectedStationTemp ?? hkoHqTemp;

  const numericTemps = tempList
    .map((t) => t.value)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const minDistrictTemp = numericTemps.length > 0 ? Math.min(...numericTemps) : null;
  const maxDistrictTemp = numericTemps.length > 0 ? Math.max(...numericTemps) : null;

  const humidityList = Array.isArray(rhr?.humidity?.data) ? rhr.humidity.data : [];
  const primaryHumidity = humidityList.find((h) => typeof h.value === 'number');

  const icons = Array.isArray(rhr?.icon) ? rhr.icon : [];
  const iconDescriptions = icons
    .map((code) => HKO_ICON_DESCRIPTIONS[code])
    .filter((desc): desc is string => Boolean(desc));

  let uvSummary: string | null = null;
  if (rhr?.uvindex && typeof rhr.uvindex === 'object' && Array.isArray(rhr.uvindex.data)) {
    const uvItem = rhr.uvindex.data[0];
    if (uvItem && typeof uvItem.value === 'number') {
      uvSummary = `${uvItem.value}${uvItem.desc ? ` (${uvItem.desc})` : ''}`;
    }
  }

  const rainfallItems = Array.isArray(rhr?.rainfall?.data) ? rhr.rainfall.data : [];
  const activeRainDistricts = rainfallItems
    .filter((r) => typeof r.max === 'number' && r.max > 0)
    .map((r) => `${r.place}: ${r.max}${r.unit || 'mm'}`);

  const activeWarnings: string[] = [];
  if (warnsum && typeof warnsum === 'object') {
    for (const item of Object.values(warnsum)) {
      if (item && typeof item === 'object' && item.actionCode !== 'CANCEL') {
        const label = [item.type, item.name].filter(Boolean).join('') || item.code || '';
        if (label && !activeWarnings.includes(label)) {
          activeWarnings.push(label);
        }
      }
    }
  }
  if (Array.isArray(rhr?.warningMessage)) {
    for (const msg of rhr.warningMessage) {
      const trimmed = asTrimmedString(msg);
      if (trimmed && !activeWarnings.includes(trimmed)) {
        activeWarnings.push(trimmed);
      }
    }
  } else if (typeof rhr?.warningMessage === 'string' && rhr.warningMessage.trim()) {
    activeWarnings.push(rhr.warningMessage.trim());
  }

  const weatherCondition =
    iconDescriptions.join('、') ||
    asTrimmedString(flw?.generalSituation) ||
    asTrimmedString(flw?.forecastDesc) ||
    '資料更新中';

  const sampleStations = tempList.slice(0, 12).map((t) => ({
    station: t.place ?? '',
    temperature_c: t.value ?? null,
  }));

  return {
    ok: true,
    engine: 'hko_open_data',
    source: '香港天文台 (HKO Open Data API)',
    location_query: rawLocation || '香港',
    resolved_location: matchedDistrict ? `香港 (${matchedDistrict})` : '香港',
    matched_station: primaryTemp?.place ?? '香港天文台',
    current: {
      temperature_c: primaryTemp?.value ?? null,
      hko_headquarters_temp_c: hkoHqTemp?.value ?? null,
      territory_temp_range_c:
        minDistrictTemp !== null && maxDistrictTemp !== null
          ? `${minDistrictTemp}°C - ${maxDistrictTemp}°C`
          : null,
      relative_humidity_pct: primaryHumidity?.value ?? null,
      condition: weatherCondition,
      uv_index: uvSummary,
      active_rainfall_districts: activeRainDistricts.slice(0, 6),
    },
    active_warnings: activeWarnings.length > 0 ? activeWarnings : ['目前無生效中天氣警告'],
    forecast: {
      general_situation: asTrimmedString(flw?.generalSituation) || null,
      period: asTrimmedString(flw?.forecastPeriod) || null,
      description: asTrimmedString(flw?.forecastDesc) || null,
      outlook: asTrimmedString(flw?.outlook) || null,
      tropical_cyclone_info: asTrimmedString(flw?.tcInfo) || null,
      fire_danger_warning: asTrimmedString(flw?.fireDangerWarning) || null,
    },
    station_temperatures_sample: sampleStations,
    updated_at: rhr?.updateTime ?? flw?.updateTime ?? updatedAtFallback,
  };
}

export function formatOpenMeteoWeatherResponse(params: {
  rawLocation: string;
  geo: OpenMeteoGeoResult;
  lat: number;
  lon: number;
  forecast: OpenMeteoForecastResponse;
  updatedAtFallback: string;
}): Record<string, unknown> {
  const { rawLocation, geo, lat, lon, forecast, updatedAtFallback } = params;
  const cur = forecast.current ?? {};
  const weatherCode = typeof cur.weather_code === 'number' ? cur.weather_code : -1;
  const condition = WMO_WEATHER_DESCRIPTIONS[weatherCode] ?? `天氣代碼 ${weatherCode}`;

  const dailyForecasts: Array<Record<string, unknown>> = [];
  const dates = Array.isArray(forecast.daily?.time) ? forecast.daily.time : [];
  for (let i = 0; i < Math.min(3, dates.length); i += 1) {
    const dCode = forecast.daily?.weather_code?.[i];
    dailyForecasts.push({
      date: dates[i],
      condition: typeof dCode === 'number' ? WMO_WEATHER_DESCRIPTIONS[dCode] ?? `代碼 ${dCode}` : null,
      temp_max_c: forecast.daily?.temperature_2m_max?.[i] ?? null,
      temp_min_c: forecast.daily?.temperature_2m_min?.[i] ?? null,
      precipitation_probability_max_pct: forecast.daily?.precipitation_probability_max?.[i] ?? null,
    });
  }

  const locationParts = [geo.name, geo.admin1, geo.country].filter(
    (part, idx, arr): part is string => Boolean(part) && arr.indexOf(part) === idx
  );

  return {
    ok: true,
    engine: 'open_meteo',
    source: 'Open-Meteo Geocoding & Forecast API',
    location_query: rawLocation,
    resolved_location: locationParts.join(', ') || rawLocation,
    coordinates: {
      latitude: lat,
      longitude: lon,
      timezone: forecast.timezone ?? geo.timezone ?? 'UTC',
    },
    current: {
      temperature_c: cur.temperature_2m ?? null,
      apparent_temperature_c: cur.apparent_temperature ?? null,
      relative_humidity_pct: cur.relative_humidity_2m ?? null,
      condition,
      weather_code: cur.weather_code ?? null,
      is_day: cur.is_day === 1,
      precipitation_mm: cur.precipitation ?? 0,
      cloud_cover_pct: cur.cloud_cover ?? null,
      wind_speed_kmh: cur.wind_speed_10m ?? null,
      wind_gusts_kmh: cur.wind_gusts_10m ?? null,
      wind_direction: describeWindDirection(cur.wind_direction_10m),
    },
    daily_forecast: dailyForecasts,
    updated_at: cur.time ?? updatedAtFallback,
  };
}

/**
 * HTTP client adapters for Hong Kong Observatory (HKO) Open Data and Open-Meteo APIs.
 * Performs timeout-guarded fetch calls and delegates response shaping to weather-format.
 */
import {
  buildCityCandidateQueries,
  formatHkoWeatherResponse,
  formatOpenMeteoWeatherResponse,
} from './weather-format';
import type {
  HkoFlwResponse,
  HkoRhrreadResponse,
  HkoWarnsumResponse,
  OpenMeteoForecastResponse,
  OpenMeteoGeoResponse,
  OpenMeteoGeoResult,
} from './weather.types';

const REQUEST_TIMEOUT_MS = 8000;

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Gemini-Pet-BFF-Weather-Plugin/1.0',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function queryHongKongObservatory(
  rawLocation: string,
  stationCandidates: string[],
  matchedDistrict: string | null
): Promise<Record<string, unknown>> {
  const rhrUrl = 'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=tc';
  const flwUrl = 'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=flw&lang=tc';
  const warnUrl = 'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=warnsum&lang=tc';

  const [rhrSettled, flwSettled, warnSettled] = await Promise.allSettled([
    fetchJsonWithTimeout<HkoRhrreadResponse>(rhrUrl),
    fetchJsonWithTimeout<HkoFlwResponse>(flwUrl),
    fetchJsonWithTimeout<HkoWarnsumResponse>(warnUrl),
  ]);

  if (rhrSettled.status === 'rejected' && flwSettled.status === 'rejected') {
    throw new Error(
      `香港天文台 API 無法連線：${rhrSettled.reason instanceof Error ? rhrSettled.reason.message : String(rhrSettled.reason)}`
    );
  }

  return formatHkoWeatherResponse({
    rawLocation,
    stationCandidates,
    matchedDistrict,
    rhr: rhrSettled.status === 'fulfilled' ? rhrSettled.value : null,
    flw: flwSettled.status === 'fulfilled' ? flwSettled.value : null,
    warnsum: warnSettled.status === 'fulfilled' ? warnSettled.value : null,
    updatedAtFallback: new Date().toISOString(),
  });
}

async function resolveCityCoordinates(rawLocation: string): Promise<OpenMeteoGeoResult> {
  const candidateQueries = buildCityCandidateQueries(rawLocation);

  for (const query of candidateQueries) {
    for (const lang of ['zh', 'en']) {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=5&language=${lang}&format=json`;
      try {
        const data = await fetchJsonWithTimeout<OpenMeteoGeoResponse>(geoUrl);
        if (Array.isArray(data.results) && data.results.length > 0 && data.results[0]) {
          return data.results[0];
        }
      } catch {
        // 繼續嘗試下一個語系或別名
      }
    }
  }

  throw new Error(`找不到城市「${rawLocation}」的地理座標，請嘗試提供更明確的城市名稱（如中文或英文城市名）。`);
}

export async function queryOpenMeteoWeather(rawLocation: string): Promise<Record<string, unknown>> {
  const geo = await resolveCityCoordinates(rawLocation);
  const lat = geo.latitude;
  const lon = geo.longitude;
  if (typeof lat !== 'number' || typeof lon !== 'number') {
    throw new Error(`無法解析「${rawLocation}」的經緯度座標。`);
  }

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,showers,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&timezone=auto&forecast_days=3';

  const forecast = await fetchJsonWithTimeout<OpenMeteoForecastResponse>(forecastUrl);
  return formatOpenMeteoWeatherResponse({
    rawLocation,
    geo,
    lat,
    lon,
    forecast,
    updatedAtFallback: new Date().toISOString(),
  });
}

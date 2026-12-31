/**
 * External weather API payload types for Hong Kong Observatory (HKO) Open Data
 * and Open-Meteo Geocoding / Forecast APIs, plus internal target matching shape.
 * Pure types only; zero runtime dependencies.
 */

export interface HkoTempItem {
  place?: string;
  value?: number;
  unit?: string;
}

export interface HkoHumidityItem {
  place?: string;
  value?: number;
  unit?: string;
}

export interface HkoRainfallItem {
  place?: string;
  max?: number;
  min?: number;
  unit?: string;
  main?: string;
}

export interface HkoUvItem {
  place?: string;
  value?: number;
  desc?: string;
}

export interface HkoRhrreadResponse {
  temperature?: {
    data?: HkoTempItem[];
    recordTime?: string;
  };
  humidity?: {
    data?: HkoHumidityItem[];
    recordTime?: string;
  };
  rainfall?: {
    data?: HkoRainfallItem[];
    startTime?: string;
    endTime?: string;
  };
  uvindex?:
    | string
    | {
        data?: HkoUvItem[];
        recordDesc?: string;
      };
  icon?: number[];
  warningMessage?: string | string[];
  tcmessage?: string | string[];
  updateTime?: string;
}

export interface HkoFlwResponse {
  generalSituation?: string;
  tcInfo?: string;
  fireDangerWarning?: string;
  forecastPeriod?: string;
  forecastDesc?: string;
  outlook?: string;
  updateTime?: string;
}

export interface HkoWarningItem {
  name?: string;
  code?: string;
  type?: string;
  actionCode?: string;
  issueTime?: string;
  updateTime?: string;
}

export type HkoWarnsumResponse = Record<string, HkoWarningItem>;

export interface OpenMeteoGeoResult {
  id?: number;
  name?: string;
  latitude?: number;
  longitude?: number;
  country?: string;
  country_code?: string;
  admin1?: string;
  timezone?: string;
}

export interface OpenMeteoGeoResponse {
  results?: OpenMeteoGeoResult[];
}

export interface OpenMeteoForecastResponse {
  latitude?: number;
  longitude?: number;
  timezone?: string;
  timezone_abbreviation?: string;
  current_units?: Record<string, string>;
  current?: {
    time?: string;
    temperature_2m?: number;
    relative_humidity_2m?: number;
    apparent_temperature?: number;
    is_day?: number;
    precipitation?: number;
    rain?: number;
    showers?: number;
    snowfall?: number;
    weather_code?: number;
    cloud_cover?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    wind_gusts_10m?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
  };
}

export interface HongKongTargetMatch {
  isHongKong: boolean;
  matchedDistrict: string | null;
  stationCandidates: string[];
}

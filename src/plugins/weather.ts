import type { PluginTool } from '../types';

const REQUEST_TIMEOUT_MS = 8000;

interface HkoTempItem {
  place?: string;
  value?: number;
  unit?: string;
}

interface HkoHumidityItem {
  place?: string;
  value?: number;
  unit?: string;
}

interface HkoRainfallItem {
  place?: string;
  max?: number;
  min?: number;
  unit?: string;
  main?: string;
}

interface HkoUvItem {
  place?: string;
  value?: number;
  desc?: string;
}

interface HkoRhrreadResponse {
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

interface HkoFlwResponse {
  generalSituation?: string;
  tcInfo?: string;
  fireDangerWarning?: string;
  forecastPeriod?: string;
  forecastDesc?: string;
  outlook?: string;
  updateTime?: string;
}

interface HkoWarningItem {
  name?: string;
  code?: string;
  type?: string;
  actionCode?: string;
  issueTime?: string;
  updateTime?: string;
}

type HkoWarnsumResponse = Record<string, HkoWarningItem>;

interface OpenMeteoGeoResult {
  id?: number;
  name?: string;
  latitude?: number;
  longitude?: number;
  country?: string;
  country_code?: string;
  admin1?: string;
  timezone?: string;
}

interface OpenMeteoGeoResponse {
  results?: OpenMeteoGeoResult[];
}

interface OpenMeteoForecastResponse {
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

const HKO_ICON_DESCRIPTIONS: Record<number, string> = {
  50: '陽光充沛',
  51: '間中有陽光',
  52: '短暫時間有陽光',
  53: '間中有陽光，有幾陣驟雨',
  54: '短暫時間有陽光，有驟雨',
  60: '多雲',
  61: '密雲',
  62: '微雨',
  63: '有雨',
  64: '大雨',
  65: '雷暴',
  70: '天色良好（夜間）',
  71: '天色良好（夜間）',
  72: '天色良好（夜間）',
  73: '天色良好（夜間）',
  74: '天色良好（夜間）',
  75: '天色良好（夜間）',
  76: '大致多雲（夜間）',
  77: '天色大致良好（夜間）',
  80: '大風',
  81: '乾燥',
  82: '潮濕',
  83: '有霧',
  84: '有薄霧',
  85: '有煙霞',
  90: '炎熱',
  91: '溫暖',
  92: '清涼',
  93: '寒冷',
};

const WMO_WEATHER_DESCRIPTIONS: Record<number, string> = {
  0: '晴朗',
  1: '大致天晴',
  2: '間中有雲',
  3: '多雲／陰天',
  45: '有霧',
  48: '霧凇／凍霧',
  51: '微毛毛雨',
  53: '毛毛雨',
  55: '強毛毛雨',
  56: '凍毛毛雨',
  57: '強凍毛毛雨',
  61: '小雨',
  63: '中雨',
  65: '大雨',
  66: '凍雨',
  67: '強凍雨',
  71: '小雪',
  73: '中雪',
  75: '大雪',
  77: '雪粒',
  80: '零星陣雨',
  81: '陣雨',
  82: '強陣雨／暴雨',
  85: '小陣雪',
  86: '強陣雪',
  95: '雷暴',
  96: '雷暴伴隨小冰雹',
  99: '強烈雷暴伴隨冰雹',
};

// 香港地名與對應天文台分區測站映射（用於精準匹配分區氣溫）
const HK_DISTRICT_STATION_ALIASES: Array<{ keywords: string[]; stationCandidates: string[] }> = [
  { keywords: ['尖沙咀', '佐敦', '香港天文台', 'tsim sha tsui', 'tst', 'jordan'], stationCandidates: ['香港天文台', '京士柏'] },
  { keywords: ['旺角', '油麻地', '太子', '大角咀', '油尖旺', '京士柏', 'mong kok', 'mongkok', 'ya ma tei', "king's park"], stationCandidates: ['京士柏', '深水埗', '香港天文台'] },
  { keywords: ['深水埗', '長沙灣', '荔枝角', '美孚', 'sham shui po', 'cheung sha wan', 'lai chi kok', 'mei foo'], stationCandidates: ['深水埗', '京士柏', '青衣'] },
  { keywords: ['九龍城', '紅磡', '土瓜灣', '何文田', '九龍塘', 'kowloon city', 'hung hom', 'to kwa wan', 'ho man tin', 'kowloon tong'], stationCandidates: ['九龍城', '啟德跑道公園', '京士柏'] },
  { keywords: ['啟德', 'kai tak'], stationCandidates: ['啟德跑道公園', '九龍城', '觀塘'] },
  { keywords: ['黃大仙', '鑽石山', '新蒲崗', '彩虹', '慈雲山', 'wong tai sin', 'diamond hill', 'san po kong', 'choi hung'], stationCandidates: ['黃大仙', '九龍城', '觀塘'] },
  { keywords: ['觀塘', '牛頭角', '九龍灣', '藍田', '油塘', '秀茂坪', 'kwun tong', 'ngau tau kok', 'kowloon bay', 'lam tin', 'yau tong'], stationCandidates: ['觀塘', '啟德跑道公園', '將軍澳'] },
  { keywords: ['中環', '金鐘', '上環', '西環', '中西區', '香港公園', '山頂', 'central', 'admiralty', 'sheung wan', 'sai wan', 'the peak'], stationCandidates: ['香港公園', '香港天文台'] },
  { keywords: ['灣仔', '銅鑼灣', '跑馬地', '天后', '大坑', 'wan chai', 'wanchai', 'causeway bay', 'happy valley'], stationCandidates: ['跑馬地', '香港公園', '香港天文台'] },
  { keywords: ['北角', '鰂魚涌', '太古', '西灣河', '筲箕灣', '柴灣', '小西灣', '東區', 'north point', 'quarry bay', 'tai koo', 'shau kei wan', 'chai wan'], stationCandidates: ['筲箕灣', '跑馬地', '觀塘'] },
  { keywords: ['香港仔', '黃竹坑', '鴨脷洲', '淺水灣', '南區', 'aberdeen', 'wong chuk hang', 'ap lei chau', 'repulse bay'], stationCandidates: ['黃竹坑', '赤柱', '香港公園'] },
  { keywords: ['赤柱', '石澳', 'stanley', 'shek o'], stationCandidates: ['赤柱', '黃竹坑', '筲箕灣'] },
  { keywords: ['沙田', '大圍', '火炭', '馬鞍山', '大學', 'sha tin', 'shatin', 'tai wai', 'fo tan', 'ma on shan'], stationCandidates: ['沙田', '大埔', '黃大仙'] },
  { keywords: ['大埔', '太和', '大美督', '船灣', 'tai po', 'taipo', 'tai mei tuk'], stationCandidates: ['大埔', '大美督', '沙田'] },
  { keywords: ['上水', '粉嶺', '打鼓嶺', '沙頭角', '北區', 'sheung shui', 'fanling', 'ta kwu ling', 'sha tau kok'], stationCandidates: ['上水', '打鼓嶺', '大埔'] },
  { keywords: ['元朗', '天水圍', '流浮山', '錦田', '石崗', '濕地公園', 'yuen long', 'tin shui wai', 'lau fau shan', 'shek kong', 'kam tin'], stationCandidates: ['元朗公園', '流浮山', '石崗', '濕地公園'] },
  { keywords: ['屯門', '藍地', '黃金海岸', 'tuen mun', 'tuenmun'], stationCandidates: ['屯門', '流浮山', '元朗公園'] },
  { keywords: ['荃灣', '深井', '梨木樹', 'tsuen wan', 'tsuenwan', 'sham tseng'], stationCandidates: ['荃灣城門谷', '荃灣可觀', '青衣'] },
  { keywords: ['葵涌', '葵芳', '青衣', '葵青', 'kwai chung', 'kwai fong', 'tsing yi'], stationCandidates: ['青衣', '荃灣城門谷', '深水埗'] },
  { keywords: ['將軍澳', '調景嶺', '坑口', '寶琳', '康城', 'tseung kwan o', 'tko', 'tiu keng leng', 'hang hau', 'po lam'], stationCandidates: ['將軍澳', '西貢', '觀塘'] },
  { keywords: ['西貢', '清水灣', '北潭涌', 'sai kung', 'clear water bay', 'pak tam chung'], stationCandidates: ['西貢', '北潭涌', '將軍澳'] },
  { keywords: ['東涌', '赤鱲角', '機場', '大嶼山', '大澳', '昂坪', 'tung chung', 'chek lap kok', 'airport', 'lantau', 'tai o', 'ngong ping'], stationCandidates: ['赤鱲角', '昂坪', '長洲'] },
  { keywords: ['長洲', '南丫島', '坪洲', '離島', 'cheung chau', 'lamma', 'peng chau'], stationCandidates: ['長洲', '坪洲', '赤鱲角'] },
];

const HK_GENERAL_KEYWORDS = new Set([
  '香港',
  '中國香港',
  '香港特別行政區',
  '香港島',
  '港島',
  '九龍',
  '新界',
  '離島',
  'hk',
  'hksar',
  'hong kong',
  'hongkong',
  'hong kong sar',
  'kowloon',
  'new territories',
  'hong kong island',
]);

// 常見廣東話／繁體中文全球城市別名對照（確保 Open-Meteo Geocoding 解析穩定）
const GLOBAL_CITY_QUERY_ALIASES: Record<string, string> = {
  三藩市: 'San Francisco',
  舊金山: 'San Francisco',
  洛杉磯: 'Los Angeles',
  紐約: 'New York',
  西雅圖: 'Seattle',
  芝加哥: 'Chicago',
  波士頓: 'Boston',
  華盛頓: 'Washington',
  拉斯維加斯: 'Las Vegas',
  溫哥華: 'Vancouver',
  多倫多: 'Toronto',
  蒙特利爾: 'Montreal',
  滿地可: 'Montreal',
  卡加利: 'Calgary',
  倫敦: 'London',
  曼徹斯特: 'Manchester',
  愛丁堡: 'Edinburgh',
  伯明翰: 'Birmingham',
  利物浦: 'Liverpool',
  巴黎: 'Paris',
  尼斯: 'Nice',
  里昂: 'Lyon',
  柏林: 'Berlin',
  慕尼黑: 'Munich',
  法蘭克福: 'Frankfurt',
  漢堡: 'Hamburg',
  阿姆斯特丹: 'Amsterdam',
  鹿特丹: 'Rotterdam',
  布魯塞爾: 'Brussels',
  蘇黎世: 'Zurich',
  日內瓦: 'Geneva',
  維也納: 'Vienna',
  布拉格: 'Prague',
  布達佩斯: 'Budapest',
  羅馬: 'Rome',
  米蘭: 'Milan',
  威尼斯: 'Venice',
  佛羅倫斯: 'Florence',
  馬德里: 'Madrid',
  巴塞隆拿: 'Barcelona',
  巴塞隆納: 'Barcelona',
  里斯本: 'Lisbon',
  雅典: 'Athens',
  伊斯坦堡: 'Istanbul',
  莫斯科: 'Moscow',
  杜拜: 'Dubai',
  迪拜: 'Dubai',
  阿布扎比: 'Abu Dhabi',
  多哈: 'Doha',
  開羅: 'Cairo',
  約翰內斯堡: 'Johannesburg',
  雪梨: 'Sydney',
  悉尼: 'Sydney',
  墨爾本: 'Melbourne',
  布里斯班: 'Brisbane',
  布里斯本: 'Brisbane',
  珀斯: 'Perth',
  阿德萊德: 'Adelaide',
  奧克蘭: 'Auckland',
  威靈頓: 'Wellington',
  基督城: 'Christchurch',
  東京: 'Tokyo',
  大阪: 'Osaka',
  京都: 'Kyoto',
  神戶: 'Kobe',
  奈良: 'Nara',
  名古屋: 'Nagoya',
  福岡: 'Fukuoka',
  札幌: 'Sapporo',
  函館: 'Hakodate',
  沖繩: 'Naha',
  那霸: 'Naha',
  廣島: 'Hiroshima',
  橫濱: 'Yokohama',
  仙台: 'Sendai',
  首爾: 'Seoul',
  釜山: 'Busan',
  濟州: 'Jeju',
  濟州島: 'Jeju',
  仁川: 'Incheon',
  台北: 'Taipei',
  臺北: 'Taipei',
  新北: 'New Taipei',
  桃園: 'Taoyuan',
  新竹: 'Hsinchu',
  台中: 'Taichung',
  臺中: 'Taichung',
  台南: 'Tainan',
  臺南: 'Tainan',
  高雄: 'Kaohsiung',
  宜蘭: 'Yilan',
  花蓮: 'Hualien',
  台東: 'Taitung',
  澳門: 'Macau',
  深圳: 'Shenzhen',
  廣州: 'Guangzhou',
  珠海: 'Zhuhai',
  東莞: 'Dongguan',
  佛山: 'Foshan',
  中山: 'Zhongshan',
  惠州: 'Huizhou',
  上海: 'Shanghai',
  北京: 'Beijing',
  成都: 'Chengdu',
  重慶: 'Chongqing',
  杭州: 'Hangzhou',
  南京: 'Nanjing',
  武漢: 'Wuhan',
  西安: "Xi'an",
  廈門: 'Xiamen',
  青島: 'Qingdao',
  三亞: 'Sanya',
  哈爾濱: 'Harbin',
  新加坡: 'Singapore',
  星洲: 'Singapore',
  吉隆坡: 'Kuala Lumpur',
  檳城: 'George Town',
  新山: 'Johor Bahru',
  沙巴: 'Kota Kinabalu',
  亞庇: 'Kota Kinabalu',
  曼谷: 'Bangkok',
  清邁: 'Chiang Mai',
  布吉: 'Phuket',
  普吉島: 'Phuket',
  芭堤雅: 'Pattaya',
  胡志明市: 'Ho Chi Minh City',
  河內: 'Hanoi',
  峴港: 'Da Nang',
  富國島: 'Phu Quoc',
  馬尼拉: 'Manila',
  宿霧: 'Cebu',
  雅加達: 'Jakarta',
  峇里: 'Denpasar',
  峇里島: 'Denpasar',
  巴厘島: 'Denpasar',
  新德里: 'New Delhi',
  孟買: 'Mumbai',
};

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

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

function matchHongKongTarget(rawLocation: string): {
  isHongKong: boolean;
  matchedDistrict: string | null;
  stationCandidates: string[];
} {
  const cleaned = rawLocation
    .trim()
    .replace(/(天氣|氣溫|溫度|幾度|weather|forecast|now|即時|而家|現在)/gi, '')
    .trim();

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

function describeWindDirection(deg?: number): string {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return '';
  const dirs = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 45) % 8;
  return `${dirs[idx] ?? '北'}風 (${Math.round(deg)}°)`;
}

async function queryHongKongObservatory(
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

  const rhr = rhrSettled.status === 'fulfilled' ? rhrSettled.value : null;
  const flw = flwSettled.status === 'fulfilled' ? flwSettled.value : null;
  const warnsum = warnSettled.status === 'fulfilled' ? warnSettled.value : null;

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
    updated_at: rhr?.updateTime ?? flw?.updateTime ?? new Date().toISOString(),
  };
}

async function resolveCityCoordinates(rawLocation: string): Promise<OpenMeteoGeoResult> {
  const cleaned = rawLocation
    .trim()
    .replace(/(天氣|氣溫|溫度|幾度|weather|forecast|now|即時|而家|現在)/gi, '')
    .trim();

  const aliasTarget = GLOBAL_CITY_QUERY_ALIASES[cleaned];
  const candidateQueries = Array.from(
    new Set([cleaned, ...(aliasTarget ? [aliasTarget] : [])].filter((q) => q.length > 0))
  );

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

async function queryOpenMeteoWeather(rawLocation: string): Promise<Record<string, unknown>> {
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
    updated_at: cur.time ?? new Date().toISOString(),
  };
}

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

import type {
  ReactionSessionDigest,
  ScreenReactionRecord,
  TopicLedgerEntry,
} from '../types';

const SESSION_GAP_MS = 20 * 60_000;
const MAX_HIGHLIGHTS_PER_SESSION = 4;
const MAX_SESSIONS_RETURNED = 10;

const GENERIC_NOISE_TOKENS = new Set([
  '畫面',
  '血量',
  '戰鬥',
  '殘血',
  '滿血',
  '安全',
  '休息',
  '掛機',
  '角色',
  '技能',
  '介面',
  '視窗',
  '瀏覽器',
  '桌面',
  '聊天',
  '遊戲',
  '操作',
  '狀態',
  '目前',
  '活動',
  '任務',
  '未知',
  '一般',
  'idle',
  'combat',
  'battle',
  'hp',
  'mp',
  'ui',
  'menu',
  'game',
  'desktop',
  'browser',
]);

const ENTITY_PREFIX_PATTERNS: RegExp[] = [
  /(?:當前角色|操作角色|角色|主力)[：:\s]+([^\s，,。；;、()（）\[\]【】]{2,18})/g,
  /(?:Boss|BOSS|首領|王|目標)[：:\s]+([^\s，,。；;、()（）\[\]【】]{2,22})/g,
  /(?:副本|地城|地區|區域|地圖)[：:\s]+([^\s，,。；;、()（）\[\]【】]{2,22})/g,
  /(?:大秘境|傳奇鑰石|M\+|Mythic\+)\s*(\+?\d{1,2})/gi,
];

export function getHongKongDateFromTs(ts: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts));
}

export function formatHongKongHm(ts: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hong_Kong',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ts));
}

export function formatRelativeAgeCantonese(ageSec: number): string {
  const safe = Math.max(0, Math.round(ageSec));
  if (safe < 60) return '啱啱（不足 1 分鐘前）';
  const mins = Math.floor(safe / 60);
  if (mins < 60) return `約 ${mins} 分鐘前`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) {
    return remMins > 0 ? `約 ${hrs} 小時 ${remMins} 分鐘前` : `約 ${hrs} 小時前`;
  }
  const days = Math.floor(hrs / 24);
  return `約 ${days} 日前`;
}

function normalizeToken(raw: string): string {
  let s = raw.trim().replace(/\s+/g, ' ');
  const pairs: Array<[string, string]> = [
    ['「', '」'],
    ['『', '』'],
    ['【', '】'],
    ['[', ']'],
    ['(', ')'],
    ['（', '）'],
  ];
  for (const [open, close] of pairs) {
    if (s.startsWith(open) && s.endsWith(close) && s.length > 2) {
      s = s.slice(1, -1).trim();
    }
  }
  return s;
}

function isNoiseToken(token: string): boolean {
  if (!token || token.length < 2 || token.length > 26) return true;
  if (/^\d+(?:%|px|ms|s|m)?$/i.test(token)) return true;
  return GENERIC_NOISE_TOKENS.has(token.toLowerCase());
}

function normalizeAppIdentity(record: ScreenReactionRecord): string {
  const raw = (record.app_identity || record.app_title || record.process_name || '電腦活動').trim();
  return raw.slice(0, 48) || '電腦活動';
}

export function extractTier1Entities(record: ScreenReactionRecord): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  const pushEntity = (val: string) => {
    const clean = normalizeToken(val);
    const key = clean.toLowerCase();
    if (!clean || isNoiseToken(clean) || seen.has(key)) return;
    seen.add(key);
    found.push(clean);
  };

  const evidenceList = Array.isArray(record.visible_evidence) ? record.visible_evidence : [];
  const textPool = [...evidenceList, record.summary || ''];

  for (const text of textPool) {
    if (!text) continue;
    for (const pattern of ENTITY_PREFIX_PATTERNS) {
      pattern.lastIndex = 0;
      let match = pattern.exec(text);
      while (match) {
        const captured = match[1] ? match[1].trim() : '';
        if (captured) {
          if (/^\+?\d{1,2}$/.test(captured)) {
            pushEntity(`M+${captured.replace(/^\+/, '')}`);
          } else {
            pushEntity(captured);
          }
        }
        match = pattern.exec(text);
      }
    }
  }

  // Extract repo/project hint from VS Code / IDE window title (e.g. "file.ts - gemini-pet-bff - Visual Studio Code")
  const proc = (record.process_name || '').toLowerCase();
  if (
    record.app_title &&
    (proc.includes('code') || proc.includes('cursor') || proc.includes('antigravity') || proc.includes('idea'))
  ) {
    const parts = record.app_title
      .split(/\s+[-—–]\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      const candidate = parts[parts.length - 2];
      if (candidate && candidate.length >= 2 && candidate.length <= 36) {
        pushEntity(candidate);
      }
    }
  }

  return found.slice(0, 6);
}

function scoreSalience(record: ScreenReactionRecord, entities: string[], index: number, total: number): number {
  let score = 0;
  if (record.user_engaged) score += 100;
  if (entities.length > 0) score += 25 + Math.min(15, entities.length * 5);
  const text = `${record.summary || ''} ${(record.visible_evidence || []).join(' ')}`;
  if (/boss|首領|通關|滅團|升級|報錯|error|exception|m\+\d+|大秘境/i.test(text)) {
    score += 20;
  }
  if (index === 0 || index === total - 1) score += 8;
  return score;
}

export function clusterReactionsToSessions(
  records: ScreenReactionRecord[],
  sessionGapMs = SESSION_GAP_MS
): ReactionSessionDigest[] {
  if (!Array.isArray(records) || records.length === 0) return [];

  const sorted = [...records].sort((a, b) => a.ts - b.ts);

  // Group per normalized app_identity with < sessionGapMs gap (prevents brief Alt-Tab fragmentation)
  const buckets = new Map<string, ScreenReactionRecord[][]>();
  for (const rec of sorted) {
    const appKey = normalizeAppIdentity(rec).toLowerCase();
    let appSessions = buckets.get(appKey);
    if (!appSessions) {
      appSessions = [];
      buckets.set(appKey, appSessions);
    }
    const lastSession = appSessions[appSessions.length - 1];
    if (lastSession && rec.ts - lastSession[lastSession.length - 1].ts <= sessionGapMs) {
      lastSession.push(rec);
    } else {
      appSessions.push([rec]);
    }
  }

  const digests: ReactionSessionDigest[] = [];
  for (const appSessions of buckets.values()) {
    for (const group of appSessions) {
      if (group.length === 0) continue;
      const first = group[0];
      const last = group[group.length - 1];
      const appIdentity = normalizeAppIdentity(first);

      // Estimate duration: span between first & last reaction, plus initial stay_sec capped at 20m
      const spanMin = Math.round((last.ts - first.ts) / 60_000);
      const leadMin = Math.min(20, Math.round((first.stay_sec || 0) / 60));
      const durationMin = Math.max(1, spanMin + (group.length === 1 ? Math.max(1, leadMin) : Math.min(5, leadMin)));

      const entityCounts = new Map<string, { label: string; count: number; engaged: boolean }>();
      const keywordCounts = new Map<string, { label: string; count: number; engaged: boolean }>();
      const rankedCandidates: Array<{
        record: ScreenReactionRecord;
        score: number;
      }> = [];

      let engagedCount = 0;

      for (let i = 0; i < group.length; i += 1) {
        const rec = group[i];
        if (rec.user_engaged) engagedCount += 1;

        const entities = extractTier1Entities(rec);
        for (const ent of entities) {
          const k = ent.toLowerCase();
          const prev = entityCounts.get(k);
          entityCounts.set(k, {
            label: prev ? prev.label : ent,
            count: (prev?.count || 0) + 1,
            engaged: Boolean(prev?.engaged || rec.user_engaged),
          });
        }

        const kws = Array.isArray(rec.keywords) ? rec.keywords : [];
        const perRecordSeen = new Set<string>();
        for (const rawKw of kws) {
          const clean = normalizeToken(rawKw);
          const k = clean.toLowerCase();
          if (isNoiseToken(clean) || k === appIdentity.toLowerCase() || perRecordSeen.has(k)) continue;
          perRecordSeen.add(k);
          const prev = keywordCounts.get(k);
          keywordCounts.set(k, {
            label: prev ? prev.label : clean,
            count: (prev?.count || 0) + 1,
            engaged: Boolean(prev?.engaged || rec.user_engaged),
          });
        }

        rankedCandidates.push({
          record: rec,
          score: scoreSalience(rec, entities, i, group.length),
        });
      }

      // Tier 1: verified entities (keep all Tier-1, sorted by engaged & frequency)
      const verifiedEntities = Array.from(entityCounts.values())
        .sort((a, b) => Number(b.engaged) - Number(a.engaged) || b.count - a.count)
        .map((e) => e.label)
        .slice(0, 6);
      const verifiedSet = new Set(verifiedEntities.map((e) => e.toLowerCase()));

      // Tier 2: cross-frame consensus keywords (count >= 2 OR user_engaged OR matched Tier-1)
      const consensusKeywords = Array.from(keywordCounts.values())
        .filter((kw) => kw.count >= 2 || kw.engaged || verifiedSet.has(kw.label.toLowerCase()))
        .sort((a, b) => Number(b.engaged) - Number(a.engaged) || b.count - a.count)
        .map((kw) => kw.label)
        .slice(0, 6);

      // Salience filter: top N distinct highlights; attach pet_reply ONLY when user_engaged (anti self-echo)
      rankedCandidates.sort((a, b) => b.score - a.score || b.record.ts - a.record.ts);
      const seenSummaries = new Set<string>();
      const highlights: ReactionSessionDigest['highlights'] = [];
      for (const item of rankedCandidates) {
        const cleanSum = item.record.summary.replace(/\s+/g, ' ').trim().slice(0, 120);
        const sig = cleanSum.slice(0, 32).toLowerCase();
        if (!cleanSum || seenSummaries.has(sig)) continue;
        seenSummaries.add(sig);
        highlights.push({
          hm: formatHongKongHm(item.record.ts),
          summary: cleanSum,
          engaged: Boolean(item.record.user_engaged),
          ...(item.record.user_engaged ? { pet_reply: item.record.reply.slice(0, 90) } : {}),
        });
        if (highlights.length >= MAX_HIGHLIGHTS_PER_SESSION) break;
      }

      digests.push({
        app_identity: appIdentity,
        start_ts: first.ts,
        end_ts: last.ts,
        start_hm: formatHongKongHm(first.ts),
        end_hm: formatHongKongHm(last.ts),
        duration_min: durationMin,
        reaction_count: group.length,
        engaged_count: engagedCount,
        verified_entities: verifiedEntities,
        consensus_keywords: consensusKeywords,
        highlights,
      });
    }
  }

  return digests
    .sort((a, b) => b.end_ts - a.end_ts)
    .slice(0, MAX_SESSIONS_RETURNED)
    .reverse();
}

export function buildDailyReactionSummaryForPrompt(
  records: ScreenReactionRecord[],
  nowMs = Date.now()
): string {
  if (!Array.isArray(records) || records.length === 0) return '';
  const todayHK = getHongKongDateFromTs(nowMs);
  const cutoff12h = nowMs - 12 * 3_600_000;
  const relevant = records.filter(
    (r) => getHongKongDateFromTs(r.ts) === todayHK || r.ts >= cutoff12h
  );
  if (relevant.length === 0) return '';

  const sessions = clusterReactionsToSessions(relevant).slice(-5);
  if (sessions.length === 0) return '';

  const lines = sessions.map((s) => {
    const timeRange = s.start_hm === s.end_hm ? s.start_hm : `${s.start_hm}-${s.end_hm}`;
    const tags = Array.from(new Set([...s.verified_entities, ...s.consensus_keywords])).slice(0, 4);
    const tagPart = tags.length > 0 ? `（${tags.join('、')}）` : '';
    const engagePart = s.engaged_count > 0 ? `，主人曾引用互動 ${s.engaged_count} 次` : '';
    return `- ${timeRange} [${s.app_identity}] 約 ${s.duration_min} 分鐘${tagPart}${engagePart}`;
  });

  return lines.join('\n').slice(0, 420);
}

export interface TopicPromotionResult {
  nextLedger: Record<string, TopicLedgerEntry>;
  promotedFacts: string[];
}

export function updateTopicLedgerAndSelectPromotions(params: {
  existingLedger: Record<string, TopicLedgerEntry>;
  sessions: ReactionSessionDigest[];
  dreamRecurringTopics: string[];
  todayHK: string;
  nowIso: string;
}): TopicPromotionResult {
  const nextLedger: Record<string, TopicLedgerEntry> = {};
  for (const [k, entry] of Object.entries(params.existingLedger || {})) {
    if (entry && typeof entry === 'object' && typeof entry.label === 'string') {
      nextLedger[k] = {
        ...entry,
        dates: Array.isArray(entry.dates) ? [...entry.dates] : [],
      };
    }
  }

  const touchEntry = (
    rawKey: string,
    label: string,
    category: TopicLedgerEntry['category'],
    reactionsDelta: number,
    engagedDelta: number
  ) => {
    const cleanLabel = normalizeToken(label).slice(0, 48);
    const key = rawKey.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key || !cleanLabel || isNoiseToken(cleanLabel)) return;

    const prev = nextLedger[key];
    const dates = new Set<string>(prev?.dates ?? []);
    dates.add(params.todayHK);

    nextLedger[key] = {
      key,
      label: prev ? prev.label : cleanLabel,
      category: prev ? prev.category : category,
      dates: Array.from(dates).sort().slice(-14),
      engaged_count: (prev?.engaged_count || 0) + engagedDelta,
      total_reactions: (prev?.total_reactions || 0) + reactionsDelta,
      promoted_to_mem0: prev?.promoted_to_mem0 ?? false,
      promoted_at: prev?.promoted_at,
      last_seen_at: params.nowIso,
    };
  };

  // 1. Register verified session apps & entities (hard evidence)
  for (const s of params.sessions) {
    if (s.reaction_count >= 2 || s.engaged_count >= 1 || s.duration_min >= 15) {
      touchEntry(`app::${s.app_identity}`, `經常遊玩／使用「${s.app_identity}」`, 'app', s.reaction_count, s.engaged_count);
    }
    for (const ent of s.verified_entities.slice(0, 4)) {
      touchEntry(
        `entity::${s.app_identity}::${ent}`,
        `喺「${s.app_identity}」常見／關注對象：${ent}`,
        'entity',
        s.reaction_count,
        s.engaged_count
      );
    }
  }

  // 2. Register LLM-normalized recurring topics from DreamService
  for (const topic of params.dreamRecurringTopics.slice(0, 5)) {
    const clean = normalizeToken(topic);
    if (!clean || clean.length < 3) continue;
    touchEntry(`topic::${clean}`, clean, 'topic', 1, 0);
  }

  // 3. Multi-day promotion gate: require >= 2 distinct dates OR strong engagement (>= 2 quotes & >= 3 reactions)
  const promotedFacts: string[] = [];
  for (const entry of Object.values(nextLedger)) {
    if (entry.promoted_to_mem0) continue;
    const seenMultiDay = entry.dates.length >= 2 && (entry.total_reactions >= 2 || entry.category === 'topic');
    const stronglyEngaged = entry.engaged_count >= 2 && entry.total_reactions >= 3;
    if (seenMultiDay || stronglyEngaged) {
      entry.promoted_to_mem0 = true;
      entry.promoted_at = params.nowIso;
      promotedFacts.push(
        `${entry.label}（近期共出現於 ${entry.dates.length} 日，累計互動 ${entry.engaged_count} 次）`
      );
      if (promotedFacts.length >= 3) break;
    }
  }

  return { nextLedger, promotedFacts };
}

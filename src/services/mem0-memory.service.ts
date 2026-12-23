import type { ChatTurn } from '../types';
import type { StateService } from './redis-state.service';

export interface Mem0Snapshot {
  memories: string[];
  synced_at: number;
  total_count: number;
  truncated: boolean;
}

export interface Mem0ListResult {
  ok: boolean;
  status: number;
  memories: string[];
  totalCount: number;
  truncated: boolean;
}

const MEM0_SNAPSHOT_KEY_PREFIX = 'mem0_snapshot:';
const MEM0_SYNC_BACKOFF_KEY_PREFIX = 'mem0_sync_backoff:';
const MEM0_DAILY_RETRIEVAL_KEY_PREFIX = 'mem0_ret_daily:';
const MEM0_CIRCUIT_KEY = 'mem0_ret_circuit_open';

const MEM0_SNAPSHOT_TTL_SEC = 172800; // 48 小時硬 TTL（比 24 小時軟更新長，確保降級仍有舊快照可用）
const MEM0_SNAPSHOT_MAX_AGE_MS = 24 * 3_600_000;
const MEM0_DAILY_RETRIEVAL_LIMIT = 3; // 每日全 org 最多 3 次 Retrieval（正常每日 1 次 ≈ 30 次／月）
const MEM0_CIRCUIT_OPEN_TTL_SEC = 21600; // 遇到 402 / 429 熔斷 6 小時
const MEM0_ERROR_BACKOFF_TTL_SEC = 1800; // 其他網路錯誤／逾時冷卻 30 分鐘
const MEM0_LIST_PAGE_SIZE = 100;

const CJK_STOP_CHARS = new Set([
  '我', '你', '佢', '哋', '嘅', '喺', '咗', '緊', '過', '啲', '唔', '冇', '無', '有', '係',
  '乜', '咩', '呢', '嗰', '呀', '啦', '喎', '㗎', '囉', '啫', '吖', '嗎', '吧', '啊', '哦',
  '喔', '嗯', '同', '和', '與', '跟', '及', '或', '但', '而', '就', '都', '也', '仲', '再',
  '又', '先', '才', '真', '好', '要', '想', '會', '能', '可', '以', '去', '來', '嚟', '到',
  '個', '條', '件', '隻', '次', '下', '點', '樣', '的', '了', '在', '是', '這', '那', '什',
  '麼', '怎', '沒', '很', '太', '更', '最', '幫', '給', '俾', '對', '於', '把', '被', '讓',
]);

const CJK_STOP_WORDS = new Set([
  '主人', '桌寵', '傳送', '貼圖', '什麼', '怎麼', '沒有', '可以', '幫我', '今日', '而家',
  '頭先', '之前', '上次', '最近', '記唔', '唔記', '記得', '電腦', '畫面', '知道', '覺得',
]);

const LATIN_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'what', 'when', 'where',
  'your', 'about', 'into', 'just', 'like', 'will', 'can', 'not', 'are', 'was', 'were',
  'you', 'yes', 'nope', 'okay', 'ok', 'hi', 'hey', 'hello', 'thx', 'thanks',
]);

const BROAD_MEMORY_QUERY_PATTERN =
  /記得我|關於我|我係咩人|我鍾意咩|我喜歡什麼|我偏好|我的資料|對我嘅印象|what do you remember|about me|my profile/i;

const MEMORY_FACT_CUE_PATTERN =
  /記住|記得|鍾意|唔鍾意|喜歡|不喜歡|討厭|最愛|偏好|習慣|敏感|過敏|戒口|唔食|生日|住喺|居住|工作|職業|叫我|我叫|我係|我做|養咗|有隻|買咗|改用|搬去|目標|計畫|計劃|prefer|like|hate|allergic|birthday|live in|work as|my name|remember/i;

const TRIVIAL_CHAT_PATTERN =
  /^(?:hi|hello|hey|yo|ok+|okay|yep|yes|no|nope|thx|thanks|ty|gg|gj|wp|nice|cool|lol|lmao|haha+|xd+|bye|gn|gm|早安|早晨|晚安|晏晝好|哈+|呵+|嘻+|哦+|喔+|嗯+|唔+|好呀|好啦|好嘅|好的|好|係呀|係|收到|知道|得|明|明白|冇問題|無問題|多謝|唔該|謝謝|拜拜|再見|ok啦|係咪|真係|正呀|正|笑死|救命|好攰|好眼瞓|頂唔順|慘|加油|辛苦晒|繼續)+$/i;

const NOISE_STRIP_PATTERN = /[\s\p{P}\p{S}]+/gu;
const MEANINGFUL_CHAR_STRIP_PATTERN = /[\s。，！？,.!?~～…、；：「」『』()（）【】[\]{}"'`]+/g;

function getHongKongDate(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function dedupeMemories(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
  }
  return result;
}

export function shouldPersistMemoryTurn(rawContent: string): boolean {
  const trimmed = rawContent.trim();
  if (!trimmed) return false;

  const normalizedForTrivial = trimmed.replace(NOISE_STRIP_PATTERN, '').toLowerCase();
  if (!normalizedForTrivial) return false;

  const meaningfulLen = trimmed.replace(MEANINGFUL_CHAR_STRIP_PATTERN, '').length;
  if (MEMORY_FACT_CUE_PATTERN.test(trimmed) && meaningfulLen >= 4) {
    return true;
  }

  if (TRIVIAL_CHAT_PATTERN.test(normalizedForTrivial)) {
    return false;
  }

  return meaningfulLen >= 8;
}

export function rankMemoriesLocally(memories: string[], query: string, limit = 5): string[] {
  if (!Array.isArray(memories) || memories.length === 0 || limit <= 0) return [];
  const normalizedQuery = query.toLowerCase().trim();
  if (!normalizedQuery) return [];

  const tokenWeights = new Map<string, number>();

  const latinTokens = normalizedQuery.match(/[a-z0-9][a-z0-9._+-]{1,}/g) ?? [];
  for (const token of latinTokens) {
    if (LATIN_STOP_WORDS.has(token)) continue;
    tokenWeights.set(token, Math.max(tokenWeights.get(token) ?? 0, 4));
  }

  const cjkRuns = normalizedQuery.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    const chars = Array.from(run);
    for (let i = 0; i <= chars.length - 2; i += 1) {
      const c1 = chars[i];
      const c2 = chars[i + 1];
      const bigram = c1 + c2;
      if (CJK_STOP_WORDS.has(bigram) || (CJK_STOP_CHARS.has(c1) && CJK_STOP_CHARS.has(c2))) {
        continue;
      }
      tokenWeights.set(bigram, Math.max(tokenWeights.get(bigram) ?? 0, 2));
    }
    for (let i = 0; i <= chars.length - 3; i += 1) {
      const c1 = chars[i];
      const c2 = chars[i + 1];
      const c3 = chars[i + 2];
      const trigram = c1 + c2 + c3;
      if (
        CJK_STOP_WORDS.has(trigram) ||
        (CJK_STOP_CHARS.has(c1) && CJK_STOP_CHARS.has(c2) && CJK_STOP_CHARS.has(c3))
      ) {
        continue;
      }
      tokenWeights.set(trigram, Math.max(tokenWeights.get(trigram) ?? 0, 3));
    }
  }

  const scored: Array<{ memory: string; score: number; index: number }> = [];
  if (tokenWeights.size > 0) {
    for (let i = 0; i < memories.length; i += 1) {
      const mem = memories[i];
      if (typeof mem !== 'string' || !mem.trim()) continue;
      const memLower = mem.toLowerCase();
      let score = 0;
      for (const [token, weight] of tokenWeights.entries()) {
        if (memLower.includes(token)) {
          score += weight;
        }
      }
      if (score > 0) {
        scored.push({ memory: mem, score, index: i });
      }
    }
  }

  if (scored.length === 0) {
    if (BROAD_MEMORY_QUERY_PATTERN.test(normalizedQuery)) {
      return memories.slice(0, limit);
    }
    return [];
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
  return scored.slice(0, limit).map((item) => item.memory);
}

export class MemoryService {
  constructor(private apiKey: string) {}

  async searchMemories(
    userId: string,
    query: string,
    options?: { signal?: AbortSignal; topK?: number }
  ): Promise<string[]> {
    if (!this.apiKey) return [];
    const res = await fetch('https://api.mem0.ai/v3/memories/search/', {
      method: 'POST',
      headers: {
        Authorization: `Token ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query,
        filters: { user_id: userId },
        top_k: options?.topK ?? 5,
      }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: Array<{ memory?: string }> };
    return dedupeMemories((data.results ?? []).map((item) => item.memory ?? ''));
  }

  async listAllMemories(
    userId: string,
    options?: { signal?: AbortSignal; pageSize?: number }
  ): Promise<Mem0ListResult> {
    if (!this.apiKey) {
      return { ok: false, status: 0, memories: [], totalCount: 0, truncated: false };
    }
    const pageSize = Math.max(10, Math.min(100, options?.pageSize ?? MEM0_LIST_PAGE_SIZE));
    const res = await fetch(`https://api.mem0.ai/v3/memories/?page=1&page_size=${pageSize}`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        filters: { user_id: userId },
      }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, memories: [], totalCount: 0, truncated: false };
    }

    const data = (await res.json()) as
      | Array<{ memory?: string }>
      | { count?: number; next?: string | null; results?: Array<{ memory?: string }> };
    const rawItems = Array.isArray(data) ? data : data.results ?? [];
    const memories = dedupeMemories(rawItems.map((item) => item.memory ?? ''));
    const totalCount =
      !Array.isArray(data) && typeof data.count === 'number' ? data.count : memories.length;
    const truncated =
      (!Array.isArray(data) && Boolean(data.next)) || totalCount > rawItems.length;

    return {
      ok: true,
      status: res.status,
      memories,
      totalCount,
      truncated,
    };
  }

  async syncSnapshot(
    userId: string,
    stateSvc: StateService,
    options?: { maxAgeMs?: number; dailyLimit?: number; timeoutMs?: number }
  ): Promise<Mem0Snapshot | null> {
    if (!this.apiKey) return null;
    const snapshotKey = `${MEM0_SNAPSHOT_KEY_PREFIX}${userId}`;
    const maxAgeMs = options?.maxAgeMs ?? MEM0_SNAPSHOT_MAX_AGE_MS;
    const existing = await stateSvc.getCachedJson<Mem0Snapshot>(snapshotKey);

    if (
      existing &&
      Array.isArray(existing.memories) &&
      typeof existing.synced_at === 'number' &&
      Date.now() - existing.synced_at < maxAgeMs
    ) {
      return existing;
    }

    const circuitOpen = await stateSvc.getCachedJson<number>(MEM0_CIRCUIT_KEY);
    if (circuitOpen) {
      return existing ?? null;
    }

    const backoffKey = `${MEM0_SYNC_BACKOFF_KEY_PREFIX}${userId}`;
    const inBackoff = await stateSvc.getCachedJson<number>(backoffKey);
    if (inBackoff) {
      return existing ?? null;
    }

    const dailyLimit = options?.dailyLimit ?? MEM0_DAILY_RETRIEVAL_LIMIT;
    const dailyKey = `${MEM0_DAILY_RETRIEVAL_KEY_PREFIX}${getHongKongDate()}`;
    const usedToday = await stateSvc.getCounter(dailyKey);
    if (usedToday >= dailyLimit) {
      return existing ?? null;
    }

    const reservedSlot = await stateSvc.incrementCounter(dailyKey, MEM0_SNAPSHOT_TTL_SEC);
    if (reservedSlot > dailyLimit) {
      return existing ?? null;
    }

    try {
      const timeoutMs = options?.timeoutMs ?? 4000;
      const listRes = await this.listAllMemories(userId, {
        signal: AbortSignal.timeout(timeoutMs),
        pageSize: MEM0_LIST_PAGE_SIZE,
      });

      if (listRes.status === 402 || listRes.status === 429) {
        await stateSvc.setCachedJson(MEM0_CIRCUIT_KEY, listRes.status, MEM0_CIRCUIT_OPEN_TTL_SEC);
        return existing ?? null;
      }

      if (!listRes.ok) {
        await stateSvc.setCachedJson(backoffKey, Date.now(), MEM0_ERROR_BACKOFF_TTL_SEC);
        return existing ?? null;
      }

      const nextSnapshot: Mem0Snapshot = {
        memories: listRes.memories,
        synced_at: Date.now(),
        total_count: listRes.totalCount,
        truncated: listRes.truncated,
      };
      await stateSvc.setCachedJson(snapshotKey, nextSnapshot, MEM0_SNAPSHOT_TTL_SEC);
      return nextSnapshot;
    } catch {
      await stateSvc.setCachedJson(backoffKey, Date.now(), MEM0_ERROR_BACKOFF_TTL_SEC);
      return existing ?? null;
    }
  }

  async getMemoriesFromSnapshot(
    userId: string,
    query: string,
    options: {
      stateSvc: StateService;
      limit?: number;
      allowLazySync?: boolean;
      timeoutMs?: number;
    }
  ): Promise<string[]> {
    if (!this.apiKey) return [];
    const snapshotKey = `${MEM0_SNAPSHOT_KEY_PREFIX}${userId}`;
    let snapshot = await options.stateSvc.getCachedJson<Mem0Snapshot>(snapshotKey);

    const isFresh =
      snapshot &&
      Array.isArray(snapshot.memories) &&
      typeof snapshot.synced_at === 'number' &&
      Date.now() - snapshot.synced_at < MEM0_SNAPSHOT_MAX_AGE_MS;

    if (!isFresh && options.allowLazySync) {
      snapshot = await this.syncSnapshot(userId, options.stateSvc, {
        maxAgeMs: MEM0_SNAPSHOT_MAX_AGE_MS,
        timeoutMs: options.timeoutMs ?? 2000,
      });
    }

    const memories = snapshot && Array.isArray(snapshot.memories) ? snapshot.memories : [];
    return rankMemoriesLocally(memories, query, options.limit ?? 5);
  }

  async appendFactsToSnapshot(
    userId: string,
    stateSvc: StateService,
    facts: string[]
  ): Promise<void> {
    if (facts.length === 0) return;
    const snapshotKey = `${MEM0_SNAPSHOT_KEY_PREFIX}${userId}`;
    const existing = await stateSvc.getCachedJson<Mem0Snapshot>(snapshotKey);
    if (!existing || !Array.isArray(existing.memories)) return;

    const merged = dedupeMemories([...facts, ...existing.memories]).slice(0, 120);
    await stateSvc.setCachedJson(
      snapshotKey,
      {
        ...existing,
        memories: merged,
        total_count: Math.max(existing.total_count || 0, merged.length),
      },
      MEM0_SNAPSHOT_TTL_SEC
    );
  }

  async addMemory(
    userId: string,
    messages: ChatTurn[],
    options?: { signal?: AbortSignal }
  ): Promise<boolean> {
    if (!this.apiKey || messages.length === 0) return false;
    try {
      const res = await fetch('https://api.mem0.ai/v3/memories/add/', {
        method: 'POST',
        headers: {
          Authorization: `Token ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user_id: userId, messages }),
        ...(options?.signal ? { signal: options.signal } : {}),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

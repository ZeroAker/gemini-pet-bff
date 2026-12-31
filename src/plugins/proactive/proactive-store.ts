/**
 * Layered persistence adapter for proactive schedules:
 * Redis (`stateSvc`) -> Workers KV -> Workers Cache -> in-memory fallback Map.
 */
import {
  createInitialStore,
  sanitizeStore,
  type ProactiveUserStore,
} from './proactive-schedule';

interface KvNamespaceLike {
  get: (key: string) => Promise<string | null>;
  put: (key: string, value: string) => Promise<unknown>;
}

interface CacheLike {
  match: (request: Request | string) => Promise<Response | undefined>;
  put: (request: Request | string, response: Response) => Promise<void>;
}

const MEMORY_STORE = new Map<string, ProactiveUserStore>();

function isKvLike(candidate: unknown): candidate is KvNamespaceLike {
  if (!candidate || typeof candidate !== 'object') return false;
  const rec = candidate as Record<string, unknown>;
  return typeof rec.get === 'function' && typeof rec.put === 'function';
}

function extractKvFromContext(ctx: { userId: string }): KvNamespaceLike | null {
  const raw = ctx as unknown as Record<string, unknown>;
  const directCandidates = [raw.kv, raw.store, raw.PET_KV, raw.KV];
  for (const item of directCandidates) {
    if (isKvLike(item)) return item;
  }
  if (raw.env && typeof raw.env === 'object') {
    const envRec = raw.env as Record<string, unknown>;
    for (const val of Object.values(envRec)) {
      if (isKvLike(val)) return val;
    }
  }
  return null;
}

function getWorkersCache(): CacheLike | null {
  const g = globalThis as unknown as {
    caches?: { default?: CacheLike };
  };
  if (g.caches && g.caches.default) {
    return g.caches.default;
  }
  return null;
}

function buildStorageKey(userId: string): string {
  return `pet_proactive_messages_v1:${userId || 'default'}`;
}

function buildCacheUrl(userId: string): string {
  return `https://proactive-store.internal/v1/${encodeURIComponent(userId || 'default')}`;
}

function extractStateSvcFromContext(ctx: { userId: string }): {
  getProactiveStore?: <T = unknown>(userId: string) => Promise<T | null>;
  saveProactiveStore?: (userId: string, store: unknown) => Promise<void>;
} | null {
  const raw = ctx as unknown as {
    stateSvc?: {
      getProactiveStore?: <T = unknown>(userId: string) => Promise<T | null>;
      saveProactiveStore?: (userId: string, store: unknown) => Promise<void>;
    };
  };
  if (raw?.stateSvc && typeof raw.stateSvc.getProactiveStore === 'function') {
    return raw.stateSvc;
  }
  return null;
}

export async function loadUserStore(
  userId: string,
  ctx: { userId: string }
): Promise<ProactiveUserStore> {
  const stateSvc = extractStateSvcFromContext(ctx);
  if (stateSvc?.getProactiveStore) {
    try {
      const redisRaw = await stateSvc.getProactiveStore<unknown>(userId);
      if (redisRaw) {
        const parsed = sanitizeStore(redisRaw, userId);
        MEMORY_STORE.set(userId, parsed);
        return parsed;
      }
    } catch {
      // fallback to kv / cache / memory
    }
  }

  const key = buildStorageKey(userId);
  const kv = extractKvFromContext(ctx);
  if (kv) {
    try {
      const rawText = await kv.get(key);
      if (rawText) {
        const parsed = sanitizeStore(JSON.parse(rawText), userId);
        MEMORY_STORE.set(userId, parsed);
        return parsed;
      }
    } catch {
      // fallback to cache or memory
    }
  }

  const cache = getWorkersCache();
  if (cache) {
    try {
      const cachedRes = await cache.match(buildCacheUrl(userId));
      if (cachedRes) {
        const rawText = await cachedRes.text();
        const parsed = sanitizeStore(JSON.parse(rawText), userId);
        MEMORY_STORE.set(userId, parsed);
        return parsed;
      }
    } catch {
      // fallback to memory
    }
  }

  const existing = MEMORY_STORE.get(userId);
  if (existing) {
    return existing;
  }

  const initial = createInitialStore(userId);
  await saveUserStore(initial, ctx);
  return initial;
}

export async function saveUserStore(
  store: ProactiveUserStore,
  ctx: { userId: string }
): Promise<void> {
  store.updatedAt = new Date().toISOString();
  MEMORY_STORE.set(store.userId, store);

  const stateSvc = extractStateSvcFromContext(ctx);
  if (stateSvc?.saveProactiveStore) {
    try {
      await stateSvc.saveProactiveStore(store.userId, store);
    } catch {
      // ignore redis write failure and continue fallback writes
    }
  }

  const serialized = JSON.stringify(store);

  const cache = getWorkersCache();
  if (cache) {
    try {
      const res = new Response(serialized, {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'max-age=31536000',
        },
      });
      await cache.put(buildCacheUrl(store.userId), res);
    } catch {
      // ignore cache write failure
    }
  }

  const kv = extractKvFromContext(ctx);
  if (kv) {
    try {
      await kv.put(buildStorageKey(store.userId), serialized);
    } catch {
      // ignore kv write failure
    }
  }
}

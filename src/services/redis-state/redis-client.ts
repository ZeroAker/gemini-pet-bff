/**
 * Low-level Upstash Redis REST HTTP client with generic lock, cache, and counter primitives.
 * Shared transport used by domain store modules under src/services/redis-state/.
 */

export class RedisClient {
  constructor(
    private readonly url: string,
    private readonly token: string
  ) {}

  async command<T>(args: (string | number)[]): Promise<T> {
    if (!this.url || !this.token) return null as T;
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
    const data = (await res.json()) as { result: T };
    return data.result;
  }

  async acquireNamedLock(key: string, ttlSec: number): Promise<boolean> {
    const res = await this.command<string | null>(['SET', key, '1', 'EX', ttlSec, 'NX']);
    return res === 'OK';
  }

  async releaseNamedLock(key: string): Promise<void> {
    await this.command(['DEL', key]);
  }

  async getCachedJson<T>(key: string): Promise<T | null> {
    const raw = await this.command<string | null>(['GET', key]);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setCachedJson<T>(key: string, value: T, ttlSec: number): Promise<void> {
    const safeTtl = Math.max(10, Math.min(604800, Math.round(ttlSec)));
    await this.command(['SET', key, JSON.stringify(value), 'EX', safeTtl]);
  }

  async getCounter(key: string): Promise<number> {
    const res = await this.command<string | number | null>(['GET', key]);
    if (typeof res === 'number' && Number.isFinite(res)) return res;
    if (typeof res === 'string') {
      const parsed = Number.parseInt(res, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }

  async incrementCounter(key: string, ttlSec = 172800): Promise<number> {
    const count = await this.command<number | null>(['INCR', key]);
    const numeric = typeof count === 'number' && Number.isFinite(count) ? count : 0;
    if (numeric === 1) {
      const safeTtl = Math.max(10, Math.min(604800, Math.round(ttlSec)));
      await this.command(['EXPIRE', key, safeTtl]);
    }
    return numeric;
  }
}

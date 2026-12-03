import type { Context, Next } from 'hono';
import type { Env } from '../types';

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isDesktopClientAuthorized(c: Context<{ Bindings: Env }>): boolean {
  const expected = (c.env.DESKTOP_IPC_SECRET || '').trim();
  if (!expected) return false;
  const actual = (c.req.header('X-Desktop-Client-Secret') || '').trim();
  return timingSafeEqualStr(actual, expected);
}

/**
 * 驗證 Bearer Token 中介軟體：
 * - `/v1/pet/interact` 失敗時回傳 200 診斷訊息以相容前端對話氣泡顯示
 * - 其餘受保護路由失敗時回傳 401 Unauthorized
 */
export async function requireBffAuth(c: Context<{ Bindings: Env }>, next: Next) {
  const auth = c.req.header('Authorization');
  if (auth !== `Bearer ${c.env.BFF_ACCESS_TOKEN}`) {
    if (c.req.path === '/v1/pet/interact') {
      return c.json({ reply: '⚠️ 診斷錯誤：Authorization Token 不符' }, 200);
    }
    return c.json({ error: 'Unauthorized' }, 401);
  }
  await next();
}

/**
 * 僅允許已注入 DESKTOP_IPC_SECRET 之授權 Desktop Client 呼叫
 */
export async function requireDesktopClient(c: Context<{ Bindings: Env }>, next: Next) {
  if (!isDesktopClientAuthorized(c)) {
    return c.json(
      { ok: false, error: 'Forbidden: 此端點僅限授權 Desktop Client 操作' },
      403
    );
  }
  await next();
}

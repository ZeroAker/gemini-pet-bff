import type { StateService } from '../services';
import { WebSearchService, type SearchFreshness } from '../services/web-search.service';
import type { Env, PluginTool } from '../types';
import { SelfUpgradeService } from '../upgrader';

const FETCH_WEBPAGE_TIMEOUT_MS = 8_000;

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '::1' ||
    h === '0.0.0.0' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.localhost')
  ) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^0\./.test(h)) {
    return true;
  }
  const match172 = h.match(/^172\.(\d+)\./);
  if (match172) {
    const second = Number.parseInt(match172[1], 10);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^(fc|fd)[0-9a-f]{2}:/i.test(h) || /^fe80:/i.test(h)) {
    return true;
  }
  return false;
}

export interface BuiltinToolContext {
  userId: string;
  stateSvc: StateService;
  env: Env;
  waitUntil?: (p: Promise<unknown>) => void;
}

export async function executeBuiltinTool(
  name: string,
  args: Record<string, unknown>,
  ctx: BuiltinToolContext,
  installedPlugins: PluginTool[]
): Promise<Record<string, unknown> | null> {
  if (name === 'get_current_time') {
    const formatted = new Intl.DateTimeFormat('zh-HK', {
      timeZone: 'Asia/Hong_Kong',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());
    return { current_time: formatted, timezone: 'Asia/Hong_Kong (UTC+8)' };
  }

  if (name === 'manage_todos') {
    const action = String(args.action || 'list');
    const todos = await ctx.stateSvc.getTodos(ctx.userId);
    if (action === 'list') return { todos, count: todos.length };
    if (action === 'add') {
      const text = String(args.text || '').trim();
      if (!text) return { error: '缺少待辦內容 text' };
      const newItem = {
        id: String(Date.now()).slice(-4),
        text,
        done: false,
        created_at: new Date().toISOString(),
      };
      todos.push(newItem);
      await ctx.stateSvc.saveTodos(ctx.userId, todos);
      return { status: 'added', item: newItem };
    }
    if (action === 'complete') {
      const id = String(args.id || '');
      const target = todos.find((t) => t.id === id);
      if (!target) return { error: `找不到 ID 為 ${id} 的待辦事項`, todos };
      target.done = true;
      await ctx.stateSvc.saveTodos(ctx.userId, todos);
      return { status: 'completed', item: target };
    }
    if (action === 'delete') {
      const id = String(args.id || '');
      const filtered = todos.filter((t) => t.id !== id);
      await ctx.stateSvc.saveTodos(ctx.userId, filtered);
      return { status: 'deleted', remaining: filtered.length };
    }
    return { error: `不支援的 action: ${action}` };
  }

  if (name === 'web_search') {
    const query = String(args.query || '').trim();
    if (!query) return { ok: false, error: '請提供搜尋關鍵字 query' };
    const rawFreshness = String(args.freshness || 'any').trim().toLowerCase();
    const freshness: SearchFreshness =
      rawFreshness === 'realtime' || rawFreshness === 'recent' ? rawFreshness : 'any';
    const rawMax = Number(args.max_results);
    const maxResults = Number.isFinite(rawMax) ? Math.max(1, Math.min(8, Math.round(rawMax))) : 5;
    const searchSvc = new WebSearchService(ctx.env);
    const searchRes = await searchSvc.search({
      query,
      freshness,
      maxResults,
      stateSvc: ctx.stateSvc,
      waitUntil: ctx.waitUntil,
    });
    return searchRes as unknown as Record<string, unknown>;
  }

  if (name === 'fetch_webpage') {
    const rawUrl = String(args.url || '').trim();
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return { error: '無效的網址格式' };
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return { error: '僅支援 http:// 或 https:// 網址' };
    }
    if (isBlockedPrivateHost(parsedUrl.hostname)) {
      return { error: '安全攔截：禁止存取本機或內網位址' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_WEBPAGE_TIMEOUT_MS);
    try {
      const res = await fetch(parsedUrl.toString(), {
        headers: {
          'User-Agent': 'GeminiPetAgent/1.0',
          Accept: 'text/html, text/plain, application/json;q=0.9, */*;q=0.1',
        },
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!res.ok) return { error: `無法存取網頁，狀態碼 ${res.status}` };
      const finalUrl = res.url || parsedUrl.toString();
      try {
        const finalParsed = new URL(finalUrl);
        if (isBlockedPrivateHost(finalParsed.hostname)) {
          return { error: '安全攔截：重導向目標屬於本機或內網位址' };
        }
      } catch {
        // ignore invalid finalUrl parse
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/') &&
        !contentType.includes('json') &&
        !contentType.includes('xml')
      ) {
        return { error: `不支援讀取非文字類型的頁面內容 (${contentType.split(';')[0]})` };
      }

      const rawText = (await res.text()).slice(0, 120_000);
      const cleanText = rawText
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 3500);
      return { url: finalUrl, content_excerpt: cleanText };
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? '讀取網頁逾時（超過 8 秒）'
          : err instanceof Error
            ? err.message
            : String(err);
      return { error: `讀取網頁失敗：${msg}` };
    } finally {
      clearTimeout(timer);
    }
  }

  if (name === 'request_self_upgrade') {
    const instruction = String(args.instruction || '').trim();
    if (!instruction) return { error: '請提供具體的升級需求說明' };

    const upgrader = new SelfUpgradeService(ctx.env);
    return await upgrader.dispatchUpgradeJob(ctx.userId, instruction, ctx.stateSvc);
  }

  if (name === 'check_upgrade_status') {
    const latest = await ctx.stateSvc.getUpgradeStatus(ctx.userId);
    return {
      latest_upgrade: latest || '尚無升級紀錄',
      installed_custom_plugins: installedPlugins.map((p) => ({
        name: p.declaration.name,
        description: p.declaration.description,
      })),
    };
  }

  if (name === 'skill_view') {
    const skillName = String(args.name || '').trim().toLowerCase();
    if (!skillName) {
      const all = await ctx.stateSvc.getSkills(ctx.userId);
      return { error: '請提供技能名稱 name', available_skills: Object.keys(all) };
    }
    const found = await ctx.stateSvc.getSkill(ctx.userId, skillName);
    if (!found) {
      const all = await ctx.stateSvc.getSkills(ctx.userId);
      return {
        ok: false,
        error: `找不到技能「${skillName}」`,
        available_skills: Object.keys(all),
      };
    }
    return { ok: true, skill: found };
  }

  if (name === 'skill_manage') {
    const action = String(args.action || 'list').trim().toLowerCase();
    if (action === 'list') {
      const all = await ctx.stateSvc.getSkills(ctx.userId);
      const list = Object.values(all).map((s) => ({
        name: s.name,
        description: s.description,
        tags: s.tags ?? [],
        updated_at: s.updated_at,
      }));
      return { ok: true, count: list.length, skills: list };
    }

    if (action === 'create') {
      const skillName = String(args.name || '').trim().toLowerCase();
      const description = String(args.description || '').trim();
      const content = String(args.content || '').trim();
      const rawTags = args.tags;
      const tags = Array.isArray(rawTags)
        ? rawTags.map((t) => String(t).trim()).filter(Boolean)
        : typeof rawTags === 'string'
          ? rawTags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          : undefined;
      return await ctx.stateSvc.upsertSkill(ctx.userId, {
        name: skillName,
        description,
        content,
        tags,
      });
    }

    if (action === 'patch') {
      const skillName = String(args.name || '').trim().toLowerCase();
      const search = typeof args.search === 'string' ? args.search : '';
      const replace = typeof args.replace === 'string' ? args.replace : '';
      return await ctx.stateSvc.patchSkill(ctx.userId, skillName, search, replace);
    }

    if (action === 'delete') {
      const skillName = String(args.name || '').trim().toLowerCase();
      return await ctx.stateSvc.deleteSkill(ctx.userId, skillName);
    }

    return { ok: false, error: `不支援的 skill_manage action: ${action}` };
  }

  return null;
}

/**
 * Procedural skill (SOP) store with naming, quota, and prompt-injection validation.
 * Owns Redis key: skills:*.
 */
import type { PetSkill } from '../../types';
import type { RedisClient } from './redis-client';

const SKILL_NAME_PATTERN = /^[a-z0-9-]{2,40}$/;
const MAX_SKILLS_PER_USER = 30;
const MAX_SKILL_DESC_LEN = 80;
const MAX_SKILL_CONTENT_LEN = 2000;
const MAX_SKILL_TAGS = 5;
const SKILL_INJECTION_PATTERN =
  /ignore\s+previous|system\s*prompt|responseMimeType|functionCall|developer\s*instruction|忽略以上|覆蓋系統|輸出格式改為|不可變核心協議/i;

export class SkillsStore {
  constructor(private readonly redis: RedisClient) {}

  async getSkills(userId: string): Promise<Record<string, PetSkill>> {
    const raw = await this.redis.command<string | null>(['GET', `skills:${userId}`]);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as Record<string, PetSkill>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed;
    } catch {
      return {};
    }
  }

  async saveSkills(userId: string, skills: Record<string, PetSkill>): Promise<void> {
    await this.redis.command(['SET', `skills:${userId}`, JSON.stringify(skills)]);
  }

  async getSkill(userId: string, name: string): Promise<PetSkill | null> {
    const key = name.trim().toLowerCase();
    if (!key) return null;
    const skills = await this.getSkills(userId);
    return skills[key] ?? null;
  }

  async upsertSkill(
    userId: string,
    skill: Omit<PetSkill, 'updated_at'>
  ): Promise<{ ok: boolean; skill?: PetSkill; error?: string }> {
    const name = String(skill.name || '').trim().toLowerCase();
    if (!SKILL_NAME_PATTERN.test(name)) {
      return {
        ok: false,
        error: '技能名稱格式不合法，僅允許小寫英文、數字與連字號（長度 2~40 字元，^[a-z0-9-]{2,40}$）',
      };
    }

    const description = String(skill.description || '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim();
    if (!description) {
      return { ok: false, error: '請提供技能簡介 description' };
    }
    if (description.length > MAX_SKILL_DESC_LEN) {
      return { ok: false, error: `技能簡介超過上限（最多 ${MAX_SKILL_DESC_LEN} 字）` };
    }

    const content = String(skill.content || '').trim();
    if (!content) {
      return { ok: false, error: '請提供技能 SOP 內容 content' };
    }
    if (content.length > MAX_SKILL_CONTENT_LEN) {
      return { ok: false, error: `技能內容超過上限（最多 ${MAX_SKILL_CONTENT_LEN} 字）` };
    }

    const tags = Array.isArray(skill.tags)
      ? Array.from(
          new Set(
            skill.tags
              .map((t) => String(t).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 24))
              .filter(Boolean)
          )
        ).slice(0, MAX_SKILL_TAGS)
      : [];

    if (
      SKILL_INJECTION_PATTERN.test(description) ||
      SKILL_INJECTION_PATTERN.test(content) ||
      tags.some((t) => SKILL_INJECTION_PATTERN.test(t))
    ) {
      return {
        ok: false,
        error: '安全攔截：技能內容包含疑似覆蓋系統提示或修改輸出格式之禁用字眼',
      };
    }

    const skills = await this.getSkills(userId);
    if (!skills[name] && Object.keys(skills).length >= MAX_SKILLS_PER_USER) {
      return {
        ok: false,
        error: `技能數量已達上限（最多 ${MAX_SKILLS_PER_USER} 個），請先刪除舊技能`,
      };
    }

    const saved: PetSkill = {
      name,
      description,
      content,
      ...(tags.length > 0 ? { tags } : {}),
      updated_at: new Date().toISOString(),
    };
    skills[name] = saved;
    await this.saveSkills(userId, skills);
    return { ok: true, skill: saved };
  }

  async patchSkill(
    userId: string,
    name: string,
    search: string,
    replace: string
  ): Promise<{ ok: boolean; skill?: PetSkill; error?: string }> {
    const key = String(name || '').trim().toLowerCase();
    if (!key) {
      return { ok: false, error: '請提供要修補的技能名稱 name' };
    }
    if (!search) {
      return { ok: false, error: '請提供非空的 search 原文片段' };
    }

    const skills = await this.getSkills(userId);
    const existing = skills[key];
    if (!existing) {
      return { ok: false, error: `找不到技能「${key}」` };
    }

    const firstIdx = existing.content.indexOf(search);
    if (firstIdx === -1) {
      return {
        ok: false,
        error: `在技能「${key}」中找不到指定的 search 片段，請先呼叫 skill_view 確認原文`,
      };
    }
    const secondIdx = existing.content.indexOf(search, firstIdx + 1);
    if (secondIdx !== -1) {
      return {
        ok: false,
        error: `search 片段在技能「${key}」中出現超過一次，請包含更多前後文以確保唯一匹配`,
      };
    }

    const nextContent =
      existing.content.slice(0, firstIdx) +
      replace +
      existing.content.slice(firstIdx + search.length);

    if (nextContent.trim().length === 0) {
      return { ok: false, error: '修補後的技能內容不可為空' };
    }
    if (nextContent.length > MAX_SKILL_CONTENT_LEN) {
      return { ok: false, error: `修補後的技能內容超過上限（最多 ${MAX_SKILL_CONTENT_LEN} 字）` };
    }
    if (SKILL_INJECTION_PATTERN.test(nextContent)) {
      return {
        ok: false,
        error: '安全攔截：修補內容包含疑似覆蓋系統提示或修改輸出格式之禁用字眼',
      };
    }

    const updated: PetSkill = {
      ...existing,
      content: nextContent,
      updated_at: new Date().toISOString(),
    };
    skills[key] = updated;
    await this.saveSkills(userId, skills);
    return { ok: true, skill: updated };
  }

  async deleteSkill(
    userId: string,
    name: string
  ): Promise<{ ok: boolean; deleted?: boolean; error?: string }> {
    const key = String(name || '').trim().toLowerCase();
    if (!key) {
      return { ok: false, deleted: false, error: '請提供要刪除的技能名稱 name' };
    }
    const skills = await this.getSkills(userId);
    if (!skills[key]) {
      return { ok: false, deleted: false, error: `找不到技能「${key}」` };
    }
    delete skills[key];
    await this.saveSkills(userId, skills);
    return { ok: true, deleted: true };
  }
}

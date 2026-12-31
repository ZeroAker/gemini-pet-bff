/**
 * Manual backup CLI runner for nightly dream reflection (.github/workflows/nightly-dream.yml).
 * Delegates pure sanitization, Redis/Mem0 HTTP, and SSE Vertex calls to nightly-dream-helpers.mjs.
 */
import {
  addRefinedMem0,
  clamp,
  createRedisClient,
  fetchMem0Context,
  generateDreamOutput,
  getHongKongDate,
  MAX_DAILY_TRAIT_DELTA,
  MAX_DIARIES,
  MAX_INBOX_FOR_LLM,
  MAX_PERSONA_HISTORY,
  parseStoredProfile,
  sanitizeStringList,
  sanitizeText,
  VALID_MOODS,
} from './nightly-dream-helpers.mjs';

const MODEL_TIMEOUT_MS = 10 * 60 * 1000;

const apiKey = (process.env.GOOGLE_CLOUD_API_KEY || '').trim();
const projectId = (process.env.GCP_PROJECT_ID || '').trim();
const location = (process.env.GCP_LOCATION || 'global').trim();
const primaryModel = (process.env.MODEL_DREAMER || 'gemini-helium').trim();
const redisUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
const redisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const mem0ApiKey = (process.env.MEM0_API_KEY || '').trim();
const inputUserId = (process.env.INPUT_USER_ID || '').trim();
const forceRun = String(process.env.INPUT_FORCE || '').toLowerCase() === 'true';

const candidateModels = Array.from(
  new Set(
    [
      primaryModel,
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-3.5-flash-lite',
    ].filter(Boolean)
  )
);

const redisCmd = createRedisClient({ redisUrl, redisToken });

async function loadProfile(userId) {
  const raw = await redisCmd(['GET', `dream_profile:${userId}`]);
  return parseStoredProfile(raw);
}

async function processUser(userId, todayHK) {
  console.log(`\n=== 開始處理用戶：${userId} (${todayHK}) ===`);

  const profile = await loadProfile(userId);
  const rawInbox = (await redisCmd(['LRANGE', `dream_inbox:${userId}`, 0, -1])) ?? [];
  const parsedInbox = [];

  for (const entry of rawInbox) {
    try {
      const item = JSON.parse(entry);
      if (item && typeof item.content === 'string') {
        parsedInbox.push(item);
      }
    } catch {
      // 忽略損壞項目
    }
  }

  let newMessages = parsedInbox.filter((m) => (m.ts || 0) > (profile.last_processed_ts || 0));
  let usedHistoryFallback = false;

  // 預設規則：無新對話直接跳過；只有手動 force 測試時才借用近期 history
  if (newMessages.length === 0) {
    if (!forceRun) {
      console.log(`[${userId}] 自上次發夢後無新對話，跳過本次反思。`);
      return;
    }
    const rawHistory = await redisCmd(['GET', `history:${userId}`]);
    const recentHistory = rawHistory ? JSON.parse(rawHistory) : [];
    if (!Array.isArray(recentHistory) || recentHistory.length === 0) {
      console.log(`[${userId}] 收件箱與短期對話皆為空，無法強制測試，跳過。`);
      return;
    }
    newMessages = recentHistory.map((h, i) => ({
      role: h.role,
      content: String(h.content || '').slice(0, 1000),
      ts: Date.now() - (recentHistory.length - i) * 1000,
    }));
    usedHistoryFallback = true;
    console.log(`[${userId}] force=true：改以 ${newMessages.length} 則近期對話進行發夢測試。`);
  }

  const [rawState, rawTodos, rawDiaries, mem0Memories] = await Promise.all([
    redisCmd(['GET', `state:${userId}`]),
    redisCmd(['GET', `todos:${userId}`]),
    redisCmd(['GET', `diaries:${userId}`]),
    fetchMem0Context(mem0ApiKey, userId),
  ]);

  const petState = rawState ? JSON.parse(rawState) : null;
  const todos = rawTodos ? JSON.parse(rawTodos) : [];
  const existingDiaries = rawDiaries ? JSON.parse(rawDiaries) : [];

  const slicedMessages = newMessages.slice(-MAX_INBOX_FOR_LLM);
  const { result, modelUsed } = await generateDreamOutput({
    apiKey,
    projectId,
    location,
    candidateModels,
    timeoutMs: MODEL_TIMEOUT_MS,
    contextPayload: {
      date_hk: todayHK,
      pet_state: petState,
      current_persona: profile.persona,
      previous_recent_snapshot: profile.recent_snapshot,
      active_todos: Array.isArray(todos) ? todos.filter((t) => !t.done).slice(0, 15) : [],
      existing_mem0_memories: mem0Memories,
      todays_conversations: slicedMessages.map((m) => ({
        role: m.role,
        content: m.content.slice(0, 300),
      })),
    },
  });

  // 嚴格驗證模型輸出（防止缺欄位覆蓋正常資料）
  const diaryContent = sanitizeText(result?.diary?.content, 300);
  if (!diaryContent || diaryContent.length < 15) {
    throw new Error('模型生成的日記內容無效或過短，中止寫入');
  }

  const nowIso = new Date().toISOString();
  const isSameDayRerun = profile.last_dream_date === todayHK;
  const prevTraits = profile.persona.traits;
  const deltas = result?.persona_update?.trait_deltas ?? {};

  // 同日重跑不疊加數值變化，確保單日漂移上限嚴格為 ±5
  const nextTraits = isSameDayRerun
    ? { ...prevTraits }
    : {
        warmth: clamp(
          prevTraits.warmth + clamp(Number(deltas.warmth) || 0, -MAX_DAILY_TRAIT_DELTA, MAX_DAILY_TRAIT_DELTA),
          0,
          100
        ),
        playfulness: clamp(
          prevTraits.playfulness + clamp(Number(deltas.playfulness) || 0, -MAX_DAILY_TRAIT_DELTA, MAX_DAILY_TRAIT_DELTA),
          0,
          100
        ),
        teasing: clamp(
          prevTraits.teasing + clamp(Number(deltas.teasing) || 0, -MAX_DAILY_TRAIT_DELTA, MAX_DAILY_TRAIT_DELTA),
          0,
          100
        ),
        chattiness: clamp(
          prevTraits.chattiness + clamp(Number(deltas.chattiness) || 0, -MAX_DAILY_TRAIT_DELTA, MAX_DAILY_TRAIT_DELTA),
          0,
          100
        ),
      };

  const nextJokes = sanitizeStringList(result?.persona_update?.inside_jokes, 5, 40);
  const nextHabits = sanitizeStringList(result?.persona_update?.speech_habits, 4, 30);
  const nextBondNote = sanitizeText(result?.persona_update?.bond_note, 120);

  const nextPersona = {
    traits: nextTraits,
    inside_jokes: nextJokes.length > 0 ? nextJokes : profile.persona.inside_jokes,
    speech_habits: nextHabits.length > 0 ? nextHabits : profile.persona.speech_habits,
    bond_note: nextBondNote || profile.persona.bond_note,
    updated_at: nowIso,
  };

  // 非同日重跑才將舊版性格壓入回滾棧（保留最近 7 版）
  const nextHistory = isSameDayRerun
    ? profile.persona_history
    : [profile.persona, ...profile.persona_history].slice(0, MAX_PERSONA_HISTORY);

  const nextSnapshot = sanitizeText(result?.recent_snapshot, 280) || profile.recent_snapshot;
  const maxProcessedTs = usedHistoryFallback
    ? profile.last_processed_ts
    : Math.max(profile.last_processed_ts || 0, ...newMessages.map((m) => m.ts || 0));

  const nextProfile = {
    persona: nextPersona,
    persona_history: nextHistory,
    recent_snapshot: nextSnapshot,
    last_dream_date: todayHK,
    last_processed_ts: maxProcessedTs,
    updated_at: nowIso,
  };

  const mood = VALID_MOODS.has(result?.diary?.mood) ? result.diary.mood : 'caring';
  const diaryEntry = {
    date: todayHK,
    mood,
    title: sanitizeText(result?.diary?.title, 30) || `${todayHK} 嘅小日記`,
    content: diaryContent,
    highlights: sanitizeStringList(result?.diary?.highlights, 3, 50),
    model_used: modelUsed,
    created_at: nowIso,
  };

  // 同日覆蓋（upsert），避免重複日記
  const filteredDiaries = Array.isArray(existingDiaries)
    ? existingDiaries.filter((d) => d && d.date !== todayHK)
    : [];
  const nextDiaries = [diaryEntry, ...filteredDiaries].slice(0, MAX_DIARIES);

  // 寫入 Redis
  await Promise.all([
    redisCmd(['SET', `dream_profile:${userId}`, JSON.stringify(nextProfile)]),
    redisCmd(['SET', `diaries:${userId}`, JSON.stringify(nextDiaries)]),
  ]);

  // 非破壞性追加高價值提煉事實至 Mem0
  const refinedFacts = sanitizeStringList(result?.refined_memories, 5, 120);
  if (refinedFacts.length > 0) {
    await addRefinedMem0(mem0ApiKey, userId, refinedFacts, todayHK);
  }

  // 全數成功後才精準清理已處理的收件箱區間（保留發夢途中剛進來的新訊息）
  if (!usedHistoryFallback && rawInbox.length > 0) {
    await redisCmd(['LTRIM', `dream_inbox:${userId}`, rawInbox.length, -1]);
  }

  console.log(
    `[${userId}] 發夢完成（${modelUsed}）｜日記：「${diaryEntry.title}」｜提煉記憶 ${refinedFacts.length} 條｜性格軸：${JSON.stringify(nextTraits)}`
  );
}

async function main() {
  if (!apiKey || !projectId || !redisUrl || !redisToken) {
    throw new Error('缺少必要環境變數（GOOGLE_CLOUD_API_KEY / GCP_PROJECT_ID / UPSTASH_REDIS_*）');
  }

  const todayHK = getHongKongDate();
  let targets = [];

  if (inputUserId) {
    targets = [inputUserId];
  } else {
    const active = await redisCmd(['SMEMBERS', 'active_users']);
    targets = Array.isArray(active) && active.length > 0 ? active : ['zero_main'];
  }

  console.log(`Nightly Dream 啟動（HKT ${todayHK}），目標用戶：${targets.join(', ')}`);

  let hadFailure = false;
  for (const uid of targets) {
    try {
      await processUser(uid, todayHK);
    } catch (err) {
      hadFailure = true;
      console.error(`[${uid}] 發夢失敗（已隔離，不影響其他用戶）：`, err);
    }
  }

  if (hadFailure) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Nightly Dream 執行異常:', err);
  process.exit(1);
});

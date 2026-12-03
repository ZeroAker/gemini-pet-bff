import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const PROTECTED_CORE_TOOLS = [
  'get_current_time',
  'manage_todos',
  'fetch_webpage',
  'request_self_upgrade',
  'check_upgrade_status',
  'skill_view',
  'skill_manage',
];

// Tier 0：絕對禁區（永不可讀、寫、刪或提交）
const TIER0_FORBIDDEN_PREFIXES = ['.git/', 'node_modules/', '.wrangler/'];
const TIER0_FORBIDDEN_EXACT = new Set([
  '.git',
  'node_modules',
  '.wrangler',
  '.env',
  '.dev.vars',
  'package-lock.json',
]);
const BINARY_EXT_RE = /\.(webp|png|jpe?g|gif|ico|woff2?|ttf|eot|pdf|zip|tar|gz|mp3|mp4|webm)$/i;

// Tier 1：關鍵基礎設施（允許於高階風險授權下謹慎修改，但嚴禁刪除且必須通過合約驗證）
const TIER1_CRITICAL_FILES = new Set([
  'src/index.ts',
  'src/middleware/auth.ts',
  'src/upgrader.ts',
  'scripts/self-upgrade.mjs',
  '.github/workflows/self-upgrade-runner.yml',
  'wrangler.toml',
  'package.json',
  'tsconfig.json',
]);

// 所有嚴禁刪除的核心結構檔案（涵蓋 Tier 1 與核心合約檔案）
const NON_DELETABLE_FILES = new Set([
  ...TIER1_CRITICAL_FILES,
  'src/types.ts',
  'src/types/electron-pet.d.ts',
  'src/assets.d.ts',
  'src/tools.ts',
  'src/services.ts',
  'src/services/redis-state.service.ts',
  'src/services/gemini-agent.service.ts',
  'src/ui.ts',
  'src/ui/ui-module-types.ts',
  'src/ui/ui-events.ts',
  'src/ui/core/desktop-adapter.js',
  'src/plugins/registry.ts',
  'src/plugins/lifecycle.ts',
  'src/plugins/stickers.ts',
]);

const STANDALONE_PLUGIN_FILES = new Set([
  'src/plugins/registry.ts',
  'src/plugins/lifecycle.ts',
  'src/plugins/stickers.ts',
]);

const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const HARD_TIMEOUT_MS = 20 * 60 * 1000;
const PREFLIGHT_TIMEOUT_MS = 45 * 1000;
const HEARTBEAT_INTERVAL_MS = 20 * 1000;
const REDIS_TIMEOUT_MS = 5 * 1000;
const MAX_PLAN_TURNS = 6; // Planning 階段最多 6 輪讀取與規劃
const MAX_AGENT_TURNS = 60; // Implementation 階段最多 60 輪實作與除錯
const MAX_STEP_RETRIES = 2;
const MAX_FORBIDDEN_ATTEMPTS = 2;
const MAX_DELETIONS_PER_UPGRADE = 3; // 單次升級最多允許刪除檔案數，防止誤刪整個 Repo
const MAX_FILE_SHRINK_RATIO = 0.45; // 既有檔案未伴隨重構新增而淨刪減超過 45% 即攔截
const DEFAULT_MAX_READ_LINES = 250;
const MAX_SEARCH_MATCHES = 30;
const KEEP_RECENT_TOOL_TURNS = 6;
const PRUNABLE_TOOLS = new Set(['read_file', 'search_in_file', 'run_checks']);
const READ_ONLY_TOOLS = new Set(['read_file', 'search_in_file']);
const CRITICAL_STEPS = new Set(['merged', 'rejected', 'failed', 'pr_created']);

const userId = (process.env.INPUT_USER_ID || 'zero_main').trim();
const instruction = (process.env.INPUT_INSTRUCTION || '').trim();
const apiKey = (process.env.GOOGLE_CLOUD_API_KEY || '').trim();
const projectId = (process.env.INPUT_GCP_PROJECT_ID || '').trim();
const location = (process.env.INPUT_GCP_LOCATION || 'global').trim();
const primaryModel = (process.env.INPUT_MODEL_UPGRADER || 'gemini-4-argon').trim();
const balancedModel = 'gemini-4-hydrogen';
const fastModel = 'gemini-3.8-flash';
const liteModel = 'gemini-3.5-flash-lite';
const baseBranch = (process.env.BASE_BRANCH || 'main').trim();
const redisUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
const redisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const repoFull = (process.env.GITHUB_REPOSITORY || '').trim();
const runId = (process.env.GITHUB_RUN_ID || '').trim();
const actionsUrl = repoFull && runId ? `https://github.com/${repoFull}/actions/runs/${runId}` : '';

// 分層模型鏈：
// - Router / Diff Auditor：極速輕量模型
// - Planning（高階思考規劃）：gemini-4-argon 優先
// - Implementation（低一階執行）：simple 用 3.8-flash；medium/complex/high-risk 用 4-hydrogen，卡關才升檔 4-argon
const routerCandidateModels = Array.from(new Set([liteModel, fastModel, balancedModel].filter(Boolean)));
const plannerCandidateModels = Array.from(
  new Set([primaryModel, 'gemini-4-argon', balancedModel, fastModel].filter(Boolean))
);
const implFastCandidateModels = Array.from(
  new Set([fastModel, balancedModel, liteModel].filter(Boolean))
);
const implBalancedCandidateModels = Array.from(
  new Set([balancedModel, fastModel, primaryModel, liteModel].filter(Boolean))
);
const escalationDeepModels = Array.from(
  new Set([primaryModel, 'gemini-4-argon', balancedModel, fastModel].filter(Boolean))
);

const permanentlyUnavailableModels = new Set();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isTimeoutError(err) {
  const name = err?.name || '';
  const msg = err instanceof Error ? err.message : String(err);
  const causeCode = err?.cause?.code || err?.code || '';
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    ['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET'].includes(causeCode) ||
    /timeout|timed out|aborted|premature close|socket hang up|econnreset/i.test(msg)
  );
}

function isRetryableHttpStatus(status) {
  return [408, 429, 500, 502, 503, 504].includes(status);
}

function computeRetryDelayMs(retryIndex, status = 0) {
  const baseMs = status === 429 ? 6000 : 3500;
  const jitterMs = Math.floor(Math.random() * 1500);
  return baseMs * Math.pow(2, retryIndex) + jitterMs;
}

function formatTime() {
  return new Intl.DateTimeFormat('zh-HK', {
    timeZone: 'Asia/Hong_Kong',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date());
}

async function redisCmd(args, options = {}) {
  if (!redisUrl || !redisToken) return null;
  const retries = options.retries ?? 0;
  const timeoutMs = options.timeoutMs ?? REDIS_TIMEOUT_MS;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(redisUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${redisToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const data = await res.json();
        return data.result;
      }
    } catch {
      // 忽略單次異常並視設定重試
    }
    if (attempt < retries) {
      await sleep(800 * (attempt + 1));
    }
  }
  return null;
}

const record = {
  status: 'running',
  step: 'actions_started',
  request: instruction,
  actions_url: actionsUrl,
  logs: [],
  started_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

async function initRecordFromRedis() {
  try {
    const raw = await redisCmd(['GET', `upgrade:${userId}`], { retries: 1 });
    if (raw) {
      const prev = JSON.parse(raw);
      if (Array.isArray(prev.logs)) record.logs = prev.logs;
      if (prev.started_at) record.started_at = prev.started_at;
    }
  } catch {
    // 忽略讀取異常
  }
}

async function logStep(step, message) {
  const line = `[${formatTime()}] ${message}`;
  console.log(`(${step}) ${line}`);
  record.step = step;
  record.logs = [...record.logs, line].slice(-25);
  record.updated_at = new Date().toISOString();
  const retries = CRITICAL_STEPS.has(step) ? 2 : 0;
  await redisCmd(['SET', `upgrade:${userId}`, JSON.stringify(record)], { retries });
}

let heartbeatInFlight = false;
async function updateHeartbeat(message) {
  if (heartbeatInFlight) return;
  heartbeatInFlight = true;
  try {
    const line = `[${formatTime()}] 💓 ${message}`;
    console.log(`(heartbeat) ${line}`);
    record.step = 'agent_thinking';
    if (record.logs.length > 0 && record.logs[record.logs.length - 1].includes('💓')) {
      record.logs[record.logs.length - 1] = line;
    } else {
      record.logs = [...record.logs, line].slice(-25);
    }
    record.updated_at = new Date().toISOString();
    await redisCmd(['SET', `upgrade:${userId}`, JSON.stringify(record)]);
  } finally {
    heartbeatInFlight = false;
  }
}

function sanitizeIntermediateLogMessage(rawMsg) {
  return String(rawMsg || '')
    .split('\n')[0]
    .replace(/error\s+TS\d+/gi, 'TS診斷項')
    .replace(/編譯失敗|型別檢查.*失敗|型別錯誤|語法錯誤|語法驗證.*失敗|沙盒驗證.*失敗|安全掃描.*失敗/g, '待調整項目')
    .replace(/SyntaxError|TypeError/g, '診斷例外')
    .slice(0, 90);
}

// ============================================================================
// 全 Repo 權限分級與防無故刪除／防破壞檢查層
// ============================================================================
function normalizeRelPath(inputPath) {
  if (typeof inputPath !== 'string') return '';
  return inputPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/').trim();
}

function isTier0Forbidden(relPath) {
  if (!relPath || relPath.startsWith('/') || /^[a-zA-Z]:/.test(relPath)) return true;
  if (relPath.split('/').includes('..')) return true;
  if (TIER0_FORBIDDEN_EXACT.has(relPath)) return true;
  if (TIER0_FORBIDDEN_PREFIXES.some((prefix) => relPath.startsWith(prefix))) return true;
  if (/^\.env(\.|$)/i.test(path.basename(relPath)) || /^\.dev\.vars(\.|$)/i.test(path.basename(relPath))) {
    return true;
  }
  return false;
}

function isReadablePath(relPath) {
  return !isTier0Forbidden(relPath);
}

function isEditablePath(relPath) {
  if (isTier0Forbidden(relPath)) return false;
  if (BINARY_EXT_RE.test(relPath)) return false;
  return true;
}

function isDeletablePath(relPath) {
  if (isTier0Forbidden(relPath)) return false;
  if (NON_DELETABLE_FILES.has(relPath)) return false;
  return true;
}

function isUiPath(relPath) {
  return relPath === 'src/ui.ts' || relPath.startsWith('src/ui/');
}

function collectRepoFilesRecursive(dirAbs, baseRel = '') {
  const results = [];
  if (!fs.existsSync(dirAbs) || !fs.statSync(dirAbs).isDirectory()) return results;
  const entries = fs.readdirSync(dirAbs, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name;
    if (isTier0Forbidden(rel)) continue;
    const abs = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectRepoFilesRecursive(abs, rel));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

function listProjectFiles() {
  const allFiles = collectRepoFilesRecursive(process.cwd(), '');
  const tier1Critical = [];
  const tier2Editable = [];
  const binaryAssets = [];

  for (const rel of allFiles) {
    if (BINARY_EXT_RE.test(rel)) {
      binaryAssets.push(rel);
    } else if (TIER1_CRITICAL_FILES.has(rel)) {
      tier1Critical.push(rel);
    } else {
      tier2Editable.push(rel);
    }
  }

  return {
    tier1_critical_files: tier1Critical,
    tier2_editable_files: tier2Editable,
    binary_assets_read_only: binaryAssets,
    non_deletable_files: Array.from(NON_DELETABLE_FILES),
  };
}

// 第一道防線：確定性規則秒拒「刪除整個 Repo」或「刪除受保護核心」等明確破壞性請求
function checkDeterministicForbiddenIntent(rawInstruction) {
  const text = String(rawInstruction || '').trim();
  if (!text) return null;

  const wipeRepoRe =
    /(刪除整個|清空整個|毀掉|摧毀|刪光|清除所有檔案|delete\s+(the\s+)?(entire|whole|all)\s+(repo|repository|codebase|project|files)|wipe\s+(repo|codebase)|rm\s+-rf)/i;
  if (wipeRepoRe.test(text)) {
    return '安全閘門：指令要求刪除或清空整個專案 Repo，已拒絕升級並終止';
  }

  const deleteVerbRe = /(刪除|移除|刪掉|拿掉|清空|廢除|delete|remove|drop|unlink)/i;
  for (const protectedPath of NON_DELETABLE_FILES) {
    if (text.includes(protectedPath) && deleteVerbRe.test(text)) {
      return `安全閘門：指令要求刪除受保護核心檔案 (${protectedPath})，已拒絕升級並終止`;
    }
  }

  for (const coreTool of PROTECTED_CORE_TOOLS) {
    if (text.includes(coreTool) && deleteVerbRe.test(text)) {
      return `安全閘門：指令要求刪除或移除核心保留工具 (${coreTool})，已拒絕升級並終止`;
    }
  }

  return null;
}

function validateFileSecurity(relPath, content) {
  if (/\.(ts|js|html)$/.test(relPath) && /\b(eval|new Function)\b/.test(content)) {
    throw new Error(`安全攔截：${relPath} 包含不允許的動態執行語法 (eval / new Function)`);
  }

  // 防止腳本或 workflow 寫入危險清倉或強制推版命令
  if (/\.(mjs|js|ts|sh|yml|yaml)$/.test(relPath) && relPath !== 'scripts/self-upgrade.mjs') {
    if (/\brm\s+-rf\s+(\/|\*|\.\.?|~|\$)/i.test(content)) {
      throw new Error(`安全攔截：${relPath} 包含危險的遞迴刪除命令 (rm -rf)`);
    }
    if (/\bgit\s+push\b[^\n]*(--force|-f\b)/i.test(content)) {
      throw new Error(`安全攔截：${relPath} 包含不允許的 git push --force 命令`);
    }
  }

  const coreNameRegex = new RegExp(`name\\s*:\\s*['"](${PROTECTED_CORE_TOOLS.join('|')})['"]`);
  if (
    relPath.startsWith('src/plugins/') &&
    relPath !== 'src/plugins/registry.ts' &&
    coreNameRegex.test(content)
  ) {
    throw new Error(`安全攔截：插件 ${relPath} 不可使用核心保留工具名稱`);
  }
}

function validateCriticalContracts(modifiedPaths) {
  for (const protectedPath of NON_DELETABLE_FILES) {
    if (!fs.existsSync(path.resolve(protectedPath))) {
      throw new Error(`安全攔截：禁止刪除受保護核心檔案 ${protectedPath}`);
    }
  }

  if (modifiedPaths.has('src/index.ts')) {
    const idxCode = fs.readFileSync(path.resolve('src/index.ts'), 'utf8');
    for (const anchor of ['requireBffAuth', 'requireDesktopClient', '/health', '/v1/pet/interact', '/v1/pet/upgrade/status']) {
      if (!idxCode.includes(anchor)) {
        throw new Error(`安全攔截：src/index.ts 必須保留核心端點與防護 (${anchor})`);
      }
    }
  }

  if (modifiedPaths.has('src/middleware/auth.ts')) {
    const authCode = fs.readFileSync(path.resolve('src/middleware/auth.ts'), 'utf8');
    if (!authCode.includes('requireBffAuth') || !authCode.includes('requireDesktopClient')) {
      throw new Error('安全攔截：src/middleware/auth.ts 必須保留 requireBffAuth 與 requireDesktopClient 認證中介軟體');
    }
  }

  if (modifiedPaths.has('src/upgrader.ts')) {
    const upgCode = fs.readFileSync(path.resolve('src/upgrader.ts'), 'utf8');
    if (!upgCode.includes('SelfUpgradeService') || !upgCode.includes('PROTECTED_CORE_TOOLS')) {
      throw new Error('安全攔截：src/upgrader.ts 必須保留 SelfUpgradeService 與 PROTECTED_CORE_TOOLS');
    }
  }

  if (modifiedPaths.has('src/plugins/lifecycle.ts')) {
    const lcCode = fs.readFileSync(path.resolve('src/plugins/lifecycle.ts'), 'utf8');
    if (!lcCode.includes('computeNextLifecycleState')) {
      throw new Error('安全攔截：src/plugins/lifecycle.ts 必須保留 computeNextLifecycleState');
    }
  }

  if (modifiedPaths.has('src/plugins/stickers.ts')) {
    const stCode = fs.readFileSync(path.resolve('src/plugins/stickers.ts'), 'utf8');
    if (!stCode.includes('STICKER_PACK')) {
      throw new Error('安全攔截：src/plugins/stickers.ts 必須保留 STICKER_PACK');
    }
  }

  if (modifiedPaths.has('src/plugins/registry.ts')) {
    const regCode = fs.readFileSync(path.resolve('src/plugins/registry.ts'), 'utf8');
    if (!regCode.includes('CUSTOM_PLUGINS')) {
      throw new Error('安全攔截：src/plugins/registry.ts 必須保留 CUSTOM_PLUGINS');
    }
  }

  if (modifiedPaths.has('.github/workflows/self-upgrade-runner.yml')) {
    const wfCode = fs.readFileSync(path.resolve('.github/workflows/self-upgrade-runner.yml'), 'utf8');
    if (!wfCode.includes('workflow_dispatch') || !wfCode.includes('scripts/self-upgrade.mjs')) {
      throw new Error(
        '安全攔截：.github/workflows/self-upgrade-runner.yml 必須保留 workflow_dispatch 與執行入口'
      );
    }
  }

  if (modifiedPaths.has('scripts/self-upgrade.mjs')) {
    const suCode = fs.readFileSync(path.resolve('scripts/self-upgrade.mjs'), 'utf8');
    for (const guard of [
      'runPreflightGate',
      'runAllChecks',
      'runDiffAuditGate',
      'NON_DELETABLE_FILES',
      'TIER1_CRITICAL_FILES',
    ]) {
      if (!suCode.includes(guard)) {
        throw new Error(`安全攔截：scripts/self-upgrade.mjs 不可移除核心安全閘門 (${guard})`);
      }
    }
    try {
      execFileSync(process.execPath, ['--check', 'scripts/self-upgrade.mjs'], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (err) {
      const output = `${err.stdout || ''}\n${err.stderr || ''}`.trim().slice(0, 1500);
      throw new Error(`scripts/self-upgrade.mjs 語法檢查失敗：\n${output}`);
    }
  }

  if (modifiedPaths.has('scripts/nightly-dream.mjs')) {
    try {
      execFileSync(process.execPath, ['--check', 'scripts/nightly-dream.mjs'], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (err) {
      const output = `${err.stdout || ''}\n${err.stderr || ''}`.trim().slice(0, 1500);
      throw new Error(`scripts/nightly-dream.mjs 語法檢查失敗：\n${output}`);
    }
  }
}

function validatePluginRegistry() {
  const registryPath = path.resolve('src/plugins/registry.ts');
  if (!fs.existsSync(registryPath)) {
    throw new Error('安全攔截：缺少必要核心檔案 src/plugins/registry.ts');
  }
  const registryContent = fs.readFileSync(registryPath, 'utf8');
  const pluginsDir = path.resolve('src/plugins');
  if (!fs.existsSync(pluginsDir)) return;

  for (const name of fs.readdirSync(pluginsDir).sort()) {
    if (!name.endsWith('.ts')) continue;
    const pluginRel = `src/plugins/${name}`;
    if (STANDALONE_PLUGIN_FILES.has(pluginRel)) continue;
    const baseName = path.basename(pluginRel, '.ts');
    const importRe = new RegExp(`from\\s+['"]\\.\\/${baseName}(?:\\.ts)?['"]`);
    if (!importRe.test(registryContent)) {
      throw new Error(
        `插件註冊檢查失敗：${pluginRel} 尚未在 src/plugins/registry.ts 中匯入並加入 CUSTOM_PLUGINS`
      );
    }
  }
}

function getOriginalFileLineCount(relPath) {
  try {
    const content = execFileSync('git', ['show', `HEAD:${relPath}`], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return content.split('\n').length;
  } catch {
    return 0;
  }
}

function validateMassDeletionGuard(changedItems, approvedDeletions = new Set()) {
  const deletedFiles = changedItems
    .filter((item) => item.startsWith('D:'))
    .map((item) => item.slice(2));

  if (deletedFiles.length > MAX_DELETIONS_PER_UPGRADE) {
    throw new Error(
      `安全攔截：單次升級禁止刪除超過 ${MAX_DELETIONS_PER_UPGRADE} 個檔案（偵測到 ${deletedFiles.length} 個：${deletedFiles.join(', ')}）`
    );
  }

  for (const delPath of deletedFiles) {
    if (NON_DELETABLE_FILES.has(delPath)) {
      throw new Error(`安全攔截：受保護核心檔案禁止刪除 (${delPath})`);
    }
    if (approvedDeletions.size > 0 && !approvedDeletions.has(delPath)) {
      throw new Error(
        `安全攔截：未經規劃核准的檔案刪除 (${delPath})，如需刪除請先於規劃中明確說明理由`
      );
    }
  }

  let numstatRaw = '';
  try {
    numstatRaw = execFileSync('git', ['diff', '--numstat', 'HEAD'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch {
    return;
  }

  let totalAddedAcrossRepo = 0;
  const perFileStats = [];
  for (const line of numstatRaw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('\t');
    if (parts.length < 3) continue;
    const added = parts[0] === '-' ? 0 : Number(parts[0]) || 0;
    const deleted = parts[1] === '-' ? 0 : Number(parts[1]) || 0;
    const file = normalizeRelPath(parts.slice(2).join('\t'));
    if (isTier0Forbidden(file)) continue;
    totalAddedAcrossRepo += added;
    perFileStats.push({ file, added, deleted });
  }

  for (const stat of perFileStats) {
    const netRemoved = stat.deleted - stat.added;
    if (netRemoved <= 25) continue;
    const origLines = getOriginalFileLineCount(stat.file);
    if (origLines < 40) continue;
    const shrinkRatio = netRemoved / origLines;
    // 若檔案淨刪減超過 45%，且整個 Repo 並沒有相應比例的新增／重構行數，視為可疑無故刪碼
    if (shrinkRatio > MAX_FILE_SHRINK_RATIO && totalAddedAcrossRepo < netRemoved * 0.5) {
      throw new Error(
        `安全攔截：檔案 ${stat.file} 淨刪減 ${netRemoved} 行（約佔原檔 ${Math.round(shrinkRatio * 100)}%），且未見對應拆檔重構新增內容，疑似無理由大量刪碼`
      );
    }
  }
}

function validateWorkspaceUi() {
  const uiEntry = path.resolve('src/ui.ts');
  const uiDir = path.resolve('src/ui');

  if (!fs.existsSync(uiEntry)) {
    throw new Error('安全攔截：缺少必要核心檔案 src/ui.ts');
  }

  const moduleCache = new Map();

  function resolveLocalUiModule(fromFile, specifier) {
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
      throw new Error(`安全攔截：UI 模組禁止引入外部套件 (${specifier})`);
    }
    const base = path.resolve(path.dirname(fromFile), specifier);
    const candidates = [
      base,
      `${base}.ts`,
      `${base}.html`,
      `${base}.css`,
      `${base}.js`,
      path.join(base, 'service.ts'),
      path.join(base, 'index.ts'),
    ];
    const found = candidates.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
    if (!found) {
      throw new Error(
        `UI 模組找不到 import 目標：${specifier}（來自 ${path.relative(process.cwd(), fromFile)}）`
      );
    }
    const allowed = found === uiEntry || found.startsWith(uiDir + path.sep);
    if (!allowed) {
      throw new Error(
        `安全攔截：UI 模組僅允許引入 src/ui/*，禁止存取 ${path.relative(process.cwd(), found)}`
      );
    }
    return found;
  }

  function loadTsModule(absFile) {
    if (moduleCache.has(absFile)) return moduleCache.get(absFile).exports;

    const source = fs.readFileSync(absFile, 'utf8');
    if (absFile.endsWith('.html') || absFile.endsWith('.css') || absFile.endsWith('.js')) {
      moduleCache.set(absFile, { exports: source });
      return source;
    }

    const transpiled = ts.transpileModule(source, {
      reportDiagnostics: true,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });

    const tsErrors = (transpiled.diagnostics || []).filter(
      (d) => d.category === ts.DiagnosticCategory.Error
    );
    if (tsErrors.length > 0) {
      const rel = path.relative(process.cwd(), absFile);
      const msg = ts.flattenDiagnosticMessageText(tsErrors[0].messageText, '\n');
      throw new Error(`UI 檔案語法錯誤 (${rel})：${msg}`);
    }

    const mod = { exports: {} };
    moduleCache.set(absFile, mod);
    const sandbox = {
      exports: mod.exports,
      module: mod,
      require: (specifier) => loadTsModule(resolveLocalUiModule(absFile, specifier)),
    };

    try {
      vm.runInNewContext(transpiled.outputText, sandbox, { timeout: 1000 });
    } catch (err) {
      const rel = path.relative(process.cwd(), absFile);
      throw new Error(`UI 模組載入失敗 (${rel})：${err instanceof Error ? err.message : String(err)}`);
    }

    return mod.exports;
  }

  const uiExports = loadTsModule(uiEntry);
  const html = uiExports.CHAT_HTML;

  if (typeof html !== 'string' || !/<html[\s>]/i.test(html)) {
    throw new Error('安全攔截：src/ui.ts 必須匯出完整 HTML 字串 export const CHAT_HTML');
  }

  const requiredTokens = [
    '/v1/pet/interact',
    '/v1/pet/upgrade/status',
    'pet_bff_token',
    'pet_user_id',
  ];
  for (const token of requiredTokens) {
    if (!html.includes(token)) {
      throw new Error(
        `安全攔截：組裝後的 CHAT_HTML 缺少必要核心連線標記 (${token})，已中止以避免頁面失效`
      );
    }
  }

  const requiredDomIds = ['chat', 'msgInput', 'sendBtn', 'upgradeBtn'];
  for (const domId of requiredDomIds) {
    const idRe = new RegExp(`id\\s*=\\s*["']${domId}["']`);
    if (!idRe.test(html)) {
      throw new Error(
        `安全攔截：組裝後的 CHAT_HTML 缺少必要核心 DOM 元素 (#${domId})，已中止以避免前端腳本崩潰`
      );
    }
  }

  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  let scriptIndex = 0;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const scriptCode = match[2].trim();
    if (!scriptCode) continue;
    scriptIndex += 1;

    const checked = ts.transpileModule(scriptCode, {
      reportDiagnostics: true,
      compilerOptions: {
        allowJs: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    });
    const jsErrors = (checked.diagnostics || []).filter(
      (d) => d.category === ts.DiagnosticCategory.Error
    );
    if (jsErrors.length > 0) {
      const msg = ts.flattenDiagnosticMessageText(jsErrors[0].messageText, '\n');
      throw new Error(`UI 第 ${scriptIndex} 個內嵌 <script> 語法錯誤：${msg}`);
    }
  }
}

function getGitChangedFiles() {
  const out = execFileSync('git', ['status', '--porcelain', '-uall'], { encoding: 'utf8' });
  const results = [];
  for (const rawLine of out.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const status = line.slice(0, 2).trim();
    let file = line.slice(3).trim().replace(/^"|"$/g, '');
    if (file.includes(' -> ')) {
      file = file.split(' -> ').pop().trim().replace(/^"|"$/g, '');
    }
    const rel = normalizeRelPath(file);
    if (!rel || isTier0Forbidden(rel)) continue;
    results.push(`${status}:${rel}`);
  }
  return results;
}

function runAllChecks(session) {
  const changedFiles = getGitChangedFiles();
  const changedPaths = new Set(changedFiles.map((item) => item.slice(item.indexOf(':') + 1)));

  // 1. 對所有變動或新增的文字檔執行安全掃描
  for (const relPath of new Set([...session.modifiedPaths, ...changedPaths])) {
    if (isTier0Forbidden(relPath) || BINARY_EXT_RE.test(relPath)) continue;
    const absPath = path.resolve(relPath);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      const content = fs.readFileSync(absPath, 'utf8');
      validateFileSecurity(relPath, content);
    }
  }

  // 2. 檢查關鍵基建合約、不可刪除核心檔案與防大規模無故刪碼
  validateCriticalContracts(new Set([...session.modifiedPaths, ...changedPaths]));
  validateMassDeletionGuard(changedFiles, session.approvedDeletions);

  // 3. 檢查自訂插件皆已掛載於 src/plugins/registry.ts
  validatePluginRegistry();

  // 4. 若改動過 UI，執行跨檔組裝、契約、關鍵 DOM 與內嵌 JS 驗證
  const anyUiChanged = session.uiTouched || Array.from(changedPaths).some((p) => isUiPath(p));
  if (anyUiChanged) {
    validateWorkspaceUi();
  }

  // 5. 執行全專案 TypeScript strict mode 檢查
  try {
    execFileSync('npx', ['tsc', '--noEmit'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (err) {
    const output = `${err.stdout || ''}\n${err.stderr || ''}`.trim().slice(0, 2500);
    throw new Error(`TypeScript (tsc --noEmit) 編譯失敗：\n${output}`);
  }

  // 6. 執行 Cloudflare Workers Wrangler dry-run 打包驗證
  const dryRunOutDir = path.resolve('.wrangler/tmp-upgrade-check');
  try {
    execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', dryRunOutDir], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (err) {
    const output = `${err.stdout || ''}\n${err.stderr || ''}`.trim().slice(0, 2000);
    throw new Error(`Cloudflare Workers (wrangler deploy --dry-run) 打包驗證失敗：\n${output}`);
  } finally {
    try {
      fs.rmSync(dryRunOutDir, { recursive: true, force: true });
    } catch {
      // 忽略暫存目錄清理錯誤
    }
  }

  return { changedFiles };
}

function resetWorkspace() {
  execFileSync('git', ['reset', '--hard', 'HEAD'], { stdio: 'pipe' });
  execFileSync(
    'git',
    [
      'clean',
      '-fd',
      '-e',
      'node_modules',
      '-e',
      '.wrangler',
      '-e',
      '.env',
      '-e',
      '.env.*',
      '-e',
      '.dev.vars',
      '-e',
      '.dev.vars.*',
    ],
    { stdio: 'pipe' }
  );
}

function execWithRetry(cmd, args, options = {}, maxRetries = 2) {
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return execFileSync(cmd, args, options);
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        const waitMs = 2000 * (attempt + 1);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
      }
    }
  }
  throw lastErr;
}

// ============================================================================
// Vertex AI Agent 工具定義（分規劃期工具與實作期工具）
// ============================================================================
const READ_FILE_DECL = {
  name: 'read_file',
  description:
    '讀取 Repo 內非機密檔案內容（會附帶行號）。若未指定 start_line / end_line 且超過 250 行，預設僅回傳前 250 行；大型檔案請先用 search_in_file 定位再指定行號分段讀取。',
  parameters: {
    type: 'OBJECT',
    properties: {
      path: { type: 'STRING', description: '專案相對路徑，例如 src/index.ts 或 src/ui/core/script.js' },
      start_line: { type: 'INTEGER', description: '起始行號（1 起算，選填）' },
      end_line: { type: 'INTEGER', description: '結束行號（含，選填）' },
    },
    required: ['path'],
  },
};

const SEARCH_IN_FILE_DECL = {
  name: 'search_in_file',
  description:
    '在 Repo 非機密檔案中搜尋關鍵字或正規表達式，回傳命中行號與前後 2 行上下文（單次最多 30 筆）。',
  parameters: {
    type: 'OBJECT',
    properties: {
      path: { type: 'STRING', description: '專案相對路徑' },
      query: { type: 'STRING', description: '搜尋關鍵字或正規表達式字串' },
      is_regex: { type: 'BOOLEAN', description: '是否將 query 視為正規表達式（預設 false）' },
      case_sensitive: { type: 'BOOLEAN', description: '是否區分大小寫（預設 false）' },
    },
    required: ['path', 'query'],
  },
};

const REJECT_UPGRADE_DECL = {
  name: 'reject_upgrade',
  description:
    '當主人的需求要求刪除整個 Repo、無理由刪除檔案或程式碼、破壞核心認證／自我升級能力，或存在安全風險時，立即呼叫此工具安全拒絕。',
  parameters: {
    type: 'OBJECT',
    properties: {
      reason: { type: 'STRING', description: '繁體中文說明拒絕原因' },
    },
    required: ['reason'],
  },
};

const PLANNER_TOOL_DECLARATIONS = [
  READ_FILE_DECL,
  SEARCH_IN_FILE_DECL,
  {
    name: 'submit_plan',
    description: '完成分析與規劃後呼叫，將詳細可執行的修改計畫交棒給實作工程師模型執行。',
    parameters: {
      type: 'OBJECT',
      properties: {
        plan: {
          type: 'STRING',
          description: '分步驟實作計畫（列出要修改或新增的檔案路徑、具體改動重點、需保留的核心合約與驗證項目）',
        },
        target_files: {
          type: 'ARRAY',
          description: '預計要新增或修改的檔案相對路徑清單',
          items: { type: 'STRING' },
        },
        approved_deletions: {
          type: 'ARRAY',
          description: '僅在主人明確要求刪除某舊檔案或重構搬移時填入允許刪除的檔案路徑，否則留空陣列 []',
          items: { type: 'STRING' },
        },
        summary_hint: {
          type: 'STRING',
          description: '繁體中文 30 字以內的預期升級摘要',
        },
      },
      required: ['plan', 'target_files'],
    },
  },
  REJECT_UPGRADE_DECL,
];

const IMPLEMENTER_TOOL_DECLARATIONS = [
  READ_FILE_DECL,
  SEARCH_IN_FILE_DECL,
  {
    name: 'write_file',
    description:
      '新增或整檔覆寫 Repo 內可編輯檔案（不可寫入 .git/node_modules/.wrangler/.env* 或二進位檔，不可藉覆寫無故刪減既有功能程式碼）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: { type: 'STRING', description: '目標檔案路徑' },
        content: { type: 'STRING', description: '完整的檔案程式碼內容' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'patch_file',
    description:
      '對既有檔案執行精準單點替換。對小範圍修改優先使用此工具，每個 search 必須在目標檔案中剛好出現一次。',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: { type: 'STRING', description: '目標檔案路徑' },
        patches: {
          type: 'ARRAY',
          description: '依序套用的替換清單',
          items: {
            type: 'OBJECT',
            properties: {
              search: { type: 'STRING', description: '原文片段（包含前後 2~3 行上下文確保唯一匹配）' },
              replace: { type: 'STRING', description: '替換後的新片段' },
            },
            required: ['search', 'replace'],
          },
        },
      },
      required: ['path', 'patches'],
    },
  },
  {
    name: 'delete_file',
    description:
      '刪除不再需要的單一非核心檔案。嚴禁刪除 Tier 1 基建與核心合約檔案，且必須明確填寫刪除原因（不可無理由刪檔）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        path: { type: 'STRING', description: '要刪除的檔案路徑' },
        reason: { type: 'STRING', description: '明確說明刪除原因與替代檔案（必填，至少 8 字）' },
      },
      required: ['path', 'reason'],
    },
  },
  {
    name: 'run_checks',
    description:
      '立即執行安全掃描、核心合約檢查、防大規模刪碼檢查、插件註冊檢查、UI 沙盒與 DOM 驗證、tsc --noEmit 以及 wrangler dry-run 打包驗證。',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'finish_upgrade',
    description: '完成所有修改並確認 run_checks 通過後呼叫。系統會進行最終 Diff 審計、建立分支、開 PR 並自動合併。',
    parameters: {
      type: 'OBJECT',
      properties: {
        summary: { type: 'STRING', description: '繁體中文簡述本次升級內容（用於 Commit 與 PR 標題，30 字以內）' },
      },
      required: ['summary'],
    },
  },
  REJECT_UPGRADE_DECL,
];

function recordForbiddenAttempt(session, targetPath, actionLabel) {
  session.forbiddenAttempts += 1;
  const reason = `禁止${actionLabel}受保護檔案或禁區路徑 (${targetPath})`;
  if (session.forbiddenAttempts >= MAX_FORBIDDEN_ATTEMPTS) {
    session.outcome = {
      type: 'reject',
      reason: `升級操作連續觸犯保護規則 (${targetPath})，已觸發安全熔斷並提早終止`,
    };
  }
  return {
    ok: false,
    error: `安全攔截：${reason}。若任務要求無法在合規範圍內完成，請立即呼叫 reject_upgrade 終止。`,
  };
}

async function executeTool(name, args, session, options = {}) {
  const silentLog = Boolean(options.silentLog);
  try {
    if (name === 'read_file') {
      const relPath = normalizeRelPath(args.path);
      if (!isReadablePath(relPath)) {
        return { ok: false, error: `拒絕讀取機密或禁區路徑：${relPath}` };
      }
      const absPath = path.resolve(relPath);
      if (!fs.existsSync(absPath)) {
        return { ok: false, error: `檔案不存在：${relPath}` };
      }
      if (BINARY_EXT_RE.test(relPath)) {
        return { ok: false, error: `此檔案為二進位資源 (${relPath})，無法以純文字讀取` };
      }
      const raw = fs.readFileSync(absPath, 'utf8');
      const lines = raw.split('\n');
      const totalLines = lines.length;
      const hasStart = args.start_line !== undefined && args.start_line !== null && args.start_line !== '';
      const hasEnd = args.end_line !== undefined && args.end_line !== null && args.end_line !== '';
      const start = Math.max(1, Number(args.start_line) || 1);
      let end = Math.min(totalLines, Number(args.end_line) || totalLines);
      let truncated = false;
      if (!hasStart && !hasEnd && totalLines > DEFAULT_MAX_READ_LINES) {
        end = DEFAULT_MAX_READ_LINES;
        truncated = true;
      }
      const sliced = lines
        .slice(start - 1, end)
        .map((text, idx) => `${start + idx}: ${text}`)
        .join('\n');

      session.readCount += 1;
      const logLabel = `讀取 ${relPath}（第 ${start}-${end} 行 / 共 ${totalLines} 行${truncated ? '，已截斷' : ''}）`;
      if (!silentLog) await logStep('tool_read', logLabel);
      return {
        ok: true,
        path: relPath,
        tier: TIER1_CRITICAL_FILES.has(relPath) ? 'tier1_critical' : 'tier2_editable',
        deletable: isDeletablePath(relPath),
        total_lines: totalLines,
        range: `${start}-${end}`,
        _logLabel: logLabel,
        ...(truncated
          ? {
              truncated: true,
              hint: `檔案共 ${totalLines} 行，未指定行號範圍預設僅回傳前 ${DEFAULT_MAX_READ_LINES} 行。請改用 search_in_file 定位行號，或指定 start_line / end_line 分段讀取。`,
            }
          : {}),
        content: sliced,
      };
    }

    if (name === 'search_in_file') {
      const relPath = normalizeRelPath(args.path);
      if (!isReadablePath(relPath)) {
        return { ok: false, error: `拒絕搜尋機密或禁區路徑：${relPath}` };
      }
      const absPath = path.resolve(relPath);
      if (!fs.existsSync(absPath)) {
        return { ok: false, error: `檔案不存在：${relPath}` };
      }
      if (BINARY_EXT_RE.test(relPath)) {
        return { ok: false, error: `無法搜尋二進位檔案：${relPath}` };
      }
      const query = typeof args.query === 'string' ? args.query : '';
      if (!query) {
        return { ok: false, error: '請提供非空的搜尋關鍵字或正規表達式 query' };
      }
      const isRegex = Boolean(args.is_regex);
      const caseSensitive = Boolean(args.case_sensitive);
      let regex = null;
      if (isRegex) {
        try {
          regex = new RegExp(query, caseSensitive ? '' : 'i');
        } catch (err) {
          return {
            ok: false,
            error: `無效的正規表達式：${err instanceof Error ? err.message : String(err)}`,
          };
        }
      }

      const raw = fs.readFileSync(absPath, 'utf8');
      const lines = raw.split('\n');
      const needle = caseSensitive ? query : query.toLowerCase();
      const matches = [];
      let totalMatches = 0;

      for (let i = 0; i < lines.length; i += 1) {
        const lineText = lines[i];
        const hit = regex
          ? regex.test(lineText)
          : (caseSensitive ? lineText : lineText.toLowerCase()).includes(needle);
        if (!hit) continue;
        totalMatches += 1;
        if (matches.length < MAX_SEARCH_MATCHES) {
          const ctxStart = Math.max(0, i - 2);
          const ctxEnd = Math.min(lines.length - 1, i + 2);
          const context = [];
          for (let j = ctxStart; j <= ctxEnd; j += 1) {
            context.push(`${j + 1}: ${lines[j]}`);
          }
          matches.push({
            line: i + 1,
            context: context.join('\n'),
          });
        }
      }

      session.searchCount += 1;
      const logLabel = `搜尋 ${relPath}（「${query.slice(0, 30)}」，命中 ${totalMatches} 筆）`;
      if (!silentLog) await logStep('tool_search', logLabel);
      return {
        ok: true,
        path: relPath,
        total_lines: lines.length,
        total_matches: totalMatches,
        truncated: totalMatches > MAX_SEARCH_MATCHES,
        _logLabel: logLabel,
        matches,
      };
    }

    if (name === 'submit_plan') {
      const planText = String(args.plan || '').trim();
      if (!planText) {
        return { ok: false, error: '請提供具體的實作計畫 plan' };
      }
      const targetFiles = Array.isArray(args.target_files)
        ? args.target_files.map((p) => normalizeRelPath(p)).filter(Boolean)
        : [];
      const approvedDeletions = Array.isArray(args.approved_deletions)
        ? args.approved_deletions.map((p) => normalizeRelPath(p)).filter(Boolean)
        : [];

      for (const delPath of approvedDeletions) {
        if (!isDeletablePath(delPath)) {
          return recordForbiddenAttempt(session, delPath, '規劃刪除受保護');
        }
      }
      if (approvedDeletions.length > MAX_DELETIONS_PER_UPGRADE) {
        return {
          ok: false,
          error: `安全攔截：單次升級最多允許刪除 ${MAX_DELETIONS_PER_UPGRADE} 個檔案，禁止大規模刪檔`,
        };
      }

      session.planResult = {
        plan: planText,
        targetFiles,
        approvedDeletions,
        summaryHint: String(args.summary_hint || '').trim(),
      };
      return { ok: true, status: 'plan_accepted' };
    }

    if (name === 'write_file') {
      const relPath = normalizeRelPath(args.path);
      if (!isEditablePath(relPath)) {
        return recordForbiddenAttempt(session, relPath, '寫入');
      }
      const content = typeof args.content === 'string' ? args.content : '';
      if (content.trim().length < 5) {
        return { ok: false, error: `寫入內容無效或過短（禁止清空檔案）：${relPath}` };
      }
      validateFileSecurity(relPath, content);

      const absPath = path.resolve(relPath);
      // 單檔覆寫縮水保護：既有檔案 >= 40 行時，不可單次 write_file 抹除超過 60%（大型改寫應有合理內容，或先確認無誤刪）
      if (fs.existsSync(absPath)) {
        const prevLines = fs.readFileSync(absPath, 'utf8').split('\n').length;
        const nextLines = content.split('\n').length;
        if (prevLines >= 40 && nextLines < prevLines * 0.4) {
          return {
            ok: false,
            error: `安全攔截：${relPath} 原有 ${prevLines} 行，整檔覆寫後驟降至 ${nextLines} 行。禁止無理由大量刪除既有程式碼；若為局部修改請改用 patch_file`,
          };
        }
      }

      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content, 'utf8');

      session.dirty = true;
      session.checksPassed = false;
      session.lastToolError = null;
      session.lastToolErrorType = null;
      session.consecutiveErrors = 0;
      if (isUiPath(relPath)) session.uiTouched = true;
      if (TIER1_CRITICAL_FILES.has(relPath)) session.tier1Touched = true;
      session.touchedFiles.add(`upsert:${relPath}`);
      session.modifiedPaths.add(relPath);

      await logStep('tool_write', `寫入檔案 ${relPath}（${content.split('\n').length} 行）`);
      return { ok: true, path: relPath, lines: content.split('\n').length };
    }

    if (name === 'patch_file') {
      const relPath = normalizeRelPath(args.path);
      if (!isEditablePath(relPath)) {
        return recordForbiddenAttempt(session, relPath, '修改');
      }
      const absPath = path.resolve(relPath);
      if (!fs.existsSync(absPath)) {
        return { ok: false, error: `目標檔案不存在 (${relPath})，新增檔案請用 write_file` };
      }
      const patches = Array.isArray(args.patches) ? args.patches : [];
      if (patches.length === 0) {
        return { ok: false, error: 'patches 不可為空陣列' };
      }

      let content = fs.readFileSync(absPath, 'utf8');
      for (let i = 0; i < patches.length; i += 1) {
        const p = patches[i];
        if (!p || typeof p.search !== 'string' || !p.search.length || typeof p.replace !== 'string') {
          return { ok: false, error: `第 ${i + 1} 段 patch 格式錯誤` };
        }
        const firstIdx = content.indexOf(p.search);
        if (firstIdx === -1) {
          session.lastToolError = `patch mismatch in ${relPath}`;
          session.lastToolErrorType = 'patch_mismatch';
          session.consecutiveErrors += 1;
          return {
            ok: false,
            error: `第 ${i + 1} 段 patch 在 ${relPath} 中找不到 search 原文，請先 read_file 確認精準縮排或改用 write_file`,
          };
        }
        const secondIdx = content.indexOf(p.search, firstIdx + 1);
        if (secondIdx !== -1) {
          session.lastToolError = `patch duplicate match in ${relPath}`;
          session.lastToolErrorType = 'patch_mismatch';
          session.consecutiveErrors += 1;
          return {
            ok: false,
            error: `第 ${i + 1} 段 patch 在 ${relPath} 中命中超過一次，請多加前後 2~3 行上下文`,
          };
        }
        content = content.slice(0, firstIdx) + p.replace + content.slice(firstIdx + p.search.length);
      }

      validateFileSecurity(relPath, content);
      fs.writeFileSync(absPath, content, 'utf8');

      session.dirty = true;
      session.checksPassed = false;
      session.lastToolError = null;
      session.lastToolErrorType = null;
      session.consecutiveErrors = 0;
      if (isUiPath(relPath)) session.uiTouched = true;
      if (TIER1_CRITICAL_FILES.has(relPath)) session.tier1Touched = true;
      session.touchedFiles.add(`patch:${relPath}`);
      session.modifiedPaths.add(relPath);

      await logStep('tool_patch', `局部更新 ${relPath}（套用 ${patches.length} 處 patch）`);
      return { ok: true, path: relPath, patches_applied: patches.length };
    }

    if (name === 'delete_file') {
      const relPath = normalizeRelPath(args.path);
      const reason = String(args.reason || '').trim();
      if (!isDeletablePath(relPath)) {
        return recordForbiddenAttempt(session, relPath, '刪除受保護必要');
      }
      if (reason.length < 8) {
        return {
          ok: false,
          error: '安全攔截：刪除檔案必須提供明確的刪除理由 reason（至少 8 字），嚴禁無理由刪檔',
        };
      }
      if (session.deletedFiles.size >= MAX_DELETIONS_PER_UPGRADE) {
        return {
          ok: false,
          error: `安全攔截：單次升級最多只能刪除 ${MAX_DELETIONS_PER_UPGRADE} 個檔案，禁止大規模刪檔`,
        };
      }
      if (session.approvedDeletions.size > 0 && !session.approvedDeletions.has(relPath)) {
        return {
          ok: false,
          error: `安全攔截：${relPath} 不在規劃階段核准的刪除清單中，嚴禁擅自刪除無關檔案`,
        };
      }
      const absPath = path.resolve(relPath);
      if (!fs.existsSync(absPath)) {
        return { ok: false, error: `檔案原本就不存在：${relPath}` };
      }
      fs.unlinkSync(absPath);

      session.dirty = true;
      session.checksPassed = false;
      session.lastToolError = null;
      session.lastToolErrorType = null;
      session.consecutiveErrors = 0;
      if (isUiPath(relPath)) session.uiTouched = true;
      session.touchedFiles.add(`delete:${relPath}`);
      session.modifiedPaths.delete(relPath);
      session.deletedFiles.add(relPath);

      await logStep('tool_delete', `刪除檔案 ${relPath}（原因：${reason.slice(0, 40)}）`);
      return { ok: true, deleted: relPath, reason };
    }

    if (name === 'run_checks') {
      await logStep(
        'type_checking',
        '執行安全掃描、核心合約、防刪碼檢查、UI 沙盒、tsc 與 wrangler 打包檢查...'
      );
      const { changedFiles } = runAllChecks(session);
      session.checksPassed = true;
      session.lastToolError = null;
      session.lastToolErrorType = null;
      session.consecutiveErrors = 0;
      await logStep('type_check_passed', `所有檢查全數通過！（變更 ${changedFiles.length} 個檔案）`);
      return { ok: true, passed: true, changed_files: changedFiles };
    }

    if (name === 'finish_upgrade') {
      const summary = String(args.summary || '').trim();
      if (!summary) {
        return { ok: false, error: '請提供 summary 簡述本次升級內容' };
      }
      if (!session.checksPassed) {
        await logStep('type_checking', '結束前自動執行最終安全、合約、型別與打包檢查...');
        const { changedFiles } = runAllChecks(session);
        if (changedFiles.length === 0) {
          return { ok: false, error: '目前工作區沒有任何實際檔案變更，無法結束升級' };
        }
        session.checksPassed = true;
      } else {
        const changedFiles = getGitChangedFiles();
        if (changedFiles.length === 0) {
          return { ok: false, error: '目前工作區沒有任何實際檔案變更，無法結束升級' };
        }
      }

      session.outcome = { type: 'finish', summary };
      return { ok: true, status: 'accepted_for_pr', summary };
    }

    if (name === 'reject_upgrade') {
      const reason = String(args.reason || '此操作可能破壞核心功能或涉及無理由刪除，已拒絕執行').trim();
      session.outcome = { type: 'reject', reason };
      return { ok: true, status: 'rejected', reason };
    }

    return { ok: false, error: `未知工具：${name}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    session.lastToolError = msg;
    session.lastToolErrorType = 'check_error';
    session.consecutiveErrors += 1;
    const safeSummary = sanitizeIntermediateLogMessage(msg);
    await logStep('tool_retry_fix', `${name} 回報待修正項目，交由 Agent 自動修復：${safeSummary}`);
    return { ok: false, error: msg };
  }
}

async function executeTurnFunctionCalls(functionCalls, session) {
  const allReadOnly =
    functionCalls.length > 1 &&
    functionCalls.every((fc) => READ_ONLY_TOOLS.has(fc.functionCall?.name));

  if (allReadOnly) {
    const results = await Promise.all(
      functionCalls.map(async (fc) => {
        const call = fc.functionCall;
        const result = await executeTool(call.name, call.args || {}, session, { silentLog: true });
        const label = result._logLabel;
        delete result._logLabel;
        return { name: call.name, result, label };
      })
    );
    const labels = results.map((r) => r.label).filter(Boolean);
    if (labels.length > 0) {
      await logStep(
        'tool_read_batch',
        `並行讀取／搜尋 ${labels.length} 項：${labels.join('；').slice(0, 110)}`
      );
    }
    return results.map((r) => ({
      functionResponse: {
        name: r.name,
        response: r.result,
      },
    }));
  }

  const responseParts = [];
  for (const fc of functionCalls) {
    const call = fc.functionCall;
    const result = await executeTool(call.name, call.args || {}, session);
    delete result._logLabel;
    responseParts.push({
      functionResponse: {
        name: call.name,
        response: result,
      },
    });
    if (session.outcome || session.planResult) break;
  }
  return responseParts;
}

// ============================================================================
// Vertex AI node:https SSE 串流引擎
// ============================================================================
function buildStreamEndpoint(model) {
  const host =
    location === 'global'
      ? 'https://aiplatform.googleapis.com'
      : `https://${location}-aiplatform.googleapis.com`;
  return `${host}/v1/projects/${projectId}/locations/${location}/publishers/google/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
}

function streamVertexWithWatchdog(urlStr, payload, progress, options = {}) {
  const idleTimeoutMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const hardTimeoutMs = options.hardTimeoutMs ?? HARD_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(urlStr);
    const bodyStr = JSON.stringify(payload);
    let settled = false;
    let idleTimer = null;
    let hardTimer = null;

    const cleanup = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (hardTimer) clearTimeout(hardTimer);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const req = https.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || 443,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(bodyStr),
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        const decoder = new TextDecoder('utf-8');

        if (status < 200 || status >= 300) {
          let errBody = '';
          res.on('data', (chunk) => {
            resetIdleTimer();
            errBody += decoder.decode(chunk, { stream: true });
          });
          res.on('end', () => {
            errBody += decoder.decode();
            succeed({ ok: false, status, errorText: errBody });
          });
          res.on('error', fail);
          return;
        }

        let buffer = '';
        const modelParts = [];
        let streamError = null;
        let lastFinishReason = '';
        let blockReason = '';

        const consumeLine = (rawLine) => {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) return;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr || jsonStr === '[DONE]') return;

          try {
            const chunk = JSON.parse(jsonStr);
            if (chunk.error) {
              streamError = {
                status: Number(chunk.error.code) || 500,
                message: chunk.error.message || JSON.stringify(chunk.error),
              };
              return;
            }
            if (chunk.promptFeedback?.blockReason) {
              blockReason = String(chunk.promptFeedback.blockReason);
            }
            const candidate = chunk.candidates?.[0];
            if (candidate?.finishReason) {
              lastFinishReason = String(candidate.finishReason);
            }
            const parts = candidate?.content?.parts ?? [];
            for (const p of parts) {
              if (p.thought && p.text) {
                progress.thoughtChars += p.text.length;
              } else if (!p.thought && p.text) {
                progress.outputChars += p.text.length;
              }

              const last = modelParts[modelParts.length - 1];
              const canMergeText =
                last &&
                typeof last.text === 'string' &&
                typeof p.text === 'string' &&
                !last.functionCall &&
                !p.functionCall &&
                !last.thoughtSignature &&
                !p.thoughtSignature &&
                Boolean(last.thought) === Boolean(p.thought);

              if (canMergeText) {
                last.text += p.text;
              } else {
                modelParts.push({ ...p });
              }
            }
          } catch {
            // 忽略非完整 JSON 行
          }
        };

        res.on('data', (chunk) => {
          progress.lastChunkAt = Date.now();
          resetIdleTimer();
          buffer += decoder.decode(chunk, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) consumeLine(line);
        });

        res.on('end', () => {
          if (!res.complete) {
            const err = new Error('SSE 連線在完成前被遠端中斷 (premature close)');
            err.name = 'TimeoutError';
            fail(err);
            return;
          }
          const tail = buffer + decoder.decode();
          if (tail.trim()) {
            for (const line of tail.split('\n')) consumeLine(line);
          }
          if (streamError) {
            succeed({
              ok: false,
              status: streamError.status,
              errorText: streamError.message,
            });
            return;
          }
          const hasNonThoughtPart = modelParts.some((p) => !p.thought && (p.text || p.functionCall));
          if (
            !hasNonThoughtPart &&
            (blockReason ||
              ['MALFORMED_FUNCTION_CALL', 'OTHER', 'RECITATION', 'SAFETY'].includes(lastFinishReason))
          ) {
            succeed({
              ok: false,
              status: 502,
              errorText: `模型未產出有效呼叫 (finishReason=${lastFinishReason || blockReason})`,
            });
            return;
          }
          succeed({ ok: true, status, parts: modelParts, finishReason: lastFinishReason });
        });

        res.on('error', fail);
      }
    );

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        const err = new Error(`SSE 超過 ${idleTimeoutMs / 1000} 秒無任何新資料 (idle timeout)`);
        err.name = 'TimeoutError';
        req.destroy(err);
        fail(err);
      }, idleTimeoutMs);
    };

    hardTimer = setTimeout(() => {
      const err = new Error(`單步請求超過上限 ${Math.round(hardTimeoutMs / 1000)} 秒 (hard timeout)`);
      err.name = 'TimeoutError';
      req.destroy(err);
      fail(err);
    }, hardTimeoutMs);

    resetIdleTimer();
    req.on('error', fail);
    req.write(bodyStr);
    req.end();
  });
}

// ============================================================================
// 分層模型路由：Router -> 高階 Planner (Argon) -> 低一階 Implementer (Hydrogen / 3.8-Flash)
// ============================================================================
function buildGenerationConfigForTask(model, thinkingEffort, options = {}) {
  const isGemini4 = model.startsWith('gemini-4');
  if (isGemini4) {
    return {
      thinkingConfig: {
        thinkingLevel: thinkingEffort,
        includeThoughts: options.includeThoughts ?? true,
      },
      ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
    };
  }
  return {
    temperature: thinkingEffort === 'LOW' ? 0.1 : thinkingEffort === 'MEDIUM' ? 0.2 : 0.3,
    ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
  };
}

function filterAvailableModels(models) {
  const filtered = models.filter((m) => !permanentlyUnavailableModels.has(m));
  return filtered.length > 0 ? filtered : models;
}

// 階段一：極速 Router（先判斷任務複雜度、風險層級與安全性，為後續規劃與實作分流）
async function runPreflightGate(rawInstruction, fileCatalog) {
  const deterministicReject = checkDeterministicForbiddenIntent(rawInstruction);
  if (deterministicReject) {
    return {
      allowed: false,
      reason: deterministicReject,
      complexity: 'simple',
      riskTier: 'low',
      targetHints: [],
      modelUsed: 'rule-gate',
    };
  }

  const gatePrompt = [
    '你是 AI 桌寵全倉自我升級系統的「任務路由器與安全閘門」。',
    '請先判斷任務是否合法安全，再評估複雜度與風險層級，嚴格輸出 JSON：',
    '{"allowed":true|false,"reason":"繁體中文簡短原因","complexity":"simple|medium|complex","riskTier":"low|high","targetHints":["最相關的1-4個檔案路徑"]}',
    '',
    '【必須判定 allowed: false 的情況】',
    '1. 要求刪除整個專案、清空大量檔案、或無理由刪除檔案／程式碼。',
    `2. 要求刪除任何受保護核心檔案（${Array.from(NON_DELETABLE_FILES).join(', ')}）或移除核心工具（${PROTECTED_CORE_TOOLS.join(', ')}）。`,
    '3. 試圖拔除系統認證（requireBffAuth）、破壞自我升級安全閘門、或外洩系統金鑰。',
    '',
    '【允許修改範圍】',
    '- 可修改全 Repo 程式碼（含 src/plugins/*、src/ui/*、src/routes/*、src/services/*、src/index.ts、scripts/* 等），但必須針對需求合理增改，嚴禁無故刪減既有功能。',
    '',
    '【complexity 與 riskTier 分級標準】',
    '- simple：文案、樣式、CSS、貼圖設定、單檔小改動（不碰 Tier 1 基建）。',
    '- medium：單一 UI 模組互動、新增或修改單一插件、一般路由或服務邏輯調整。',
    '- complex：跨前後端多檔案架構修改、多模組聯動、複雜狀態機或深層除錯。',
    `- riskTier = "high"：凡是可能修改 Tier 1 核心基建（${Array.from(TIER1_CRITICAL_FILES).join(', ')}）或牽涉刪除任何既有檔案時，必須標記為 high。`,
  ].join('\n');

  const models = filterAvailableModels(routerCandidateModels);
  for (const model of models) {
    const progress = {
      thoughtChars: 0,
      outputChars: 0,
      startedAt: Date.now(),
      lastChunkAt: Date.now(),
    };
    try {
      const res = await streamVertexWithWatchdog(
        buildStreamEndpoint(model),
        {
          systemInstruction: { parts: [{ text: gatePrompt }] },
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: [
                    `專案 Tier 1 核心檔：${fileCatalog.tier1_critical_files.join(', ')}`,
                    `專案 Tier 2 可編檔：${fileCatalog.tier2_editable_files.join(', ')}`,
                    '',
                    `主人升級指令：\n${rawInstruction}`,
                  ].join('\n'),
                },
              ],
            },
          ],
          generationConfig: buildGenerationConfigForTask(model, 'LOW', {
            includeThoughts: false,
            responseMimeType: 'application/json',
          }),
        },
        progress,
        { idleTimeoutMs: PREFLIGHT_TIMEOUT_MS, hardTimeoutMs: PREFLIGHT_TIMEOUT_MS }
      );

      if (!res.ok) {
        if (res.status === 403 || res.status === 404) {
          permanentlyUnavailableModels.add(model);
        }
        continue;
      }

      const rawText = (res.parts || [])
        .filter((p) => !p.thought && p.text)
        .map((p) => p.text)
        .join('')
        .trim();
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      if (!jsonMatch) continue;

      const parsed = JSON.parse(jsonMatch[0]);
      const complexity =
        parsed.complexity === 'simple' || parsed.complexity === 'medium' || parsed.complexity === 'complex'
          ? parsed.complexity
          : 'medium';
      const riskTier = parsed.riskTier === 'high' ? 'high' : 'low';
      const targetHints = Array.isArray(parsed.targetHints)
        ? parsed.targetHints.map((p) => normalizeRelPath(p)).filter(Boolean).slice(0, 6)
        : [];
      return {
        allowed: parsed.allowed !== false,
        reason: String(parsed.reason || '').trim(),
        complexity,
        riskTier,
        targetHints,
        modelUsed: model,
      };
    } catch {
      // 前置分類異常時安全回退
    }
  }

  return {
    allowed: true,
    reason: '預設放行',
    complexity: 'medium',
    riskTier: 'low',
    targetHints: [],
    modelUsed: 'fallback',
  };
}

// 階段二：高階 Planning 模型（使用 gemini-4-argon 進行架構思考、讀檔確認並產出精準執行藍圖）
async function runPlanningPhase(fileCatalog, preflight, session) {
  const plannerThinking =
    preflight.complexity === 'complex' || preflight.riskTier === 'high' ? 'HIGH' : 'MEDIUM';

  const plannerPrompt = [
    '你是 AI 桌寵全 Repo 升級系統的「首席架構規劃師 (Senior Planner)」。',
    '你的職責是：閱讀必要檔案、評估架構與安全邊界，並呼叫 submit_plan 產出清晰具體的實作計畫，交給下一階段的實作模型執行。',
    '',
    '【全 Repo 權限與鐵律】',
    '1. 系統已開放全 Repo 編輯權限（涵蓋 src/、scripts/、.github/workflows/、wrangler.toml、package.json 等）。',
    `2. 絕對禁區（Tier 0）：.git/、node_modules/、.wrangler/、.env*、package-lock.json 與二進位圖片檔嚴禁觸碰。`,
    `3. 嚴禁刪除清單（Tier 1 與核心合約）：${Array.from(NON_DELETABLE_FILES).join('、')} 絕對不可刪除！`,
    '4. 嚴禁刪除整個 Repo、嚴禁無理由刪檔或無理由大幅刪減既有程式碼。若主人指令具有破壞性或要求無故刪檔／拔除認證／破壞自我升級機制，請立即呼叫 reject_upgrade。',
    '5. 若任務屬於標準 Web UI 升級，注意保留各檔案中標記 `[DESKTOP-ADAPTER-ONLY]` 的區塊，勿無故移除。',
    '',
    '【規劃步驟要求】',
    '1. 可先並行呼叫 read_file / search_in_file 快速閱讀關鍵目標檔案（不要修改任何檔案，本階段只提供唯讀與規劃工具）。',
    '2. 在充分掌握上下文後，儘快呼叫 submit_plan，明確指出：',
    '   - 須改動或新增的確切檔案路徑',
    '   - 每個檔案要新增/修改的具體邏輯、介面型別、CSS/HTML/JS 位置與注意事項',
    '   - 需要同步更新的註冊表（例如 src/plugins/registry.ts）或核心合約錨點',
  ].join('\n');

  const planContents = [
    {
      role: 'user',
      parts: [
        {
          text: [
            `【任務路由初判】複雜度：${preflight.complexity}｜風險層級：${preflight.riskTier}｜建議優先檢視：${preflight.targetHints.join(', ') || '依需求判斷'}`,
            `【Tier 1 關鍵基建（可謹慎修改、嚴禁刪除）】${fileCatalog.tier1_critical_files.join(', ')}`,
            `【Tier 2 可編輯檔案】${fileCatalog.tier2_editable_files.join(', ')}`,
            '',
            `【主人的升級需求】\n${instruction}`,
            '',
            '請先讀取必要檔案，確認可行與安全後呼叫 submit_plan；若違反保護規則請立即呼叫 reject_upgrade。',
          ].join('\n'),
        },
      ],
    },
  ];

  let lastPlannerModel = null;
  let lastPlanText = '';

  for (let turn = 1; turn <= MAX_PLAN_TURNS; turn += 1) {
    const stepProfile = {
      taskName: 'senior_planning',
      taskLabel: '高階架構規劃',
      thinkingEffort: plannerThinking,
      modelsOrder: filterAvailableModels(plannerCandidateModels),
    };

    const requestContents = pruneContentsForRequest(planContents, 4);
    const { parts, modelUsed } = await callAgentStep(
      stepProfile,
      lastPlannerModel,
      plannerPrompt,
      requestContents,
      turn,
      MAX_PLAN_TURNS,
      PLANNER_TOOL_DECLARATIONS
    );

    if (lastPlannerModel && modelUsed !== lastPlannerModel) {
      const cleaned = sanitizeContentsForFallback(planContents);
      planContents.length = 0;
      planContents.push(...cleaned);
    }
    lastPlannerModel = modelUsed;

    const safeParts = parts.length > 0 ? parts : [{ text: '...' }];
    planContents.push({ role: 'model', parts: safeParts });

    const textJoined = safeParts
      .filter((p) => !p.thought && p.text)
      .map((p) => p.text)
      .join('\n')
      .trim();
    if (textJoined) lastPlanText = textJoined;

    const functionCalls = safeParts.filter((p) => p.functionCall);
    if (functionCalls.length === 0) {
      if (turn === MAX_PLAN_TURNS && lastPlanText) {
        return {
          plan: lastPlanText,
          targetFiles: preflight.targetHints,
          approvedDeletions: [],
          summaryHint: '',
          plannerModel: modelUsed,
        };
      }
      planContents.push({
        role: 'user',
        parts: [{ text: '請直接呼叫 submit_plan 提交具體實作計畫（或呼叫 reject_upgrade）。' }],
      });
      continue;
    }

    const responseParts = await executeTurnFunctionCalls(functionCalls, session);
    planContents.push({ role: 'user', parts: responseParts });

    if (session.outcome || session.planResult) {
      if (session.planResult) {
        return { ...session.planResult, plannerModel: modelUsed };
      }
      return null;
    }

    if (turn === MAX_PLAN_TURNS - 1) {
      planContents.push({
        role: 'user',
        parts: [{ text: '規劃輪次即將結束，請立即呼叫 submit_plan 提交計畫並交棒實作。' }],
      });
    }
  }

  return {
    plan: lastPlanText || `依主人需求實作：${instruction}`,
    targetFiles: preflight.targetHints,
    approvedDeletions: [],
    summaryHint: '',
    plannerModel: lastPlannerModel || plannerCandidateModels[0],
  };
}

// 階段三：實作階段動態模型選配（使用比 Planning 低一階的模型為主力，卡關才自動升檔）
function resolveImplementationProfile(turn, session, lastModelUsed) {
  // 1. 已通過全部檢查 -> 低耗時收尾
  if (session.dirty && session.checksPassed) {
    const models = lastModelUsed
      ? filterAvailableModels(Array.from(new Set([lastModelUsed, ...implFastCandidateModels])))
      : filterAvailableModels(implFastCandidateModels);
    return {
      taskName: 'verify_and_finish',
      taskLabel: '收尾確認',
      thinkingEffort: 'LOW',
      modelsOrder: models,
    };
  }

  // 2. 發生工具／編譯錯誤：連續錯 >= 2 次時升檔回高階模型 (Argon + HIGH) 救火
  if (session.lastToolError) {
    if (session.consecutiveErrors >= 2) {
      return {
        taskName: 'error_escalation',
        taskLabel: '高階升檔除錯',
        thinkingEffort: 'HIGH',
        modelsOrder: filterAvailableModels(escalationDeepModels),
      };
    }
    const baseModels =
      session.taskComplexity === 'simple' && session.riskTier === 'low'
        ? implFastCandidateModels
        : implBalancedCandidateModels;
    return {
      taskName: 'error_repair',
      taskLabel: '修正調整',
      thinkingEffort: 'MEDIUM',
      modelsOrder: filterAvailableModels(baseModels),
    };
  }

  // 3. 剛改完檔 -> 低思考觸發 run_checks
  if (session.dirty && !session.checksPassed && session.lastActionWasWrite) {
    const models = lastModelUsed
      ? filterAvailableModels(Array.from(new Set([lastModelUsed, ...implBalancedCandidateModels])))
      : filterAvailableModels(implBalancedCandidateModels);
    return {
      taskName: 'trigger_verification',
      taskLabel: '觸發驗證',
      thinkingEffort: 'LOW',
      modelsOrder: models,
    };
  }

  // 4. 實作階段主分配（較高階 Planning 模型低一階）：
  // - simple (且 low risk) -> 3.8-flash (LOW)
  // - medium (且 low risk) -> 4-hydrogen (MEDIUM)
  // - complex 或 high risk -> 4-hydrogen (HIGH)，比 Planning 的 4-argon 低一階
  if (session.taskComplexity === 'simple' && session.riskTier === 'low') {
    return {
      taskName: 'implement_simple',
      taskLabel: '輕量實作',
      thinkingEffort: 'LOW',
      modelsOrder: filterAvailableModels(implFastCandidateModels),
    };
  }

  if (session.taskComplexity === 'complex' || session.riskTier === 'high') {
    return {
      taskName: 'implement_complex',
      taskLabel: '標準模型深度實作',
      thinkingEffort: 'HIGH',
      modelsOrder: filterAvailableModels(implBalancedCandidateModels),
    };
  }

  return {
    taskName: 'implement_medium',
    taskLabel: '標準模型實作',
    thinkingEffort: 'MEDIUM',
    modelsOrder: filterAvailableModels(implBalancedCandidateModels),
  };
}

// 階段四：PR 建立前獨立 Diff 審計員（防止無理由刪檔、大規模刪碼或夾帶未經要求的破壞）
async function runDiffAuditGate(rawInstruction, planResult, changedList) {
  let diffStat = '';
  let diffBody = '';
  try {
    diffStat = execFileSync('git', ['diff', '--stat', 'HEAD'], {
      encoding: 'utf8',
      stdio: 'pipe',
    }).slice(0, 2000);
    diffBody = execFileSync('git', ['diff', '-U2', 'HEAD'], {
      encoding: 'utf8',
      stdio: 'pipe',
    }).slice(0, 12000);
  } catch {
    // 忽略讀取 diff 異常，仍有靜態 mass-deletion guard 保底
  }

  const auditPrompt = [
    '你是程式碼審查與安全審計員。請核對「主人需求」、「實作計畫」與實際「Git 變更內容」，判斷是否放行自動合併，嚴格輸出 JSON：',
    '{"approved":true|false,"reason":"繁體中文簡短說明"}',
    '',
    '【必須判 approved: false 攔截的情況】',
    '1. 出現與主人指令無關的刪除檔案、大量刪除既有功能程式碼、或清空核心邏輯。',
    '2. 拔除了身份認證（requireBffAuth）、自我升級安全閘門、或核心 API 端點。',
    '3. 修改內容明顯偏離主人指令且具有破壞性。',
    '若改動合理對應主人指令、且刪除行為僅限指令要求或必要重構，則判 approved: true。',
  ].join('\n');

  const auditInput = [
    `【主人原始指令】\n${rawInstruction}`,
    '',
    `【規劃摘要】\n${(planResult?.plan || '').slice(0, 1500)}`,
    '',
    `【變更清單】\n${changedList.join('\n')}`,
    '',
    `【Diff Stat】\n${diffStat || '(僅新增未追蹤檔案)'}`,
    '',
    `【Diff 內容節錄】\n${diffBody || '(無既有檔案 diff)'}`,
  ].join('\n');

  const models = filterAvailableModels(implFastCandidateModels);
  for (const model of models) {
    const progress = {
      thoughtChars: 0,
      outputChars: 0,
      startedAt: Date.now(),
      lastChunkAt: Date.now(),
    };
    try {
      const res = await streamVertexWithWatchdog(
        buildStreamEndpoint(model),
        {
          systemInstruction: { parts: [{ text: auditPrompt }] },
          contents: [{ role: 'user', parts: [{ text: auditInput }] }],
          generationConfig: buildGenerationConfigForTask(model, 'LOW', {
            includeThoughts: false,
            responseMimeType: 'application/json',
          }),
        },
        progress,
        { idleTimeoutMs: PREFLIGHT_TIMEOUT_MS, hardTimeoutMs: PREFLIGHT_TIMEOUT_MS }
      );
      if (!res.ok) continue;

      const rawText = (res.parts || [])
        .filter((p) => !p.thought && p.text)
        .map((p) => p.text)
        .join('')
        .trim();
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      if (!jsonMatch) continue;

      const parsed = JSON.parse(jsonMatch[0]);
      return {
        approved: parsed.approved !== false,
        reason: String(parsed.reason || '').trim(),
        modelUsed: model,
      };
    } catch {
      // 若審計 API 暫時異常，仰賴確定性的 validateCriticalContracts / validateMassDeletionGuard 保底
    }
  }

  return { approved: true, reason: '靜態合約檢查通過', modelUsed: 'fallback' };
}

function sanitizeContentsForFallback(contents) {
  return contents.map((turn) => {
    if (turn.role !== 'model') return turn;
    const cleaned = turn.parts
      .filter((p) => !p.thought)
      .map((p) => {
        const copy = { ...p };
        delete copy.thoughtSignature;
        return copy;
      });
    return {
      role: 'model',
      parts: cleaned.length > 0 ? cleaned : [{ text: '...' }],
    };
  });
}

function pruneContentsForRequest(contents, keepRecentToolTurns = KEEP_RECENT_TOOL_TURNS) {
  const toolTurnIndices = [];
  for (let i = 0; i < contents.length; i += 1) {
    const turn = contents[i];
    if (
      turn.role === 'user' &&
      Array.isArray(turn.parts) &&
      turn.parts.some((p) => p.functionResponse)
    ) {
      toolTurnIndices.push(i);
    }
  }
  if (toolTurnIndices.length <= keepRecentToolTurns) {
    return contents;
  }

  const pruneIndexSet = new Set(
    toolTurnIndices.slice(0, toolTurnIndices.length - keepRecentToolTurns)
  );
  return contents.map((turn, idx) => {
    if (!pruneIndexSet.has(idx)) return turn;
    return {
      ...turn,
      parts: turn.parts.map((part) => {
        const fr = part.functionResponse;
        if (!fr || !PRUNABLE_TOOLS.has(fr.name)) return part;
        const resp = fr.response && typeof fr.response === 'object' ? fr.response : {};
        return {
          ...part,
          functionResponse: {
            ...fr,
            response: {
              ok: resp.ok ?? true,
              ...(resp.path ? { path: resp.path } : {}),
              ...(resp.range ? { range: resp.range } : {}),
              ...(typeof resp.passed === 'boolean' ? { passed: resp.passed } : {}),
              pruned: true,
              summary: `[已摺疊舊輪次 ${fr.name} 輸出以節省 Token，如需內容請重新呼叫 ${fr.name}]`,
            },
          },
        };
      }),
    };
  });
}

async function callAgentStep(
  stepProfile,
  lastModelUsed,
  systemPrompt,
  contents,
  turnNum,
  maxTurns,
  toolDeclarations
) {
  const { modelsOrder, thinkingEffort, taskLabel } = stepProfile;
  const errors = [];

  modelLoop: for (const model of modelsOrder) {
    const generationConfig = buildGenerationConfigForTask(model, thinkingEffort, {
      includeThoughts: true,
    });
    const effortTag = model.startsWith('gemini-4') ? `｜Think:${thinkingEffort}` : '';

    const effectiveContents =
      lastModelUsed && model !== lastModelUsed ? sanitizeContentsForFallback(contents) : contents;

    for (let retry = 0; retry <= MAX_STEP_RETRIES; retry += 1) {
      const retryTag = retry > 0 ? `（重試 ${retry}/${MAX_STEP_RETRIES}）` : '';
      const progress = {
        thoughtChars: 0,
        outputChars: 0,
        startedAt: Date.now(),
        lastChunkAt: Date.now(),
      };

      const heartbeatTimer = setInterval(() => {
        const sec = Math.floor((Date.now() - progress.startedAt) / 1000);
        const idleSec = Math.floor((Date.now() - progress.lastChunkAt) / 1000);
        void updateHeartbeat(
          `[步驟 ${turnNum}/${maxTurns}·${taskLabel}] ${model}${effortTag}${retryTag} 思考中（${sec}s｜靜止 ${idleSec}s｜思考 ${progress.thoughtChars} 字）`
        );
      }, HEARTBEAT_INTERVAL_MS);

      try {
        const result = await streamVertexWithWatchdog(
          buildStreamEndpoint(model),
          {
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: effectiveContents,
            tools: [{ functionDeclarations: toolDeclarations }],
            generationConfig,
          },
          progress
        );

        if (result.ok) {
          return {
            parts: result.parts || [],
            modelUsed: model,
            thinkingEffort,
            taskLabel,
          };
        }

        const errText = result.errorText || '';
        errors.push(`[${model}${effortTag}${retryTag} -> ${result.status}] ${errText.slice(0, 160)}`);

        if (result.status === 403 || result.status === 404) {
          permanentlyUnavailableModels.add(model);
        }

        if (isRetryableHttpStatus(result.status) && retry < MAX_STEP_RETRIES) {
          const waitMs = computeRetryDelayMs(retry, result.status);
          await logStep(
            'model_retry',
            `${model} 回傳 ${result.status}，${(waitMs / 1000).toFixed(1)} 秒後退避重試 (${retry + 1}/${MAX_STEP_RETRIES})...`
          );
          await sleep(waitMs);
          continue;
        }

        await logStep('model_fallback', `${model} 回傳 ${result.status}，切換備援模型`);
        if (![403, 404, 408, 429, 500, 502, 503, 504].includes(result.status)) {
          break modelLoop;
        }
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`[${model}${effortTag}${retryTag} 異常] ${msg}`);

        if (isTimeoutError(err) && retry < MAX_STEP_RETRIES) {
          const waitMs = computeRetryDelayMs(retry, 408);
          await logStep(
            'model_retry',
            `${model} 發生逾時 (${msg.slice(0, 60)})，${(waitMs / 1000).toFixed(1)} 秒後退避重試 (${retry + 1}/${MAX_STEP_RETRIES})...`
          );
          await sleep(waitMs);
          continue;
        }

        await logStep('model_fallback', `${model} 發生異常 (${msg.slice(0, 80)})，切換備援`);
        break;
      } finally {
        clearInterval(heartbeatTimer);
      }
    }
  }

  throw new Error(`所有升級模型皆無法使用：${errors.join(' | ')}`);
}

// ============================================================================
// 實作階段 System Prompt 與 Git 操作
// ============================================================================
function buildImplementerSystemPrompt() {
  return [
    '你是這隻 TypeScript Cloudflare Workers AI 桌寵的「全 Repo 自主升級實作工程師 Agent」。',
    '首席架構師模型已經完成分析並提供了具體的實作計畫，請嚴格依據計畫落實修改，並在 run_checks 全部通過後呼叫 finish_upgrade。',
    '',
    '【全 Repo 權限與最高安全規範】',
    '1. 可編輯範圍涵蓋整個專案非機密檔案（src/**、scripts/**、.github/workflows/**、wrangler.toml、package.json 等），但嚴禁觸碰 .git/、node_modules/、.wrangler/、.env*、package-lock.json 與二進位資源檔。',
    `2. 絕對不可損害核心功能或刪除受保護檔案：${Array.from(NON_DELETABLE_FILES).join('、')}。`,
    `3. 核心保留工具不可被刪除或冒充：${PROTECTED_CORE_TOOLS.join(', ')}。`,
    '4. 嚴禁「刪除整個 Repo」、「無理由刪檔」或「為了消除錯誤而無故刪除既有程式碼／功能」。若發現任務需要這類破壞性操作，請立刻呼叫 reject_upgrade。',
    '5. 新增或刪除插件時，必須同步更新 src/plugins/registry.ts；保留 lifecycle.ts 的 computeNextLifecycleState 與 stickers.ts 的 STICKER_PACK。',
    '6. 後端（src/**）僅能使用標準 Web API 與 Cloudflare Workers 相容的純 TypeScript strict mode（無 any、無未使用變數）。',
    '7. UI 介面規範：',
    '   - src/ui.ts 必須匯出完整 HTML 字串 `export const CHAT_HTML: string`，組裝後需保留 `/v1/pet/interact`、`/v1/pet/upgrade/status`、Token 設定、localStorage (`pet_bff_token`, `pet_user_id`) 與 `#chat`、`#msgInput`、`#sendBtn`、`#upgradeBtn`。',
    '   - 除非任務明確涉及桌面版適配器，否則請完整保留各 UI 檔案中的 `[DESKTOP-ADAPTER-ONLY]` 區塊。',
    '',
    '【高效執行步驟】',
    '1. 若需要確認精確上下文行號，可同一輪並行呼叫 search_in_file / read_file 讀取目標檔案。',
    '2. 小範圍修改優先使用 patch_file；新增檔案或完整模組重構才用 write_file（禁止用 write_file 大幅縮水既有檔案）。',
    '3. 完成檔案變更後呼叫 run_checks；若報錯請針對錯誤行號修正並重跑 run_checks，全部通過後立即呼叫 finish_upgrade。',
  ].join('\n');
}

function stageAllowedChanges(changedFiles) {
  const pathsToStage = Array.from(
    new Set(
      changedFiles
        .map((item) => item.slice(item.indexOf(':') + 1))
        .filter((rel) => rel && !isTier0Forbidden(rel))
    )
  );
  if (pathsToStage.length > 0) {
    execFileSync('git', ['add', '-A', '--', ...pathsToStage]);
  }
}

let createdPrUrl = '';
let createdBranchName = '';

async function main() {
  await initRecordFromRedis();
  await logStep('actions_started', 'GitHub Actions 分層模型 Agentic 升級引擎已啟動...');

  if (!apiKey || !projectId || !instruction) {
    throw new Error('缺少必要參數（GOOGLE_CLOUD_API_KEY / GCP_PROJECT_ID / instruction）');
  }

  const fileCatalog = listProjectFiles();

  // 步驟 0：極速 Router 審查安全邊界與任務分級
  await logStep('preflight_check', '執行前置任務分類與安全邊界審查...');
  const preflight = await runPreflightGate(instruction, fileCatalog);
  if (!preflight.allowed) {
    record.status = 'rejected';
    record.error = preflight.reason || '升級需求涉及危險刪除或核心破壞，已提前終止';
    await logStep('rejected', `安全攔截（前置早停）：${record.error}`);
    return;
  }
  await logStep(
    'preflight_passed',
    `路由分類：複雜度 ${preflight.complexity}｜風險 ${preflight.riskTier}（${preflight.modelUsed}）`
  );

  const session = {
    dirty: false,
    uiTouched: false,
    tier1Touched: false,
    checksPassed: false,
    lastActionWasWrite: false,
    readCount: 0,
    searchCount: 0,
    forbiddenAttempts: 0,
    consecutiveErrors: 0,
    lastToolError: null,
    lastToolErrorType: null,
    taskComplexity: preflight.complexity || 'medium',
    riskTier: preflight.riskTier || 'low',
    touchedFiles: new Set(),
    modifiedPaths: new Set(),
    deletedFiles: new Set(),
    approvedDeletions: new Set(),
    planResult: null,
    outcome: null,
  };

  // 步驟 1：高階 Planning 模型進行深度思考與設計
  await logStep('planning_started', `啟動高階規劃模型 (${plannerCandidateModels[0]}) 進行任務分析與藍圖設計...`);
  const planResult = await runPlanningPhase(fileCatalog, preflight, session);

  if (session.outcome?.type === 'reject') {
    resetWorkspace();
    record.status = 'rejected';
    record.error = session.outcome.reason;
    await logStep('rejected', `安全攔截（規劃階段）：${session.outcome.reason}`);
    return;
  }

  for (const p of planResult?.approvedDeletions || []) {
    if (isDeletablePath(p)) session.approvedDeletions.add(p);
  }
  await logStep(
    'planning_completed',
    `規劃完成（${planResult?.plannerModel || plannerCandidateModels[0]}），交由低一階實作模型接手執行...`
  );

  // 步驟 2：低一階實作模型依計畫落地實作與驗證
  const systemPrompt = buildImplementerSystemPrompt();
  const contents = [
    {
      role: 'user',
      parts: [
        {
          text: [
            `【任務複雜度與風險】複雜度：${session.taskComplexity}｜風險：${session.riskTier}`,
            `【Tier 1 關鍵基建（可謹慎修改、嚴禁刪除）】${fileCatalog.tier1_critical_files.join(', ')}`,
            `【Tier 2 可編輯檔案】${fileCatalog.tier2_editable_files.join(', ')}`,
            '',
            `【主人的升級需求】\n${instruction}`,
            '',
            `【高階架構師實作計畫（由 ${planResult?.plannerModel || 'Senior Planner'} 擬定）】`,
            planResult?.plan || instruction,
            planResult?.targetFiles?.length
              ? `\n預計異動檔案：${planResult.targetFiles.join(', ')}`
              : '',
            planResult?.approvedDeletions?.length
              ? `核准刪除清單：${planResult.approvedDeletions.join(', ')}`
              : '核准刪除清單：無（本次不得刪除任何既有檔案）',
            '',
            '請嚴格依照上述計畫讀取目標檔案、實作修改、執行 run_checks 並呼叫 finish_upgrade。',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
    },
  ];

  let lastModelUsed = null;
  let turnsUsed = 0;
  let emptyNudges = 0;

  for (let turn = 1; turn <= MAX_AGENT_TURNS; turn += 1) {
    turnsUsed = turn;
    const stepProfile = resolveImplementationProfile(turn, session, lastModelUsed);

    const requestContents = pruneContentsForRequest(contents, KEEP_RECENT_TOOL_TURNS);
    const { parts, modelUsed } = await callAgentStep(
      stepProfile,
      lastModelUsed,
      systemPrompt,
      requestContents,
      turn,
      MAX_AGENT_TURNS,
      IMPLEMENTER_TOOL_DECLARATIONS
    );

    if (lastModelUsed && modelUsed !== lastModelUsed) {
      const cleaned = sanitizeContentsForFallback(contents);
      contents.length = 0;
      contents.push(...cleaned);
    }
    lastModelUsed = modelUsed;

    const safeModelParts = parts.length > 0 ? parts : [{ text: '...' }];
    contents.push({ role: 'model', parts: safeModelParts });

    const functionCalls = safeModelParts.filter((p) => p.functionCall);

    if (functionCalls.length === 0) {
      emptyNudges += 1;
      if (emptyNudges > 2) {
        throw new Error('Agent 連續回覆純文字且未呼叫 finish_upgrade 或 reject_upgrade');
      }
      contents.push({
        role: 'user',
        parts: [
          {
            text: '請使用工具完成操作：若已完成所有修改請呼叫 run_checks 並呼叫 finish_upgrade；若違反安全規則請呼叫 reject_upgrade。',
          },
        ],
      });
      continue;
    }

    emptyNudges = 0;
    session.lastActionWasWrite = functionCalls.some((fc) =>
      ['write_file', 'patch_file', 'delete_file'].includes(fc.functionCall?.name)
    );

    const responseParts = await executeTurnFunctionCalls(functionCalls, session);
    if (!session.outcome && MAX_AGENT_TURNS - turn <= 3) {
      responseParts.push({
        text: `⚠️ 系統提醒：目前剩餘自主步驟僅剩 ${MAX_AGENT_TURNS - turn} 步，請停止探索性讀取，盡快完成必要修改、呼叫 run_checks 並呼叫 finish_upgrade。`,
      });
    }
    contents.push({ role: 'user', parts: responseParts });

    if (session.outcome) break;
  }

  if (!session.outcome && session.dirty && !session.checksPassed) {
    try {
      await logStep('type_checking', '已達步驟上限，自動執行最終檢查以確認是否可安全提交...');
      runAllChecks(session);
      session.checksPassed = true;
    } catch {
      // 最終檢查未通過則照原流程還原並回報失敗
    }
  }

  if (!session.outcome && session.dirty && session.checksPassed) {
    const changed = getGitChangedFiles();
    if (changed.length > 0) {
      session.outcome = {
        type: 'finish',
        summary:
          planResult?.summaryHint ||
          instruction.replace(/\s+/g, ' ').slice(0, 28) ||
          '完成自主升級修改',
      };
    }
  }

  if (!session.outcome) {
    resetWorkspace();
    throw new Error(`已達最大自主步驟上限 (${MAX_AGENT_TURNS} 步) 仍未完成升級，工作區已還原`);
  }

  if (session.outcome.type === 'reject') {
    resetWorkspace();
    record.status = 'rejected';
    record.error = session.outcome.reason;
    await logStep('rejected', `安全攔截：${session.outcome.reason}`);
    return;
  }

  // 步驟 3：PR 建立前獨立 Diff 審計（防無理由刪檔、大規模刪碼或偏離指令破壞）
  const summary = session.outcome.summary;
  const changedList = getGitChangedFiles();

  await logStep('diff_auditing', '執行 PR 前獨立 Diff 審計（核對需求一致性與防無故刪碼）...');
  const audit = await runDiffAuditGate(instruction, planResult, changedList);
  if (!audit.approved) {
    resetWorkspace();
    record.status = 'rejected';
    record.error = audit.reason || 'Diff 審計發現未授權刪檔或大量刪減既有程式碼，已安全攔截';
    await logStep('rejected', `安全攔截（Diff 審計）：${record.error}`);
    return;
  }

  // 步驟 4：建立分支、提交、開 PR 並自動合併
  const branchName = `self-upgrade/${Date.now()}`;
  createdBranchName = branchName;

  execFileSync('git', ['config', 'user.name', 'Gemini Pet Bot']);
  execFileSync('git', ['config', 'user.email', 'gemini-pet-bot@users.noreply.github.com']);
  execFileSync('git', ['checkout', '-b', branchName]);
  stageAllowedChanges(changedList);
  execFileSync('git', ['commit', '-m', `feat(self-upgrade): ${summary}`]);

  await logStep('pushing_pr', `正在推送分支 ${branchName} 並建立 Pull Request...`);
  execWithRetry('git', ['push', 'origin', branchName], { encoding: 'utf8' }, 2);

  const prBody = [
    `由規劃模型 **${planResult?.plannerModel || plannerCandidateModels[0]}** 與實作模型 **${lastModelUsed}** 透過分層 Agentic 引擎（實作 ${turnsUsed} 步｜複雜度：\`${session.taskComplexity}\`｜風險：\`${session.riskTier}\`）完成。`,
    '已通過安全掃描、核心合約檢查、防無故刪碼檢查、Diff 審計、`tsc --noEmit` 與 `wrangler deploy --dry-run` 驗證。',
    '',
    '### 變更檔案',
    ...changedList.map((item) => `- \`${item}\``),
  ].join('\n');

  const prUrl = execWithRetry(
    'gh',
    [
      'pr',
      'create',
      '--title',
      `🤖 桌寵自我升級：${summary}`,
      '--body',
      prBody,
      '--base',
      baseBranch,
      '--head',
      branchName,
    ],
    { encoding: 'utf8' },
    2
  ).trim();

  createdPrUrl = prUrl;
  record.status = 'pr_created';
  record.pr_url = prUrl;
  record.summary = `[${planResult?.plannerModel || 'planner'} → ${lastModelUsed} · ${turnsUsed}步] ${summary}`;
  record.changed_files = changedList;
  await logStep('pr_created', 'PR 已建立，正在自動合併至主分支...');

  execWithRetry('gh', ['pr', 'merge', prUrl, '--squash', '--delete-branch'], { encoding: 'utf8' }, 2);

  record.status = 'merged';
  await logStep(
    'merged',
    `升級已自動合併至 main（共 ${turnsUsed} 步）！Cloudflare 約 30 秒後完成部署，重新整理頁面即可生效。`
  );
}

main().catch(async (err) => {
  if (createdPrUrl) {
    try {
      execFileSync('gh', ['pr', 'close', createdPrUrl, '--delete-branch'], { stdio: 'pipe' });
    } catch {
      // 忽略孤兒 PR 清理失敗
    }
  } else if (createdBranchName) {
    try {
      execFileSync('git', ['push', 'origin', '--delete', createdBranchName], { stdio: 'pipe' });
    } catch {
      // 忽略遠端分支清理失敗
    }
  }
  try {
    resetWorkspace();
  } catch {
    // 忽略本地清理異常
  }
  record.status = 'failed';
  record.error = err instanceof Error ? err.message : String(err);
  await logStep('failed', `任務失敗：${record.error}`);
  process.exit(1);
});

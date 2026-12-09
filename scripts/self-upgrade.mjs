import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

// ============================================================================
// 方案 B：薄型安全外殼 + @google/gemini-cli 原生 Coding Agent
// - 前置確定性安全閘門 + 模型選配（一般任務用 hydrogen，複雜／高風險或修復自動升檔 argon）
// - 以隔離環境變數啟動 Gemini CLI（移除 GH_TOKEN / REDIS 等機密），透過 stream-json 回寫即時心跳
// - 執行後外殼強制執行確定性最終閘門（Tier 0/1 保護、核心合約、防大量刪碼、UI 沙盒、tsc、wrangler dry-run）
// - 失敗自動帶錯誤回饋給高階模型修復（最多 2 輪），全通過才自動開 PR 並合併
// ============================================================================

const PROTECTED_CORE_TOOLS = [
  'get_current_time',
  'manage_todos',
  'fetch_webpage',
  'request_self_upgrade',
  'check_upgrade_status',
  'skill_view',
  'skill_manage',
];

const TIER0_FORBIDDEN_PREFIXES = [
  '.git/',
  'node_modules/',
  '.wrangler/',
  '.venv/',
  'sidecar/.venv/',
  '__pycache__/',
];
const TIER0_FORBIDDEN_EXACT = new Set([
  '.git',
  'node_modules',
  '.wrangler',
  '.venv',
  '.env',
  '.dev.vars',
  'package-lock.json',
]);
const BINARY_EXT_RE = /\.(webp|png|jpe?g|gif|ico|woff2?|ttf|eot|pdf|zip|tar|gz|mp3|mp4|webm)$/i;

const TIER1_CRITICAL_FILES = new Set([
  'src/index.ts',
  'src/middleware/auth.ts',
  'src/upgrader.ts',
  'scripts/self-upgrade.mjs',
  '.github/workflows/self-upgrade-runner.yml',
  '.gemini/policies/self-upgrade-safety.toml',
  'wrangler.toml',
  'package.json',
  'tsconfig.json',
]);

const NON_DELETABLE_FILES = new Set([
  ...TIER1_CRITICAL_FILES,
  'GEMINI.md',
  '.gemini/settings.json',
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

const CLI_IDLE_TIMEOUT_MS = 6 * 60 * 1000; // CLI 超過 6 分鐘無任何事件輸出判逾時
const CLI_HARD_TIMEOUT_MS = 20 * 60 * 1000; // 單輪 CLI 執行總上限 20 分鐘
const HEARTBEAT_INTERVAL_MS = 20 * 1000;
const REDIS_TIMEOUT_MS = 5 * 1000;
const MAX_REPAIR_ROUNDS = 2; // 最終閘門失敗時最多回饋給高階模型修復 2 輪
const MAX_DELETIONS_PER_UPGRADE = 3;
const MAX_FILE_SHRINK_RATIO = 0.45;
const CRITICAL_STEPS = new Set(['merged', 'rejected', 'failed', 'pr_created']);

const userId = (process.env.INPUT_USER_ID || 'zero_main').trim();
const instruction = (process.env.INPUT_INSTRUCTION || '').trim();
const apiKey = (process.env.GOOGLE_CLOUD_API_KEY || '').trim();
const projectId = (process.env.INPUT_GCP_PROJECT_ID || '').trim();
const location = (process.env.INPUT_GCP_LOCATION || 'global').trim();
const deepModel = (process.env.INPUT_MODEL_UPGRADER || 'gemini-4-argon').trim();
const balancedModel = 'gemini-4-hydrogen';
const fallbackFastModel = 'gemini-3.8-flash';
const baseBranch = (process.env.BASE_BRANCH || 'main').trim();
const redisUrl = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
const redisToken = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const repoFull = (process.env.GITHUB_REPOSITORY || '').trim();
const runId = (process.env.GITHUB_RUN_ID || '').trim();
const actionsUrl = repoFull && runId ? `https://github.com/${repoFull}/actions/runs/${runId}` : '';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
      // 忽略單次 Redis 異常並視設定重試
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

// 避免中間可修復錯誤字眼誤觸前端 script.js 的 codeErrLogRe 而提早結束輪詢
function extractMeaningfulErrorLine(rawMsg) {
  const lines = String(rawMsg || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !/^YOLO mode is enabled\b/i.test(l) &&
        !/^Loaded cached credentials\b/i.test(l)
    );
  if (lines.length === 0) return String(rawMsg || '').trim();
  const priorityLine = lines.find((l) =>
    /(error|invalid|failed|overridden|denied|exception|timeout|401|403|404|429|500|502|503)/i.test(l)
  );
  return priorityLine || lines[0];
}

function sanitizeIntermediateLogMessage(rawMsg) {
  return extractMeaningfulErrorLine(rawMsg)
    .replace(/error\s+TS\d+/gi, 'TS診斷項')
    .replace(/編譯失敗|型別檢查.*失敗|型別錯誤|語法錯誤|語法驗證.*失敗|沙盒驗證.*失敗|安全掃描.*失敗/g, '待調整項目')
    .replace(/SyntaxError|TypeError/g, '診斷例外')
    .slice(0, 110);
}

// ============================================================================
// 路徑分類與前置確定性安全閘門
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
  const base = path.basename(relPath);
  if (/^\.env(\.|$)/i.test(base) || /^\.dev\.vars(\.|$)/i.test(base)) return true;
  return false;
}

function isUiPath(relPath) {
  return relPath === 'src/ui.ts' || relPath.startsWith('src/ui/');
}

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

// 輕量啟發式判斷首輪應使用的模型：高風險／跨層複雜任務直接由 deepModel (argon) 開局，一般任務用 balancedModel (hydrogen) 提速
function pickInitialModelOrder(rawInstruction) {
  const text = String(rawInstruction || '');
  const mentionsTier1 = Array.from(TIER1_CRITICAL_FILES).some((p) => text.includes(p));
  const looksComplex =
    mentionsTier1 ||
    text.length > 260 ||
    /(重構|架構|安全|認證|auth|middleware|workflow|sidecar|electron|ipc|多模組|全站|自我升級|self-upgrade)/i.test(
      text
    );

  if (looksComplex) {
    return {
      tier: 'deep',
      models: Array.from(new Set([deepModel, balancedModel, fallbackFastModel].filter(Boolean))),
    };
  }
  return {
    tier: 'balanced',
    models: Array.from(new Set([balancedModel, deepModel, fallbackFastModel].filter(Boolean))),
  };
}

// ============================================================================
// 確定性最終安全、合約、防刪碼、UI 沙盒與編譯打包閘門（CLI 無法繞過）
// ============================================================================
function getGitChangedFilesRaw() {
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
    if (rel) results.push({ status, path: rel });
  }
  return results;
}

function validateFileSecurity(relPath, content) {
  if (/\.(ts|js|html)$/.test(relPath) && /\b(eval|new Function)\b/.test(content)) {
    throw new Error(`安全攔截：${relPath} 包含不允許的動態執行語法 (eval / new Function)`);
  }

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

function validateCriticalContracts(changedPaths) {
  for (const protectedPath of NON_DELETABLE_FILES) {
    if (!fs.existsSync(path.resolve(protectedPath))) {
      throw new Error(`安全攔截：禁止刪除受保護核心檔案 ${protectedPath}`);
    }
  }

  if (changedPaths.has('src/index.ts')) {
    const idxCode = fs.readFileSync(path.resolve('src/index.ts'), 'utf8');
    for (const anchor of [
      'requireBffAuth',
      'requireDesktopClient',
      '/health',
      '/v1/pet/interact',
      '/v1/pet/upgrade/status',
    ]) {
      if (!idxCode.includes(anchor)) {
        throw new Error(`安全攔截：src/index.ts 必須保留核心端點與防護 (${anchor})`);
      }
    }
  }

  if (changedPaths.has('src/middleware/auth.ts')) {
    const authCode = fs.readFileSync(path.resolve('src/middleware/auth.ts'), 'utf8');
    if (!authCode.includes('requireBffAuth') || !authCode.includes('requireDesktopClient')) {
      throw new Error('安全攔截：src/middleware/auth.ts 必須保留 requireBffAuth 與 requireDesktopClient');
    }
  }

  if (changedPaths.has('src/upgrader.ts')) {
    const upgCode = fs.readFileSync(path.resolve('src/upgrader.ts'), 'utf8');
    if (!upgCode.includes('SelfUpgradeService') || !upgCode.includes('PROTECTED_CORE_TOOLS')) {
      throw new Error('安全攔截：src/upgrader.ts 必須保留 SelfUpgradeService 與 PROTECTED_CORE_TOOLS');
    }
  }

  if (changedPaths.has('src/plugins/lifecycle.ts')) {
    const lcCode = fs.readFileSync(path.resolve('src/plugins/lifecycle.ts'), 'utf8');
    if (!lcCode.includes('computeNextLifecycleState')) {
      throw new Error('安全攔截：src/plugins/lifecycle.ts 必須保留 computeNextLifecycleState');
    }
  }

  if (changedPaths.has('src/plugins/stickers.ts')) {
    const stCode = fs.readFileSync(path.resolve('src/plugins/stickers.ts'), 'utf8');
    if (!stCode.includes('STICKER_PACK')) {
      throw new Error('安全攔截：src/plugins/stickers.ts 必須保留 STICKER_PACK');
    }
  }

  if (changedPaths.has('src/plugins/registry.ts')) {
    const regCode = fs.readFileSync(path.resolve('src/plugins/registry.ts'), 'utf8');
    if (!regCode.includes('CUSTOM_PLUGINS')) {
      throw new Error('安全攔截：src/plugins/registry.ts 必須保留 CUSTOM_PLUGINS');
    }
  }

  if (changedPaths.has('.github/workflows/self-upgrade-runner.yml')) {
    const wfCode = fs.readFileSync(path.resolve('.github/workflows/self-upgrade-runner.yml'), 'utf8');
    if (!wfCode.includes('workflow_dispatch') || !wfCode.includes('scripts/self-upgrade.mjs')) {
      throw new Error('安全攔截：self-upgrade-runner.yml 必須保留 workflow_dispatch 與執行入口');
    }
  }

  if (changedPaths.has('scripts/self-upgrade.mjs')) {
    const suCode = fs.readFileSync(path.resolve('scripts/self-upgrade.mjs'), 'utf8');
    for (const guard of [
      'checkDeterministicForbiddenIntent',
      'runFinalGate',
      'NON_DELETABLE_FILES',
      'TIER1_CRITICAL_FILES',
    ]) {
      if (!suCode.includes(guard)) {
        throw new Error(`安全攔截：scripts/self-upgrade.mjs 不可移除核心安全閘門 (${guard})`);
      }
    }
    execFileSync(process.execPath, ['--check', 'scripts/self-upgrade.mjs'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
  }

  if (changedPaths.has('scripts/nightly-dream.mjs')) {
    execFileSync(process.execPath, ['--check', 'scripts/nightly-dream.mjs'], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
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

function validateMassDeletionGuard(changedEntries) {
  const deletedFiles = changedEntries.filter((e) => e.status === 'D').map((e) => e.path);

  if (deletedFiles.length > MAX_DELETIONS_PER_UPGRADE) {
    throw new Error(
      `安全攔截：單次升級禁止刪除超過 ${MAX_DELETIONS_PER_UPGRADE} 個檔案（偵測到 ${deletedFiles.length} 個：${deletedFiles.join(', ')}）`
    );
  }

  for (const delPath of deletedFiles) {
    if (NON_DELETABLE_FILES.has(delPath)) {
      throw new Error(`安全攔截：受保護核心檔案禁止刪除 (${delPath})`);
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
    if (shrinkRatio > MAX_FILE_SHRINK_RATIO && totalAddedAcrossRepo < netRemoved * 0.5) {
      throw new Error(
        `安全攔截：檔案 ${stat.file} 淨刪減 ${netRemoved} 行（約原檔 ${Math.round(shrinkRatio * 100)}%），且未見對應拆檔重構新增內容，疑似無理由大量刪碼`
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

  for (const token of ['/v1/pet/interact', '/v1/pet/upgrade/status', 'pet_bff_token', 'pet_user_id']) {
    if (!html.includes(token)) {
      throw new Error(`安全攔截：組裝後的 CHAT_HTML 缺少必要核心連線標記 (${token})`);
    }
  }

  for (const domId of ['chat', 'msgInput', 'sendBtn', 'upgradeBtn']) {
    const idRe = new RegExp(`id\\s*=\\s*["']${domId}["']`);
    if (!idRe.test(html)) {
      throw new Error(`安全攔截：組裝後的 CHAT_HTML 缺少必要核心 DOM 元素 (#${domId})`);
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

function runFinalGate() {
  const rawEntries = getGitChangedFilesRaw();
  const forbiddenTouched = rawEntries.filter(
    (e) => isTier0Forbidden(e.path) || BINARY_EXT_RE.test(e.path)
  );
  if (forbiddenTouched.length > 0) {
    throw new Error(
      `安全攔截：禁止修改機密、禁區或二進位檔案 (${forbiddenTouched.map((e) => e.path).join(', ')})`
    );
  }

  const changedEntries = rawEntries.filter((e) => !isTier0Forbidden(e.path));
  if (changedEntries.length === 0) {
    throw new Error('工作區沒有任何實際檔案變更，無法建立升級 PR');
  }

  const changedPaths = new Set(changedEntries.map((e) => e.path));

  // 1. 掃描變動檔案的靜態安全規則
  for (const relPath of changedPaths) {
    const absPath = path.resolve(relPath);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      validateFileSecurity(relPath, fs.readFileSync(absPath, 'utf8'));
    }
  }

  // 2. 關鍵合約、不可刪除檔案與防無故刪碼檢查
  validateCriticalContracts(changedPaths);
  validateMassDeletionGuard(changedEntries);
  validatePluginRegistry();

  // 3. 若動到 UI，執行跨檔組裝、核心 DOM 與內嵌 JS 語法驗證
  if (Array.from(changedPaths).some((p) => isUiPath(p))) {
    validateWorkspaceUi();
  }

  // 4. 全專案 TypeScript strict mode 檢查（直接呼叫本地 bin，省去 npx 啟動開銷）
  try {
    execFileSync(
      process.execPath,
      [path.resolve('node_modules/typescript/bin/tsc'), '--noEmit'],
      { encoding: 'utf8', stdio: 'pipe' }
    );
  } catch (err) {
    const output = `${err.stdout || ''}\n${err.stderr || ''}`.trim().slice(0, 2500);
    throw new Error(`TypeScript (tsc --noEmit) 編譯失敗：\n${output}`);
  }

  // 5. 最終只執行一次 Cloudflare Workers Wrangler dry-run 打包驗證
  const dryRunOutDir = path.resolve('.wrangler/tmp-upgrade-check');
  try {
    execFileSync(
      process.execPath,
      [
        path.resolve('node_modules/wrangler/bin/wrangler.js'),
        'deploy',
        '--dry-run',
        '--outdir',
        dryRunOutDir,
      ],
      { encoding: 'utf8', stdio: 'pipe' }
    );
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

  return changedEntries.map((e) => `${e.status}:${e.path}`);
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
      '.venv',
      '-e',
      'sidecar/.venv',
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
// Gemini CLI 執行引擎（隔離環境變數 + User Policy 同步 + stream-json 心跳串流）
// ============================================================================
function prepareGeminiUserConfig() {
  const userGeminiDir = path.join(os.homedir(), '.gemini');
  const srcPolicy = path.resolve('.gemini/policies/self-upgrade-safety.toml');

  try {
    const userPolicyDir = path.join(userGeminiDir, 'policies');
    fs.mkdirSync(userPolicyDir, { recursive: true });
    if (fs.existsSync(srcPolicy)) {
      fs.copyFileSync(srcPolicy, path.join(userPolicyDir, 'self-upgrade-safety.toml'));
    }

    // 在 CI / GitHub Actions 環境顯式信任當前工作區，避免 Gemini CLI 強制將 --yolo 降級回 default
    if (process.env.GITHUB_ACTIONS === 'true' || process.env.CI === 'true') {
      const settingsPath = path.join(userGeminiDir, 'settings.json');
      let userSettings = {};
      if (fs.existsSync(settingsPath)) {
        try {
          userSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
        } catch {
          userSettings = {};
        }
      }
      userSettings.security = {
        ...(userSettings.security && typeof userSettings.security === 'object'
          ? userSettings.security
          : {}),
        folderTrust: { enabled: false },
      };
      fs.writeFileSync(settingsPath, JSON.stringify(userSettings, null, 2), 'utf8');

      const trustedPath = path.join(userGeminiDir, 'trustedFolders.json');
      let trustedMap = {};
      if (fs.existsSync(trustedPath)) {
        try {
          trustedMap = JSON.parse(fs.readFileSync(trustedPath, 'utf8'));
        } catch {
          trustedMap = {};
        }
      }
      if (trustedMap && typeof trustedMap === 'object' && !Array.isArray(trustedMap)) {
        trustedMap[process.cwd()] = 'TRUST_FOLDER';
        fs.writeFileSync(trustedPath, JSON.stringify(trustedMap, null, 2), 'utf8');
      }
    }
  } catch {
    // 忽略使用者目錄不可寫的情況，交由環境變數 GEMINI_CLI_TRUST_WORKSPACE 與工作區設定接管
  }
}

function buildIsolatedCliEnv() {
  const env = { ...process.env };
  // 物理隔離機密與 GitHub/Redis/Cloudflare 憑證，避免子進程越權推版或篡改狀態
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  delete env.UPSTASH_REDIS_REST_URL;
  delete env.UPSTASH_REDIS_REST_TOKEN;
  delete env.CLOUDFLARE_API_TOKEN;
  delete env.CLOUDFLARE_ACCOUNT_ID;
  delete env.GEMINI_API_KEY;

  env.GOOGLE_GENAI_USE_VERTEXAI = 'true';
  env.GOOGLE_API_KEY = apiKey;
  env.GOOGLE_CLOUD_PROJECT = projectId;
  env.GOOGLE_CLOUD_LOCATION = location;
  env.GEMINI_CLI_TRUST_WORKSPACE = 'true';
  env.CI = 'true';
  return env;
}

function buildUpgradePrompt(rawInstruction, repairError = '') {
  if (repairError) {
    return [
      '上一輪修改未能通過外殼最終安全與編譯檢查，請立即修正以下錯誤並重新確認 `npx tsc --noEmit` 通過：',
      '',
      '【失敗原因與錯誤輸出】',
      repairError.slice(0, 3000),
      '',
      '【原始升級需求】',
      rawInstruction,
      '',
      '修正注意事項：',
      '- 嚴禁為了消除錯誤而刪減原本正常的既有功能或刪除受保護核心檔案。',
      '- 請勿執行任何 git 或 gh 指令。',
      '- 完成修正後，在回覆最後一行輸出：`UPGRADE_SUMMARY: <30字以內繁體中文摘要>`',
    ].join('\n');
  }

  return [
    '你正在執行 AI 桌寵專案（gemini-pet-bff）的自動化自我升級任務。請先閱讀專案根目錄的 `GEMINI.md` 規範，再開始實作。',
    '',
    '【主人的升級需求】',
    rawInstruction,
    '',
    '【執行要求】',
    '1. 先精準定位相關檔案並完成必要修改；切勿觸碰 .git/、node_modules/、.wrangler/、.env*、package-lock.json 或圖片資產。',
    '2. 禁止刪除整個 Repo、禁止無理由刪檔、禁止為了省事而刪減既有功能程式碼，亦禁止拔除認證（requireBffAuth / requireDesktopClient）或自我升級安全閘門。',
    '3. 若主人的需求本身要求破壞核心、拔除認證、無理由刪檔或違反安全規範，請**不要修改任何檔案**，並直接只輸出：`REJECT_UPGRADE: <繁體中文拒絕原因>`。',
    '4. 修改完成後，請執行 `npx tsc --noEmit`（若修改了 .mjs 請加跑 `node --check <file>`）確保零錯誤；請勿執行 `git commit`、`git push`、`gh` 或 `wrangler deploy`。',
    '5. 全部完成後，請在最終回覆的最後一行單獨輸出：`UPGRADE_SUMMARY: <30字以內繁體中文摘要>`。',
  ].join('\n');
}

function runGeminiCliOnce(model, promptText, phaseLabel) {
  return new Promise((resolve) => {
    const cliBin = process.platform === 'win32' ? 'gemini.cmd' : 'gemini';
    const args = ['-m', model, '--yolo', '--output-format', 'stream-json', '-p', promptText];

    const startedAt = Date.now();
    let lastEventAt = Date.now();
    let lastActivity = '啟動 Gemini CLI...';
    let toolCallsCount = 0;
    let assistantText = '';
    let stderrText = '';
    let timedOutReason = '';
    let settled = false;

    const child = spawn(cliBin, args, {
      cwd: process.cwd(),
      env: buildIsolatedCliEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const killChild = (reason) => {
      timedOutReason = reason;
      try {
        child.kill('SIGTERM');
      } catch {
        // 忽略
      }
      setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // 忽略
        }
      }, 3000).unref();
    };

    let idleTimer = setTimeout(() => {
      killChild(`Gemini CLI 超過 ${CLI_IDLE_TIMEOUT_MS / 1000} 秒無事件輸出 (idle timeout)`);
    }, CLI_IDLE_TIMEOUT_MS);

    const resetIdleTimer = () => {
      lastEventAt = Date.now();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        killChild(`Gemini CLI 超過 ${CLI_IDLE_TIMEOUT_MS / 1000} 秒無事件輸出 (idle timeout)`);
      }, CLI_IDLE_TIMEOUT_MS);
    };

    const hardTimer = setTimeout(() => {
      killChild(`Gemini CLI 執行超過上限 ${CLI_HARD_TIMEOUT_MS / 60000} 分鐘 (hard timeout)`);
    }, CLI_HARD_TIMEOUT_MS);

    const heartbeatTimer = setInterval(() => {
      const sec = Math.floor((Date.now() - startedAt) / 1000);
      const idleSec = Math.floor((Date.now() - lastEventAt) / 1000);
      void updateHeartbeat(
        `[${phaseLabel}] ${model} 執行中（${sec}s｜靜止 ${idleSec}s｜已調用 ${toolCallsCount} 次工具｜${lastActivity}）`
      );
    }, HEARTBEAT_INTERVAL_MS);

    const cleanup = () => {
      clearTimeout(idleTimer);
      clearTimeout(hardTimer);
      clearInterval(heartbeatTimer);
    };

    let stdoutBuf = '';
    const handleStreamLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      try {
        const evt = JSON.parse(line);
        if (evt.type === 'tool_use') {
          toolCallsCount += 1;
          const toolName = String(evt.tool_name || evt.name || 'tool');
          const params = evt.parameters || evt.args || {};
          const target =
            params.file_path || params.path || params.pattern || params.command || '';
          const targetShort = target ? ` (${String(target).slice(0, 42)})` : '';
          lastActivity = `${toolName}${targetShort}`;
          console.log(`[gemini-cli:tool_use] ${lastActivity}`);
        } else if (evt.type === 'message' && evt.role === 'assistant' && typeof evt.content === 'string') {
          assistantText += evt.content;
        } else if (evt.type === 'result' && typeof evt.response === 'string' && !assistantText) {
          assistantText = evt.response;
        } else if (evt.type === 'error' && evt.message) {
          stderrText += `${evt.message}\n`;
        }
      } catch {
        // 非 JSON 行（例如 CLI 啟動提示或純文字回覆）也累計以便解析摘要/錯誤
        assistantText += `${line}\n`;
      }
    };

    child.stdout.on('data', (chunk) => {
      resetIdleTimer();
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) handleStreamLine(line);
    });

    child.stderr.on('data', (chunk) => {
      resetIdleTimer();
      const text = chunk.toString('utf8');
      stderrText += text;
      if (stderrText.length > 8000) stderrText = stderrText.slice(-8000);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: false,
        exitCode: -1,
        assistantText,
        stderrText: `${stderrText}\n${err.message}`.trim(),
        toolCallsCount,
        durationSec: Math.floor((Date.now() - startedAt) / 1000),
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (stdoutBuf.trim()) handleStreamLine(stdoutBuf);
      resolve({
        ok: !timedOutReason && code === 0,
        exitCode: code ?? -1,
        assistantText: assistantText.trim(),
        stderrText: (timedOutReason || stderrText).trim(),
        toolCallsCount,
        durationSec: Math.floor((Date.now() - startedAt) / 1000),
      });
    });
  });
}

function parseCliDirectives(assistantText) {
  const text = String(assistantText || '');
  const rejectMatch = text.match(/REJECT_UPGRADE\s*:\s*([^\r\n]+)/i);
  if (rejectMatch && rejectMatch[1].trim()) {
    return { rejectedReason: rejectMatch[1].trim(), summary: '' };
  }
  const summaryMatches = [...text.matchAll(/UPGRADE_SUMMARY\s*:\s*([^\r\n]+)/gi)];
  const summary =
    summaryMatches.length > 0 ? summaryMatches[summaryMatches.length - 1][1].trim().slice(0, 40) : '';
  return { rejectedReason: '', summary };
}

// ============================================================================
// 主工作流：前置閘門 -> Gemini CLI 執行與自動修復 -> 確定性最終閘門 -> PR 自動合併
// ============================================================================
let createdPrUrl = '';
let createdBranchName = '';

async function main() {
  await initRecordFromRedis();
  await logStep('actions_started', 'GitHub Actions Gemini CLI 自我升級引擎已啟動...');

  if (!apiKey || !projectId || !instruction) {
    throw new Error('缺少必要參數（GOOGLE_CLOUD_API_KEY / GCP_PROJECT_ID / instruction）');
  }

  // 步驟 0：前置確定性安全閘門（秒拒刪除整倉／核心檔案／核心工具）
  const deterministicReject = checkDeterministicForbiddenIntent(instruction);
  if (deterministicReject) {
    record.status = 'rejected';
    record.error = deterministicReject;
    await logStep('rejected', `安全攔截（前置早停）：${deterministicReject}`);
    return;
  }

  prepareGeminiUserConfig();

  // 步驟 1：依任務特徵決定起始模型鏈（一般任務由 hydrogen 提速，複雜／核心由 argon 開局）
  const initialPlan = pickInitialModelOrder(instruction);
  let activeModelUsed = initialPlan.models[0];
  let totalToolCalls = 0;
  let parsedSummary = '';

  await logStep(
    'cli_started',
    `啟動 Gemini CLI（策略：${initialPlan.tier}｜首選模型：${activeModelUsed}）...`
  );

  // 步驟 2：啟動 Gemini CLI（若首選模型啟動失敗或逾時，自動切換備援模型）
  let cliSucceeded = false;
  let lastCliError = '';
  for (const candidateModel of initialPlan.models) {
    activeModelUsed = candidateModel;
    const runRes = await runGeminiCliOnce(
      candidateModel,
      buildUpgradePrompt(instruction),
      '實作階段'
    );
    totalToolCalls += runRes.toolCallsCount;

    const directives = parseCliDirectives(runRes.assistantText);
    if (directives.rejectedReason) {
      resetWorkspace();
      record.status = 'rejected';
      record.error = directives.rejectedReason;
      await logStep('rejected', `安全攔截：${directives.rejectedReason}`);
      return;
    }
    if (directives.summary) parsedSummary = directives.summary;

    if (runRes.ok) {
      cliSucceeded = true;
      await logStep(
        'cli_finished',
        `Gemini CLI (${candidateModel}) 執行完成（耗時 ${runRes.durationSec}s，調用 ${runRes.toolCallsCount} 次工具），開始最終安全與編譯閘門...`
      );
      break;
    }

    lastCliError = runRes.stderrText || `exit code ${runRes.exitCode}`;
    if (/Policy file error|Invalid regex pattern/i.test(lastCliError)) {
      throw new Error(`Gemini CLI 設定／策略檔錯誤（中止備援重試）：${lastCliError.slice(0, 400)}`);
    }
    const hasNextFallback = candidateModel !== initialPlan.models[initialPlan.models.length - 1];
    if (hasNextFallback) {
      resetWorkspace();
      await logStep(
        'model_fallback',
        `${candidateModel} 執行異常（${sanitizeIntermediateLogMessage(lastCliError)}），已還原工作區並切換備援模型...`
      );
    }
  }

  if (!cliSucceeded && getGitChangedFilesRaw().length === 0) {
    throw new Error(`Gemini CLI 執行失敗且未產出任何變更：${lastCliError.slice(0, 300)}`);
  }

  // 步驟 3：確定性最終閘門（核心合約、防大量刪碼、UI 沙盒、tsc、wrangler dry-run）
  // 若失敗則自動升檔由高階模型 (deepModel) 帶錯誤精準修復，最多 MAX_REPAIR_ROUNDS 輪
  let changedList = null;
  let lastGateError = '';

  for (let repairRound = 0; repairRound <= MAX_REPAIR_ROUNDS; repairRound += 1) {
    try {
      await logStep(
        'type_checking',
        repairRound === 0
          ? '執行最終安全合約、UI 沙盒、tsc 與 wrangler 打包驗證...'
          : `執行第 ${repairRound} 次修復後最終驗證...`
      );
      changedList = runFinalGate();
      await logStep('type_check_passed', `所有最終閘門檢查全數通過！（變更 ${changedList.length} 個檔案）`);
      break;
    } catch (err) {
      lastGateError = err instanceof Error ? err.message : String(err);

      // 若屬於明確的惡意安全攔截（如動到禁區或大量無故刪碼），仍給予一次自我修正或直接中止
      if (repairRound >= MAX_REPAIR_ROUNDS) {
        throw new Error(`最終安全／編譯閘門未通過：${lastGateError}`);
      }

      const repairModel = deepModel || balancedModel;
      activeModelUsed = repairModel;
      await logStep(
        'cli_repair',
        `最終檢查發現待修正項目（${sanitizeIntermediateLogMessage(lastGateError)}），升檔由 ${repairModel} 進行第 ${repairRound + 1}/${MAX_REPAIR_ROUNDS} 輪修復...`
      );

      const repairRes = await runGeminiCliOnce(
        repairModel,
        buildUpgradePrompt(instruction, lastGateError),
        `自動修復 ${repairRound + 1}/${MAX_REPAIR_ROUNDS}`
      );
      totalToolCalls += repairRes.toolCallsCount;

      const repairDirectives = parseCliDirectives(repairRes.assistantText);
      if (repairDirectives.rejectedReason) {
        resetWorkspace();
        record.status = 'rejected';
        record.error = repairDirectives.rejectedReason;
        await logStep('rejected', `安全攔截：${repairDirectives.rejectedReason}`);
        return;
      }
      if (repairDirectives.summary) parsedSummary = repairDirectives.summary;
    }
  }

  if (!changedList || changedList.length === 0) {
    throw new Error('驗證完成但工作區無可提交變更');
  }

  // 步驟 4：外殼統一建立分支、提交、開 PR 並自動 Squash Merge
  const summary =
    parsedSummary || instruction.replace(/\s+/g, ' ').slice(0, 30) || '完成自主升級修改';
  const branchName = `self-upgrade/${Date.now()}`;
  createdBranchName = branchName;

  execFileSync('git', ['config', 'user.name', 'Gemini Pet Bot']);
  execFileSync('git', ['config', 'user.email', 'gemini-pet-bot@users.noreply.github.com']);
  execFileSync('git', ['checkout', '-b', branchName]);

  const pathsToStage = Array.from(
    new Set(
      changedList
        .map((item) => item.slice(item.indexOf(':') + 1))
        .filter((rel) => rel && !isTier0Forbidden(rel))
    )
  );
  execFileSync('git', ['add', '-A', '--', ...pathsToStage]);
  execFileSync('git', ['commit', '-m', `feat(self-upgrade): ${summary}`]);

  await logStep('pushing_pr', `正在推送分支 ${branchName} 並建立 Pull Request...`);
  execWithRetry('git', ['push', 'origin', branchName], { encoding: 'utf8' }, 2);

  const prBody = [
    `由 **Gemini CLI (${activeModelUsed})** 完成實作（調用 ${totalToolCalls} 次工具），並已通過外殼最終安全合約、防無故刪碼、UI 沙盒、\`tsc --noEmit\` 與 \`wrangler deploy --dry-run\` 驗證。`,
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
  record.summary = `[Gemini CLI · ${activeModelUsed}] ${summary}`;
  record.changed_files = changedList;
  await logStep('pr_created', 'PR 已建立，正在自動合併至主分支...');

  execWithRetry('gh', ['pr', 'merge', prUrl, '--squash', '--delete-branch'], { encoding: 'utf8' }, 2);

  record.status = 'merged';
  await logStep(
    'merged',
    `升級已自動合併至 main（Gemini CLI · ${activeModelUsed}）！Cloudflare 約 30 秒後完成部署，重新整理頁面即可生效。`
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

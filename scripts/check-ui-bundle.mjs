import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UI_TS_PATH = path.join(ROOT, 'src', 'ui.ts');
const WRANGLER_TOML_PATH = path.join(ROOT, 'wrangler.toml');
const NIGHTLY_SCRIPT = path.join(ROOT, 'scripts', 'nightly-dream.mjs');

const REQUIRED_HTML_ANCHORS = [
  { label: '#chat DOM element', pattern: /id\s*=\s*["']chat["']/ },
  { label: '#msgInput DOM element', pattern: /id\s*=\s*["']msgInput["']/ },
  { label: '#sendBtn DOM element', pattern: /id\s*=\s*["']sendBtn["']/ },
];

const REQUIRED_JS_ANCHORS = [
  '/v1/pet/interact',
  'pet_bff_token',
  'pet_user_id',
];

const REQUIRED_ADAPTER_MARKERS = [
  path.join(ROOT, 'src', 'ui', 'core', 'service.ts'),
  path.join(ROOT, 'src', 'ui', 'core', 'desktop-adapter.js'),
];

function fail(message) {
  console.error(`[check-ui-bundle] FAIL: ${message}`);
  process.exitCode = 1;
}

function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function parseModuleOrder(uiTs) {
  const importMap = new Map();
  const importRe = /import\s+\{\s*(\w+)\s*\}\s+from\s+['"]\.\/ui\/([^/]+)\/service['"]/g;
  let m;
  while ((m = importRe.exec(uiTs)) !== null) {
    importMap.set(m[1], m[2]);
  }
  const arrMatch = uiTs.match(/const\s+FEATURE_MODULES\s*[^=]*=\s*\[([\s\S]*?)\];/);
  if (!arrMatch) {
    throw new Error('Could not find FEATURE_MODULES array in src/ui.ts');
  }
  const ordered = [];
  for (const raw of arrMatch[1].split(',')) {
    const symbol = raw.trim();
    if (!symbol) continue;
    const modName = importMap.get(symbol);
    if (!modName) {
      throw new Error(`Unknown module symbol in FEATURE_MODULES: ${symbol}`);
    }
    ordered.push(modName);
  }
  return ordered;
}

function parseModuleFiles(modName) {
  const modDir = path.join(ROOT, 'src', 'ui', modName);
  const serviceText = readText(path.join(modDir, 'service.ts'));
  const imports = new Map();
  const importRe = /import\s+(\w+)\s+from\s+['"]\.\/([^'"]+)['"]/g;
  let m;
  while ((m = importRe.exec(serviceText)) !== null) {
    imports.set(m[1], path.join(modDir, m[2]));
  }

  const htmlFiles = [];
  for (const [sym, fullPath] of imports.entries()) {
    if (fullPath.endsWith('.html')) {
      htmlFiles.push({ sym, fullPath });
    }
  }

  const scriptFiles = [];
  const templateMatch = serviceText.match(/script\s*:\s*`([\s\S]*?)`/);
  if (templateMatch) {
    const interpRe = /\$\{\s*(\w+)\s*\}/g;
    let im;
    while ((im = interpRe.exec(templateMatch[1])) !== null) {
      const target = imports.get(im[1]);
      if (!target) {
        throw new Error(`Unresolved script template import \${${im[1]}} in ${modName}/service.ts`);
      }
      scriptFiles.push(target);
    }
  } else {
    for (const fullPath of imports.values()) {
      if (fullPath.endsWith('.js')) {
        scriptFiles.push(fullPath);
      }
    }
  }
  return { htmlFiles, scriptFiles };
}

function checkSyntax(filePath, label) {
  try {
    execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
    console.log(`[check-ui-bundle] OK syntax: ${label}`);
  } catch (err) {
    const stderr = err && err.stderr ? String(err.stderr).trim() : String(err);
    fail(`Syntax error in ${label}:\n${stderr}`);
  }
}

function checkWranglerTextGlobs(individualScripts) {
  const toml = readText(WRANGLER_TOML_PATH);
  const rulesMatch = toml.match(/\[\[rules\]\][\s\S]*?type\s*=\s*["']Text["'][\s\S]*?globs\s*=\s*\[([\s\S]*?)\]/);
  if (!rulesMatch) {
    fail('Could not find [[rules]] Text globs in wrangler.toml');
    return;
  }
  const globs = [...rulesMatch[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  const patterns = globs
    .filter((g) => g.startsWith('**/') && !g.slice(3).includes('/'))
    .map((g) => new RegExp('^' + g.slice(3).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'));

  const unmatched = [];
  for (const s of individualScripts) {
    const base = path.basename(s.filePath);
    if (!patterns.some((re) => re.test(base))) {
      unmatched.push(s.rel);
    }
  }
  if (unmatched.length > 0) {
    fail(
      `UI JS files do not match any Wrangler Text basename glob (${globs.join(', ')}):\n  ${unmatched.join('\n  ')}`
    );
  } else {
    console.log(`[check-ui-bundle] OK wrangler Text globs matched ${individualScripts.length}/${individualScripts.length} UI JS files`);
  }
}

function main() {
  for (const markerFile of REQUIRED_ADAPTER_MARKERS) {
    const rel = path.relative(ROOT, markerFile);
    if (!fs.existsSync(markerFile)) {
      fail(`Missing protected file: ${rel}`);
      continue;
    }
    const content = readText(markerFile);
    if (!content.includes('[DESKTOP-ADAPTER-ONLY]')) {
      fail(`Missing [DESKTOP-ADAPTER-ONLY] marker in ${rel}`);
    } else {
      console.log(`[check-ui-bundle] OK marker: ${rel}`);
    }
  }

  const uiTs = readText(UI_TS_PATH);
  const moduleOrder = parseModuleOrder(uiTs);
  if (moduleOrder.length === 0) {
    fail('No UI feature modules found in src/ui.ts');
    return;
  }
  console.log(`[check-ui-bundle] Module order: ${moduleOrder.join(' -> ')}`);

  let combinedHtml = '';
  const scriptChunks = [];
  const individualScripts = [];

  for (const modName of moduleOrder) {
    const { htmlFiles, scriptFiles } = parseModuleFiles(modName);
    for (const h of htmlFiles) {
      combinedHtml += `\n${readText(h.fullPath)}`;
    }
    for (const s of scriptFiles) {
      const rel = path.relative(ROOT, s);
      individualScripts.push({ filePath: s, rel });
      scriptChunks.push(`\n/* --- ${rel} --- */\n${readText(s)}`);
    }
  }

  for (const s of individualScripts) {
    checkSyntax(s.filePath, s.rel);
  }
  checkWranglerTextGlobs(individualScripts);

  const combinedScript = scriptChunks.join('\n');
  const tmpFile = path.join(os.tmpdir(), `gemini-pet-ui-bundle-${process.pid}-${Date.now()}.js`);
  try {
    fs.writeFileSync(tmpFile, combinedScript, 'utf8');
    checkSyntax(tmpFile, 'concatenated <script id="ui-script">');
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup errors
    }
  }

  for (const anchor of REQUIRED_HTML_ANCHORS) {
    if (!anchor.pattern.test(combinedHtml)) {
      fail(`Missing required HTML anchor: ${anchor.label}`);
    } else {
      console.log(`[check-ui-bundle] OK HTML anchor: ${anchor.label}`);
    }
  }

  for (const token of REQUIRED_JS_ANCHORS) {
    if (!combinedScript.includes(token)) {
      fail(`Missing required JS token: ${token}`);
    } else {
      console.log(`[check-ui-bundle] OK JS token: ${token}`);
    }
  }

  if (fs.existsSync(NIGHTLY_SCRIPT)) {
    checkSyntax(NIGHTLY_SCRIPT, path.relative(ROOT, NIGHTLY_SCRIPT));
  }

  if (process.exitCode) {
    process.exit(process.exitCode);
  }
  console.log('[check-ui-bundle] All UI bundle & anchor checks passed.');
}

main();

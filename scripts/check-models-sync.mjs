import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER_PATH = path.join(ROOT, 'wrangler.toml');
const MODEL_CFG_PATH = path.join(ROOT, 'src', 'services', 'model-config.service.ts');
const DREAM_YML_PATH = path.join(ROOT, '.github', 'workflows', 'nightly-dream.yml');

const SLOTS = [
  { envKey: 'MODEL_FAST', tsKey: 'fast' },
  { envKey: 'MODEL_BALANCED', tsKey: 'balanced' },
  { envKey: 'MODEL_DEEP', tsKey: 'deep' },
  { envKey: 'MODEL_DREAMER', tsKey: 'dreamer' },
];

function fail(message) {
  console.error(`[check-models-sync] FAIL: ${message}`);
  process.exitCode = 1;
}

function parseWranglerVars(text) {
  const out = {};
  for (const { envKey } of SLOTS) {
    const m = text.match(new RegExp(`^\\s*${envKey}\\s*=\\s*["']([^"']+)["']`, 'm'));
    if (m) out[envKey] = m[1].trim();
  }
  return out;
}

function parseDefaultFallbackModels(text) {
  const block = text.match(/DEFAULT_FALLBACK_MODELS[^=]*=\s*\{([\s\S]*?)\};/);
  if (!block) return {};
  const out = {};
  for (const { envKey, tsKey } of SLOTS) {
    const m = block[1].match(new RegExp(`\\b${tsKey}\\s*:\\s*['"]([^'"]+)['"]`));
    if (m) out[envKey] = m[1].trim();
  }
  return out;
}

function parseDreamWorkflow(text) {
  const out = {};
  const m = text.match(/MODEL_DREAMER\s*:\s*['"]?([A-Za-z0-9._-]+)['"]?/);
  if (m) out.MODEL_DREAMER = m[1].trim();
  return out;
}

function main() {
  const wranglerVars = parseWranglerVars(fs.readFileSync(WRANGLER_PATH, 'utf8'));
  const tsDefaults = parseDefaultFallbackModels(fs.readFileSync(MODEL_CFG_PATH, 'utf8'));
  const dreamVars = fs.existsSync(DREAM_YML_PATH)
    ? parseDreamWorkflow(fs.readFileSync(DREAM_YML_PATH, 'utf8'))
    : {};

  for (const { envKey } of SLOTS) {
    const wVal = wranglerVars[envKey];
    const tVal = tsDefaults[envKey];
    if (!wVal) fail(`Missing ${envKey} in wrangler.toml`);
    if (!tVal) fail(`Missing ${envKey} in DEFAULT_FALLBACK_MODELS (model-config.service.ts)`);
    if (wVal && tVal && wVal !== tVal) {
      fail(`${envKey} mismatch: wrangler.toml="${wVal}" vs model-config.service.ts="${tVal}"`);
    } else if (wVal && tVal) {
      console.log(`[check-models-sync] OK ${envKey}: ${wVal}`);
    }
  }

  if (dreamVars.MODEL_DREAMER && wranglerVars.MODEL_DREAMER) {
    if (dreamVars.MODEL_DREAMER !== wranglerVars.MODEL_DREAMER) {
      fail(
        `MODEL_DREAMER mismatch: wrangler.toml="${wranglerVars.MODEL_DREAMER}" vs nightly-dream.yml="${dreamVars.MODEL_DREAMER}"`
      );
    } else {
      console.log(`[check-models-sync] OK nightly-dream.yml MODEL_DREAMER: ${dreamVars.MODEL_DREAMER}`);
    }
  } else if (fs.existsSync(DREAM_YML_PATH)) {
    fail('Could not find MODEL_DREAMER in .github/workflows/nightly-dream.yml');
  }

  if (process.exitCode) {
    process.exit(process.exitCode);
  }
  console.log('[check-models-sync] All model defaults are in sync.');
}

main();

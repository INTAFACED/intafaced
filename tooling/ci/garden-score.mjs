#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { count as ceilingCount, FILE as CEILINGS_FILE, NUMBERS } from './ceilings.mjs';

const TEST_CASES = {
  pattern: '^[[:space:]]*(it|test)(\\.[[:alnum:]_]+)*[[:space:]]*[(<`]',
  paths: ['test', 'spec'].flatMap((k) => ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'].map((e) => `:(icase)*.${k}.${e}`)),
};
const PLUGIN_DIR = 'tooling/lint/oxlint-plugin-garden';
const OXLINT_CONFIG = '.oxlintrc.json';
const DEAD_CODE_BASELINE = 'tooling/ci/dead-code-baseline.json';

function gitGrepStats(pattern, pathspecs, cwd) {
  let out = '';
  try {
    out = execFileSync('git', ['grep', '-c', '-E', pattern, '--', ...pathspecs], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (err.status === 1) return { occurrences: 0, files: 0 };
    throw err;
  }
  let occurrences = 0;
  let files = 0;
  for (const line of out.split('\n')) {
    if (!line) continue;
    const at = line.lastIndexOf(':');
    if (at < 0) continue;
    const n = Number(line.slice(at + 1));
    if (Number.isFinite(n) && n > 0) {
      occurrences += n;
      files += 1;
    }
  }
  return { occurrences, files };
}

export function severityOf(entry) {
  const raw = Array.isArray(entry) ? entry[0] : entry;
  if (raw === 2 || raw === 'error' || raw === 'deny') return 'error';
  if (raw === 1 || raw === 'warn') return 'warn';
  if (raw === 0 || raw === 'off' || raw === 'allow') return 'off';
  return 'unknown';
}

export function parseOxlintRulesOutput(text) {
  const byCategory = {};
  if (!text || !text.trim()) return byCategory;
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) {
    for (const r of JSON.parse(trimmed)) {
      if (!r?.value || !r?.scope || !r?.category) continue;
      const cat = String(r.category).toLowerCase();
      (byCategory[cat] ??= []).push({ name: r.value, source: r.scope, fullName: `${r.scope}/${r.value}` });
    }
    return byCategory;
  }
  let section = '';
  for (const line of text.split('\n')) {
    const header = /^##\s+([^(]+)/.exec(line);
    if (header) {
      section = header[1].trim().toLowerCase();
      continue;
    }
    if (!line.startsWith('|') || line.startsWith('| Rule name') || line.startsWith('| ---')) continue;
    const cols = line.split('|').map((s) => s.trim());
    const name = cols[1];
    const source = cols[2];
    if (!name || !source || !section) continue;
    (byCategory[section] ??= []).push({ name, source, fullName: `${source}/${name}` });
  }
  return byCategory;
}

export function canonicalRuleName(name) {
  const normalized = name.replace(/^@typescript-eslint\//u, 'typescript/');
  return normalized.includes('/') ? normalized : `eslint/${normalized}`;
}

export function analyzeOxlintConfig(config, builtinByCategory) {
  const enabledPlugins = new Set(config.plugins ?? ['eslint', 'typescript', 'unicorn', 'oxc']);
  const active = new Map();
  let warningCategories = 0;

  for (const [cat, rawSev] of Object.entries(config.categories ?? {})) {
    const sev = severityOf(rawSev);
    if (sev === 'warn') warningCategories += 1;
    if (sev === 'off' || sev === 'unknown') continue;
    for (const rule of builtinByCategory[cat.toLowerCase()] ?? []) {
      if (enabledPlugins.has(rule.source)) {
        active.set(rule.fullName, sev);
      }
    }
  }

  for (const [rawName, rawVal] of Object.entries(config.rules ?? {})) {
    const sev = severityOf(rawVal);
    const fullName = canonicalRuleName(rawName);
    if (sev === 'off') active.delete(fullName);
    else if (sev === 'error' || sev === 'warn') active.set(fullName, sev);
  }

  const overrideOnly = new Map();
  let overrideWarnings = 0;
  for (const ov of config.overrides ?? []) {
    for (const [rawName, rawVal] of Object.entries(ov.rules ?? {})) {
      const sev = severityOf(rawVal);
      const fullName = canonicalRuleName(rawName);
      if (sev === 'warn') overrideWarnings += 1;
      if ((sev === 'error' || sev === 'warn') && !active.has(fullName)) {
        const prev = overrideOnly.get(fullName);
        if (prev !== 'error') overrideOnly.set(fullName, sev);
      }
    }
  }

  for (const [k, v] of overrideOnly) active.set(k, v);

  let errorRules = 0;
  let warnRules = 0;
  let gardenErrorRules = 0;
  let gardenWarnRules = 0;
  for (const [name, sev] of active) {
    const isGarden = name.startsWith('garden/');
    if (sev === 'error') {
      errorRules += 1;
      if (isGarden) gardenErrorRules += 1;
    } else if (sev === 'warn') {
      warnRules += 1;
      if (isGarden) gardenWarnRules += 1;
    }
  }

  return {
    activeErrorRules: errorRules,
    gardenErrorRules,
    builtinErrorRules: errorRules - gardenErrorRules,
    warningRules: warnRules,
    gardenWarningRules: gardenWarnRules,
    warningCategories,
    overrideWarnings,
  };
}

export function readAllowlists(root) {
  const dir = join(root, PLUGIN_DIR);
  if (!existsSync(dir)) return { files: 0, entries: 0, occurrences: 0, byFile: {} };
  const byFile = {};
  let entries = 0;
  let occurrences = 0;
  for (const name of readdirSync(dir).sort()) {
    if (!/^legacy-.+-allowlist\.json$/u.test(name)) continue;
    const data = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    const map = data && typeof data === 'object' && !Array.isArray(data) ? (data.files ?? data) : {};
    const fileKeys = Object.keys(map);
    const sum = fileKeys.reduce((acc, k) => acc + (typeof map[k] === 'number' ? map[k] : 1), 0);
    byFile[name] = { files: fileKeys.length, occurrences: sum };
    entries += fileKeys.length;
    occurrences += sum;
  }
  return { files: Object.keys(byFile).length, entries, occurrences, byFile };
}

export function score(root = process.cwd(), { runnerCases = null } = {}) {
  const config = JSON.parse(readFileSync(join(root, OXLINT_CONFIG), 'utf8'));
  const oxlintBin = join(root, 'node_modules', '.bin', 'oxlint');
  const rulesText = existsSync(oxlintBin)
    ? execFileSync(oxlintBin, ['--rules', '--format', 'json'], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    : '';
  const lint = analyzeOxlintConfig(config, parseOxlintRulesOutput(rulesText));

  const mockSoup = gitGrepStats(
    'vi\\.mock|vi\\.doMock|vi\\.spyOn|Layer\\.mock',
    ['*.test.*', '*.spec.*', ':!**/vendor/**', ':!**/dist/**'],
    root,
  );
  const realTimeWaits = gitGrepStats(
    'setTimeout|sleep\\(|waitForTimeout|Date\\.now\\(\\)|performance\\.now\\(\\)',
    ['*.test.*', '*.spec.*', '*.pw.*', ':!**/vendor/**', ':!**/dist/**'],
    root,
  );
  const useEffect = gitGrepStats(
    '\\buse(Layout|Insertion)?Effect\\b',
    [
      'apps/',
      ':!apps/**/*.test.*',
      ':!apps/**/*.spec.*',
      ':!apps/**/*.pw.*',
      ':!apps/**/tests/**',
      ':!apps/**/__tests__/**',
      ':!apps/**/vendor/**',
    ],
    root,
  );

  const writtenTestCases = ceilingCount(TEST_CASES, { cwd: root });
  const suppressions = ceilingCount(NUMBERS.suppressions, { cwd: root });
  const ceilings = JSON.parse(readFileSync(join(root, CEILINGS_FILE), 'utf8')).numbers;
  const deadCodeBaseline = existsSync(join(root, DEAD_CODE_BASELINE))
    ? JSON.parse(readFileSync(join(root, DEAD_CODE_BASELINE), 'utf8')).length
    : null;
  const allowlists = readAllowlists(root);

  return {
    lint,
    mockSoup,
    realTimeWaits,
    useEffect,
    writtenTestCases,
    runnerTestCases: runnerCases,
    suppressions,
    deadCodeBaseline,
    allowlists,
    ceilings: {
      suppressionsMax: ceilings.suppressions?.max ?? null,
      f2SurvivorsMax: ceilings['F2 survivors']?.max ?? null,
    },
  };
}

function main(argv) {
  const runnerIdx = argv.indexOf('--runner');
  const rawRunner = runnerIdx >= 0 ? argv[runnerIdx + 1] : process.env.RUNNER_TEST_CASES;
  const runnerCases = rawRunner !== undefined && rawRunner !== '' && Number.isFinite(Number(rawRunner)) ? Number(rawRunner) : null;
  const result = score(process.cwd(), { runnerCases });

  if (argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log('Garden 2.0 Score');
  console.log(
    `  Active error-only oxlint rules : ${result.lint.activeErrorRules} (${result.lint.gardenErrorRules} garden + ${result.lint.builtinErrorRules} built-in)`,
  );
  console.log(
    `  Lint warnings (config)         : ${result.lint.warningRules} rules, ${result.lint.warningCategories} categories (target: 0)`,
  );
  console.log(`  Mock-soup in tests             : ${result.mockSoup.occurrences} occurrences across ${result.mockSoup.files} files`);
  console.log(
    `  Real-time waits/clocks in tests: ${result.realTimeWaits.occurrences} occurrences across ${result.realTimeWaits.files} files`,
  );
  console.log(`  Product useEffect calls        : ${result.useEffect.occurrences} occurrences across ${result.useEffect.files} files`);
  console.log(
    `  Test cases (written)           : ${result.writtenTestCases}` +
      (result.runnerTestCases !== null ? ` (runner: ${result.runnerTestCases})` : ''),
  );
  console.log(`  Suppressions / ceiling         : ${result.suppressions} / ${result.ceilings.suppressionsMax}`);
  console.log(`  Dead-code baseline (knip)      : ${result.deadCodeBaseline}`);
  console.log(
    `  Legacy allowlist debt          : ${result.allowlists.occurrences} occurrences across ${result.allowlists.entries} entries (${result.allowlists.files} allowlist files)`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));

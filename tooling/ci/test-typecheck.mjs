#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { isEntry } from '../scripts/is-entry.mjs';

export const PINNED = {
  'packages/contracts': [[3, "src/raw-body.test.ts | TS2339 | Property 'bytes' does not exist on type 'ServiceRawBody'."]],

  'packages/db': [[1, "src/db.test.ts | TS2339 | Property 'dbCredentials' does not exist on type 'Config'."]],

  'services/svc-indexer': [
    [
      1,
      "src/chain/evm/abi.test.ts | TS6059 | File '<repo>/services/svc-indexer/scripts/dev-venue.ts' is not under 'rootDir' '<repo>/services/svc-indexer/src'. 'rootDir' is expected to contain all source files.",
    ],
    [
      1,
      "src/chain/evm/abi.test.ts | TS7016 | Could not find a declaration file for module '../../../scripts/contract-sources.mjs'. '<repo>/services/svc-indexer/scripts/contract-sources.mjs' implicitly has an 'any' type.",
    ],
  ],

  'services/svc-protocol': [
    [
      1,
      "src/chain/artifacts.test.ts | TS7016 | Could not find a declaration file for module '../../scripts/contract-sources.mjs'. '<repo>/services/svc-protocol/scripts/contract-sources.mjs' implicitly has an 'any' type.",
    ],
    [
      1,
      "src/launch/token-factory-onchain.test.ts | TS2352 | Conversion of type '{ eventName: string; args: readonly unknown[] | undefined; }' to type '{ eventName: string; args: Record<string, unknown>; }' may be a mistake because neither type sufficiently overlaps with the other. If this was intentional, convert the expression to 'unknown' first.",
    ],
    [
      1,
      "src/router.live-chain.test.ts | TS6059 | File '<repo>/services/svc-protocol/scripts/dev-chain.ts' is not under 'rootDir' '<repo>/services/svc-protocol/src'. 'rootDir' is expected to contain all source files.",
    ],
  ],
};

const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', '.turbo', '.git']);
const CODE_FILE = /\.[cm]?[jt]sx?$/;
const ALLOWED_TEST_CFG_KEYS = new Set(['extends', 'compilerOptions', 'include', 'exclude']);

function repoRoot(from) {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error('not inside the INTAFACED workspace');
    dir = up;
  }
}

function keyFor(dir, root) {
  return resolve(dir)
    .slice(root.length + 1)
    .split(sep)
    .join('/');
}

export function stripJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      i = nl === -1 ? text.length : nl - 1;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
    } else {
      out += c;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function readTsconfig(file) {
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(stripJsonc(readFileSync(file, 'utf8')));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function globRegex(glob) {
  const g = glob.replace(/^\.\//, '').replace(/\/$/, '');
  let re = '';
  for (let i = 0; i < g.length; i += 1) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      re += g[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += g[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') {
      re += '[^/]*';
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}(?:/.*)?$`);
}

function normaliseRel(p) {
  return p.split('\\').join('/').replace(/^\.\//, '');
}

function collectCodeFiles(dir) {
  const found = [];
  const stack = [''];
  while (stack.length > 0) {
    const prefix = stack.pop();
    const at = prefix ? join(dir, prefix) : dir;
    if (!existsSync(at)) continue;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) stack.push(rel);
      else if (entry.isFile() && CODE_FILE.test(entry.name)) found.push(rel);
    }
  }
  return found;
}

function matchesConfig(include, exclude, files, rel) {
  const listed = (files ?? []).map(normaliseRel).includes(rel);
  const included = listed || include.some((re) => re.test(rel));
  return included && !exclude.some((re) => re.test(rel));
}

function onlyNoEmitOptionOverride(mainCfg, testCfg) {
  const mainOpts = mainCfg.compilerOptions ?? {};
  const testOpts = testCfg.compilerOptions ?? {};
  if (typeof testOpts !== 'object' || Array.isArray(testOpts)) return false;
  for (const [opt, val] of Object.entries(testOpts)) {
    if (opt === 'noEmit') {
      if (val !== true) return false;
      continue;
    }
    if (JSON.stringify(val) !== JSON.stringify(mainOpts[opt])) return false;
  }
  return true;
}

function validLocalPatterns(list) {
  return Array.isArray(list) && list.every((p) => typeof p === 'string' && !p.startsWith('..') && !p.startsWith('/'));
}

function loadExtendingPair(dir) {
  const mainPath = join(dir, 'tsconfig.json');
  const testPath = join(dir, 'tsconfig.test.json');
  const mainCfg = readTsconfig(mainPath);
  const testCfg = readTsconfig(testPath);
  if (!mainCfg || !testCfg) return null;
  if (Object.keys(testCfg).some((k) => !ALLOWED_TEST_CFG_KEYS.has(k))) return null;
  if (typeof testCfg.extends !== 'string' || resolve(dir, testCfg.extends) !== resolve(mainPath)) return null;
  if (!onlyNoEmitOptionOverride(mainCfg, testCfg)) return null;
  const mainInclude = mainCfg.include ?? (mainCfg.files ? [] : ['**/*']);
  const mainExclude = mainCfg.exclude ?? [];
  const testInclude = testCfg.include ?? mainInclude;
  const testExclude = testCfg.exclude ?? mainExclude;
  if (
    !validLocalPatterns(mainInclude) ||
    !validLocalPatterns(mainExclude) ||
    !validLocalPatterns(testInclude) ||
    !validLocalPatterns(testExclude)
  ) {
    return null;
  }
  return { mainCfg, testCfg, mainInclude, mainExclude, testInclude, testExclude };
}

/**
 * True only when `tsconfig.json --noEmit` already checks every file included by `tsconfig.test.json`
 * with identical compiler options and zero pinned errors.
 */
export function coveredByMainTsconfig(dir, key, { pinned = PINNED } = {}) {
  if ((pinned[key] ?? []).length > 0) return false;
  const pair = loadExtendingPair(dir);
  if (!pair) return false;
  const mainIncRe = pair.mainInclude.map(globRegex);
  const mainExcRe = pair.mainExclude.map(globRegex);
  const testIncRe = pair.testInclude.map(globRegex);
  const testExcRe = pair.testExclude.map(globRegex);
  for (const rel of collectCodeFiles(dir)) {
    if (matchesConfig(testIncRe, testExcRe, undefined, rel) && !matchesConfig(mainIncRe, mainExcRe, pair.mainCfg.files, rel)) {
      return false;
    }
  }
  return true;
}

/**
 * True only when `tsconfig.test.json --noEmit` checks every file included by `tsconfig.json`
 * plus all test files, with identical compiler options and zero pinned errors.
 */
export function testConfigCoversMain(dir, key, { pinned = PINNED } = {}) {
  if ((pinned[key] ?? []).length > 0) return false;
  const pair = loadExtendingPair(dir);
  if (!pair) return false;
  if (pair.mainCfg.files) return false;
  if (pair.testInclude.length === 0) return false;
  if (!pair.mainInclude.every((p) => pair.testInclude.includes(p))) return false;
  if (!pair.testExclude.every((p) => pair.mainExclude.includes(p))) return false;
  if (pair.testExclude.some((p) => /\.(test|spec)\./.test(p))) return false;
  const mainIncRe = pair.mainInclude.map(globRegex);
  const mainExcRe = pair.mainExclude.map(globRegex);
  const testIncRe = pair.testInclude.map(globRegex);
  const testExcRe = pair.testExclude.map(globRegex);
  for (const rel of collectCodeFiles(dir)) {
    if (matchesConfig(mainIncRe, mainExcRe, undefined, rel) && !matchesConfig(testIncRe, testExcRe, undefined, rel)) {
      return false;
    }
  }
  return true;
}

export function normalise(line, root) {
  const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line.trim());
  if (!m) return null;
  const [, file, , , code, message] = m;
  const forward = message.split('\\').join('/');
  const portable = forward.split(root.split('\\').join('/')).join('<repo>');
  return `${file.split('\\').join('/')} | ${code} | ${portable}`;
}

export function parseDiagnostics(out, root) {
  const found = new Map();
  const unparsed = [];
  for (const raw of out.split('\n')) {
    if (!/error TS\d+/.test(raw)) continue;
    const key = normalise(raw, root);
    if (key === null) unparsed.push(raw.trim());
    else found.set(key, (found.get(key) ?? 0) + 1);
  }
  return { found, unparsed };
}

function runTsc(dir, root) {
  const tsc = join(root, 'tooling', 'scripts', 'tsc.mjs');
  const res = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.test.json', '--noEmit'], { cwd: dir, encoding: 'utf8' });
  const out = ((res.stdout ?? '') + (res.stderr ?? '')).trim();
  const { found, unparsed } = parseDiagnostics(out, root);
  return { found, unparsed, status: res.status, signal: res.signal, out };
}

export function coveredWithoutTestConfig(dir) {
  const raw = readFileSync(join(dir, 'tsconfig.json'), 'utf8');
  const excludes = raw.match(/"exclude"\s*:\s*\[([^\]]*)\]/)?.[1] ?? '';
  return !/\.test\.tsx?/.test(excludes) && !/\.spec\.tsx?/.test(excludes);
}

function hasTests(dir) {
  const stack = [join(dir, 'src')];
  while (stack.length > 0) {
    const at = stack.pop();
    if (!existsSync(at)) continue;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      if (entry.isDirectory()) stack.push(join(at, entry.name));
      else if (/\.(test|spec)\.tsx?$/.test(entry.name)) return true;
    }
  }
  return false;
}

/** @returns {string[]} problems */
export function checkDir(dir, { root, pinned = PINNED, runner = runTsc, fixedPins = [], log = console.log } = {}) {
  const key = keyFor(dir, root);
  const problems = [];

  if (!existsSync(join(dir, 'tsconfig.test.json'))) {
    if (!hasTests(dir)) return problems;
    if (coveredWithoutTestConfig(dir)) {
      log(`  ✓ ${key.padEnd(28)} tests covered by tsconfig.json itself`);
      return problems;
    }
    problems.push(
      `${key} has test files, no tsconfig.test.json, and a tsconfig.json that excludes tests.\n` +
        '      Nothing type-checks them. Add tsconfig.test.json (see any sibling package).',
    );
    return problems;
  }

  if (coveredByMainTsconfig(dir, key, { pinned })) {
    log(`  ✓ ${key.padEnd(28)} covered by tsconfig.json itself`);
    return problems;
  }

  const { found, unparsed, status, signal, out } = runner(dir, root);
  for (const line of unparsed) problems.push(`${key}: tsc printed a diagnostic this scan could not parse:\n      ${line}`);
  if (status !== 0 && found.size === 0 && unparsed.length === 0) {
    problems.push(`${key}: tsc exited with ${status ?? signal} without TS diagnostics:\n      ${out || '(no output)'}`);
  }

  const allowedPins = new Map((pinned[key] ?? []).map(([count, sig]) => [sig, count]));

  for (const [sig, count] of found) {
    const allowed = allowedPins.get(sig) ?? 0;
    if (count > allowed) {
      problems.push(
        `${key} — ${count - allowed} NEW type error(s) in tests:\n` +
          `      ${sig}\n` +
          `      (seen ${count}×, pinned ${allowed}×)\n` +
          '      Fix the test or the type. Do NOT add a row to PINNED.',
      );
    }
  }

  for (const [sig, count] of allowedPins) {
    const actual = found.get(sig) ?? 0;
    if (actual < count) {
      fixedPins.push(
        `${key} — a PINNED error no longer reproduces (good, the queue shrank):\n` +
          `      ${sig}\n` +
          `      (pinned ${count}×, now ${actual}×)\n` +
          `      Update that row in tooling/ci/test-typecheck.mjs — ${actual === 0 ? 'delete it' : `lower the count to ${actual}`}.`,
      );
    }
  }

  const total = [...found.values()].reduce((n, c) => n + c, 0);
  log(`  ${problems.length === 0 ? '✓' : '✖'} ${key.padEnd(28)} ${total === 0 ? 'clean' : `${total} pinned`}`);
  return problems;
}

function main() {
  const ROOT = repoRoot(process.cwd());
  const REPORT_ONLY = process.argv.includes('--report');
  const fixedPins = [];

  const targets = [];
  if (process.argv.includes('--all')) {
    for (const area of ['packages', 'services', 'apps']) {
      const dir = join(ROOT, area);
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        if (existsSync(join(dir, name, 'tsconfig.json'))) targets.push(join(dir, name));
      }
    }
    console.log(`\n══ TEST TYPECHECK (${targets.length} packages) ══\n`);
  } else {
    targets.push(process.cwd());
  }

  const problems = targets.flatMap((dir) => checkDir(dir, { root: ROOT, fixedPins }));
  for (const f of fixedPins) {
    console.log(process.env.GITHUB_ACTIONS ? `::warning title=Test typecheck::${f.replace(/\s+/g, ' ')}` : `  ! ${f}\n`);
  }

  const frozenTotal = Object.values(PINNED).reduce((n, rows) => n + rows.reduce((m, [c]) => m + c, 0), 0);

  if (problems.length > 0) {
    console.error('\n✖ TEST TYPECHECK\n');
    for (const p of problems) console.error(`  · ${p}\n`);
    console.error(
      `  ${frozenTotal} pre-existing test type error(s) are pinned in tooling/ci/test-typecheck.mjs.\n` +
        '  That list may only shrink. A red line above is a new error.\n',
    );
    if (!REPORT_ONLY) process.exit(1);
  } else if (process.argv.includes('--all')) {
    console.log(`\n✓ no new test type errors — ${frozenTotal} pre-existing pinned, and the list can only shrink\n`);
  }
}

if (isEntry(import.meta.url)) main();

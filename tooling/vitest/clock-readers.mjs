#!/usr/bin/env node
/**
 * Each package's test files whose result can depend on the date: the only ones CI's year-ahead run takes
 * (ci.yml `ahead`, INTAFACED_CLOCK_AHEAD=1). clock-reads-setup.mjs says what counts and holds each list true in every
 * other run of the package's tests.
 *
 * A package opts in by holding `clock-readers.json` beside its vitest config, which wraps its test settings once:
 *
 *   test: clockTests(import.meta.url, { ...TEST_BUDGET, ... })
 *
 * With no list, or when its `test` script runs anything but vitest (node --test, a Maven suite), the package runs
 * whole a year ahead and nothing watches its clock: the list only ever narrows a run it can prove.
 *
 *   node tooling/vitest/clock-readers.mjs --write <package dir>          run the package's tests once, recording, and write its list
 *   node tooling/vitest/clock-readers.mjs --add <package dir> <file>     add one file (package-relative), as the failing run names it
 *
 * A listed file that no longer reads the clock costs only its year-ahead run, and one that no longer exists costs
 * nothing (vitest matches no file); `--write` drops both.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..', '..');
export const LIST = 'clock-readers.json';
export const SETUP = join(HERE, 'clock-reads-setup.mjs');
const AHEAD_ENV = 'INTAFACED_CLOCK_AHEAD';
export const READS_ENV = 'INTAFACED_CLOCK_READS';

/** True in the year-ahead run (ci.yml sets INTAFACED_CLOCK_AHEAD=1 there). */
export function clockAhead(env = process.env) {
  return env[AHEAD_ENV] === '1';
}

/** The package folder a config file (`import.meta.url`) or a folder names. */
export function packageDir(where) {
  const path = where.startsWith('file:') ? fileURLToPath(where) : resolve(where);
  return existsSync(join(path, 'package.json')) ? path : dirname(path);
}

/**
 * Whether the package's `test` script runs its tests on vitest alone: each `&&` step is `vitest run …` or a build
 * (svc-ws builds sbe-codec's jar first). Anything else runs tests outside vitest, which no list can narrow.
 */
export function vitestOnly(dir) {
  const pj = join(dir, 'package.json');
  if (!existsSync(pj)) return false;
  const script = JSON.parse(readFileSync(pj, 'utf8')).scripts?.test ?? '';
  const steps = script.split('&&').map((s) => s.trim());
  return (
    steps.some((s) => /^vitest run\b/.test(s)) &&
    steps.every((s) => /^vitest run\b/.test(s) || /^pnpm (--filter \S+ )?run build(:\w+)?$/.test(s))
  );
}

/** The package's listed files (package-relative), or null when it keeps no list (or may not: vitestOnly). */
export function readers(dir) {
  const file = join(dir, LIST);
  if (!existsSync(file) || !vitestOnly(dir)) return null;
  return JSON.parse(readFileSync(file, 'utf8')).files;
}

// vitest reads `include` as globs: a listed name is matched as written, never as a pattern.
const literal = (file) => file.replace(/[\\*?[\]{}()!+@]/g, '\\$&');

/**
 * A package's test settings with the clock: in the year-ahead run only its listed files (none listed is a pass, not an
 * error; a listed file that is gone matches nothing); in every other run the clock watch first among its setup files.
 * A package with no list keeps its settings as they are, as does any run while a list is being written (the watch
 * records then, whatever the list holds).
 */
export function clockTests(configUrl, test = {}, env = process.env) {
  const dir = packageDir(configUrl);
  const files = readers(dir);
  const recording = Boolean(env[READS_ENV]) && vitestOnly(dir);
  if (!files && !recording) return test;
  if (clockAhead(env) && files) return { ...test, include: files.map(literal), passWithNoTests: true };
  const own = test.setupFiles === undefined ? [] : [test.setupFiles].flat();
  return { ...test, setupFiles: [SETUP, ...own] };
}

/** Where a `socket.connect(...)` call goes: { path } or { port, host }, from any of its call forms. */
export function target(args) {
  let first = args[0];
  if (Array.isArray(first)) first = first[0];
  if (first && typeof first === 'object') return first.path ? { path: first.path } : { port: Number(first.port), host: first.host };
  if (typeof first === 'string' && !/^\d+$/.test(first)) return { path: first };
  return { port: Number(first), host: typeof args[1] === 'string' ? args[1] : undefined };
}

/** Whether `file` (package-relative) is on the package's list. */
const cached = new Map();
export function listed(dir, file) {
  if (!cached.has(dir)) cached.set(dir, new Set(readers(dir) ?? []));
  return cached.get(dir).has(file);
}

const ABOUT =
  'Written by tooling/vitest/clock-readers.mjs: the test files whose result can depend on the date, the only ones the year-ahead run takes.';
// The repository's prettier width: a list that fits is written on one line, as prettier would leave it.
const WIDTH = 140;

/** The list file's text, in the form prettier keeps (the format check runs on every commit). */
export function listText(files) {
  const sorted = [...new Set(files)].sort();
  const oneLine = `  "files": [${sorted.map((f) => JSON.stringify(f)).join(', ')}]`;
  const body = oneLine.length <= WIDTH ? oneLine : `  "files": ${JSON.stringify(sorted, null, 2).replaceAll('\n', '\n  ')}`;
  return `{\n  "about": ${JSON.stringify(ABOUT)},\n${body}\n}\n`;
}

export function save(dir, files) {
  writeFileSync(join(dir, LIST), listText(files));
  return new Set(files).size;
}

/**
 * CI's test environment (.github/actions/test-infra), every address a closed port here: a suite that runs only where
 * Postgres, Redis, NATS or the dev chains are named tries them while recording, and the watch counts the try whether or
 * not anything answers (so recording never writes to a database or chain someone else runs on this machine).
 */
const NOWHERE = '127.0.0.1:9';
const CI_TEST_ENV = {
  CI: 'true',
  REQUIRE_POSTGRES: '1',
  TEST_DATABASE_URL: `postgres://intafaced:intafaced@${NOWHERE}/intafaced_test`,
  REDIS_URL: `redis://${NOWHERE}`,
  NATS_URL: `nats://${NOWHERE}`,
  REQUIRE_EVM_CHAIN: '1',
  PROTOCOL_RPC_URL: `http://${NOWHERE}`,
  INDEXER_RPC_URL: `http://${NOWHERE}`,
  INDEXER_REORG_RPC_URL: `http://${NOWHERE}`,
  ...Object.fromEntries(
    ['PAY', 'IDENTITY', 'TOKEN', 'TRADE', 'P2P', 'BANK', 'BLUEPRINT', 'AGENTS', 'NOTIFY', 'SUPPORT'].map((k) => [
      `TEST_DATABASE_URL_${k}`,
      `postgres://svc_${k.toLowerCase()}:svc_${k.toLowerCase()}@${NOWHERE}/intafaced_test`,
    ]),
  ),
  TEST_DATABASE_URL_SUPPORT_ADMIN: `postgres://intafaced:intafaced@${NOWHERE}/postgres`,
};

/**
 * The files of one recorded run that count as readers: every file the watch saw read the clock, and every file that
 * did not pass with at least one test run (a red or skipped file is unknown, and unknown is never "no").
 */
export function readersOf(dir, reads, report) {
  const out = new Set(reads.map((r) => r.file));
  for (const r of report.testResults ?? []) {
    const ran = (r.assertionResults ?? []).some((a) => a.status === 'passed');
    if (r.status !== 'passed' || !ran) out.add(relative(dir, r.name));
  }
  return [...out];
}

function write(dir, extra) {
  if (!vitestOnly(dir)) throw new Error(`${relative(ROOT, dir)}: its test script runs more than vitest, so it runs whole a year ahead`);
  const tmp = mkdtempSync(join(tmpdir(), 'clock-readers-'));
  const reads = join(tmp, 'reads.jsonl');
  const json = join(tmp, 'report.json');
  writeFileSync(reads, '');
  const r = spawnSync('npx', ['vitest', 'run', '--reporter=dot', '--reporter=json', `--outputFile.json=${json}`, ...extra], {
    cwd: dir,
    stdio: 'inherit',
    env: { ...process.env, ...CI_TEST_ENV, [READS_ENV]: reads, INTAFACED_CLOCK_AHEAD: '' },
  });
  try {
    if (!existsSync(json)) throw new Error(`vitest wrote no report (exit ${r.status}): nothing to write the list from`);
    const lines = readFileSync(reads, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const files = readersOf(dir, lines, JSON.parse(readFileSync(json, 'utf8')));
    const why = new Map(lines.map((l) => [l.file, l.why]));
    for (const f of [...files].sort()) console.log(`  ${f}: ${why.get(f) ?? 'did not pass with a test run'}`);
    console.log(`${relative(ROOT, dir)}: ${save(dir, files)} test files can depend on the date (vitest exit ${r.status})`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag, where, file, ...rest] = process.argv.slice(2);
  if (flag === '--write' && where) write(resolve(where), [file, ...rest].filter(Boolean));
  else if (flag === '--add' && where && file) {
    const dir = resolve(where);
    if (!existsSync(join(dir, file))) throw new Error(`${file} is not a file under ${relative(ROOT, dir)}`);
    console.log(`${save(dir, [...(readers(dir) ?? []), file])} test files listed`);
  } else {
    console.error('usage: clock-readers.mjs --write <package dir> | --add <package dir> <package-relative test file>');
    process.exit(2);
  }
}

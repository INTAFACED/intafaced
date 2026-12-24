#!/usr/bin/env node
import { readdirSync, readFileSync, existsSync, realpathSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { building } from '../ci/phase.mjs';

const ROOT = process.cwd();
const DIR = join(ROOT, 'tooling');
export const NEEDS_BUILD = {
  'tooling/lint/deep-entries.test.mjs': 'apps/customer/dist/index.html',
};
const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo']);
const TIMEOUT_MS = 5 * 60_000;
const FILE_TIMEOUT_MS = Math.min(3 * 60_000, Number(process.env.TOOLING_TESTS_FILE_TIMEOUT_MS) || Infinity);
const AT_ONCE = Math.max(1, Math.min(4, availableParallelism()));
export const runsAlone = (text) => text.split('\n', 12).some((l) => l.startsWith('// tooling-tests: alone.'));
const runsFirst = (text) => text.split('\n', 12).some((l) => l.startsWith('// tooling-tests: first.'));
const SLOW_MS = 25_000;

// Until the launch a change to product files and notes alone runs only the files marked `// tooling-tests: always.`: these
// test our own tools, and main runs them all right after the merge (project-state decision PR #5549). The walks count as
// ours. `changed`: null when nobody could say, and then everything runs.
export const runsAlways = (text) => text.split('\n', 12).some((l) => l.startsWith('// tooling-tests: always.'));
const PRODUCT = /^(?:apps|services|packages|crates)\/(?!customer\/tests\/)|\.md$/;
export const forChange = (files, changed, textOf, early = building) =>
  early && changed?.length && changed.every((f) => PRODUCT.test(f)) ? files.filter((f) => runsAlways(textOf(f))) : files;
function changedSince(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--changed-since');
  if (at < 0) return null;
  try {
    const args = ['diff', '--name-only', '--no-renames', '-z', argv[at + 1], 'HEAD'];
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 })
      .split('\0')
      .filter(Boolean);
  } catch {
    return null;
  }
}

export function testFiles(dir = DIR) {
  const found = [];
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.test.mjs')) found.push(relative(ROOT, full).split('\\').join('/'));
    }
  };
  if (existsSync(dir)) walk(dir);
  const elsewhere = new Set(Object.keys(NEEDS_BUILD));
  return found.filter((f) => !elsewhere.has(f)).sort();
}

function tapCounts(output) {
  const n = (name) => {
    const all = [...output.matchAll(new RegExp(`^# ${name} (\\d+)$`, 'gm'))];
    return all.length ? Number(all.at(-1)[1]) : null;
  };
  const counts = {
    tests: n('tests'),
    pass: n('pass'),
    fail: n('fail'),
    cancelled: n('cancelled'),
    skipped: n('skipped'),
    todo: n('todo'),
  };
  return counts.tests === null || counts.pass === null ? null : counts;
}

const ERROR_LINES = 8;

const unquote = (v) => (/^'.*'$/.test(v) ? v.slice(1, -1).replaceAll("''", "'") : v);

function failedTests(output) {
  const lines = output.split('\n');
  const failed = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^(\s*)not ok \d+ - (.*?)(?: # (?:SKIP|TODO).*)?$/.exec(lines[i]);
    if (!m) continue;
    const indent = m[1];
    const yaml = [];
    if (lines[i + 1] === `${indent}  ---`) {
      for (let j = i + 2; j < lines.length && lines[j] !== `${indent}  ...`; j += 1) yaml.push(lines[j].slice(indent.length + 2));
    }
    const field = (key) => {
      const at = yaml.findIndex((l) => l.startsWith(`${key}:`));
      if (at < 0) return null;
      const v = yaml[at].slice(key.length + 1).trim();
      if (!/^[|>]/.test(v)) return [unquote(v)];
      const block = [];
      for (let j = at + 1; j < yaml.length && (yaml[j] === '' || /^\s/.test(yaml[j])); j += 1) block.push(yaml[j].trim());
      return block;
    };
    if ((field('failureType') ?? [])[0] === 'subtestsFailed') continue;
    let error = (field('error') ?? []).filter(Boolean);
    if (error.length === 0 || (error.length === 1 && error[0] === 'test failed')) {
      const printed = [];
      let j = i - 1;
      if (lines[j]?.trim().startsWith('# Subtest:')) j -= 1;
      for (; j >= 0 && /^\s*# /.test(lines[j]) && !lines[j].trim().startsWith('# Subtest:'); j -= 1)
        printed.unshift(lines[j].trim().slice(2));
      let from = printed.findIndex((l) => /^[\w.]*Error\b[^(]*:/.test(l));
      if (from < 0) from = printed.findIndex((l) => /Error\b|✖|not ok/.test(l));
      if (printed.length) error = printed.slice(from < 0 ? 0 : from);
    }
    const stack = field('stack') ?? [];
    const where = stack.find((l) => /\.test\.mjs:\d+/.test(l));
    if (where && !error.some((l) => l.includes(where.trim()))) error.push(where.trim());
    failed.push({ name: m[2], location: (field('location') ?? [null])[0], error: error.slice(0, ERROR_LINES) });
  }
  return failed;
}

function failureSummary(failed) {
  if (failed.length === 0) return 'FAILED TOOLING TESTS: no `not ok` line in the output; read the whole output below.\n';
  const out = [`FAILED TOOLING TESTS (${failed.length}), each with the first lines of its error; the whole output follows:`];
  for (const f of failed) {
    const at = f.location?.replace(/^file:\/\//, '') ?? null;
    const inRepo = at && relative(ROOT, at);
    const loc = inRepo && !inRepo.startsWith('..') ? inRepo : at;
    const named = loc && (loc.split(':')[0] === f.name || loc.split(':')[0].endsWith(`/${f.name}`));
    out.push(`  ✖ ${f.name}${loc && !named ? `  (${loc})` : ''}`);
    for (const l of f.error) out.push(`      ${l}`);
  }
  return `${out.join('\n')}\n`;
}

const RUNNING = new Set();
function stopAllOnSignal() {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, () => {
      for (const pid of RUNNING) {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {}
      }
      process.exit(1);
    });
  }
}

export const RUN_CONTEXT = [
  'GITHUB_EVENT_NAME',
  'GITHUB_EVENT_PATH',
  'GITHUB_HEAD_REF',
  'GITHUB_BASE_REF',
  'GITHUB_REF',
  'GITHUB_REF_NAME',
  'GITHUB_REF_TYPE',
  'GITHUB_REF_PROTECTED',
  'GITHUB_SHA',
  'JOURNEYS_TARGET',
];
const withoutRunContext = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !RUN_CONTEXT.includes(k)));

function runFile(file, { cwd = ROOT, timeoutMs = FILE_TIMEOUT_MS, env = process.env } = {}) {
  const started = Date.now();
  return new Promise((done) => {
    const chunks = [];
    let timedOut = false;
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', file], {
      cwd,
      env: withoutRunContext(env),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    RUNNING.add(child.pid);
    const stopGroup = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {}
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stopGroup('SIGTERM');
      setTimeout(() => stopGroup('SIGKILL'), 5_000).unref();
    }, timeoutMs);
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    const finish = (status, signal, error) => {
      clearTimeout(timer);
      stopGroup('SIGKILL');
      RUNNING.delete(child.pid);
      const output = Buffer.concat(chunks).toString('utf8') + (error ? `\n# ${error.message}\n` : '');
      done({ file, output, status, signal, ms: Date.now() - started, timedOut });
    };
    child.on('error', (e) => finish(null, null, e));
    child.on('close', (status, signal) => finish(status, signal));
  });
}

export async function runFiles(
  files,
  { alone = [], first = [], atOnce = AT_ONCE, timeoutMs = TIMEOUT_MS, fileTimeoutMs = FILE_TIMEOUT_MS, cwd = ROOT, env } = {},
) {
  const deadline = Date.now() + timeoutMs;
  const results = new Map();
  const left = () => Math.max(0, deadline - Date.now());
  const one = async (file) => {
    if (left() === 0) return results.set(file, { file, output: '', status: null, signal: null, ms: 0, timedOut: false, notRun: true });
    const runLimit = left() < fileTimeoutMs;
    const r = await runFile(file, { cwd, env, timeoutMs: Math.min(fileTimeoutMs, left()) });
    results.set(file, r.timedOut && runLimit ? { ...r, runLimit: true } : r);
  };
  const shared = files.filter((f) => !alone.includes(f));
  const queue = [...shared.filter((f) => first.includes(f)), ...shared.filter((f) => !first.includes(f))];
  await Promise.all(
    Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
      while (queue.length) await one(queue.shift());
    }),
  );
  for (const f of files.filter((f) => alone.includes(f))) await one(f);
  return files.map((f) => results.get(f));
}

const fileProblem = (r, counts) => {
  if (r.notRun) return 'not run: the whole run reached its limit first';
  if (r.runLimit)
    return (
      `stopped after ${Math.round(r.ms / 1000)} s, when the whole run reached its ${TIMEOUT_MS / 1000} s limit ` +
      '(the run is too slow, not this file: mark its slowest files `// tooling-tests: first.`)'
    );
  if (r.timedOut) return `stopped after ${Math.round(r.ms / 1000)} s, its limit (a test that never ends, or a server left running)`;
  if (counts && (counts.fail || counts.cancelled)) return `${counts.fail} failed, ${counts.cancelled ?? 0} cancelled`;
  if (r.status !== 0) return `exit ${r.status ?? r.signal}`;
  if (!counts) return 'no TAP summary';
  return null;
};

function parseShard(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--shard');
  if (at < 0) return null;
  const raw = argv[at + 1] ?? '';
  const m = /^(\d+)\/(\d+)$/.exec(raw);
  const index = m ? Number(m[1]) : 0;
  const total = m ? Number(m[2]) : 0;
  if (!m || index < 1 || index > total) throw new Error(`usage: tooling-tests.mjs --shard <i>/<n> (got "${raw}")`);
  return { index, total };
}

export function shardFiles(files, index, total, { alone = [], first = [] } = {}) {
  const aloneSet = new Set(alone);
  const firstSet = new Set(first);
  const firstOnly = files.filter((f) => firstSet.has(f) && !aloneSet.has(f));
  const aloneOnly = files.filter((f) => aloneSet.has(f));
  const rest = files.filter((f) => !firstSet.has(f) && !aloneSet.has(f));
  const buckets = Array.from({ length: total }, () => ({ load: 0, files: [] }));
  aloneOnly.forEach((f, k) => {
    const b = buckets[total - 1 - (k % total)];
    b.files.push(f);
    b.load += 18;
  });
  for (const f of firstOnly) {
    let best = buckets[0];
    for (const b of buckets) if (b.load < best.load) best = b;
    best.files.push(f);
    best.load += 12;
  }
  for (const f of rest) {
    let best = buckets[0];
    for (const b of buckets) if (b.load < best.load) best = b;
    best.files.push(f);
    best.load += 1;
  }
  const pick = new Set(buckets[index - 1].files);
  return files.filter((f) => pick.has(f));
}

async function main() {
  let shard;
  try {
    shard = parseShard();
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const filesIdx = process.argv.indexOf('--files');
  const explicit = filesIdx >= 0 ? process.argv.slice(filesIdx + 1).filter(Boolean) : null;
  const textOf = (f) => readFileSync(join(ROOT, f), 'utf8');
  const allFiles = explicit?.length ? explicit : forChange(testFiles(), changedSince(), textOf);
  if (allFiles.length === 0) {
    console.error(`TOOLING TESTS FAILED — no tooling/**/*.test.mjs under ${ROOT}. NOTHING WAS RUN.`);
    process.exit(1);
  }
  stopAllOnSignal();
  const started = Date.now();
  const allAlone = allFiles.filter((f) => runsAlone(textOf(f)));
  const allFirst = allFiles.filter((f) => runsFirst(textOf(f)));
  const files = shard && !explicit ? shardFiles(allFiles, shard.index, shard.total, { alone: allAlone, first: allFirst }) : allFiles;
  const alone = files.filter((f) => allAlone.includes(f));
  const first = files.filter((f) => allFirst.includes(f));
  const results = await runFiles(files, { alone, first });
  const seconds = Math.round((Date.now() - started) / 1000);
  const total = { pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  const bad = [];
  for (const r of results) {
    const counts = tapCounts(r.output);
    if (counts) for (const k of Object.keys(total)) total[k] += counts[k] ?? 0;
    const problem = fileProblem(r, counts);
    if (problem) bad.push({ r, problem });
  }
  if (bad.length || total.pass === 0) {
    const named = failureSummary(bad.flatMap(({ r }) => failedTests(r.output)));
    const fileLines = bad.map(({ r, problem }) => `  ✖ ${r.file}: ${problem}`).join('\n');
    const outputs = bad.map(({ r }) => `\n── ${r.file} (${Math.round(r.ms / 1000)} s) ──\n${r.output}`).join('');
    process.stdout.write(`${named}${fileLines}\n${outputs}`);
    console.error(
      `TOOLING TESTS FAILED — ${bad.length} of ${files.length} files: ${total.fail} failed, ${total.cancelled} cancelled, ` +
        `${total.pass} passed, in ${seconds} s.\n${fileLines}\n${named}`,
    );
    process.exit(1);
  }
  const slowest = [...results]
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 4)
    .map((r) => `${r.file.split('/').pop()} ${Math.round(r.ms / 1000)} s`);
  const aloneSeconds = Math.round(results.filter((r) => alone.includes(r.file)).reduce((n, r) => n + r.ms, 0) / 1000);
  const unmarked = results
    .filter((r) => r.ms >= SLOW_MS && !first.includes(r.file) && !alone.includes(r.file))
    .map((r) => `${r.file} ${Math.round(r.ms / 1000)} s`);
  if (unmarked.length) console.log(`slow and not started first (mark it \`// tooling-tests: first.\`): ${unmarked.join(', ')}`);
  console.log(
    `tooling tests${shard ? ` (${shard.index}/${shard.total})` : ''}: ${total.pass} passed, ${total.skipped} skipped, ${total.todo} todo across ${files.length} files ` +
      `(${AT_ONCE} at once, ${first.length} first, ${alone.length} alone for ${aloneSeconds} s) in ${seconds} s; slowest: ${slowest.join(', ')}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();

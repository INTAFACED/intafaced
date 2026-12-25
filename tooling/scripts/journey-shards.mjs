import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consoleNeeded } from './journey-local.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const JOURNEYS_JSON = path.join(ROOT, 'docs/roadmap/journeys.json');
const JOURNEY_FILE_ID = /^(?:.*\/)?(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;
export const JOURNEY_DIR = 'apps/customer/tests/real-app';
export const JOURNEY_FILE = /\.pw\.mjs$/;
const GLOB_CHARS = /[*?[\]{}()!+@\s\\]/;
// How long the walks of one machine may take. A longer file runs alone.
export const SHARD_MINUTES = 1.25;
const PR_TARGET_MINUTES = 3;
export const MAX_SHARDS = 90;
const STEP = /^\s*test\(/gm;
const PHONE_WEBKIT_FILE = /^next-phone-.*venue\.pw\.mjs$/;
const WEBKIT_USE = /^test\.use\(.*browserName:\s*['"]webkit['"]/m;
export const UNTIMED_STEP_MS = 16_000;
const TIMED = new Set(['passed', 'failed', 'timedOut']);

export function journeyIdOf(file) {
  return JOURNEY_FILE_ID.exec(String(file))?.[1] ?? null;
}

/** Every journey on the launch list, the ones marked `after` too: people can still open them, so main still runs their walks. */
export const readListedJourneyIds = (file = JOURNEYS_JSON) => new Set(JSON.parse(fs.readFileSync(file, 'utf8')).map((j) => j.id));

export function journeyFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true })
    .map((f) => String(f).split(path.sep).join('/'))
    .filter((f) => JOURNEY_FILE.test(f) && !f.split('/').includes('node_modules'))
    .sort();
}

/** What main runs after every merge: the walks of the journeys on the launch list, and the ones that belong to no single journey. */
export function launchFiles(files, listed = readListedJourneyIds()) {
  return files.filter((f) => {
    const id = journeyIdOf(f);
    return id === null || listed.has(id);
  });
}

export function targetFiles(asked, files) {
  const known = new Set(files);
  const wanted = String(asked ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((f) => f.replace(/^(\.\/)?apps\/customer\/tests\/real-app\//, ''))
    .map((f) => (JOURNEY_FILE.test(f) ? f : `${f}.pw.mjs`));
  if (wanted.length === 0) throw new Error('the journeys input names no journey file');
  const unknown = wanted.filter((f) => !known.has(f));
  if (unknown.length) throw new Error(`not a journey file under ${JOURNEY_DIR}: ${unknown.join(', ')}`);
  return [...new Set(wanted)].sort();
}

export function fileDurations(report) {
  const out = new Map();
  const visit = (suite) => {
    if (suite.file && Array.isArray(suite.specs)) {
      let ms = out.get(suite.file) ?? 0;
      for (const spec of suite.specs)
        for (const test of spec.tests ?? []) for (const result of test.results ?? []) ms += result.duration ?? 0;
      out.set(suite.file, ms);
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report?.suites ?? []) visit(suite);
  return out;
}

export const FILE_ENTRY_MS = 13_000;

export function fileGaps(report) {
  const starts = new Map();
  const visit = (suite) => {
    if (suite.file && Array.isArray(suite.specs)) {
      const list = starts.get(suite.file) ?? [];
      for (const spec of suite.specs)
        for (const test of spec.tests ?? [])
          for (const result of test.results ?? []) {
            const start = Date.parse(result?.startTime ?? '');
            if (Number.isFinite(start)) list.push([start, start + Math.max(0, result.duration ?? 0)]);
          }
      starts.set(suite.file, list);
    }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report?.suites ?? []) visit(suite);
  const out = new Map();
  for (const [file, list] of starts) {
    list.sort((a, b) => a[0] - b[0]);
    let ms = 0;
    for (let i = 1; i < list.length; i += 1) ms += Math.max(0, list[i][0] - list[i - 1][1]);
    out.set(file, ms);
  }
  return out;
}

export function withFileTime(durations, gaps, entryMs = FILE_ENTRY_MS) {
  const known = [...gaps.values()].sort((a, b) => a - b);
  const middle = known.length ? known[Math.floor(known.length / 2)] : 0;
  return new Map([...durations].map(([file, ms]) => [file, (ms ?? 0) + (gaps.has(file) ? gaps.get(file) : middle) + entryMs]));
}

export function timedSteps(report) {
  const out = new Map();
  const visit = (suite) => {
    if (suite.file && Array.isArray(suite.specs))
      out.set(
        suite.file,
        (out.get(suite.file) ?? 0) +
          suite.specs.flatMap((spec) => spec.tests ?? []).filter((test) => (test.results ?? []).some((r) => TIMED.has(r.status))).length,
      );
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report?.suites ?? []) visit(suite);
  return out;
}

export function titleDurations(report) {
  const out = new Map();
  const visit = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const test of spec.tests ?? [])
        for (const result of test.results ?? [])
          if (TIMED.has(result.status)) out.set(spec.title, (out.get(spec.title) ?? 0) + (result.duration ?? 0));
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report?.suites ?? []) visit(suite);
  return out;
}

const TITLE = /^\s*test\(\s*(`[^`]*`|'[^'\n]*'|"[^"\n]*")/gm;

export function sourceTitles(text) {
  const j = /^const J = '([^'\n]+)';/m.exec(text)?.[1];
  const titles = [];
  for (const m of text.matchAll(TITLE)) {
    const t = m[1].slice(1, -1).replaceAll('${J}', j ?? '${J}');
    if (t.includes('${')) return null;
    titles.push(t);
  }
  return titles.length ? titles : null;
}

export function titleEstimates(files, texts, titleTimes, perStep, fallback) {
  return new Map(
    files.map((f) => {
      const titles = sourceTitles(texts.get(f) ?? '');
      if (!titles || !titles.some((t) => titleTimes.get(t) > 0)) return [f, fallback.get(f)];
      return [f, titles.reduce((ms, t) => ms + (titleTimes.get(t) > 0 ? titleTimes.get(t) : perStep), 0)];
    }),
  );
}

export function longestDurations(runs) {
  const out = new Map();
  for (const run of runs) for (const [file, ms] of run) out.set(file, Math.max(out.get(file) ?? 0, ms));
  return out;
}

function stepCounts(dir, files) {
  return new Map(files.map((f) => [f, (fs.readFileSync(path.join(dir, f), 'utf8').match(STEP) ?? []).length]));
}

export function stepTime(files, past, timed) {
  let ms = 0;
  let count = 0;
  for (const f of files)
    if (past.get(f) > 0 && timed.get(f) > 0) {
      ms += past.get(f);
      count += timed.get(f);
    }
  return count ? ms / count : UNTIMED_STEP_MS;
}

export function estimateDurations(files, past, timed, steps) {
  const perStep = stepTime(files, past, timed);
  return new Map(
    files.map((f) => {
      const known = past.get(f) ?? 0;
      const untimed = Math.max(0, (steps.get(f) ?? 0) - (timed.get(f) ?? 0));
      return [f, known + (untimed || (known ? 0 : 1)) * perStep];
    }),
  );
}

function pack(files, durations, shards) {
  const bins = Array.from({ length: shards }, () => ({ ms: 0, files: [] }));
  for (const file of [...files].sort().sort((a, b) => durations.get(b) - durations.get(a))) {
    const bin = bins.reduce((least, b) => (b.ms < least.ms ? b : least));
    bin.ms += durations.get(file);
    bin.files.push(file);
  }
  return bins.map((bin) => ({ ms: bin.ms, files: bin.files.sort() }));
}

/** Whether a walk brings up a stack of its own, so its machine needs neither the run's build nor the shared stack. */
export const bringsItsStack = (text) => /^\/\/ Stack: own$/m.test(text);

/** Whether a walk runs only on WebKit so its machine never mixes with Chromium walks (project-state#5649). */
export const usesWebKitOnly = (file, text) => PHONE_WEBKIT_FILE.test(String(file)) && WEBKIT_USE.test(String(text));

/** Whether any walk in a shard reaches the founder console; defaults to `true` whenever uncertain (project-state decision PR #5649). */
export function shardNeedsAdmin(files, dir = path.join(ROOT, JOURNEY_DIR), read) {
  try {
    const list = typeof files === 'string' ? files.trim().split(/\s+/).filter(Boolean) : files;
    if (!Array.isArray(list) || list.length === 0) return true;
    return Boolean(consoleNeeded(list, dir, read));
  } catch {
    return true;
  }
}

/**
 * The fewest machines whose walks each end within `targetMs`; a machine never mixes walks that bring a stack of their own
 * with walks on the shared one. When that asks for more than MAX_SHARDS machines, each takes longer.
 */
export function planShards(files, durations, targetMs, kindOf = () => 'shared') {
  const odd = files.find((f) => GLOB_CHARS.test(f));
  if (odd) throw new Error(`journey file name ${JSON.stringify(odd)} would match other files as a glob; rename it`);
  const plan = [];
  for (const [, group] of [...Map.groupBy(files, kindOf)].sort(([a], [b]) => a.localeCompare(b))) {
    const longest = Math.max(...group.map((f) => durations.get(f)));
    const total = group.reduce((ms, f) => ms + durations.get(f), 0);
    let shards = Math.min(group.length, Math.max(1, Math.ceil(total / targetMs)));
    let bins = pack(group, durations, shards);
    while (shards < group.length && Math.max(...bins.map((b) => b.ms)) > Math.max(targetMs, longest))
      bins = pack(group, durations, ++shards);
    plan.push(...bins);
  }
  return plan.length > MAX_SHARDS ? planShards(files, durations, targetMs * 1.2, kindOf) : plan;
}

function readReport(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`journey-shards: skipping ${file}: ${err.message}`);
    return {};
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--admin') {
    const list = argv.slice(1).join(' ');
    process.stdout.write(`${shardNeedsAdmin(list)}\n`);
    process.exit(0);
  }
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  const pull = argv.includes('--pull');
  if (pull && only === null) {
    console.error("::error::a pull request's journeys run is never the full suite (tooling/ci/journey-pick.mjs)");
    process.exit(1);
  }
  const all = journeyFiles(JOURNEY_DIR);
  const files = only === null ? launchFiles(all) : targetFiles(only, all);
  const read = argv.flatMap((a, i) => (argv[i - 1] === '--report' && fs.existsSync(a) ? [readReport(a)] : []));
  if (!read.length) console.error('journey-shards: no report from a finished run, so every step counts the same');
  const past = longestDurations(read.map((r) => fileDurations(r)));
  const timed = longestDurations(read.map((r) => timedSteps(r)));
  const texts = new Map(files.map((f) => [f, fs.readFileSync(path.join(JOURNEY_DIR, f), 'utf8')]));
  const durations = withFileTime(
    titleEstimates(
      files,
      texts,
      longestDurations(read.map((r) => titleDurations(r))),
      stepTime(files, past, timed),
      estimateDurations(files, past, timed, stepCounts(JOURNEY_DIR, files)),
    ),
    longestDurations(read.map((r) => fileGaps(r))),
  );
  const minutes = (ms) => (ms / 60_000).toFixed(1);
  // A pull request that runs every launch walk is spread as main's own run is: at three minutes a machine it would take 90.
  const few = pull && files.length < launchFiles(all).length;
  const target = few ? Math.max(PR_TARGET_MINUTES * 60_000, ...durations.values()) : SHARD_MINUTES * 60_000;
  const kindOf = (f) => {
    const text = texts.get(f) ?? '';
    if (bringsItsStack(text)) return 'own';
    return usesWebKitOnly(f, text) ? 'shared-webkit' : 'shared-chromium';
  };
  const plan = planShards(files, durations, target, kindOf);
  console.error(`journey-shards: ${files.length} files on ${plan.length} machines, aimed at ${minutes(target)} min of walks each`);
  plan.forEach((bin, i) =>
    console.error(`shard ${i + 1}: ${minutes(bin.ms)} min${shardNeedsAdmin(bin.files) ? '' : ' (no-admin)'}: ${bin.files.join(' ')}`),
  );
  for (const bin of plan.filter((b) => b.ms > target))
    console.error(
      `::warning::${bin.files[0]} takes about ${minutes(bin.ms)} min and the run waits on it; move some of its steps into a part file (J-<id>-<part>.pw.mjs) with its own setup`,
    );
  process.stdout.write(JSON.stringify(plan.map((bin) => bin.files.join(' '))));
}

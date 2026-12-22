import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marketLive, stackFresh } from '../../apps/customer/tests/real-app/world-line.mjs';
import { fileCustody, readLaunchJourneyIds } from './launch-custody.mjs';
import { MAX_AGE_HOURS } from './local-test-snapshot.mjs';

export const JOURNEY_DIR = 'apps/customer/tests/real-app';
export const JOURNEY_FILE = /\.pw\.mjs$/;
const GLOB_CHARS = /[*?[\]{}()!+@\s\\]/;
export const SETUP_SPREAD_MINUTES = 2;
export const TAPE_READY_MINUTES = 6.5;
export const TAPE_WAIT = 'tape-wait';
const TAPE_CALL = /\btapeWindow\(\s*([A-Za-z_$][\w$]*|\d+)/g;
export const LIVE_TAPE_MAX_MINUTES = MAX_AGE_HOURS * 60;
export const MIN_TARGET_MINUTES = 10;
export const MAX_TARGET_MINUTES = 25;
const PR_TARGET_MINUTES = 4;
export const MIN_SHARDS = 8;
export const MAX_SHARDS = 90;
export const JOBS_PAGE = 100;
const JOURNEY_LIMIT_MINUTES = Number(process.env.JOURNEY_GLOBAL_TIMEOUT_MS || 3_600_000) / 60_000;
const LIMIT_MARGIN_MINUTES = 20;
export const TARGETED_MAX_SHARDS = 10;
export const PR_MAX_SHARDS = 90;
const STEP = /^\s*test\(/gm;
export const UNTIMED_STEP_MS = 16_000;
const TIMED = new Set(['passed', 'failed', 'timedOut']);

export function journeyFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true })
    .map((f) => String(f).split(path.sep).join('/'))
    .filter((f) => JOURNEY_FILE.test(f) && !f.split('/').includes('node_modules'))
    .sort();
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

export function ownDuration(result) {
  const waited = (result?.annotations ?? [])
    .filter((a) => a?.type === TAPE_WAIT)
    .reduce((ms, a) => ms + (Number(a.description) > 0 ? Number(a.description) : 0), 0);
  return Math.max(0, (result?.duration ?? 0) - waited);
}

export function fileDurations(report) {
  const out = new Map();
  const visit = (suite) => {
    if (suite.file && Array.isArray(suite.specs)) {
      let ms = out.get(suite.file) ?? 0;
      for (const spec of suite.specs)
        for (const test of spec.tests ?? []) for (const result of test.results ?? []) ms += ownDuration(result);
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
          if (TIMED.has(result.status)) out.set(spec.title, (out.get(spec.title) ?? 0) + ownDuration(result));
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

export function freshFiles(dir, files) {
  return new Set(files.filter((f) => stackFresh(fs.readFileSync(path.join(dir, f), 'utf8'))));
}

export function tapeFiles(dir, files) {
  return new Set(
    files.filter((f) => tapeMinutes(fs.readFileSync(path.join(dir, f), 'utf8'), dir).some((m) => !(m > LIVE_TAPE_MAX_MINUTES))),
  );
}

export function tapeMinutes(src, dir = JOURNEY_DIR) {
  const valueOf = (name) => {
    const own = new RegExp(`\\bconst ${name} = (\\d+);`).exec(src);
    if (own) return Number(own[1]);
    const from = new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '(\\./[^']+)'`).exec(src);
    if (!from) return NaN;
    try {
      const there = new RegExp(`\\bexport const ${name} = (\\d+);`).exec(fs.readFileSync(path.join(dir, from[1]), 'utf8'));
      return there ? Number(there[1]) : NaN;
    } catch {
      return NaN;
    }
  };
  return [...src.matchAll(TAPE_CALL)].map(([, arg]) => (/^\d+$/.test(arg) ? Number(arg) : valueOf(arg)));
}

export function liveFiles(dir, files) {
  return new Set(files.filter((f) => marketLive(fs.readFileSync(path.join(dir, f), 'utf8'))));
}

export function shardEnd(files, durations, tape = new Set(), readyMs = TAPE_READY_MINUTES * 60_000, live = tape) {
  let ms = 0;
  let liveMs = 0;
  for (const f of tape.size ? [...files].sort() : files) {
    if (tape.has(f) && liveMs < readyMs) {
      ms += readyMs - liveMs;
      liveMs = readyMs;
    }
    const own = durations.get(f) ?? 0;
    ms += own;
    if (tape.has(f) || live.has(f)) liveMs += own;
  }
  return ms;
}

const runsFirst = (a, b) => [a, b].sort()[0] === a;

export function stepCounts(dir, files) {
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

export function shardTarget(durations) {
  const longest = Math.max(0, ...durations.values());
  const min = 60_000;
  return Math.min(MAX_TARGET_MINUTES * min, Math.max(MIN_TARGET_MINUTES * min, longest - SETUP_SPREAD_MINUTES * min));
}

function pullTarget(durations) {
  const longest = Math.max(0, ...durations.values());
  return Math.min(fullPlan().target, Math.max(PR_TARGET_MINUTES * 60_000, longest));
}

export function planCovers(plan, files, fresh = new Set(), custodyOf = null) {
  const problems = [];
  if (custodyOf)
    plan.forEach((bin, i) => {
      const kinds = new Set(bin.files.map(custodyOf));
      if (kinds.size > 1) problems.push(`shard ${i + 1} mixes custody ${[...kinds].sort().join(' and ')}`);
    });
  plan.forEach((bin, i) => {
    const first = [...bin.files].sort()[0];
    for (const f of bin.files)
      if (fresh.has(f) && f !== first) problems.push(`${f} needs a fresh stack but runs after ${first} in shard ${i + 1}`);
  });
  const seen = new Map();
  plan.forEach((bin, i) => {
    if (!bin.files.length) problems.push(`shard ${i + 1} has no file`);
    for (const f of bin.files) seen.set(f, [...(seen.get(f) ?? []), i + 1]);
  });
  const known = new Set(files);
  for (const f of files) if (!seen.has(f)) problems.push(`${f} is in no shard`);
  for (const [f, shards] of seen) {
    if (!known.has(f)) problems.push(`${f} is not a journey file of this run`);
    if (shards.length > 1) problems.push(`${f} is in shards ${shards.join(', ')}`);
  }
  return problems;
}

export function fullPlan() {
  return { target: MIN_TARGET_MINUTES * 60_000, max: MAX_SHARDS };
}

export function jobsFit(workflowText, max = MAX_SHARDS, page = JOBS_PAGE) {
  const body = String(workflowText).split(/^jobs:$/m)[1] ?? '';
  const others = (body.match(/^ {2}[a-z][a-z0-9_-]*:$/gm) ?? []).length - 1;
  if (others < 1) return [`no jobs read from the workflow`];
  return others + max > page
    ? [
        `${max} shards and ${others} other jobs make ${others + max}, past one page of ${page} jobs: lower MAX_SHARDS in tooling/scripts/journey-shards.mjs to ${page - others} or less`,
      ]
    : [];
}

export function shardCount(totalMs, targetMs, min = MIN_SHARDS, max = MAX_SHARDS) {
  return Math.min(max, Math.max(min, Math.ceil(totalMs / targetMs)));
}

export function targetedShards(
  files,
  durations,
  targetMs,
  limitMs = (JOURNEY_LIMIT_MINUTES - LIMIT_MARGIN_MINUTES) * 60_000,
  pull = false,
  custodyOf = null,
) {
  const totalMs = files.reduce((a, f) => a + (durations.get(f) ?? 0), 0);
  const groups = custodyOf ? [...Map.groupBy(files, custodyOf).values()] : [files];
  const groupMs = (g) => g.reduce((a, f) => a + (durations.get(f) ?? 0), 0);
  const uncapped = groups.reduce((n, g) => n + Math.min(g.length, shardCount(groupMs(g), targetMs, 1)), 0);
  if (pull) return Math.min(uncapped, PR_MAX_SHARDS);
  if (uncapped <= TARGETED_MAX_SHARDS) return uncapped;
  const capped = planByCustody(files, durations, TARGETED_MAX_SHARDS, new Set(), new Set(), custodyOf);
  if (Math.max(...capped.map((bin) => bin.ms)) <= limitMs) return TARGETED_MAX_SHARDS;
  const full = fullPlan();
  return Math.min(files.length, shardCount(totalMs, full.target, MIN_SHARDS, full.max));
}

export function planShards(files, durations, shards, fresh = new Set(), tape = new Set(), live = tape) {
  if (!Number.isInteger(shards) || shards < 1) throw new Error(`shards must be a whole number of 1 or more, got ${shards}`);
  if (files.length < shards) throw new Error(`${files.length} journey files cannot fill ${shards} shards`);
  const odd = files.find((f) => GLOB_CHARS.test(f));
  if (odd) throw new Error(`journey file name ${JSON.stringify(odd)} would match other files as a glob; rename it`);
  const known = files
    .map((f) => durations.get(f))
    .filter((ms) => ms > 0)
    .sort((a, b) => a - b);
  const middle = known.length ? known[Math.floor(known.length / 2)] : 1;
  const weighted = [...files]
    .sort()
    .map((file) => ({ file, ms: durations.get(file) > 0 ? durations.get(file) : middle }))
    .sort((a, b) => b.ms - a.ms);
  const own = new Map(weighted.map(({ file, ms }) => [file, ms]));
  const bins = Array.from({ length: shards }, () => ({ ms: 0, files: [], fresh: null }));
  const place = (file, eligible) => {
    let target = null;
    let end = 0;
    for (const bin of bins) {
      if (!eligible(bin)) continue;
      const ends = shardEnd([...bin.files, file], own, tape, undefined, live);
      if (target === null || ends < end) [target, end] = [bin, ends];
    }
    if (target === null) return null;
    target.ms = end;
    target.files.push(file);
    return target;
  };
  const needing = weighted.filter(({ file }) => fresh.has(file));
  if (needing.length > shards) throw new Error(`${needing.length} journey files need a fresh stack and there are ${shards} shards`);
  for (const { file } of needing) place(file, (bin) => bin.fresh === null).fresh = file;
  const ordered = [...weighted.filter(({ file }) => tape.has(file)), ...weighted.filter(({ file }) => !tape.has(file))];
  for (const { file } of ordered) {
    if (fresh.has(file)) continue;
    if (place(file, (bin) => bin.fresh === null || runsFirst(bin.fresh, file)) === null)
      throw new Error(`${file} runs before every file that needs a fresh stack, and every shard has one`);
  }
  return bins.map((bin) => ({ ms: bin.ms, files: bin.files.sort() }));
}

export function custodyShares(groups, durations, shards, fresh = new Set()) {
  const ms = (files) => files.reduce((a, f) => a + Math.max(1, durations.get(f) ?? 0), 0);
  const total = groups.reduce((a, g) => a + ms(g.files), 0);
  const floor = (g) => Math.max(1, g.files.filter((f) => fresh.has(f)).length);
  const shares = groups.map((g) => Math.min(g.files.length, Math.max(floor(g), Math.round((shards * ms(g.files)) / total))));
  for (let sum = shares.reduce((a, b) => a + b, 0); sum !== shards; sum = shares.reduce((a, b) => a + b, 0)) {
    const room = groups
      .map((g, i) => ({ i, per: ms(g.files) / shares[i] }))
      .filter(({ i }) => (sum < shards ? shares[i] < groups[i].files.length : shares[i] > floor(groups[i])))
      .sort((a, b) => (sum < shards ? b.per - a.per : a.per - b.per) || a.i - b.i);
    if (!room.length) break;
    shares[room[0].i] += sum < shards ? 1 : -1;
  }
  return shares;
}

export function planByCustody(files, durations, shards, fresh = new Set(), tape = new Set(), custodyOf = null, live = tape) {
  if (!custodyOf) return planShards(files, durations, shards, fresh, tape, live);
  const by = Map.groupBy(files, custodyOf);
  if (by.size < 2) return planShards(files, durations, shards, fresh, tape, live);
  if (shards < by.size) throw new Error(`${shards} shard(s) cannot keep ${by.size} custody switches apart`);
  const groups = [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([custody, list]) => ({ custody, files: list }));
  const shares = custodyShares(groups, durations, shards, fresh);
  return groups.flatMap((g, i) => planShards(g.files, durations, shares[i], fresh, tape, live));
}

export const LONG_FILE_SLACK_MINUTES = 2;

export function longFiles(plan, durations, slackMs = LONG_FILE_SLACK_MINUTES * 60_000) {
  const times = plan.map((bin) => bin.ms).sort((a, b) => a - b);
  const medianMs = times.length ? times[Math.floor(times.length / 2)] : 0;
  return plan
    .flatMap((bin) => bin.files)
    .map((file) => ({ file, ms: durations.get(file) ?? 0, medianMs }))
    .filter(({ ms }) => ms > medianMs + slackMs)
    .sort((a, b) => b.ms - a.ms || a.file.localeCompare(b.file));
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
  const asked = argv[argv.indexOf('--shards') + 1];
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  const pull = argv.includes('--pull');
  if (pull && only === null) {
    console.error("::error::a pull request's journeys run is never the full suite (tooling/ci/journey-touch.mjs pullPick)");
    process.exit(1);
  }
  const reports = argv.flatMap((a, i) => (argv[i - 1] === '--report' && fs.existsSync(a) ? [a] : []));
  if (!reports.length) console.error('journey-shards: no report from a finished run, so every step counts the same');
  const night = new Set(argv.includes('--without') ? argv[argv.indexOf('--without') + 1].split(' ').filter(Boolean) : []);
  const files = only === null ? journeyFiles(JOURNEY_DIR).filter((f) => !night.has(f)) : targetFiles(only, journeyFiles(JOURNEY_DIR));
  if (night.size) console.error(`journey-shards: ${night.size} journey file(s) wait for the night run (tooling/ci/night-tests.mjs)`);
  if (only !== null) console.error(`journey-shards: a targeted run of ${files.length} journey file(s): ${files.join(' ')}`);
  const read = reports.map(readReport);
  const past = longestDurations(read.map((r) => fileDurations(r)));
  const timed = longestDurations(read.map((r) => timedSteps(r)));
  const durations = withFileTime(
    titleEstimates(
      files,
      new Map(files.map((f) => [f, fs.readFileSync(path.join(JOURNEY_DIR, f), 'utf8')])),
      longestDurations(read.map((r) => titleDurations(r))),
      stepTime(files, past, timed),
      estimateDurations(files, past, timed, stepCounts(JOURNEY_DIR, files)),
    ),
    longestDurations(read.map((r) => fileGaps(r))),
  );
  const totalMs = [...durations.values()].reduce((a, b) => a + b, 0);
  const launchIds = readLaunchJourneyIds();
  const custodyOf = (f) => fileCustody(f, launchIds);
  const { target, max } =
    only === null
      ? fullPlan()
      : pull
        ? { target: pullTarget(durations), max: PR_MAX_SHARDS }
        : { target: shardTarget(durations), max: MAX_SHARDS };
  const shards =
    asked !== 'auto'
      ? Math.min(Number(asked), pull ? PR_MAX_SHARDS : Infinity)
      : only === null
        ? Math.min(files.length, shardCount(totalMs, target, MIN_SHARDS, max))
        : targetedShards(files, durations, target, undefined, pull, custodyOf);
  const fresh = freshFiles(JOURNEY_DIR, files);
  const tape = tapeFiles(JOURNEY_DIR, files);
  const live = liveFiles(JOURNEY_DIR, files);
  let plan = null;
  for (let n = shards; plan === null; n += 1) {
    try {
      plan = planByCustody(files, durations, n, fresh, tape, custodyOf, live);
    } catch (err) {
      if (n >= files.length || n >= max || !/fresh stack|custody switches/.test(err.message)) throw err;
    }
  }
  const problems = planCovers(plan, files, fresh, custodyOf);
  if (problems.length) {
    for (const p of problems) console.error(`::error::the shard plan does not run every journey file once: ${p}`);
    process.exit(1);
  }
  console.error(
    `journey-shards: ${files.length} files, about ${Math.round(totalMs / 60_000)} min in all, ${shards} shards aimed at about ${Math.round(target / 60_000)} min each${only === null ? ` (a full run, on main or off it: at most ${MAX_SHARDS})` : ''}${only !== null && pull ? ` (a pull request's run: as many as the target asks, at most ${PR_MAX_SHARDS})` : ''}${only !== null && !pull ? ` (a targeted run: at most ${TARGETED_MAX_SHARDS} while each shard stays clear of the limit, else planned as a full run)` : ''}`,
  );
  plan.forEach((bin, i) =>
    console.error(
      `shard ${i + 1}: ${bin.files.length} files, about ${Math.round(bin.ms / 60_000)} min by the last runs, custody ${custodyOf(bin.files[0])}`,
    ),
  );
  for (const { file, ms, medianMs } of longFiles(plan, durations))
    console.error(
      `::warning::${file} takes about ${Math.round(ms / 60_000)} min of journeys alone and the median shard about ${Math.round(medianMs / 60_000)}, so the run waits on it; move some of its steps into a part file (J-<id>-<part>.pw.mjs) with its own setup`,
    );
  const longest = Math.max(...plan.map((bin) => bin.ms)) / 60_000;
  if (longest > JOURNEY_LIMIT_MINUTES - LIMIT_MARGIN_MINUTES)
    console.error(
      `::warning::the longest shard needs about ${Math.round(longest)} of its ${JOURNEY_LIMIT_MINUTES} minutes of journeys; raise MAX_SHARDS in tooling/scripts/journey-shards.mjs`,
    );
  process.stdout.write(JSON.stringify(plan.map((bin) => bin.files.join(' '))));
}

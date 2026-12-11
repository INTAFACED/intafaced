// Splits the real-app journey files across the Real-app journeys shards by how long each file took in the last
// finished runs on main, so the shards end at about the same time.
// (Failure it prevents: Playwright's own --shard splits by test count, in file-name order. In run 338 the bank journeys
// sat together and shard 2 ran 36 minutes while shard 4 ran 3, so every run waited about 20 minutes on one shard.)
//
// Usage: node tooling/scripts/journey-shards.mjs --shards <n | auto> [--report <report.json>]... [--only "<files>"] [--main] [--pull]
// (`--main` is accepted and changes nothing: every full run plans as main's.)
// Prints a JSON array with one string per shard: that shard's journey files (relative to the journey folder),
// separated by spaces. Each file counts the longest time of each of its tests' titles across the reports, wherever that
// test ran (titleEstimates; a file whose titles can't be read counts its own longest time), so a shard that was cut short
// or a file that failed early in one run does not make it look fast and a step moved into a part file takes its time
// with it, plus the suite's time per step for each step no report timed, so a new journey or steps added to an old one count before any run has timed them. With no report every step
// counts UNTIMED_STEP_MS, the time a step took on main, so a run that could not read the last reports still plans its
// shards from a real size. A report that cannot be read is skipped.
//
// `--shards auto` picks as many shards as keep each one's journeys near the target, between MIN_SHARDS
// and MAX_SHARDS. (Failure it prevents: run 631 spent about 30 minutes per shard of a 60-minute job, and the real-app
// tests for about 2,364 more steps were on their way; a fixed 8 would have pushed shards past the limit, and a shard that
// hits it loses its whole report.) The target follows the longest journey file: a file runs in one shard, one step at a
// time, so the run never ends before setup plus that file. Shards shorter than the file less SETUP_SPREAD_MINUTES only add
// setups and end no sooner, and longer ones become the run's long pole. (Measured 6 Nov 2026 on main's runs
// 42159345632, 42162651623, 42163741447, 42164583521 and 42166558019: 20 to 21 shards near 25 minutes each, 43 to 48
// minutes a run; J-wallet-05 alone took 25.9 minutes; a shard's setup took 7.6 minutes at the median and 18.4 at most,
// the browser's system packages up to 11.7 of it. Replaying those runs, 32 shards of about 16 minutes bring the median
// run to about 36 minutes, and 40 or 56 shards to the same 36.)
//
// Before it prints, the plan is checked to hold every journey file exactly once (planCovers), so a planning bug can
// never drop or repeat a journey; a plan that fails the check prints nothing and the workflow falls back to Playwright's
// own split of every file.
//
// Launch-desk files and frozen journeys' files never share a shard (planByCustody): each shard's stack runs one custody
// switch, launch's for the launch desk (launch-custody.mjs, #11077).
//
// `--only` plans a targeted run: only the journey files it names (targetFiles), which must all exist. The workflow
// passes it only for a manual run on a branch other than main (owner decision 2026-10-30).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marketLive, stackFresh } from '../../apps/customer/tests/real-app/world-line.mjs';
import { fileCustody, readLaunchJourneyIds } from './launch-custody.mjs';
import { MAX_AGE_HOURS } from './local-test-snapshot.mjs';

export const JOURNEY_DIR = 'apps/customer/tests/real-app';
export const JOURNEY_FILE = /\.pw\.mjs$/;
// The shard hands the names to Playwright's testMatch as globs, so a name must match only itself.
const GLOB_CHARS = /[*?[\]{}()!+@\s\\]/;
// A shard's journeys aim at the longest file's time less this, the spread of a shard's setup, so a shard with a slow
// setup still ends before the longest file's shard. Measured again 23 Nov 2026 (project-state#3917), now that the stack
// is built and seeded once for every shard: 136 shard jobs of the 15 newest successful pull request runs spent 1.7 to 3.1
// minutes before their journeys (median 2.1), a spread of 1.4. (Failure it prevents: at the old 10, from 7.6 and 18.4
// minutes of setup in 6 Nov's runs, a pull request's run holding J-campaigns-18, 14.7 minutes, still aimed its other
// shards at 10, so run 45031535392's shard 1 took 17.9 minutes against a median shard of 9.8, 1.82 times, and the
// run ended no sooner for its extra shards.)
export const SETUP_SPREAD_MINUTES = 2;
// How long the TEST market must run live before the TEST tape holds the 8 closed one-minute bars a backtest journey waits
// for (the journeys' tapeWindow). The tape gains a bar only in a minute the market maker trades, and it trades only
// while the market is live: from its start just before a shard's journeys to the first file, and then only during a
// file with a `// Market: live` line (liveFiles); every other file stills it (world-restore.mjs marketFor). A file that
// reads the tape (tapeFiles) waits until the shard has run live this long, so the plan counts the wait where it falls
// (shardEnd), and a step's own time leaves its recorded wait out (TAPE_WAIT). Off main a run starts from a seeded stack
// snapshot hours old (real-app-journeys.yml), whose chart history has no bar in the tape's last hour, so the whole wait
// falls in the shard. (Failure it prevents, project-state#4415: pull request run 47681189150, 6 Dec 2026, put the algo
// files after 6 to 9 minutes of still files, planned on a tape ready 8.5 minutes into the shard whatever ran; each still
// waited 4.0 to 6.5 minutes, and shards 14 to 17 ran 14.4 to 17.2 minutes of journeys against 11.4 to 12.3 planned, 1.59
// times the median shard. Across its 10 waits, the live minutes before a wait plus the wait were 5.7 to 7.7, median 6.2;
// the still minutes before it added nothing. Before that, pull request runs 45138504039 and 45138453266, 23 Nov 2026,
// put J-algo-dev-14 second in shard 17 and it waited 6.0 and 6.5 minutes.)
export const TAPE_READY_MINUTES = 6.5;
// The annotation the journeys' tapeWindow gives a step with the milliseconds it waited on the tape.
export const TAPE_WAIT = 'tape-wait';
// A journey file waits on the TEST tape when it calls tapeWindow (the one way a journey waits on it) over a window no
// longer than the oldest seeded stack a run may start from (local-test-snapshot.mjs MAX_AGE_HOURS): the chart history
// that stack was seeded with ends when it was written, so only the live market fills a shorter window. A longer window
// holds that history and waits on nothing (J-algo-dev-16's 600 minutes waited 0.0 in pull request run 47681189150).
const TAPE_CALL = /\btapeWindow\(\s*([A-Za-z_$][\w$]*|\d+)/g;
export const LIVE_TAPE_MAX_MINUTES = MAX_AGE_HOURS * 60;
// Never below this, so a shard's setup (about 8 minutes) stays under half of its job.
export const MIN_TARGET_MINUTES = 10;
// Never above this, so setup plus the journeys stays well inside the job's limit.
export const MAX_TARGET_MINUTES = 25;
// At least the 8 shards the suite ran on before.
export const MIN_SHARDS = 8;
// A full run (on main: a push, the daily run, a manual full run; off it: a branch's run by hand; a pull request's run is never full, PR_MAX_SHARDS) aims every shard at MIN_TARGET_MINUTES of
// journeys, up to MAX_SHARDS, so a break is named sooner: the journeys revert starts as the failing shard ends
// (real-app-journeys.yml early-break), not when the run ends, and that shard ends with its own journeys, not with the
// longest file. The run's own end still waits on the longest file (J-wallet-05, 25.8 minutes in run 5027). Measured
// 14 Nov 2026: the old ceiling of 32 (9 Nov: about 180 jobs ran at once while others queued) is gone (the org is on the
// paid Enterprise plan since 11 Nov): from 10:00 to 13:00 UTC,
// counted from every job's own times in both of the org's repositories, at most 235 jobs ran at once (median 88), at
// most 4 waited at any minute, and the median wait was 2 seconds (505 shard jobs: 6 s at most). Replaying the reports of
// main's runs 5011, 5020 and 5027 (a shard's setup 8.0 minutes at the median, its journeys 0.94 of their planned time):
// with 32 shards a step's shard ended at 28.7 minutes at the median, with 64 at 17.8, for 1,179 runner-minutes a run
// instead of 923. 32 more runners for about 18 minutes is well under the 235 that ran with nothing waiting.
// Every full run plans this way, a manual one on a branch too (fullPlan), so a journey meets the
// same neighbours in its shard as on main. (Failure it prevents: 15 Nov 2026, #8509's full runs planned 32 shards and
// went red on J-charts-desk-04 #4, run 43731598319, "no open spot market is without trades on this stack", in a shard of
// 10 files, and on J-cex-spot-02 #7, run 43745698376, in a shard of 10, while main's runs 43730198295, 43732941860 and
// 43745093079 planned 64 and passed them in shards of 3 to 6: steps that read the shared stack failed only beside a pull
// request's extra neighbours, and the pull request waited 420 minutes.) A targeted run too big for its cap plans the
// same way (targetedShards).
// Raised from 64 to 90 on 19 Nov 2026 (INTAFACED/project-state#3240): main's run 44464621638 planned 64 shards of about
// 14 minutes (891 in all against the 10-minute target, so the ceiling bound), their journeys took 6.7 to 18.1 minutes
// (median 12.5) and the run ended at 29.4. Replaying that run's own times through this planner: 64 shards give a median
// shard of 11.9 minutes of journeys, 90 give 8.5 (p90 9.3); past that the longest file (J-campaigns-18, 14.7) sets the
// end. Never past JOBS_PAGE less the workflow's other jobs (jobsFit): the readers of a run's jobs ask one page of 100
// (journeys-revert.mjs early, main-trust.mjs, post-merge-trust.mjs, journey-seal.mjs), so a shard on page two would be
// a shard they never see.
export const MAX_SHARDS = 90;
// One page of the jobs API, as the run's readers ask it (`jobs?per_page=100`).
export const JOBS_PAGE = 100;
// The workflow stops a shard's journeys after this (Playwright's globalTimeout), so the shard still reports.
const JOURNEY_LIMIT_MINUTES = Number(process.env.JOURNEY_GLOBAL_TIMEOUT_MS || 3_600_000) / 60_000;
// The planner warns when a shard's journeys come within this of the limit; a capped plan must stay clear of it.
const LIMIT_MARGIN_MINUTES = 20;
// A run by hand of named journey files (`--only` without `--pull`) takes at most this many shards
// (project-state research/fable-blueprint-2026-11-10 file 10, item 6: "the run is capped at 10 shards"). The cap only
// packs the same files into fewer shards; it never drops one. It gives way, and the shards stay as many as the target
// asks, whenever the capped plan's longest shard would come within LIMIT_MARGIN_MINUTES of the limit (targetedShards),
// so a cap never costs a journey its report. A pull request's run is not capped by it (PR_MAX_SHARDS says why).
export const TARGETED_MAX_SHARDS = 10;
// A pull request's run (`--pull`) takes as many shards as its target asks, never more than this, and is never the full
// suite: a pick too big for it runs journey-touch.mjs's bounded set instead (pullPick, PR_MAX_FILES), and main's full run
// after the merge judges the rest. (Failure it prevents: in the 48 hours to 20 Nov 2026, 174 of 233 merged pull
// requests ran the full suite, 51 to 90 shards each.) The cap holds PR_MAX_FILES's 100 files, about 240 to 270 minutes, at
// the 10-minute target. Raised from 12 on 20 Nov 2026, and the pull request's run freed from TARGETED_MAX_SHARDS
// (project-state#3035): #9170's bounded set of 65 files, about 194 minutes, packed into 10 shards of about 19 minutes
// planned and 20 to 25 run (run 44668020108), and the pull request took 41 minutes from push to merge; replaying that
// run's own times, 20 shards end with its longest file, J-campaigns-18 at 14.7 minutes, about 9 minutes sooner. What
// the cap saved is gone: a shard's setup took 2.2 minutes there, not 8 (the stack is seeded once in the build job,
// #9151), and from 03:20 to 06:00 UTC that day 526 shard jobs waited 2 seconds at the median for a runner (8 at most),
// at most 137 running at once. Raised from 30 to 60 on 25 Nov 2026 (the owner: "the dream fast line"): a beta pull
// request's ~310 files, about 800 minutes (#10872's run 45561547305, 327 files), asked about 13-minute shards but stopped
// at 30 of about 27 minutes each; 60 lets the target stand. The same journeys run; only the packing changes.
export const PR_MAX_SHARDS = 60;
// A step is a `test(` call at the start of a line, the way journey files declare one. A step a loop declares counts
// once until a run has timed its file; from then on the report's count wins.
const STEP = /^\s*test\(/gm;
// A step's time when no report timed any step: main's run 43122218992 (2dea3d951, 11 Nov 2026) took 37,903,623 ms
// over 2,333 timed steps, 16.2 seconds a step. (Failure it prevents, #8032: run 43130806194's download of the last
// reports met `HTTP 403: API rate limit exceeded for installation`, every step counted 1 ms, the plan read "about 0
// min" and took the 8-shard floor, and all 8 shards hit their time limit with four times a shard's journeys.)
export const UNTIMED_STEP_MS = 16_000;
const TIMED = new Set(['passed', 'failed', 'timedOut']);

/** Journey files under `dir`, as paths relative to it with forward slashes, the way Playwright's report names them. */
export function journeyFiles(dir) {
  return fs
    .readdirSync(dir, { recursive: true })
    .map((f) => String(f).split(path.sep).join('/'))
    .filter((f) => JOURNEY_FILE.test(f) && !f.split('/').includes('node_modules'))
    .sort();
}

/**
 * The journey files a targeted run asked for (the Real-app journeys workflow's manual `journeys` input), checked against
 * the journey files that exist. Entries are separated by spaces, commas or new lines and may carry the folder
 * (`apps/customer/tests/real-app/`) and leave out `.pw.mjs`. Anything that is not an existing journey file is refused
 * by name, so a typo never runs the full suite or nothing.
 */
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

/** A result's own time: its duration less any time it waited on the TEST tape (TAPE_WAIT), which the plan counts itself. */
export function ownDuration(result) {
  const waited = (result?.annotations ?? [])
    .filter((a) => a?.type === TAPE_WAIT)
    .reduce((ms, a) => ms + (Number(a.description) > 0 ? Number(a.description) : 0), 0);
  return Math.max(0, (result?.duration ?? 0) - waited);
}

/** Milliseconds per journey file in a Playwright JSON report: every result of every test in the file, retries included. */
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

// What a shard spends entering each journey file, outside any step's own time: Playwright loading the file, then the
// world put back after the file before it and the file's own TEST venue (world-restore.mjs enterFile), before its first
// step. Measured on pull request run 47566329964 (5 Dec 2026): 57 file changes in 9 shards took 12.1 minutes between one
// file's last step and the next file's first, 12.7 s each.
export const FILE_ENTRY_MS = 13_000;

/**
 * Milliseconds per journey file in a Playwright JSON report that its worker spent between the file's own steps: from one
 * result's end to the next result's start, in start order (a fixture's or hook's own time, a world restore's wait for a
 * settled book, a worker started again after a failed step). A step's duration leaves them out, so a plan from durations
 * alone ran short. (Failure it prevents, project-state#4415: pull request run 47566329964 planned its 9 shards at 11 to
 * 15 minutes of journeys from the steps' durations, and they ran 13.2 to 20.0, 1.31 times the plan on average, since
 * each of a shard's 6 to 11 files spent about 35 s outside its steps; the shards with the most files ran longest, so the
 * slowest ran 1.43 times the median of run 47565115984 and the median pull request run took 26 minutes.) A result with
 * no start time adds nothing.
 */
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

/**
 * Each file's time in a shard: its steps' time, the time between its steps (`gaps`, fileGaps; a file no report timed
 * takes the median of the files one did) and `entryMs` to enter it. Pure, for the tests.
 */
export function withFileTime(durations, gaps, entryMs = FILE_ENTRY_MS) {
  const known = [...gaps.values()].sort((a, b) => a - b);
  const middle = known.length ? known[Math.floor(known.length / 2)] : 0;
  return new Map([...durations].map(([file, ms]) => [file, (ms ?? 0) + (gaps.has(file) ? gaps.get(file) : middle) + entryMs]));
}

/**
 * Steps per journey file that a Playwright JSON report timed: ran to an end (passed, failed or timed out). A skipped step,
 * or one a shard's own limit interrupted, says nothing about how long a step takes, so it stays untimed.
 */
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

/** Milliseconds per test title in a Playwright JSON report, whatever file the test was in: every result, retries included. */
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

/**
 * The titles a journey file's `test(` calls declare, the way a report names them: `${J}` read from the file's own
 * `const J = '...'`. Null when any title holds anything else to fill in (a loop's `${n}`), so the caller falls back to
 * the file's own past time.
 */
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

/**
 * Every file's expected time from its own tests' titles: each title's longest time across the reports, wherever that
 * test ran, plus `perStep` for a title no report timed. (Failure it prevents: a step moved into a new part file, as on
 * 15 Nov 2026 when five long files were split, kept its time under the old file's name for three main runs, so the old
 * file looked as long as before and the part file, timed by nobody, was packed beside a full shard's journeys and ended
 * last.) A file whose titles can't all be read keeps the estimate in `fallback`.
 */
export function titleEstimates(files, texts, titleTimes, perStep, fallback) {
  return new Map(
    files.map((f) => {
      const titles = sourceTitles(texts.get(f) ?? '');
      if (!titles || !titles.some((t) => titleTimes.get(t) > 0)) return [f, fallback.get(f)];
      return [f, titles.reduce((ms, t) => ms + (titleTimes.get(t) > 0 ? titleTimes.get(t) : perStep), 0)];
    }),
  );
}

/** Each file's longest time (or most timed steps) across several runs. */
export function longestDurations(runs) {
  const out = new Map();
  for (const run of runs) for (const [file, ms] of run) out.set(file, Math.max(out.get(file) ?? 0, ms));
  return out;
}

/** Steps per journey file under `dir`. */
/** The journey files under `dir` that need a fresh stack (world-line.mjs `stackFresh`, a `// Stack: fresh` line). */
export function freshFiles(dir, files) {
  return new Set(files.filter((f) => stackFresh(fs.readFileSync(path.join(dir, f), 'utf8'))));
}

/** The journey files under `dir` that read the TEST tape (READS_TAPE), so their shard waits for it (TAPE_READY_MINUTES). */
export function tapeFiles(dir, files) {
  return new Set(
    files.filter((f) => tapeMinutes(fs.readFileSync(path.join(dir, f), 'utf8'), dir).some((m) => !(m > LIVE_TAPE_MAX_MINUTES))),
  );
}

/**
 * The window, in minutes, of each tapeWindow call in a journey file's source: a number, or a name the file or a file it
 * imports from `dir` sets to one (`const WINDOW_MINUTES = 60;`). A window it cannot read is NaN, so it counts as waiting.
 * Pure but for reading the imported files, for the tests.
 */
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

/** The journey files under `dir` the TEST market runs live for (world-line.mjs `marketLive`, a `// Market: live` line). */
export function liveFiles(dir, files) {
  return new Set(files.filter((f) => marketLive(fs.readFileSync(path.join(dir, f), 'utf8'))));
}

/**
 * When a shard holding `files` ends its journeys: its files in name order, the order Playwright runs them, each after the
 * one before. The tape fills only while the market is live (TAPE_READY_MINUTES): during a file in `live` or `tape`, and
 * during a wait for it. A file that reads the tape first waits until the shard has run live for `readyMs`. Pure, for the
 * tests.
 */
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

/** Whether `a` runs before `b` in one shard: Playwright runs a shard's files in name order, the order `sort()` gives. */
const runsFirst = (a, b) => [a, b].sort()[0] === a;

export function stepCounts(dir, files) {
  return new Map(files.map((f) => [f, (fs.readFileSync(path.join(dir, f), 'utf8').match(STEP) ?? []).length]));
}

/**
 * Every file's expected time: its longest past time plus the suite's time per step (all past time over all timed steps)
 * for each of its steps no report timed. A file no report knows and with no step counts as one step, so it still lands.
 */
/** The suite's time per step: all past time over all timed steps of `files`, or UNTIMED_STEP_MS when no report timed one. */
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

/** Each shard's journeys aim at the longest file less the setup spread, within MIN_ and MAX_TARGET_MINUTES. */
export function shardTarget(durations) {
  const longest = Math.max(0, ...durations.values());
  const min = 60_000;
  return Math.min(MAX_TARGET_MINUTES * min, Math.max(MIN_TARGET_MINUTES * min, longest - SETUP_SPREAD_MINUTES * min));
}

/**
 * Problems with a plan against the journey files it must run: a file in no shard, a file in two shards or twice in one,
 * a name that is not one of the files, or an empty shard. An empty list means every file runs exactly once.
 */
export function planCovers(plan, files, fresh = new Set(), custodyOf = null) {
  const problems = [];
  // One shard runs one stack on one custody switch (launch-custody.mjs), so a shard never mixes the two.
  if (custodyOf)
    plan.forEach((bin, i) => {
      const kinds = new Set(bin.files.map(custodyOf));
      if (kinds.size > 1) problems.push(`shard ${i + 1} mixes custody ${[...kinds].sort().join(' and ')}`);
    });
  // A file that needs a fresh stack runs first in its shard, so no other file has used that stack before it.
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

/**
 * The full suite's target and ceiling, the same on main and off it (MAX_SHARDS says why). A targeted run plans from
 * shardTarget instead, until it is too big for its cap (targetedShards). Pure, for the tests.
 */
export function fullPlan() {
  return { target: MIN_TARGET_MINUTES * 60_000, max: MAX_SHARDS };
}

/**
 * The jobs a Real-app journeys run holds besides its shards: the job keys of the workflow file, less the one matrix job.
 * Problems with `max` shards beside them on one page of the jobs API, or none. Pure, for the tests.
 */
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

/** How many shards keep each one's journeys near `targetMs`, between `min` and `max`. */
export function shardCount(totalMs, targetMs, min = MIN_SHARDS, max = MAX_SHARDS) {
  return Math.min(max, Math.max(min, Math.ceil(totalMs / targetMs)));
}

/**
 * How many shards a targeted run takes: as many as the target asks (from one, never more than its files). A pull
 * request's run (`pull`) stops at PR_MAX_SHARDS. A run by hand is capped at TARGETED_MAX_SHARDS, unless the capped plan's longest shard (planShards) would need more than `limitMs` of journeys;
 * then it is planned as a full run is (fullPlan), so it ends no later than the full suite would and its journeys meet
 * main's neighbours. Fails open: a count is never lowered past what keeps every shard clear of the limit. Pure, for the
 * tests. (Failure it prevents: 18 Nov 2026, #8836's run 44250481099: the touched-journeys map narrowed four svc-bank
 * paths to 355 journey files, about 877 minutes; the targeted plan stopped at the old ceiling of 32 shards of about 27
 * minutes and took 45 minutes, while a full run's 64 shards took 28 to 34. Twelve pull requests merged in 24 hours
 * waited on such runs, and lead time read 48 minutes against 45.)
 */
export function targetedShards(
  files,
  durations,
  targetMs,
  limitMs = (JOURNEY_LIMIT_MINUTES - LIMIT_MARGIN_MINUTES) * 60_000,
  pull = false,
  custodyOf = null,
) {
  const totalMs = files.reduce((a, f) => a + (durations.get(f) ?? 0), 0);
  // Each custody switch's files are planned apart (planByCustody), so each group takes the shards its own time asks.
  // (Failure it prevents, project-state#4415: pull request run 47678498788, 6 Dec 2026, planned 16 files of about 29
  // minutes as 3 shards of 10; split by custody, the launch desk's 13 minutes got one shard and today's 16 got two, and
  // that one shard ran 16.9 minutes against 7.9 for the median, 2.15 times.)
  const groups = custodyOf ? [...Map.groupBy(files, custodyOf).values()] : [files];
  const groupMs = (g) => g.reduce((a, f) => a + (durations.get(f) ?? 0), 0);
  const uncapped = groups.reduce((n, g) => n + Math.min(g.length, shardCount(groupMs(g), targetMs, 1)), 0);
  // A pull request's run stops at its own cap (PR_MAX_SHARDS), never planned as a full run.
  if (pull) return Math.min(uncapped, PR_MAX_SHARDS);
  if (uncapped <= TARGETED_MAX_SHARDS) return uncapped;
  // The plan CI runs keeps custody switches apart (planByCustody), so the cap is checked on that plan.
  const capped = planByCustody(files, durations, TARGETED_MAX_SHARDS, new Set(), new Set(), custodyOf);
  if (Math.max(...capped.map((bin) => bin.ms)) <= limitMs) return TARGETED_MAX_SHARDS;
  const full = fullPlan();
  return Math.min(files.length, shardCount(totalMs, full.target, MIN_SHARDS, full.max));
}

/**
 * Longest file first onto the shard with the least time so far. Ties go to the lower shard and files of equal time
 * keep name order, so the same inputs always give the same split. Every shard gets a file when there are enough files.
 * A file in `fresh` (it needs a fresh stack) gets a shard of its own to start, and only files that run after it in name
 * order join it, so it runs first there; a plan that can't keep that throws, naming why. A file in `tape` (it reads the
 * TEST tape) is placed before the other files, and every file goes where its shard ends soonest counting the wait for
 * the tape (shardEnd), so a file in `live` before it fills the wait, a still one runs after it, and the shards still end
 * together.
 */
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
  /** The eligible shard that ends soonest with `file` in it (the lower one on a tie), with `file` added. */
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
  // The files that read the tape next, before the shards fill: their wait is known before any other file is placed, so
  // the longest-first fill balances every shard around it. Placed last, a file that reads the tape found every shard
  // full and waited ahead of a whole shard's journeys (run 45138504039's replay: 16.4 minutes against a median of 10.8).
  const ordered = [...weighted.filter(({ file }) => tape.has(file)), ...weighted.filter(({ file }) => !tape.has(file))];
  for (const { file } of ordered) {
    if (fresh.has(file)) continue;
    if (place(file, (bin) => bin.fresh === null || runsFirst(bin.fresh, file)) === null)
      throw new Error(`${file} runs before every file that needs a fresh stack, and every shard has one`);
  }
  return bins.map((bin) => ({ ms: bin.ms, files: bin.files.sort() }));
}

/**
 * How many of `shards` each custody group takes: in proportion to its time, at least one and never more than its files,
 * and at least as many as its files that need a fresh stack. Pure, for the tests.
 */
export function custodyShares(groups, durations, shards, fresh = new Set()) {
  const ms = (files) => files.reduce((a, f) => a + Math.max(1, durations.get(f) ?? 0), 0);
  const total = groups.reduce((a, g) => a + ms(g.files), 0);
  const floor = (g) => Math.max(1, g.files.filter((f) => fresh.has(f)).length);
  const shares = groups.map((g) => Math.min(g.files.length, Math.max(floor(g), Math.round((shards * ms(g.files)) / total))));
  // Settle the rounding on the group with the most time per shard (or the least, when taking one away).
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

/**
 * planShards for each custody switch apart (launch-custody.mjs fileCustody), so no shard mixes a launch-desk file, whose
 * stack runs custody as launch does, with a frozen journey's file on today's switch. Launch-desk shards come first.
 * `custodyOf` absent plans as before. Throws as planShards does.
 */
export function planByCustody(files, durations, shards, fresh = new Set(), tape = new Set(), custodyOf = null, live = tape) {
  if (!custodyOf) return planShards(files, durations, shards, fresh, tape, live);
  const by = Map.groupBy(files, custodyOf);
  if (by.size < 2) return planShards(files, durations, shards, fresh, tape, live);
  if (shards < by.size) throw new Error(`${shards} shard(s) cannot keep ${by.size} custody switches apart`);
  const groups = [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([custody, list]) => ({ custody, files: list }));
  const shares = custodyShares(groups, durations, shards, fresh);
  return groups.flatMap((g, i) => planShards(g.files, durations, shares[i], fresh, tape, live));
}

// A file whose journeys alone run this much longer than the plan's median shard is named. (Failure it prevents: main's
// runs 43653086390 and 43656238027, 15 Nov 2026, planned 64 shards of about 12 minutes, but five shards each held one
// file of 14 to 23 minutes, J-wallet-05, J-algo-dev-04, J-merchant-02, J-charts-desk-09 and J-wallet-04, so the run
// ended at 30 and 31 minutes while its median shard ended at 18. A file's steps run in order on one account, so no plan
// can split a file; only moving some of its steps into a part file, J-<id>-<part>.pw.mjs, can. Nothing named it.)
export const LONG_FILE_SLACK_MINUTES = 2;

/**
 * The files a run waits on: each file whose own time is more than LONG_FILE_SLACK_MINUTES over the plan's median shard,
 * longest first, as { file, ms, medianMs }. Pure, for the tests.
 */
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
  // `--pull`: a pull request's run, at most PR_MAX_SHARDS and never the full suite.
  const pull = argv.includes('--pull');
  if (pull && only === null) {
    console.error("::error::a pull request's journeys run is never the full suite (tooling/ci/journey-touch.mjs pullPick)");
    process.exit(1);
  }
  // `--main` (the workflow passes it on main) no longer changes the plan: every full run plans as main's (fullPlan).
  const reports = argv.flatMap((a, i) => (argv[i - 1] === '--report' && fs.existsSync(a) ? [a] : []));
  if (!reports.length) console.error('journey-shards: no report from a finished run, so every step counts the same');
  const files = only === null ? journeyFiles(JOURNEY_DIR) : targetFiles(only, journeyFiles(JOURNEY_DIR));
  if (only !== null) console.error(`journey-shards: a targeted run of ${files.length} journey file(s): ${files.join(' ')}`);
  const read = reports.map(readReport);
  const past = longestDurations(read.map((r) => fileDurations(r)));
  const timed = longestDurations(read.map((r) => timedSteps(r)));
  // Each file's steps' own time, then what its shard spends on it besides (withFileTime).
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
  // Each shard's stack runs one custody switch: launch-desk files as launch does, the rest on today's (launch-custody.mjs).
  const launchIds = readLaunchJourneyIds();
  const custodyOf = (f) => fileCustody(f, launchIds);
  // Never more shards than files: a shard must have a file to run.
  // A targeted run takes as few stacks as its files need (from one), not the full suite's floor: a pull request's at
  // most PR_MAX_SHARDS, a run by hand's at most TARGETED_MAX_SHARDS while every shard stays clear of the limit
  // (targetedShards).
  const { target, max } = only === null ? fullPlan() : { target: shardTarget(durations), max: pull ? PR_MAX_SHARDS : MAX_SHARDS };
  const shards =
    asked !== 'auto'
      ? Math.min(Number(asked), pull ? PR_MAX_SHARDS : Infinity)
      : only === null
        ? Math.min(files.length, shardCount(totalMs, target, MIN_SHARDS, max))
        : targetedShards(files, durations, target, undefined, pull, custodyOf);
  const fresh = freshFiles(JOURNEY_DIR, files);
  const tape = tapeFiles(JOURNEY_DIR, files);
  const live = liveFiles(JOURNEY_DIR, files);
  // A targeted run too small to give each file that needs a fresh stack a shard it runs first in takes one more shard.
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
  // Stderr, so the plan on stdout stays clean; the runner reads workflow commands from both.
  if (longest > JOURNEY_LIMIT_MINUTES - LIMIT_MARGIN_MINUTES)
    console.error(
      `::warning::the longest shard needs about ${Math.round(longest)} of its ${JOURNEY_LIMIT_MINUTES} minutes of journeys; raise MAX_SHARDS in tooling/scripts/journey-shards.mjs`,
    );
  process.stdout.write(JSON.stringify(plan.map((bin) => bin.files.join(' '))));
}

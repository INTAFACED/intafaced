#!/usr/bin/env node
/**
 * TEST SECONDS — writes tooling/ci/test-seconds.json: how long each package's tests take in CI, measured, so
 * test-shards.mjs packs the Tests job's shards by time instead of by number of test files (#14466); and
 * tooling/ci/test-file-seconds.json: how long each test file of a package run in pieces takes, so those pieces are split
 * by time too (tooling/vitest/timed-shard.mjs, #14586).
 *
 * Reads the job logs of main's newest successful push runs of ci.yml (the `Tests (k/n)` and `Tests a year ahead (k/n)`
 * jobs), takes vitest's own `Duration` for each package (each piece of a split package, summed), the median over the
 * runs, and the larger of the two jobs (both run on the same shards). Needs a GitHub token (gh), so it is run by hand or
 * by an agent and its output reviewed in a pull request; nothing in CI calls it.
 *
 * (Failure it prevents: file counts said svc-notify, svc-protocol and svc-token were light, but each took 167 to 238 s
 * alone, so the shard holding one ran 210 to 220 s while three others ran about 100 s; main runs 47800333767 to
 * 47805064180, 7 Dec 2026.)
 *
 *   node tooling/ci/test-seconds.mjs --write [--runs 4]   measure and write both files
 *   node tooling/ci/test-seconds.mjs --write --files-only only the file times, of today's SPLIT packages
 *   node tooling/ci/test-seconds.mjs --parse <log>        the package durations in one job log (for reading)
 *   node tooling/ci/test-seconds.mjs --parse-files <log>  the file durations in one job log (for reading)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countCall } from './api-count.mjs';
import { runJobsSync } from './run-jobs.mjs';
import { readSeconds, splitOf } from './test-shards.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const SECONDS_FILE = join(ROOT, 'tooling/ci/test-seconds.json');
export const FILE_SECONDS_FILE = join(ROOT, 'tooling/ci/test-file-seconds.json');
const REPO = 'INTAFACED/intafaced';
// A terminal colour code (ESC [ … m), which GitHub's job logs keep.
const COLOUR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** The package durations one job log holds: [{ dir, seconds }], dir relative to the checkout (`services/svc-pay`). */
export function parseLog(text) {
  const out = [];
  let dir = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(COLOUR, '');
    const run = /\sRUN\s+v\S+\s+\S*?\/intafaced\/intafaced\/(\S+)/.exec(line);
    if (run) dir = run[1];
    const d = /\sDuration\s+([\d.]+)(ms|s)\b/.exec(line);
    if (d && dir) {
      out.push({ dir, seconds: d[2] === 'ms' ? Number(d[1]) / 1000 : Number(d[1]) });
      dir = null;
    }
  }
  return out;
}

const MS = (n, unit) => (unit === 's' ? Number(n) * 1000 : Number(n));

/**
 * Each test file's milliseconds in one job log: [{ dir, file, ms }]. A file's own line (` ✓ src/a.test.ts (3 tests)
 * 120ms`) gives its tests' time; the Duration line that closes its package's run adds that run's transform, setup,
 * import and environment time, shared equally among the run's files, since a file's import is most of the cost of
 * many. A file line outside a RUN … Duration block is not counted.
 */
export function parseFiles(text) {
  const out = [];
  let dir = null;
  let block = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(COLOUR, '');
    const run = /\sRUN\s+v\S+\s+\S*?\/intafaced\/intafaced\/(\S+)/.exec(line);
    if (run) {
      dir = run[1];
      block = [];
      continue;
    }
    if (!dir) continue;
    const f = /^\S*\s+[✓❯×↓]\s+(?:\|[^|]+\|\s+)?(\S+)\s+\(\d+ tests?[^)]*\)\s+([\d.]+)(ms|s)\b/.exec(line);
    if (f) block.push({ file: f[1], ms: MS(f[2], f[3]) });
    const d = /\sDuration\s+[\d.]+(?:ms|s)\s+\((.*)\)/.exec(line);
    if (d) {
      let overhead = 0;
      for (const part of d[1].matchAll(/(transform|setup|import|environment)\s+([\d.]+)(ms|s)\b/g)) overhead += MS(part[2], part[3]);
      const share = block.length ? overhead / block.length : 0;
      for (const b of block) out.push({ dir, file: b.file, ms: Math.round(b.ms + share) });
      dir = null;
      block = [];
    }
  }
  return out;
}

/**
 * Milliseconds per file of the packages in `dirs`, from parsed jobs: [{ run, kind, files }]. A file's time is the
 * median over the runs it ran in, the larger of the two kinds: { '<dir>': { '<file>': ms } }, sorted.
 */
export function fileMsByDir(jobs, dirs) {
  const per = new Map(); // kind|dir|file -> [ms]
  for (const j of jobs)
    for (const { dir, file, ms } of j.files) {
      if (!dirs.has(dir)) continue;
      const key = `${j.kind}|${dir}|${file}`;
      per.set(key, [...(per.get(key) ?? []), ms]);
    }
  const out = {};
  for (const [key, xs] of per) {
    const [, dir, file] = key.split('|');
    out[dir] ??= {};
    out[dir][file] = Math.max(out[dir][file] ?? 0, Math.round(median(xs)));
  }
  const sorted = {};
  for (const dir of Object.keys(out).sort())
    sorted[dir] = Object.fromEntries(Object.entries(out[dir]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return sorted;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Seconds per package directory from parsed jobs: [{ run, kind, durations }]. A package's time in one run is the sum
 * of its pieces' durations there; its time is the median over runs, and the larger of the two kinds.
 */
export function secondsByDir(jobs) {
  const perRun = new Map(); // kind|dir -> Map(run -> seconds)
  for (const j of jobs)
    for (const { dir, seconds } of j.durations) {
      const key = `${j.kind}|${dir}`;
      const runs = perRun.get(key) ?? new Map();
      runs.set(j.run, (runs.get(j.run) ?? 0) + seconds);
      perRun.set(key, runs);
    }
  const out = {};
  for (const [key, runs] of perRun) {
    const dir = key.split('|')[1];
    out[dir] = Math.max(out[dir] ?? 0, Math.round(median([...runs.values()])));
  }
  return out;
}

function gh(args) {
  countCall();
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 << 20 });
}

function packageNames() {
  const names = {};
  for (const g of ['apps', 'services', 'packages', 'tooling']) {
    if (!existsSync(join(ROOT, g))) continue;
    for (const d of readdirSync(join(ROOT, g))) {
      const file = join(ROOT, g, d, 'package.json');
      if (existsSync(file)) names[`${g}/${d}`] = JSON.parse(readFileSync(file, 'utf8')).name;
    }
  }
  return names;
}

function measure(count) {
  const runs = JSON.parse(
    gh([
      'run',
      'list',
      '-R',
      REPO,
      '-w',
      'ci.yml',
      '-b',
      'main',
      '-e',
      'push',
      '-s',
      'success',
      '-L',
      String(count),
      '--json',
      'databaseId',
    ]),
  ).map((r) => r.databaseId);
  const jobs = [];
  for (const run of runs) {
    const all = runJobsSync(`repos/${REPO}/actions/runs/${run}/jobs`, (page) => JSON.parse(gh(['api', page])));
    if (!all) throw new Error(`run ${run}: no jobs list`);
    for (const { id, name } of all) {
      const m = /^Tests (a year ahead )?\((\d+\/\d+)\)$/.exec(name ?? '');
      if (!m) continue;
      const log = gh(['api', `repos/${REPO}/actions/jobs/${id}/logs`, '--allow-escape-sequences']);
      jobs.push({ run, kind: m[1] ? 'ahead' : 'tests', shard: m[2], durations: parseLog(log), files: parseFiles(log) });
    }
  }
  return { runs, jobs };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--parse-files')) {
    for (const f of parseFiles(readFileSync(args[args.indexOf('--parse-files') + 1], 'utf8'))) console.log(`${f.ms}\t${f.dir}/${f.file}`);
  } else if (args.includes('--parse')) {
    for (const d of parseLog(readFileSync(args[args.indexOf('--parse') + 1], 'utf8'))) console.log(`${d.seconds}\t${d.dir}`);
  } else if (args.includes('--write')) {
    const count = args.includes('--runs') ? Number(args[args.indexOf('--runs') + 1]) : 4;
    const { runs, jobs } = measure(count);
    const names = packageNames();
    const byDir = secondsByDir(jobs);
    const seconds = {};
    for (const dir of Object.keys(byDir).sort()) if (names[dir]) seconds[names[dir]] = byDir[dir];
    const sorted = Object.fromEntries(Object.entries(seconds).sort(([a], [b]) => a.localeCompare(b)));
    const measured = `ci.yml on main, runs ${runs.join(', ')}`;
    // --files-only keeps the package seconds (so the shards and SPLIT stay as they are) and measures the files of
    // today's SPLIT packages.
    const filesOnly = args.includes('--files-only');
    if (!filesOnly) writeFileSync(SECONDS_FILE, `${JSON.stringify({ measured, seconds: sorted }, null, 2)}\n`);
    // The file times only of the packages run in pieces, and only files that are still there.
    const split = new Set(Object.keys(splitOf(filesOnly ? readSeconds() : sorted)));
    const dirs = new Set(Object.keys(names).filter((d) => split.has(names[d])));
    const files = fileMsByDir(jobs, dirs);
    for (const [dir, byFile] of Object.entries(files))
      for (const f of Object.keys(byFile)) if (!existsSync(join(ROOT, dir, f))) delete byFile[f];
    writeFileSync(FILE_SECONDS_FILE, `${JSON.stringify({ measured, unit: 'ms', files }, null, 2)}\n`);
    const fileCount = Object.values(files).reduce((n, f) => n + Object.keys(f).length, 0);
    console.log(
      `wrote ${filesOnly ? 'no' : Object.keys(sorted).length} packages and ${fileCount} files of ${dirs.size} split packages from ${runs.length} runs, ${jobs.length} jobs`,
    );
  } else {
    console.error('usage: test-seconds.mjs --write [--runs <n>] | --parse <log>');
    process.exit(2);
  }
}

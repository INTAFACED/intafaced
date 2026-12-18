#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGh } from './api-budget.mjs';
import { runJobsSync } from './run-jobs.mjs';
import { readSeconds, splitOf } from './test-shards.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const SECONDS_FILE = join(ROOT, 'tooling/ci/test-seconds.json');
export const FILE_SECONDS_FILE = join(ROOT, 'tooling/ci/test-file-seconds.json');
const REPO = 'INTAFACED/intafaced';
const COLOUR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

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

export function fileMsByDir(jobs, dirs) {
  const per = new Map();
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

export function secondsByDir(jobs) {
  const perRun = new Map();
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

const gh = (args) => runGh(args);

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

const SHARD_JOB = /^Tests (a year ahead )?\((\d+)\/(\d+)\)$/;

export function pickFullShardRuns(candidates, count, jobsOf) {
  const picked = [];
  for (const run of candidates) {
    const all = jobsOf(run);
    if (!all) throw new Error(`run ${run}: no jobs list`);
    const shards = all.filter((j) => SHARD_JOB.test(j.name ?? ''));
    const tests = shards.filter((j) => !SHARD_JOB.exec(j.name)[1]);
    const total = tests.length ? Number(SHARD_JOB.exec(tests[0].name)[3]) : 0;
    if (!total || tests.length < total) continue;
    picked.push({ run, jobs: shards });
    if (picked.length >= count) break;
  }
  return picked;
}

function measure(count) {
  const candidates = JSON.parse(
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
      String(Math.max(count * 10, 40)),
      '--json',
      'databaseId',
    ]),
  ).map((r) => r.databaseId);
  const picked = pickFullShardRuns(candidates, count, (run) =>
    runJobsSync(`repos/${REPO}/actions/runs/${run}/jobs`, (page) => JSON.parse(gh(['api', page]))),
  );
  if (picked.length === 0) throw new Error(`no full-shard ci.yml main run in the latest ${candidates.length} runs`);
  const runs = picked.map((p) => p.run);
  const jobs = [];
  for (const { run, jobs: shards } of picked) {
    for (const { id, name } of shards) {
      const m = SHARD_JOB.exec(name ?? '');
      if (!m) continue;
      const log = gh(['api', `repos/${REPO}/actions/jobs/${id}/logs`, '--allow-escape-sequences']);
      jobs.push({ run, kind: m[1] ? 'ahead' : 'tests', shard: `${m[2]}/${m[3]}`, durations: parseLog(log), files: parseFiles(log) });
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
    const filesOnly = args.includes('--files-only');
    if (!filesOnly) writeFileSync(SECONDS_FILE, `${JSON.stringify({ measured, seconds: sorted }, null, 2)}\n`);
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

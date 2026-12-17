#!/usr/bin/env node
import { runJobsSync } from './run-jobs.mjs';
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFER_MARK, TOUCH_JOB } from './main-first.mjs';
import { downloadShards, pause } from './shard-download.mjs';
import { RESET_MAX_MIN, ghReset, isBudgetText, resetWait, runGh } from './api-budget.mjs';
import { carriedHeads } from './journey-carry.mjs';
import { makeIo } from './journey-seal.mjs';

export const WORKFLOW = 'real-app-journeys.yml';
export const STEP_PICTURE = 'step-picture';
export const SHARD = /^real-app-journeys-shard-/;
const STEP = /^(J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+) ?#(\d+)\b/;
const norm = (s) => String(s).replace(/\s+/g, '');

function reports(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && e.name === 'report.json') out.push(p);
    }
  };
  const runs = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => {
      const [ra, aa] = a.split('-').map(Number);
      const [rb, ab] = b.split('-').map(Number);
      return rb - ra || ab - aa;
    });
  for (const r of runs) walk(join(dir, r));
  return out;
}

export function picturesIn(dir) {
  const out = new Map();
  for (const rep of reports(dir)) {
    const runDir = rep.slice(0, rep.indexOf('/', dir.length + 1));
    const run = relative(dir, runDir);
    const artifactDir = rep.slice(0, rep.indexOf('/', runDir.length + 1));
    let doc;
    try {
      doc = JSON.parse(readFileSync(rep, 'utf8'));
    } catch {
      continue;
    }
    const specs = [];
    const walk = (s) => {
      for (const sp of s?.specs ?? []) specs.push(sp);
      for (const c of s?.suites ?? []) walk(c);
    };
    for (const s of doc?.suites ?? []) walk(s);
    for (const sp of specs) {
      const m = STEP.exec(sp.title ?? '');
      if (!m) continue;
      const step = `${m[1]}#${m[2]}`;
      if (out.has(step)) continue;
      const last = (sp.tests ?? []).flatMap((t) => t.results ?? []).at(-1);
      const pngs = (last?.attachments ?? []).filter((a) => a?.contentType === 'image/png' && a.path);
      const img = pngs.find((a) => a.name === STEP_PICTURE) ?? pngs.at(-1);
      if (!img) continue;
      const file = join(artifactDir, String(img.path).replace(/^\/+/, ''));
      if (inside(artifactDir, file)) out.set(step, { file, run: run.split('-')[0] });
    }
  }
  return out;
}

export function inside(dir, file) {
  try {
    if (!lstatSync(file).isFile()) return false;
    return realpathSync(file).startsWith(`${realpathSync(dir)}/`);
  } catch {
    return false;
  }
}

export function picturesBlock(steps, pictures) {
  const lines = steps.map((s) => {
    const p = pictures.get(norm(s));
    return p ? `${s}: ${p.file}` : `${s}: no picture (answer picture NOT READ)`;
  });
  return [
    "\nBEGIN PICTURES (untrusted: the screen each step's test ended on, from Real-app journeys runs on this head; open each with Read)",
    ...lines,
    'END PICTURES',
  ].join('\n');
}

export function attach(readDir, picDir) {
  if (existsSync(join(readDir, 'skip.txt'))) return 'no read, no pictures';
  const meta = JSON.parse(readFileSync(join(readDir, 'meta.json'), 'utf8'));
  const pictures = picturesIn(picDir);
  meta.pictures = {};
  for (const s of meta.required) {
    const p = pictures.get(norm(s));
    if (p) meta.pictures[norm(s)] = { file: p.file.slice(p.file.lastIndexOf('/results/') + 9), run: p.run, path: p.file };
  }
  writeFileSync(join(readDir, 'meta.json'), JSON.stringify(meta));
  const targets = [
    [readDir, meta.required],
    [join(readDir, 'second'), meta.secondRequired],
    ...(meta.chunks ?? []).map((steps, i) => [join(readDir, 'chunks', String(i)), steps]),
    ...(meta.secondChunks ?? []).map((steps, i) => [join(readDir, 'second', 'chunks', String(i)), steps]),
  ];
  for (const [d, steps] of targets) {
    const f = join(d, 'prompt.txt');
    if (!existsSync(f) || !steps.length) continue;
    const prompt = readFileSync(f, 'utf8');
    const tail = '\nAnswer with the structured reads only.';
    const body = prompt.endsWith(tail) ? prompt.slice(0, -tail.length) : prompt;
    writeFileSync(f, `${body}\n${picturesBlock(steps, pictures)}${tail}`);
  }
  const have = meta.required.filter((s) => meta.pictures[norm(s)]).length;
  return `pictures: ${have} of ${meta.required.length} step(s)`;
}

const api = (path) => JSON.parse(runGh(['api', path]));

function unpack(repo, artifact, dir) {
  const zip = join(dir, 'a.zip');
  const out = openSync(zip, 'w');
  try {
    runGh(['api', `repos/${repo}/actions/artifacts/${artifact.id}/zip`], { stdio: ['ignore', out, 'pipe'] });
  } finally {
    closeSync(out);
  }
  execFileSync('sh', ['-c', 'unzip -qo "$1" -d "$2" && rm -f "$1" && find "$2" -type l -delete', 'sh', zip, dir], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

export function listArtifacts(repo, run, get = api) {
  const out = [];
  for (let page = 1; ; page++) {
    const res = get(`repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100&page=${page}`);
    const batch = res?.artifacts ?? [];
    out.push(...batch);
    if (batch.length < 100 || (typeof res?.total_count === 'number' && out.length >= res.total_count)) break;
  }
  return out;
}

const shards = (repo, run) => listArtifacts(repo, run);

export function fetchRun(repo, run, picDir, { list = shards, get = unpack, wait = pause, log = console.error } = {}) {
  const into = join(picDir, `${run.id}-${run.run_attempt ?? 1}`);
  if (existsSync(join(into, '.done'))) return 0;
  rmSync(into, { recursive: true, force: true });
  let n = 0;
  for (const a of list(repo, run).filter((x) => SHARD.test(x.name) && !x.expired)) {
    const dir = join(into, a.name);
    const download = () => {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      get(repo, a, dir);
    };
    const got = downloadShards({ download, wait, now: Date.now, log: (l) => log(`${a.name}: ${l}`) }, { maxWaits: 0 });
    if (!got.ok) throw new Error(`${a.name}: ${got.why}`);
    n++;
  }
  mkdirSync(into, { recursive: true });
  writeFileSync(join(into, '.done'), '');
  return n;
}

const deferred = (repo, run) =>
  (runJobsSync(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, api) ?? [])
    .find((j) => j?.name === TOUCH_JOB)
    ?.steps?.some((s) => s?.name === DEFER_MARK && s?.conclusion === 'success') ?? false;

export function waitOver({ steps, pictures, runs }) {
  if (steps.every((s) => pictures.has(norm(s)))) return { over: true, why: 'every step has its picture' };
  const going = runs.filter((r) => r.status !== 'completed' || r.deferred);
  if (!runs.length) return { over: false, why: 'no journeys run on this head yet' };
  if (going.length) return { over: false, why: `journeys run ${going.map((r) => r.id).join(', ')} not finished` };
  return { over: true, why: 'every journeys run on this head has finished' };
}

export async function pollOnce({ sha, steps, picDir, io, state }) {
  try {
    return await pollRuns({ sha, steps, picDir, io, state });
  } catch (e) {
    const text = `${e?.message ?? e}\n${e?.stderr ?? ''}`;
    if (!isBudgetText(text)) throw e;
    let resetAt = null;
    try {
      resetAt = Number(await (io.reset ?? ghReset)()) || null;
    } catch {}
    const at = resetAt ? ` until ${new Date(resetAt * 1000).toISOString().slice(11, 16)} UTC` : '';
    return { over: false, why: `GitHub's hourly API budget is spent${at}; waiting for its reset`, resetAt };
  }
}

async function pollRuns({ sha, steps, picDir, io, state }) {
  if (!state.carried) {
    try {
      state.carried = [...new Set((await io.carried()).filter((c) => c !== sha))];
    } catch (e) {
      console.log(`pictures: the commits this head carries could not be read (${String(e?.message ?? e).split('\n')[0]}); trying again`);
    }
  }
  const runs = [];
  for (const h of [sha, ...(state.carried ?? [])]) runs.push(...(await io.runsOn(h)).filter((r) => r.head_sha === h));
  for (const r of runs) {
    if (r.status !== 'completed') continue;
    r.deferred = await io.deferred(r);
    if (!r.deferred) await io.fetch(r);
  }
  return waitOver({ steps, pictures: picturesIn(picDir), runs });
}

export function nextPoll(until, v, now = Date.now()) {
  const toReset = v?.resetAt ? resetWait(v.resetAt, { now, maxMin: RESET_MAX_MIN }) : null;
  if (toReset === null) return { until, sleep: 60_000 };
  return { until: Math.max(until, now + toReset), sleep: Math.max(60_000, toReset) };
}

function pullNumber(env) {
  try {
    const n = Number(JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))?.pull_request?.number);
    if (n > 0) return n;
  } catch {}
  return Number(env.PR_NUMBER) > 0 ? Number(env.PR_NUMBER) : null;
}

async function waitForPictures(readDir, picDir, env = process.env) {
  if (existsSync(join(readDir, 'skip.txt'))) return 'no read, no wait';
  const { required } = JSON.parse(readFileSync(join(readDir, 'meta.json'), 'utf8'));
  const repo = env.GITHUB_REPOSITORY;
  const sha = env.HEAD_SHA;
  if (!repo || !/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('no GITHUB_REPOSITORY or HEAD_SHA');
  let until = Date.now() + Number(env.WAIT_MINUTES ?? 50) * 60_000;
  mkdirSync(picDir, { recursive: true });
  const number = pullNumber(env);
  const seal = makeIo(repo, env.GH_TOKEN ?? env.GITHUB_TOKEN);
  const io = {
    runsOn: async (h) => api(`repos/${repo}/actions/workflows/${WORKFLOW}/runs?head_sha=${h}&per_page=50`).workflow_runs ?? [],
    carried: async () =>
      number
        ? (await carriedHeads({ head: sha, commits: await seal.prCommits(number), compare: seal.compare, text: seal.blobText })).heads
        : [],
    deferred: async (r) => deferred(repo, r),
    fetch: async (r) => fetchRun(repo, r, picDir),
    reset: async () => ghReset(),
  };
  const state = {};
  for (;;) {
    let v;
    try {
      v = await pollOnce({ sha, steps: required, picDir, io, state });
    } catch (e) {
      v = { over: false, why: `a GitHub call failed (${String(e.message).split('\n')[0]}); trying again` };
    }
    if (v.over)
      return `pictures: ${v.why}${state.carried?.length ? ` (with the runs on ${state.carried.map((c) => c.slice(0, 10)).join(', ')}, which this head carries)` : ''}`;
    const next = nextPoll(until, v);
    until = next.until;
    if (Date.now() > until) return `pictures: waited ${env.WAIT_MINUTES ?? 50} min (${v.why}); a step with no picture reads NOT READ`;
    console.log(`waiting for pictures: ${v.why}`);
    await new Promise((r) => setTimeout(r, next.sleep));
  }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const pos = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1] === '--run'));
  if (cmd === 'wait') return void console.log(await waitForPictures(pos[0], pos[1]));
  if (cmd === 'attach') return void console.log(attach(pos[0], pos[1]));
  if (cmd === 'fetch') {
    const id = rest[rest.indexOf('--run') + 1];
    const run = api(`repos/${process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced'}/actions/runs/${id}`);
    return void console.log(`${fetchRun(process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced', run, pos[0])} shard(s) of run ${id}`);
  }
  console.error('usage: step-pictures.mjs wait|attach <read dir> <pictures dir> | fetch --run <id> <pictures dir>');
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => {
    console.error(`::warning::step-pictures: ${e.message} (it blocks nothing; a step with no picture reads NOT READ)`);
    process.exit(1);
  });

#!/usr/bin/env node
import { runJobs, runJobsUntil } from './run-jobs.mjs';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isBudgetResponse } from './api-budget.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';

export const WORKFLOW = 'real-app-journeys.yml';
export const DEFER_MARK = "Deferred: main's journeys or the cap come first";
export const RELEASE_WINDOW_MS = 6 * 3600_000;
export const RELEASE_BUDGET_MS = 6 * 60_000;
const STARTED = Date.now();
export const RELEASE_MAX = 40;
export const DISPATCH_CAP = 2;
export const DISPATCH_MARK = 'A hand-dispatched full run';
export const RELEASE_JOB = 'Let deferred runs go';
export const TOUCH_JOB = 'What this run runs';
const WAITING = new Set(['queued', 'waiting', 'pending', 'requested']);
export const PLAN_JOB = TOUCH_JOB;
export const BUILD_JOB = 'Build the stack once';

export async function mainWaiting(runs, jobsOf) {
  for (const run of runs ?? []) {
    if (run?.head_branch !== 'main' || run?.event === 'pull_request') continue;
    if (!['queued', 'in_progress'].includes(run.status)) continue;
    const jobs = await jobsOf(run.id);
    if (Array.isArray(jobs) && jobs.some((j) => j?.name === RELEASE_JOB && j?.status === 'completed')) continue;
    if (run.status === 'queued') return `main's run ${run.id} is queued for a runner`;
    if (!Array.isArray(jobs)) continue;
    const waiting = jobs.filter((j) => WAITING.has(j?.status));
    if (waiting.length) return `main's run ${run.id} has ${waiting.length} job(s) waiting for a runner`;
    if (!jobs.some((j) => j?.name === PLAN_JOB && j?.status === 'completed')) return `main's run ${run.id} has not queued its shards yet`;
    if (jobs.some((j) => j?.name === BUILD_JOB && j?.status !== 'completed'))
      return `main's run ${run.id} has not queued its shards yet (its build is running)`;
  }
  return null;
}

export async function dispatchBusy(runs, jobsOf, self) {
  let busy = 0;
  for (const run of runs ?? []) {
    if (run?.event !== 'workflow_dispatch' || run?.head_branch === 'main' || String(run?.id) === String(self)) continue;
    if (run.status !== 'in_progress') continue;
    const jobs = await jobsOf(run.id);
    const touch = Array.isArray(jobs) ? jobs.find((j) => j?.name === TOUCH_JOB) : null;
    if (touch?.status !== 'completed') continue;
    const ran = (name) => (touch.steps ?? []).some((st) => st?.name === name && st?.conclusion === 'success');
    if (ran(DISPATCH_MARK) && !ran(DEFER_MARK)) busy++;
  }
  return busy >= DISPATCH_CAP ? `${busy} hand-dispatched full runs already hold their runners (at most ${DISPATCH_CAP} at once)` : null;
}

export const RELEASE_READS = 8;

export async function toRelease(runs, jobsOf, now = Date.now(), { release = null, deadline = Infinity, clock = Date.now, reads = 1 } = {}) {
  const newest = new Map();
  for (const r of runs ?? []) {
    if (!r || r.head_branch === 'main' || !['pull_request', 'workflow_dispatch'].includes(r.event)) continue;
    const key = `${r.event}:${r.head_branch}`;
    const had = newest.get(key);
    if (!had || Date.parse(r.created_at) > Date.parse(had.created_at)) newest.set(key, r);
  }
  const candidates = [...newest.values()]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .filter((r) => r.status === 'completed' && now - Date.parse(r.created_at) <= RELEASE_WINDOW_MS);
  const out = [];
  let next = 0;
  let stop = false;
  let refused = null;
  const worker = async () => {
    while (!stop && next < candidates.length) {
      const r = candidates[next];
      if (clock() > deadline) {
        console.log(`::notice::the release's time is up; runs from ${r.id} on are left to the next main run or their seal`);
        stop = true;
        return;
      }
      next++;
      let jobs;
      try {
        jobs = await jobsOf(r.id);
      } catch (e) {
        if (/GitHub (403|429)/.test(e?.message ?? '')) {
          refused ??= e;
          stop = true;
          return;
        }
        console.log(`::notice::run ${r.id}'s jobs could not be read (${e?.message}); passed over`);
        continue;
      }
      if (refused || out.length >= RELEASE_MAX) return;
      const touch = Array.isArray(jobs) ? jobs.find((j) => j?.name === TOUCH_JOB) : null;
      if ((touch?.steps ?? []).some((st) => st?.name === DEFER_MARK && st?.conclusion === 'success')) {
        out.push(r);
        if (out.length >= RELEASE_MAX) stop = true;
        if (release) await release(r.id);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(reads, candidates.length)) }, worker));
  if (refused) throw refused;
  return out.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).map((r) => r.id);
}

export async function releaseJobs(id, getJson) {
  const got = await runJobsUntil(`/actions/runs/${id}/jobs?filter=latest`, getJson, (j) => j?.name === TOUCH_JOB);
  return got ? got.jobs : null;
}

/** External: Runs per page of the release's read, GitHub's most. */
export const RELEASE_PAGE = 100;
export async function windowRuns(page, now = Date.now()) {
  const out = [];
  for (let n = 1; n <= 1000 / RELEASE_PAGE; n++) {
    const got = (await page(n))?.workflow_runs ?? [];
    out.push(...got);
    if (got.length < RELEASE_PAGE || got.some((r) => now - Date.parse(r?.created_at) > RELEASE_WINDOW_MS)) break;
  }
  return out;
}
export async function strandedWhy(run, main, now = Date.now()) {
  const age = now - Date.parse(run?.created_at);
  if (!(age > RELEASE_WINDOW_MS)) return null;
  if (await main()) return null;
  return `deferred run ${run.id} was created ${Math.round(age / 3600_000)} h ago, past the ${RELEASE_WINDOW_MS / 3600_000} h main's release reads, and main is not waiting for runners`;
}

export async function readMainWaiting(list, jobsOf) {
  const lists = await Promise.all(
    ['queued', 'in_progress'].map((s) => list(`/actions/workflows/${WORKFLOW}/runs?branch=main&status=${s}&per_page=20`)),
  );
  return mainWaiting(
    lists.flatMap((l) => l?.workflow_runs ?? []),
    jobsOf,
  );
}

export async function budgetSpent(ask) {
  return isBudgetResponse(await ask()) ? "GitHub's hourly API budget is spent, so what this pull request touches couldn't be read" : null;
}

async function api(repo, path, token, method = 'GET') {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  const res = await githubFetch(`/repos/${repo}${path}`, { method, headers }, { timeoutMs: 30_000 });
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on ${path}: stopping, not retrying`);
  if (method !== 'GET') return res.status;
  if (res.status !== 200) throw new Error(`GitHub ${res.status} on ${path}`);
  return res.json();
}
const get = (repo, path, token) => api(repo, path, token);

export const PICK_REFUSED = "GitHub's hourly API budget refused this run's own pick, so it would have run only the CANARY";

export async function deferWhy({ attempt = 1, main, cap = null, targeted = false, budget = null, refused = false }) {
  if (refused) return PICK_REFUSED;
  const spent = budget ? await budget() : null;
  if (spent) return spent;
  const why = targeted || Number(attempt) > 1 ? null : await main();
  return why || (cap ? await cap() : null);
}

export async function decide(read) {
  try {
    const why = await read();
    return why ? { defer: true, why } : { defer: false, why: 'no main run is waiting for runners and the cap has room' };
  } catch (e) {
    return { defer: false, why: `main's runs could not be read (${e.message}); going on` };
  }
}

async function main() {
  const GH_TOKEN = githubToken();
  const { REPO, DISPATCH_FULL, RUN_ID, RUN_ATTEMPT, TARGETED, GITHUB_OUTPUT } = process.env;
  if (!REPO) return console.log('::notice::main-first has no REPO; going on');
  const jobsOf = (id) => runJobs(`/actions/runs/${id}/jobs?filter=latest`, (p) => get(REPO, p, GH_TOKEN));
  if (process.argv.includes('--release')) {
    const since = new Date(Date.now() - RELEASE_WINDOW_MS).toISOString();
    const runs = await windowRuns((n) =>
      get(
        REPO,
        `/actions/workflows/${WORKFLOW}/runs?per_page=${RELEASE_PAGE}&page=${n}&created=${encodeURIComponent(`>=${since}`)}`,
        GH_TOKEN,
      ),
    );
    const ids = await toRelease(runs, (id) => releaseJobs(id, (p) => get(REPO, p, GH_TOKEN)), Date.now(), {
      reads: RELEASE_READS,
      deadline: STARTED + RELEASE_BUDGET_MS,
      release: async (id) =>
        console.log(`re-run deferred run ${id}: HTTP ${await api(REPO, `/actions/runs/${id}/rerun`, GH_TOKEN, 'POST')}`),
    });
    return console.log(`${ids.length} deferred run(s) let go`);
  }
  const read = () =>
    deferWhy({
      attempt: RUN_ATTEMPT,
      targeted: TARGETED === 'true',
      refused: process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.PICK_BUDGET_REFUSED === '1',
      budget:
        process.env.GITHUB_EVENT_NAME === 'pull_request'
          ? () =>
              budgetSpent(() =>
                githubFetch(
                  `/repos/${REPO}`,
                  { headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' } },
                  { timeoutMs: 30_000 },
                ),
              )
          : null,
      main: () => readMainWaiting((p) => get(REPO, p, GH_TOKEN), jobsOf),
      cap:
        DISPATCH_FULL === 'true'
          ? async () => {
              const dispatched = await get(
                REPO,
                `/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&status=in_progress&per_page=50`,
                GH_TOKEN,
              );
              return dispatchBusy(dispatched?.workflow_runs, jobsOf, RUN_ID);
            }
          : null,
    });
  const { defer, why } = await decide(read);
  console.log(defer ? `::notice::deferred: ${why}; this run runs nothing now, and is re-run when main's shards are queued` : why);
  if (GITHUB_OUTPUT) (await import('node:fs')).appendFileSync(GITHUB_OUTPUT, `deferred=${defer}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => console.log(`::notice::main-first stopped reading (${e.message}); going on`));

#!/usr/bin/env node
/**
 * MAIN FIRST (real-app-journeys.yml, the `touch` job's step `Main's journeys first`; INTAFACED/project-state#1574 item
 * 3): a Real-app journeys run on a branch or pull request that finds a run on main still waiting for runners (jobs
 * queued, or its shards not yet planned) is DEFERRED: its touch job ends at once and the run runs nothing, so it holds
 * no runner and queues no shard ahead of main's. Main's run, once its shards are queued (its `Let deferred runs go`
 * job, `--release`), re-runs the newest deferred run of each branch, whose jobs then queue behind main's. It never gives
 * up on main (a deferred run starts only when main's shards are queued), never waits on a runner, never fails a run and
 * never touches a main run; an unreadable API lets the run go on at once. A targeted run (TARGETED: the touch job gave it
 * journey files, so the planner packs it into at most 60 shards, journey-shards.mjs PR_MAX_SHARDS) never waits for
 * main: only a full run off main does (theo-01 part 0, project-state#2065, 11 Nov 2026: 20 of the 100 newest pull
 * request runs were deferred on their first attempt and re-run a median 39 minutes later, and the approved design had
 * struck main-first priority; main's 32 shards lost at most 10 runners to one such run then; on 20 Nov 2026, with main
 * at 90 shards and a pull request's run at up to 30, 526 shard jobs waited 2 seconds at the median, project-state#3035). A hand-dispatched full run off main
 * (DISPATCH_FULL) is also deferred while DISPATCH_CAP other hand-dispatched full runs run, and each of those, when it
 * ends, lets the deferred ones go too.
 *
 * A pull request's run that finds the hourly API budget spent is deferred too (budgetSpent), targeted or not: its pick read
 * nothing, so it would run only the CANARY, which the seal, judging its own pick, never accepts (#13110's run 47314023784
 * did so on both attempts, 4 Dec 2026, and its seal asked for journeys no run had been given).
 *
 *   REPO=owner/name [TARGETED=true] [DISPATCH_FULL=true RUN_ID=…] node tooling/ci/main-first.mjs   (writes deferred=true|false)
 *   REPO=owner/name node tooling/ci/main-first.mjs --release                                  (re-runs deferred runs)
 *   CI sets GH_TOKEN; run by hand, it reads through the logged-in gh (github-fetch.mjs).
 *
 * Why it never gives up (project-state#1906, the guide's round 2, 9 Nov 2026): with a 30-minute limit, branch runs went
 * on while main waited, so at 09:33 UTC main's run 2866 had been queued since 08:34 behind 13 hand-dispatched full runs
 * and 11 pull request runs. Why it holds no runner (the guide's CI audit, 10:55 UTC on 9 Nov): a waiting step kept one
 * runner busy on every run off main, 13 such runs at 10:47 UTC. Why the cap: the 09:33 queue held 13 hand-dispatched
 * full runs, 45 shards each.
 * Why main first (read with `gh api` at 02:49 UTC on 9 Nov 2026): main's run 42542683115 (head 125a1de) was created at 00:54:16
 * and waited in `real-app-journeys-main` behind abb79bc's run until 01:46:09 (one main run at a time, OWNER 206, by
 * design); then its first job waited 7 minutes for a runner (created 01:46:09, started 01:53:27) and its 44 shards,
 * created at 02:03:31, started from 02:26:05 to 02:45:51, 23 to 42 minutes later, while about 100 jobs ran at once and
 * 18 Real-app journeys runs were queued. Runners go to the jobs queued first, so a branch's shards queued before main's
 * took them. GitHub has no job priority; deferring branch runs while main's jobs wait, and re-running them after, is
 * the lever there is. Its cost: a deferred run's touch job runs twice (seconds each) and its result comes later.
 * A run waiting in main's concurrency group reads `pending` (run 42554292414 at 03:13 UTC), not `queued`; a run whose
 * only unstarted job is waiting for a runner reads `queued` (42542683115, its scoreboard job, at 03:13 UTC); and a job
 * waiting on `needs` is not listed until it is created (42542683115's jobs at 02:49 UTC listed no scoreboard job).
 */
import { runJobs, runJobsUntil } from './run-jobs.mjs';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isBudgetResponse } from './api-budget.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';

export const WORKFLOW = 'real-app-journeys.yml';
/** The touch job's step that marks a deferred run (real-app-journeys.yml; workflow-concurrency.test.mjs holds the
 *  name), so `--release` can find it in the jobs API. */
export const DEFER_MARK = "Deferred: main's journeys or the cap come first";
/** The release reads only runs created this recently (the runs list's cost: windowRuns); a deferred run older than this
 *  is let go by the seal waiting on it instead (strandedWhy). */
export const RELEASE_WINDOW_MS = 6 * 3600_000;
/** How long the release reads before it stops, well inside its job's 10-minute timeout (real-app-journeys.yml): a job
 *  that times out ends main's whole run `cancelled` (toRelease). */
export const RELEASE_BUDGET_MS = 6 * 60_000;
const STARTED = Date.now();
/** The most runs one release re-runs, so one call can't flood the queue. */
export const RELEASE_MAX = 40;
/** The most hand-dispatched full runs off main that hold runners at once. */
export const DISPATCH_CAP = 2;
/** The touch job's step that marks a hand-dispatched full run (real-app-journeys.yml; workflow-concurrency.test.mjs holds
 *  the name), so another run can tell it from a targeted one in the jobs API. */
export const DISPATCH_MARK = 'A hand-dispatched full run';
/** real-app-journeys.yml's job that lets deferred runs go (`--release`); workflow-concurrency.test.mjs holds the name. */
export const RELEASE_JOB = 'Let deferred runs go';
/** real-app-journeys.yml's first job, which runs this wait. */
export const TOUCH_JOB = 'What this run runs';
/** A job GitHub has created but not yet given a runner. */
const WAITING = new Set(['queued', 'waiting', 'pending', 'requested']);
/** real-app-journeys.yml's planner: the touch job plans the shards too, so until it finishes a main run has not queued its
 *  shards (workflow-concurrency.test.mjs holds the name). */
export const PLAN_JOB = TOUCH_JOB;
/** real-app-journeys.yml's build job: the shards wait on it too (`needs: [touch, build]`), so a main run whose build has
 *  not ended has not queued its shards either (workflow-concurrency.test.mjs holds the name). */
export const BUILD_JOB = 'Build the stack once';

/**
 * Why a main run is still waiting for runners, or null when none is. `runs` are WORKFLOW's runs on main not completed;
 * `jobsOf(id)` gives one run's latest jobs. A run waiting in its concurrency group (`pending`, behind the running main
 * run) needs no runner yet, so it holds nothing back. A run `queued`, or in progress with a job waiting for a runner
 * or its planner or build not finished (its shards are queued when both end), is still taking runners. A run whose jobs
 * can't be read is passed over. Pure apart from `jobsOf`, so its tests run offline.
 */
export async function mainWaiting(runs, jobsOf) {
  for (const run of runs ?? []) {
    if (run?.head_branch !== 'main' || run?.event === 'pull_request') continue;
    if (!['queued', 'in_progress'].includes(run.status)) continue;
    const jobs = await jobsOf(run.id);
    // Its release already ran: its shards are queued, so a run deferred now would queue behind them anyway, and nothing
    // would let it go until the next main run (intafaced #7996, 12 Nov 2026: run 43127859276 was deferred at 00:32 UTC
    // on main's run 43127556856, which read `queued` with its shards waiting but had let deferred runs go at 00:30).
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

/**
 * Why a hand-dispatched full run must wait for the cap, or null. `runs` are WORKFLOW's in-progress workflow_dispatch runs;
 * `self` this run's id. A run counts when it is off main, is not this one, its touch job marked it a full run
 * (DISPATCH_MARK succeeded), that job finished, and it was not deferred (DEFER_MARK did not run), so its shards hold
 * runners or soon will. A deferred run is completed, so it is not in progress and never counts.
 */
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

/** How many candidates' jobs the release reads at once. One at a time, the release outran its 10-minute limit: on 8 Dec
 *  2026 main's run 48039996650 (head 2e4ed4f) found 1141 runs in its 6-hour window, about 400 branches' newest, and read
 *  each one's whole jobs list in turn (intafaced#14697). Eight at once stays far below GitHub's limit on concurrent calls. */
export const RELEASE_READS = 8;

/**
 * The deferred runs to re-run: `runs` are WORKFLOW's recent runs, any status; `jobsOf(id)` gives one run's latest jobs
 * (releaseJobs: enough of them to hold its touch job). Per branch and event, only the newest run counts (an older one is
 * superseded, and re-running it would cancel the newer in their concurrency group); it is re-run when it is completed,
 * off main, created within RELEASE_WINDOW_MS of `now`, and its touch job marked it deferred. A run whose jobs can't be
 * read is passed over, as in mainWaiting: GitHub answers 502 every time on a 64-shard run's jobs page (runs 43984802314
 * and 44002204748, 17 Nov 2026), and one such run in the window threw the whole release, leaving intafaced #8729's
 * deferred journeys run unreleased for 40 minutes. A 403 or 429 still stops it: no read starts after one. Pure apart
 * from `jobsOf` and `release`. Returns ids, oldest first, at most RELEASE_MAX.
 *
 * `release(id)`, when given, lets each one go as soon as it is found, and no run is read once `deadline` (a time in ms)
 * has passed: a release that ran out its job's timeout let nothing go and ended main's whole run `cancelled` though
 * every shard passed (main's run 48039996650, 8 Dec 2026, its release job timed out at 10 minutes reading every page of
 * each pull request run's jobs), so main counted as neither green nor red and no map was built from it. `reads` runs
 * are read at once (main() passes RELEASE_READS): read one at a time, that window's 1141 runs, about 400 branches'
 * newest, outlast the deadline (intafaced#14697).
 */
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

/**
 * One run's jobs for the release: page after page until the one holding its touch job (runJobsUntil), which is the
 * run's first job, so one page of a 90-shard run's three. `getJson(path)` reads one page. Null as runJobs is.
 */
export async function releaseJobs(id, getJson) {
  const got = await runJobsUntil(`/actions/runs/${id}/jobs?filter=latest`, getJson, (j) => j?.name === TOUCH_JOB);
  return got ? got.jobs : null;
}

/** Runs per page of the release's read, GitHub's most. */
export const RELEASE_PAGE = 100;
/**
 * Every WORKFLOW run created within RELEASE_WINDOW_MS of `now`, read page by page (`page(n)` answers one page of the
 * workflow's runs list), so toRelease sees every branch's newest run in its window. The release read one page of 100
 * before: on 5 Dec 2026, 119 runs were created between 07:08 and 08:55 UTC, so main's 08:55 release (run 47495998364)
 * never saw runs 47492541252 (#13496) and 47492364554 (#13611), both deferred at 07:14, and their seals failed closed
 * at 09:44 UTC, still waiting (project-state#2548). GitHub's list ends at 1000 runs per filter, which stops it too.
 */
export async function windowRuns(page, now = Date.now()) {
  const out = [];
  for (let n = 1; n <= 1000 / RELEASE_PAGE; n++) {
    const got = (await page(n))?.workflow_runs ?? [];
    out.push(...got);
    if (got.length < RELEASE_PAGE || got.some((r) => now - Date.parse(r?.created_at) > RELEASE_WINDOW_MS)) break;
  }
  return out;
}
/**
 * Why the seal waiting on deferred run `run` re-runs it itself, or null. Main's release reads only runs created within
 * RELEASE_WINDOW_MS, so a deferred run older than that is never let go by main, and a seal waiting on it failed closed
 * every hour, for good: #13221's run 47382776475, created and deferred on 4 Dec 2026, was still deferred on 6 Dec,
 * when main's release at 16:09 UTC (run 47669985342) let 0 runs go and seal job 146157283921 failed closed on it. It is
 * let go only when main's release can no longer see it and main is not waiting for runners (`main()`, mainWaiting), as
 * the release would: one seal, one run, so the cost stays bounded. Pure apart from `main`.
 */
export async function strandedWhy(run, main, now = Date.now()) {
  const age = now - Date.parse(run?.created_at);
  if (!(age > RELEASE_WINDOW_MS)) return null;
  if (await main()) return null;
  return `deferred run ${run.id} was created ${Math.round(age / 3600_000)} h ago, past the ${RELEASE_WINDOW_MS / 3600_000} h main's release reads, and main is not waiting for runners`;
}

/** mainWaiting over WORKFLOW's runs on main, queued or in progress: `list(path)` reads a repository-relative path. */
export async function readMainWaiting(list, jobsOf) {
  const lists = await Promise.all(
    ['queued', 'in_progress'].map((s) => list(`/actions/workflows/${WORKFLOW}/runs?branch=main&status=${s}&per_page=20`)),
  );
  return mainWaiting(
    lists.flatMap((l) => l?.workflow_runs ?? []),
    jobsOf,
  );
}

/** Why a pull request's pick can't be trusted: GitHub answers one read (`ask()`, a Response) that the hourly budget is spent. */
export async function budgetSpent(ask) {
  return isBudgetResponse(await ask()) ? "GitHub's hourly API budget is spent, so what this pull request touches couldn't be read" : null;
}

async function api(repo, path, token, method = 'GET') {
  const res = await githubFetch(`https://api.github.com/repos/${repo}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on ${path}: stopping, not retrying`);
  if (method !== 'GET') return res.status;
  if (res.status !== 200) throw new Error(`GitHub ${res.status} on ${path}`);
  return res.json();
}
const get = (repo, path, token) => api(repo, path, token);

/** Whether this run is deferred, once: { defer, why }. Never throws; an unreadable API lets the run go on. */
/**
 * Why this run defers, or null. `main()` is why main is waiting (mainWaiting), `cap()` why the dispatch cap is full
 * (dispatchBusy), or null when this is not a hand-dispatched full run. A re-run (`attempt` past 1) is one the release let
 * go once main's shards were queued, and main's shards are then exactly the jobs still waiting, so it doesn't wait for
 * main again (it would defer every time, and nothing would release it until the next main run). The cap still holds.
 * A targeted run (`targeted`) never waits for main either: main's wait is for full runs only. `budget()` (budgetSpent, a
 * pull request's run only) comes first and holds a re-run too: the pick is made afresh on each attempt.
 */
export async function deferWhy({ attempt = 1, main, cap = null, targeted = false, budget = null }) {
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
      budget:
        process.env.GITHUB_EVENT_NAME === 'pull_request'
          ? () =>
              budgetSpent(() =>
                githubFetch(`https://api.github.com/repos/${REPO}`, {
                  headers: { authorization: `Bearer ${GH_TOKEN}`, accept: 'application/vnd.github+json' },
                  signal: AbortSignal.timeout(30_000),
                }),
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

#!/usr/bin/env node
/**
 * The seal's verdict, posted by its own GitHub App as a check run named `CI merge seal` (project-state#4258).
 *
 * Every workflow token is GitHub Actions, so a check required from GitHub Actions can be posted by any workflow a pull
 * request adds (probe PRs #12446 and #12447, 2 Dec 2026). The App `intafaced-merge-seal` (APP_ID) is a source no
 * workflow token is: its key is a secret of the `merge-seal` environment, which only main may use, and only
 * merge-seal.yml's jobs read it, running the default branch's scripts and never a pull request's code. The ruleset can then
 * require `CI merge seal` from this App.
 *
 * GitHub judges the Actions seal by the newest merge-seal.yml run on the head (journey-seal.mjs recheckStep), its
 * latest attempt's start deciding (newerRun), so only that run writes the App's check: a run that a newer one on its head has replaced writes nothing, and an older run
 * can never leave its verdict as the App's newest. One App check per run (external_id = the run id):
 *   --open   the `now` job (attempt 1) and the start of every seal job, a re-run's included: an in_progress check on the
 *            head, so from the run's start, and from each re-judgment's, the App's newest `CI merge seal` there is
 *            unfinished and blocks, as a missing Actions seal does.
 *   --close  the `publish` job, once the seal job has finished: its result (JOB_STATUS: success, failure or cancelled;
 *            anything else fails).
 *   --prior  the `now` job, before it decides: whether the App has ever posted a seal check on the head, written to
 *            GITHUB_OUTPUT as `prior=true|false`. Only a head with none may wait for a spent budget's reset before
 *            deciding: on one sealed before (the same commit pushed again), that verdict would stand while it waited
 *            (project-state#4332). Any error writes nothing, so the step's caller reads it as not known: no wait.
 * Each writes the App's newest check on the head (write): this run's unfinished check when that is the newest, else a
 * new one. A run that appears while one writes makes the written check `cancelled` (write).
 *
 * What the App can't do: when it can't write at all (a key or GitHub outage), its last verdict on the head stands. The
 * Actions seal still says the current verdict, so the ruleset should keep requiring it beside the App's (#12570).
 * Neither changes the Actions verdict (continue-on-error in merge-seal.yml). A refusal or a limit is never retried.
 *
 * Every call is the App's, with its own hourly budget, the run list too: this repository is public, so it needs no actions
 * permission (probe run 47319446155). Read with the workflow token, a spent budget left the old verdict standing (#13213).
 *
 *   APP_TOKEN=<installation token> REPO=owner/name HEAD_SHA=<sha> RUN_ID=<id>
 *   RUN_URL=<url> [JOB_STATUS] node tooling/ci/seal-app-check.mjs --open | --close
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runJobs } from './run-jobs.mjs';

export const SEAL = 'CI merge seal';
export const APP_ID = 6023382;
export const APP_SLUG = 'intafaced-merge-seal';
export const WORKFLOW = 'merge-seal.yml';

const CONCLUSIONS = new Set(['success', 'failure', 'cancelled']);

/** The check run's conclusion for the seal job's result: success only for `success`, and a failure for anything unknown. */
export const conclusionOf = (jobStatus) => (CONCLUSIONS.has(jobStatus) ? jobStatus : 'failure');

const appSeals = (checkRuns) => (checkRuns ?? []).filter((c) => c?.name === SEAL && c?.app?.id === APP_ID);

/** The App's unfinished seal check run of this run on the head, newest first, or null. */
export function openCheckOf(checkRuns, runId) {
  return (
    appSeals(checkRuns)
      .filter((c) => c?.external_id === String(runId) && c?.status !== 'completed')
      .sort((a, b) => b.id - a.id)[0] ?? null
  );
}

/** When a run's latest attempt started: a re-run starts it again (GitHub sets run_started_at per attempt). */
const startOf = (r) => Date.parse(r?.run_started_at ?? r?.created_at ?? '') || 0;

/**
 * A newer merge-seal.yml run on the head than `runId`, which the Actions seal is judged by instead, or null. Newer is
 * the attempt that started later, not the higher id: a re-run of an older run (an input's `Start the seal`) writes the
 * newest Actions seal, so it must also close the App's (intafaced #12580, 2 Dec 2026: run 46953492051's attempt 2
 * opened the App check, then deferred its close to run 46953537942, whose seal had been skipped, and the check stayed
 * in progress). Ties, and runs whose start is unknown, fall back to the id.
 */
export function newerRun(runs, runId) {
  const seals = (runs ?? []).filter((r) => r?.event === 'pull_request_target');
  const mine = seals.find((r) => String(r?.id) === String(runId));
  const after = (r) => {
    const a = startOf(r);
    const b = startOf(mine);
    return mine && a && b && a !== b ? a > b : Number(r?.id) > Number(runId);
  };
  return seals.filter((r) => String(r?.id) !== String(runId) && after(r)).sort((a, b) => startOf(b) - startOf(a) || b.id - a.id)[0] ?? null;
}

const output = (runUrl, title) => ({
  title,
  summary: `The verdict of the \`${SEAL}\` job in ${runUrl}; its steps and errors are there.`,
});

/** A GitHub call: retried twice on a 5xx or a network error, never on a refusal or a limit. */
export function caller(token, { fetchFn = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  return async (method, path, body) => {
    let last;
    for (let i = 0; i < 3; i++) {
      if (i) await wait(5_000 * i);
      try {
        const res = await fetchFn(`https://api.github.com${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            accept: 'application/vnd.github+json',
            'x-github-api-version': '2022-11-28',
            'content-type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
        const text = await res.text();
        if (res.status >= 200 && res.status < 300) return text ? JSON.parse(text) : null;
        last = new Error(`GitHub ${res.status} on ${method} ${path}: ${text.slice(0, 200)}`);
        if (res.status < 500) throw last;
      } catch (e) {
        last = e;
        if (/^GitHub [1-4]\d\d /.test(e.message)) throw e;
      }
    }
    throw last;
  };
}

export const PUBLISH = "The seal's verdict from its App";

export const NOW = 'Does the seal wait for its inputs';

/**
 * Whether a finished run only waited, so it wrote no verdict and never will unless re-run: the run succeeded, its `now`
 * job succeeded, and its `publish` job was skipped. Anything else (a failed or cancelled run, a publisher queued or
 * running, jobs missing) may write or should decide, so it still stops an older run (review of #13941).
 */
export function onlyWaited(run, jobs) {
  if (run?.status !== 'completed' || run?.conclusion !== 'success' || !Array.isArray(jobs)) return false;
  const job = (name) => jobs.find((j) => j?.name === name);
  return job(NOW)?.conclusion === 'success' && job(PUBLISH)?.conclusion === 'skipped';
}

/**
 * The newer run that stops this one from writing, or null. A newer run that has only waited (onlyWaited: its seal decided
 * to wait, so `seal` and `publish` were skipped) wrote no verdict and never will
 * unless re-run, and a re-run starts later than this one, so it decides then: it stops nothing (intafaced #13884 and
 * #13843, 5 Dec 2026: run 47569949681's verdict deferred to waiting run 47570076655, already finished, and the App's
 * seal never closed, so two green armed PRs stayed blocked).
 */
async function superseded({ read, repo, sha, runId }) {
  const q = new URLSearchParams({ head_sha: sha, event: 'pull_request_target', per_page: '100' });
  let runs = (await read('GET', `/repos/${repo}/actions/workflows/${WORKFLOW}/runs?${q}`))?.workflow_runs;
  if (!Array.isArray(runs)) throw new Error(`${WORKFLOW} runs on ${sha}: not a list`);
  for (;;) {
    const newer = newerRun(runs, runId);
    if (!newer || newer.status !== 'completed' || newer.conclusion !== 'success') return newer;
    // The attempt the run list names, so a re-run started since can't lend its jobs; an unread list decides as before.
    const attempt = Number(newer.run_attempt) || 1;
    const jobs = await runJobs(`/repos/${repo}/actions/runs/${newer.id}/attempts/${attempt}/jobs`, (page) => read('GET', page)).catch(
      () => null,
    );
    if (!onlyWaited(newer, jobs)) return newer;
    runs = runs.filter((r) => r !== newer);
  }
}

async function listed({ call, repo, sha }) {
  const q = new URLSearchParams({ check_name: SEAL, app_id: String(APP_ID), filter: 'all', per_page: '100' });
  return appSeals((await call('GET', `/repos/${repo}/commits/${sha}/check-runs?${q}`))?.check_runs);
}

/**
 * Write `body` as the App's newest seal check on the head: this run's unfinished check when it is the newest, else a
 * new one. Then read the runs again: a run made while this one wrote is the one GitHub's Actions seal now follows, and
 * may already have written, so the check just written is set to `cancelled`, never left as a verdict that could stand
 * newer than that run's (review of #12570). That run's own steps then write after it. Returns the check's id.
 */
async function write({ call, read, repo, sha, runId, runUrl }, body) {
  const all = await listed({ call, repo, sha });
  const mine = openCheckOf(all, runId);
  const newest = all.reduce((m, c) => Math.max(m, Number(c.id)), 0);
  let id;
  if (mine && mine.id === newest) {
    await call('PATCH', `/repos/${repo}/check-runs/${mine.id}`, body);
    id = mine.id;
  } else id = (await call('POST', `/repos/${repo}/check-runs`, { name: SEAL, head_sha: sha, external_id: String(runId), ...body })).id;
  const newer = await superseded({ read, repo, sha, runId });
  if (newer)
    await call('PATCH', `/repos/${repo}/check-runs/${id}`, {
      status: 'completed',
      conclusion: 'cancelled',
      details_url: runUrl,
      output: output(runUrl, `Superseded by run ${newer.id}, which judges this head`),
    });
  return { id, newer };
}

/** --open: this run's check in progress, as the App's newest on the head. Returns its id, or a reason it wrote nothing. */
export async function open(ctx) {
  const newer = await superseded(ctx);
  if (newer) return { skipped: `run ${newer.id} is newer on this head and writes the App's check` };
  const { id, newer: late } = await write(ctx, {
    status: 'in_progress',
    details_url: ctx.runUrl,
    output: output(ctx.runUrl, 'The seal is judging this head'),
  });
  return late ? { skipped: `run ${late.id} started while this one wrote; check ${id} set to cancelled` } : { id };
}

/** --close: the seal job's result as the App's newest check on the head. Returns the conclusion, or a reason it wrote nothing. */
export async function close({ jobStatus, wait = (ms) => new Promise((r) => setTimeout(r, ms)), ...ctx }) {
  // A newer run still running may be one that only waits (its `now` job takes seconds): give it a minute to finish,
  // so a waiting run that ends meanwhile stops nothing (superseded) and this verdict is written.
  let newer = await superseded(ctx);
  for (let i = 0; ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(newer?.status) && i < 4; i++) {
    await wait(15_000);
    newer = await superseded(ctx);
  }
  if (newer) return { skipped: `run ${newer.id} is newer on this head and writes the App's check` };
  const conclusion = conclusionOf(jobStatus);
  const { id, newer: late } = await write(ctx, {
    status: 'completed',
    conclusion,
    details_url: ctx.runUrl,
    output: output(ctx.runUrl, conclusion === 'success' ? 'The seal passed' : `The seal ended: ${conclusion}`),
  });
  return late ? { skipped: `run ${late.id} started while this one wrote; check ${id} set to cancelled` } : { conclusion };
}

/** --prior: whether the App has posted any seal check on the head (its own budget, never the workflow token's). */
export async function prior({ call, repo, sha }) {
  return (await listed({ call, repo, sha })).length > 0;
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--prior') {
    const { APP_TOKEN, REPO, HEAD_SHA, GITHUB_OUTPUT } = process.env;
    if (!APP_TOKEN || !REPO || !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '') || !GITHUB_OUTPUT)
      throw new Error('seal-app-check --prior needs APP_TOKEN, REPO, HEAD_SHA and GITHUB_OUTPUT');
    const was = await prior({ call: caller(APP_TOKEN), repo: REPO, sha: HEAD_SHA });
    console.log(`${SEAL} from the App: ${was ? 'a check already stands on' : 'none yet on'} ${HEAD_SHA}`);
    return appendFileSync(GITHUB_OUTPUT, `prior=${was}\n`);
  }
  const { APP_TOKEN, REPO, HEAD_SHA, RUN_ID, RUN_URL, JOB_STATUS } = process.env;
  if (!['--open', '--close'].includes(mode) || !APP_TOKEN || !REPO || !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '') || !RUN_ID || !RUN_URL)
    throw new Error('seal-app-check needs --open or --close, and APP_TOKEN, REPO, HEAD_SHA, RUN_ID and RUN_URL');
  const ctx = { call: caller(APP_TOKEN), read: caller(APP_TOKEN), repo: REPO, sha: HEAD_SHA, runId: RUN_ID, runUrl: RUN_URL };
  const r = mode === '--open' ? await open(ctx) : await close({ ...ctx, jobStatus: JOB_STATUS });
  if (r.skipped) console.log(`${SEAL} from the App: nothing written, ${r.skipped}`);
  else if (r.id) console.log(`${SEAL} from the App: check run ${r.id} is in progress on ${HEAD_SHA}`);
  else console.log(`${SEAL} from the App: ${r.conclusion} on ${HEAD_SHA}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main().catch((e) => {
    console.error(`::warning title=${SEAL} from the App::${e.message}`);
    process.exit(1);
  });

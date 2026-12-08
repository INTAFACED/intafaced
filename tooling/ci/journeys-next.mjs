#!/usr/bin/env node
/**
 * Main's next journeys run starts as soon as a red one ends, when no other is coming.
 *
 * Why: main's Real-app journeys run only on a push, a schedule or a run by hand, and a red main holds the pull requests
 * that would push. So after a red run, with nothing queued behind it, main's journeys slot sat idle until the next merge
 * or the daily schedule, and every red step stayed red that long, a flaky one included, even when the code on main was
 * already fine. Replaying four.mjs's time to restore over the 30 days to 7 Dec 2026 (project-state#4535): of 14,885
 * minutes main's proven steps spent red, 3,706 had no main journeys run going; J-derivatives-01#7 was red 795 minutes
 * (run 12373, 26 Nov), 718 of them with no run at all, until the 20:45 UTC scheduled run passed it on the same commit.
 *
 * Main trust runs this after each Real-app journeys run on main (main-trust.yml post-merge). It starts one full run on
 * main (workflow_dispatch on main always runs the full suite, the owner decision of 2026-10-30) when all of these hold:
 *   - the run that just ended is red (`failure`) and is main's newest journeys run: no main run created after it has
 *     finished (a newer one is main's latest word, red or green);
 *   - no main journeys run is queued or going: one coming already proves main's next state, and main's runs share one
 *     group that never cancels a running run, so a start now would only wait behind it;
 *   - main's head has no full run by hand yet: at most one per head, so a step red on its own commit is run once more,
 *     never in a loop (the next push runs main again anyway).
 * It changes nothing about what counts: the new run is an ordinary full run on main, judged by the same verdict, and a
 * step that passes there only on its retry is still red (journey-verdict.mjs). It cancels nothing. A refused or failed
 * start is printed and the job goes on: main's next push runs the journeys as before.
 *
 *   node tooling/ci/journeys-next.mjs     (GITHUB_REPOSITORY, RUN_ID; DRY_RUN=1 starts nothing; GH_TOKEN in CI)
 * Its tests: tooling/ci/journeys-next.test.mjs.
 */
import { pathToFileURL } from 'node:url';
import { githubFetch, githubToken } from './github-fetch.mjs';

export const WORKFLOW = 'real-app-journeys.yml';
/** real-app-journeys.yml's run-name for a full run by hand (its `run-name` expression, on main or with no journeys). */
export const FULL_BY_HAND = 'Real-app journeys by hand, full';
/** A run in any of these is still coming: GitHub's statuses before `completed`. */
export const GOING = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);
const MAIN_EVENTS = new Set(['push', 'schedule', 'workflow_dispatch']);

/**
 * Whether to start main's next full run. `run` the journeys run that just ended, `runs` main's newest journeys runs
 * (GitHub's list, any order), `head` main's head commit. Returns { start: true } or { start: false, why }. Pure.
 */
export function decide({ run, runs, head }) {
  if (!run || run.head_branch !== 'main' || !MAIN_EVENTS.has(run.event)) return { start: false, why: 'not a run on main' };
  if (run.conclusion !== 'failure') return { start: false, why: `run ${run.id} ended ${run.conclusion}, not red` };
  if (!/^[0-9a-f]{40}$/.test(head ?? '')) return { start: false, why: "main's head was not read" };
  const onMain = (runs ?? []).filter((r) => r.id !== run.id && r.head_branch === 'main' && MAIN_EVENTS.has(r.event));
  const going = onMain.find((r) => GOING.has(r.status));
  if (going) return { start: false, why: `main's run ${going.id} (${going.status}, ${String(going.head_sha).slice(0, 10)}) is coming` };
  const newer = onMain.find(
    (r) =>
      r.status === 'completed' &&
      r.conclusion !== 'cancelled' &&
      r.conclusion !== 'skipped' &&
      Date.parse(r.created_at) > Date.parse(run.created_at),
  );
  if (newer) return { start: false, why: `main's newer run ${newer.id} already ended ${newer.conclusion}` };
  const byHand = onMain.find((r) => r.head_sha === head && r.event === 'workflow_dispatch' && (r.display_title ?? r.name) === FULL_BY_HAND);
  if (byHand || (run.head_sha === head && run.event === 'workflow_dispatch')) {
    return { start: false, why: `main's head ${head.slice(0, 10)} already had its full run by hand (${(byHand ?? run).id})` };
  }
  return { start: true };
}

async function gh(method, path, body) {
  const res = await githubFetch(`https://api.github.com${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(githubToken() ? { authorization: `Bearer ${githubToken()}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* a body that is not JSON stays text */
  }
  return { status: res.status, json, text };
}

/** Reads the run, main's runs and head through `call` (gh's shape), decides, and starts the run unless `dryRun`. */
export async function next({ repo, runId, call = gh, dryRun = false, log = console.log }) {
  const r = await call('GET', `/repos/${repo}/actions/runs/${runId}`);
  if (r.status !== 200)
    return (log(`journeys-next: run ${runId} was not read (${r.status}); main's next push runs the journeys`), { start: false });
  const list = await call('GET', `/repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=main&per_page=50`);
  const ref = await call('GET', `/repos/${repo}/git/ref/heads/main`);
  if (list.status !== 200 || ref.status !== 200) {
    return (log(`journeys-next: main's runs (${list.status}) or head (${ref.status}) were not read; nothing started`), { start: false });
  }
  const d = decide({ run: r.json, runs: list.json?.workflow_runs ?? [], head: ref.json?.object?.sha });
  if (!d.start) return (log(`journeys-next: nothing started: ${d.why}`), d);
  if (dryRun) return (log(`journeys-next: would start a full run on main (${ref.json.object.sha.slice(0, 10)}); DRY_RUN`), d);
  const s = await call('POST', `/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, { ref: 'main' });
  if (s.status !== 204) {
    log(`::warning::journeys-next: GitHub refused main's next full run (${s.status}): ${String(s.text).slice(0, 300)}`);
    return { start: false, why: `refused ${s.status}` };
  }
  log(
    `journeys-next: run ${runId} ended red with no main run coming, so main's next full run started on ${ref.json.object.sha.slice(0, 10)}`,
  );
  return d;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const repo = process.env.GITHUB_REPOSITORY,
    runId = process.env.RUN_ID;
  if (!repo || !runId) throw new Error('GITHUB_REPOSITORY and RUN_ID are required');
  await next({ repo, runId, dryRun: process.env.DRY_RUN === '1' });
}

#!/usr/bin/env node
/**
 * JOURNEYS REVERT: when main's Real-app journeys turn red, find the one merged pull request that did it and open its
 * revert (workflow: main-bisect.yml, the `Journeys revert` jobs). OWNER 249 (3): "a red main is reverted".
 *
 *   trigger  Main trust's post-merge job, after a Real-app journeys run on main: a step that passed in the run before
 *            and failed outright (every try on this commit, so never a pass on its retry) in this one. It dispatches the
 *            revert jobs at once, with the commit that passed, this one, this run and the broken steps. Waiting for the
 *            next full run as well cost a run of 40 to 55 minutes out of OWNER 180's 2 hours (bisect run 14: the revert
 *            opened 72 minutes after the first red finished). A flaky step never counts: the verdict sets it aside.
 *            A step new to main (absent from the run before) that fails outright on its first run, in a journey file
 *            the commits between the two runs added or changed, is reverted the same way (revertSteps' `changed`).
 *            A second look (rearm, intafaced #14658): a step still failing outright, with an open `regression` break
 *            issue and no live revert (one closed unmerged is not live), starts its first red's find again, at most
 *            REVERT_TRIES_MAX finds, then one give-up issue a journey (7 Dec 2026: #14471 closed, main red 18 hours).
 *   early    Main's own journeys run, beside its shards (real-app-journeys.yml `early-break`): reads each shard's report as
 *            its job ends and, on a step that passed in the run before and failed outright in that shard, starts the same
 *            revert jobs at once, before the other shards and the whole run end (plant 1, project-state #2065: its failing
 *            shard ended 7 minutes before its run). `trigger` at the run's end starts nothing a run already started.
 *   confirm  After each push to main (main-trust.yml `back`, after PR checks on the push): when it is a revert this
 *            opened, or any other change landing while main's newest finished journeys run is red (a fix, a person's
 *            revert), starts main-bisect.yml's `confirm` job, which runs the broken steps' journeys alone on main's new
 *            head in their own group, so the break shows as back in one journey's time instead of behind main's queue
 *            and a full run (Nino, 8 Dec 2026: "affected journeys first on main"). Main's full run still runs to its
 *            end, and a red there reopens the break. It cancels no main journeys run.
 *   back     The `confirm` job's result on each journey's break issue. It closes nothing: main trust closes the issue
 *            when main's full run passes the steps.
 *   spent    After each journeys run on main: an open revert whose failing steps all passed outright on a head that still
 *            holds the culprit and is past the red run's head is closed, as main no longer needs it (spentWhy).
 *   find     The commits between the good and the bad commit (first parent, oldest first). The red run must show the
 *            named steps failing outright on the bad commit, or nothing is reverted (a known-good state opens nothing).
 *            Only the commits whose changed files can reach a failing journey (journey-touch.mjs with the
 *            touched-journeys map: a full-suite path or a failing journey's file) stay, one commit in the range included.
 *            None left: no commit is blamed. Any left, even one: the probe job runs the failing journey files on them on a
 *            fresh stack (journeys-revert-probe.mjs) and blames only a commit where they fail there. A first red can be
 *            the stack's: of 23 main runs read on 11 Nov 2026 it fired on 4, and 2 cleared in the next run (3465, 3810).
 *            Run 3810's only reaching commit was an innocent one (#7275), so a lone candidate is probed too; its
 *            revert opens at once as a draft (`open` with DRAFT=1), not armed, so its CI runs beside the probe, and
 *            `withdraw` closes the draft when the probe or the control does not prove it.
 *   open     With an App token (FACTORY_APP_KEY, the `factory` environment: main only), so the revert's own CI and
 *            merge seal run: a branch `revert/auto-<sha10>` from the base holding `git revert <culprit>`, a pull request
 *            naming the red run, the failing steps and the culprit's pull request, squash auto-merge armed, and a
 *            comment on the culprit's pull request; a draft opened for it is made ready and armed instead. The token
 *            is never printed and is revoked when it ends.
 *
 * Never more than one pull request reverted per red. Never a revert of a revert (a subject starting `Revert`, or a
 * pull request from a revert/ branch). Never a push to the base: the revert goes through the normal seal. A revert that
 * doesn't apply cleanly, a merge commit, or a culprit that changed .github/workflows (the App token has no workflows
 * permission) gets a comment, not a pull request. A revert open and ready, or merged, on its branch stands; one closed
 * unmerged does not, so the branch is rebuilt (with a lease) and the revert opens again, until REVERT_TRIES_MAX closed
 * reverts and conflicts for that culprit, then one give-up issue a journey (intafaced #14658).
 *
 *   DRY_RUN=1: reads for real, prints each write instead of sending it
 *   (trigger) GH_TOKEN GITHUB_REPOSITORY WORKFLOW_ID RUN_ID HEAD_SHA
 *   (find)    GH_TOKEN GITHUB_REPOSITORY GOOD BAD STEPS RED_RUN BASE   (writes GITHUB_OUTPUT)
 *   (open)    FACTORY_APP_KEY GITHUB_REPOSITORY CULPRIT BASE RED_RUN STEPS [GH_TOKEN: reads main's newest journeys run]
 *             [DRAFT=1: open as a draft, not armed, and write `opened`]
 *   (withdraw) GH_TOKEN GITHUB_REPOSITORY PR REASON
 *   (early)   GH_TOKEN GITHUB_REPOSITORY WORKFLOW_ID RUN_ID HEAD_SHA
 *   (confirm) GH_TOKEN GITHUB_REPOSITORY HEAD_SHA SUBJECT
 *   (back)    GH_TOKEN GITHUB_REPOSITORY STEPS BAD BACK RUN_URL;  (confirm-files) STEPS BAD   (writes GITHUB_OUTPUT)
 *   (spent)   GH_TOKEN GITHUB_REPOSITORY RUN_ID
 */
import { runJobs } from './run-jobs.mjs';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JOURNEYS_ARTIFACT, JOURNEYS_WORKFLOW, stepStates } from './post-merge-trust.mjs';
import { journeyTouch } from './journey-touch.mjs';
import { SUBSCRIBES, loadMap, runsBehind } from './journey-reach-map.mjs';
import { gateFilesTouched } from '../scripts/gate-files.mjs';
import { parseJobs, parseTests } from './bisect-main.mjs';
import { AUTO_REVERT_AUTHOR, AUTO_REVERT_BRANCH } from './exact-revert.mjs';
import { BASELINE_PATH, moneyGuardAt } from './journey-verdict.mjs';
import { countCall } from './api-count.mjs';
import { afterReset, budgetLine, isBudgetResponse } from './api-budget.mjs';

const SHA = /^[0-9a-f]{40}$/;
const STEP = /^J-[a-z0-9-]+-\d+#\d+$/;
const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b/;
const BASE = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._/-]{1,200}$/;
export const REAL_APP = 'apps/customer/tests/real-app/';
/** The artifact real-app-journeys.yml keeps a push run's leave-out list in ("Keep the leave-out list"). */
export const LEAVE_OUT_ARTIFACT = 'real-app-journeys-leave-out';
export const MAX_COMMITS = 200;
export const BRANCH_PREFIX = 'revert/auto-';
/** The App token `open` writes with: intafaced only, never workflows. */
export const REVERT_TOKEN = { repositories: ['intafaced'], permissions: { contents: 'write', pull_requests: 'write' } };

// ── Pure parts ─────────────────────────────────────────────────────────────

/** Steps that failed outright in a Playwright report: a test of the step ended "unexpected" (failed every try). A
 *  step that passed only on its retry ("flaky") is not here. Returns Map key -> journey file. */
export function outrightFailures(report) {
  const out = new Map();
  const walk = (suite, file) => {
    const f = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      const m = STEP_TITLE.exec(spec.title ?? '');
      if (!m) continue;
      if ((spec.tests ?? []).some((t) => t.status === 'unexpected'))
        out.set(
          `${m[1]}#${Number(m[2])}`,
          String(spec.file ?? f ?? '')
            .split('/')
            .pop(),
        );
    }
    for (const child of suite.suites ?? []) walk(child, f);
  };
  for (const suite of report?.suites ?? []) walk(suite, suite.file);
  return out;
}

/** The outright state of each step: 'failed' when it failed outright, else what stepStates says, with 'failed' from a
 *  pass on the retry turned into 'flaky' (neither a pass nor a break). */
export function outrightStates(report) {
  const states = stepStates(report);
  const failed = outrightFailures(report);
  for (const [k, v] of states) if (v === 'failed' && !failed.has(k)) states.set(k, 'flaky');
  return states;
}

/** The steps to revert for, from the two newest runs' reports (oldest first): passed in `previous`, failed outright in
 *  `now`. Sorted. A step red in `previous` as well started its revert a run ago, so it never starts another.
 *  `changed` (the journey file names the commits between the two runs added or changed, or null): a step absent from
 *  `previous` that fails outright in `now`, in one of those files, is new to main and broke on its first run, so it takes
 *  the same revert; its culprit is the merge that brought it (14 Nov 2026: J-algo-dev-04 #3, new in #8371, failed on
 *  main's first run that held it and nothing started, as it had never passed before). A step that never passed in a file
 *  no commit between the runs touched is not reverted. */
export function revertSteps(previous, now, changed = null, leftOut = new Set(), unproven = new Set()) {
  const before = stepStates(previous);
  // A pass the run before gave ahead of the stricter test main's baseline names for that step (unprovenPasses) proved
  // nothing the step now asks: it counts as red there, as journey-verdict.mjs strongerPassesOnly reads it for main's
  // verdict (8 Dec 2026, intafaced #14703: J-derivatives-07 #6 #7, unbuilt since f5d9dee22d (#14444) by
  // project-state decision PR #4573, were compared with 65ef3c5f's pass from before #14444: finds no merge could answer).
  for (const key of unproven) if (before.get(key) === 'passed') before.set(key, 'failed');
  // A step the run before left out (journey-leave-out.mjs) was left out because it is unbuilt and failed in a recent run
  // on main: it counts as red there, as it would have been had it run. It is not new to main (15 Nov 2026, #8535:
  // J-agents-18 #5, red by name since #6990, was left out of run 43735359940; #8518 changed its file, so it ran again,
  // failed as it always does, and was taken for a new step that broke).
  for (const key of leftOut) if (!before.has(key)) before.set(key, 'failed');
  const failed = outrightFailures(now);
  return [...outrightStates(now)]
    .filter(([key, state]) => state === 'failed' && (before.get(key) === 'passed' || (!before.has(key) && changed?.has(failed.get(key)))))
    .map(([key]) => key)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/** Each step a journey baseline's text lists `unbuilt` after a stricter test (`strengthenedBy`, a full commit sha), as
 *  step key -> that sha. Pure; text it cannot read names none, so every pass counts (a find starts, never is skipped). */
export function strengthenedSteps(text) {
  try {
    const steps = JSON.parse(String(text ?? '')).steps;
    return new Map(
      (Array.isArray(steps) ? steps : [])
        .filter((e) => e?.state === 'unbuilt' && SHA.test(String(e?.strengthenedBy ?? '')))
        .map((e) => [String(e.step), e.strengthenedBy]),
    );
  } catch {
    return new Map();
  }
}

/** The steps among `strengthened` (strengthenedSteps) whose stricter test the commit `prevSha` lacks, read by
 *  `contains(strengthenedBy, prevSha)`: true, false or undefined (unread). An unread one keeps the pass, so the find
 *  still starts (fail closed, as strongerPassesOnly). */
export async function unprovenPasses(strengthened, prevSha, contains) {
  const out = new Set();
  const read = new Map(); // one compare per stricter commit, however many steps name it
  for (const [step, sha] of strengthened) {
    if (!read.has(sha)) read.set(sha, await contains(sha, prevSha));
    if (read.get(sha) === false) out.add(step);
  }
  return out;
}

/** The step keys a run's leave-out list (journey-leave-out.mjs testListText: `file › describe › title`, one per line)
 *  names. Pure. */
export function leftOutSteps(text) {
  const out = new Set();
  for (const line of String(text ?? '').split('\n')) {
    const m = STEP_TITLE.exec(line.split(' › ').at(-1)?.trim() ?? '');
    if (m) out.add(`${m[1]}#${Number(m[2])}`);
  }
  return out;
}

/** The journey file names (`J-x.pw.mjs`) among a compare's changed paths, added, changed or renamed to. Pure. */
export function journeyFilesChanged(files) {
  return new Set(
    (files ?? [])
      .filter((f) => f?.status !== 'removed')
      .map((f) => String(f?.filename ?? ''))
      .filter((f) => f.startsWith(REAL_APP) && f.endsWith('.pw.mjs'))
      .map((f) => f.split('/').pop()),
  );
}

export function parseSteps(text) {
  const steps = [
    ...new Set(
      String(text ?? '')
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ];
  const bad = steps.filter((s) => !STEP.test(s));
  if (bad.length) throw new Error(`not a journey step (J-x-01#2): ${bad.join(', ')}`);
  return steps.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/** Whether a commit's changed paths can reach any of the failing journey files. */
export function commitReaches(paths, failingFiles, reach, atHead) {
  const t = journeyTouch(paths, atHead, reach);
  if (t.mode === 'full') return { reaches: true, why: t.full[0] ? `${t.full[0].path}: ${t.full[0].why}` : 'full' };
  const hit = t.files.filter((f) => failingFiles.includes(f));
  return hit.length
    ? { reaches: true, why: `reaches ${hit.join(', ')}` }
    : { reaches: false, why: `${t.mode}: ${t.files.join(', ') || 'no journey'}` };
}

/**
 * What the commits (oldest first) leave: { none: why } | { probe: [sha] }, never a culprit unproven. `reachOf(sha)` says
 * whether that commit can reach a failing journey.
 */
export function narrow(commits, reachOf) {
  if (!commits.length) return { none: 'no commit lies between the good and the bad commit, so no commit broke it' };
  const lines = [];
  const kept = [];
  for (const sha of commits) {
    const r = reachOf(sha);
    lines.push(`\`${sha.slice(0, 10)}\`: ${r.reaches ? 'kept' : 'cannot reach the failing journeys'} (${r.why})`);
    if (r.reaches) kept.push(sha);
  }
  if (!kept.length) return { none: 'no commit in the range can reach the failing journeys', lines };
  return { probe: kept, lines };
}

/** The pull request number a squash commit's subject ends with, `(#123)`, or null. */
export const subjectPr = (subject) => Number(/\(#(\d+)\)\s*$/.exec(String(subject ?? ''))?.[1]) || null;

/** Why a commit must not be reverted automatically, or null. */
export function refuseRevert({ subject, parents, files, pr }) {
  if (/^revert\b/i.test(String(subject ?? '').trim())) return 'it is itself a revert, and a revert is never reverted automatically';
  if (pr?.head?.ref?.startsWith('revert/')) return `its pull request #${pr.number} came from a revert branch`;
  if (parents !== 1) return `it has ${parents} parents (a merge commit), and only a squash commit is reverted automatically`;
  if (files.some((f) => f.startsWith('.github/workflows/')))
    return 'it changed .github/workflows, which the revert token may not push; revert it by hand';
  return null;
}

export const revertBranch = (sha) => `${BRANCH_PREFIX}${sha.slice(0, 10)}`;

/** The revert pull request's title: no journey steps in it (the seal would hold the revert to steps the culprit added). */
/** The checks on main whose red a CI-style revert undoes (bisect-main.mjs, by test files, probed jobs or browser configs):
 *  what its title calls the check, and the workflow whose newest run on main says the check is back (spent). */
export const CHECK_REVERTS = {
  ci: { what: "main's CI", workflow: 'ci.yml' },
  money: { what: "main's Customer Money browser checks", workflow: 'customer-money-browser.yml' },
};

export function revertTitle({ prNumber, sha, files, redRun, kind = 'journeys' }) {
  const what = prNumber ? `#${prNumber}` : `\`${sha.slice(0, 10)}\``;
  const base = `Revert ${what}, which turned ${CHECK_REVERTS[kind]?.what ?? 'the Real-app journeys'} red (run ${redRun})`;
  return gateFilesTouched(files).length ? `ci: ${base.charAt(0).toLowerCase()}${base.slice(1)}` : base;
}

export function revertBody({ repo, sha, subject, prNumber, redRun, steps, base, failing, control = null }) {
  return [
    `Automatic revert by the revert on main (tooling/ci/journeys-revert.mjs, OWNER 249 (3): "a red main is reverted").`,
    '',
    `- Red run: https://github.com/${repo}/actions/runs/${redRun} on \`${base}\``,
    `- Failing: ${failing ?? steps.map((s) => `\`${s.replace('#', ' #')}\``).join(', ')}`,
    `- Culprit: ${prNumber ? `#${prNumber}` : 'no pull request found'}, commit \`${sha.slice(0, 10)}\` ${subject}`,
    ...(control
      ? [`- Control: \`${control.slice(0, 10)}\`, the last commit where these steps passed, passes again on the same kind of runner`]
      : []),
    '',
    `The commit was found between the last run where these steps passed and the run where they failed. This pull request is \`git revert ${sha.slice(0, 10)}\` and nothing else; it goes through the CI merge seal like any other and merges by itself. Don't close it to keep the change: main is green again only once it merges, and the change comes back in a new pull request with its fix.`,
    '',
    `Revert: once merged, the change returns in a new pull request with its fix (or \`git revert\` of this one).`,
  ].join('\n');
}

// ── GitHub ─────────────────────────────────────────────────────────────────

const API = 'https://api.github.com';

/** The stop for a 403 or 429 from GitHub: a refusal (a secondary limit, a missing permission) stops at once, no retry
 *  (AGENTS.md); the hourly budget spent says so (api-budget.mjs budgetLine). */
const refusal = (res, what) =>
  `GitHub ${res.status} on ${what}: stopping, not retrying${isBudgetResponse(res) ? `; ${budgetLine(res.headers.get('x-ratelimit-reset'))}` : ''}`;

/**
 * One GitHub call, asked once more after the reset when GitHub answers that the hourly budget is spent and the step allows
 * a wait (api-budget.mjs afterReset: API_BUDGET_WAIT_MIN, set on main-bisect.yml's steps). A spent budget is a limit to
 * wait out, not a refusal: run 47435779073's find (J-cex-spot-04#3, 4 Dec 2026 22:11 UTC) stopped on its first read
 * with the budget at 0, so no revert opened and the money step stayed red on main for hours, holding every pull request
 * (project-state#2548). Any other 403 or 429 is answered as before. Exported for its tests.
 */
export async function askGitHub(ask, { sleep, now } = {}) {
  const first = await ask();
  countCall(first);
  return afterReset(
    first,
    async () => {
      const again = await ask();
      countCall(again);
      return again;
    },
    { ...(sleep ? { sleep } : {}), ...(now ? { now } : {}) },
  );
}

export function client(token, deps = {}) {
  return async (method, path, body) => {
    if (process.env.DRY_RUN === '1' && method !== 'GET' && !path.endsWith('/access_tokens')) {
      console.log(`DRY_RUN ${method} ${path}${body ? `\n${JSON.stringify(body, null, 2)}` : ''}`);
      return { status: 0, json: null };
    }
    const res = await askGitHub(
      () =>
        fetch(path.startsWith('https://') ? path : `${API}${path}`, {
          method,
          headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            accept: 'application/vnd.github+json',
            'x-github-api-version': '2022-11-28',
            'content-type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
        }),
      deps,
    );
    const text = await res.text();
    // AGENTS.md: a 403 or 429 from GitHub is a stop. No retry, no loop (a spent budget waited once above, when allowed).
    if (res.status === 403 || res.status === 429) throw new Error(refusal(res, `${method} ${path.split('?')[0]}`));
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    return { status: res.status, json };
  };
}

/** The shard number in a shard job's or artifact's name, or null. Pure. */
export const shardOf = (name) =>
  Number(
    /^(?:Journeys \(shard (\d+) of \d+\)|real-app-journeys-shard-(\d+))$/
      .exec(String(name ?? ''))
      ?.slice(1)
      .find(Boolean),
  ) || null;

/** One report from several shards' reports: their suites side by side. Pure. */
export const joinReports = (reports) => ({ suites: reports.flatMap((r) => r?.suites ?? []) });

/** A JSON file of a run's journeys artifact, or null when it kept none. `partial` (a run still going): the reports its
 *  finished shards kept (real-app-journeys-shard-<n>), joined, when the run's own report is not there yet; `shards`
 *  reads only those shards' reports. */
async function runReport(gh, repo, runId, token, { partial = false, shards = null } = {}) {
  const { json } = await gh('GET', `/repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`);
  const live = (json?.artifacts ?? []).filter((a) => !a.expired);
  const artifact = shards ? null : live.find((a) => a.name === JOURNEYS_ARTIFACT);
  if (artifact) return artifactReport(artifact, runId, token);
  if (!partial && !shards) return null;
  const parts = live.filter((a) => shardOf(a.name) && (!shards || shards.includes(shardOf(a.name))));
  if (!parts.length) return null;
  const reports = [];
  for (const a of parts) reports.push(await artifactReport(a, runId, token));
  return reports.some(Boolean) ? joinReports(reports.filter(Boolean)) : null;
}

/** The step keys run `runId` left out (its `real-app-journeys-leave-out` artifact), or an empty set when it kept none: a
 *  run that left nothing out, or one before the list was kept. */
async function runLeftOut(gh, repo, runId, token) {
  const { json } = await gh('GET', `/repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`);
  const artifact = (json?.artifacts ?? []).find((a) => !a.expired && a.name === LEAVE_OUT_ARTIFACT);
  if (!artifact) return new Set();
  const res = await askGitHub(() => fetch(artifact.archive_download_url, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  if (res.status === 403 || res.status === 429) throw new Error(refusal(res, `the leave-out list of run ${runId}`));
  if (!res.ok) return new Set();
  const dir = mkdtempSync(join(tmpdir(), 'revert-'));
  try {
    const zip = join(dir, 'a.zip');
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    const entry = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })
      .split('\n')
      .find((e) => e.endsWith('leave-out.txt'));
    return entry ? leftOutSteps(execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 })) : new Set();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function artifactReport(artifact, runId, token) {
  const res = await askGitHub(() => fetch(artifact.archive_download_url, { headers: token ? { authorization: `Bearer ${token}` } : {} }));
  if (res.status === 403 || res.status === 429) throw new Error(refusal(res, `the artifact of run ${runId}`));
  if (!res.ok) return null;
  const dir = mkdtempSync(join(tmpdir(), 'revert-'));
  try {
    const zip = join(dir, 'a.zip');
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    const entry = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })
      .split('\n')
      .find((e) => e.endsWith('journeys/report.json') || e === 'report.json');
    return entry ? JSON.parse(execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8', maxBuffer: 256 * 2 ** 20 })) : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function summary(lines) {
  const text = `${lines.join('\n')}\n`;
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
function output(values) {
  const text = Object.entries(values)
    .map(([k, v]) => `${k}=${v}\n`)
    .join('');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text);
  else process.stdout.write(text);
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 }).trim();
const need = (env, ...keys) => {
  const missing = keys.filter((k) => !env[k]);
  if (missing.length) throw new Error(`${missing.join(', ')} required`);
};

// ── starting the revert once ──────────────────────────────────────────────────

/** main-bisect.yml's run-name for a journeys revert: `Main bisect <bad> <steps>`, so a second start can see the first. */
export const bisectTitle = (bad, steps) => `Main bisect ${bad} ${steps.join(',')}`;

/** The steps earlier main-bisect runs already started for `bad`, from their titles. Pure. */
export function coveredSteps(titles, bad) {
  const out = new Set();
  for (const t of titles ?? []) {
    const m = /^Main bisect ([0-9a-f]{40}) (\S+)$/.exec(String(t ?? ''));
    if (m && m[1] === bad) for (const step of m[2].split(',')) out.add(step);
  }
  return out;
}

// ── re-arming: main still red after its revert closed unmerged (intafaced #14658) ─────────────────────────────────

/** Tries the revert on main makes for one break before it stops and opens one issue (giveUpNotes): revert pull
 *  requests closed unmerged and reverts that conflicted, for one culprit; or find runs for one red step. 7 Dec 2026:
 *  revert #14471 closed at 12:04 UTC once later merges made it conflict, nothing opened another, and main stayed red
 *  for 18 hours. */
export const REVERT_TRIES_MAX = 3;

/** What the revert pull requests on one revert/auto- branch (newest first, any state) say. Pure. `ready`: one open and
 *  not a draft, which is live and blocks a new one; `draft`: one open as a draft, waiting for the probe and the control;
 *  `merged`: one merged; `closed`: how many closed unmerged once they were ready (a draft the probe withdrew is no
 *  try: it was never the cause). */
export function revertPullState(pulls) {
  const list = (pulls ?? []).filter((p) => String(p?.head?.ref ?? '').startsWith(BRANCH_PREFIX));
  return {
    ready: list.find((p) => p.state === 'open' && !p.draft) ?? null,
    draft: list.find((p) => p.state === 'open' && p.draft) ?? null,
    merged: list.find((p) => p.merged_at) ?? null,
    closed: list.filter((p) => p.state === 'closed' && !p.merged_at && !p.draft).length,
  };
}

/** The mark a conflicting revert leaves in its comment on the culprit's pull request, so the tries are counted. */
export const conflictMark = (sha) => `<!-- journeys-revert conflict ${sha} -->`;

/** How many times the revert of `sha` conflicted, from the culprit's pull request's comments ({ user, body }). Pure. */
export const conflictCount = (comments, sha) =>
  (comments ?? []).filter((c) => c?.user?.login === APP_LOGIN && String(c?.body ?? '').includes(conflictMark(sha))).length;

/**
 * The red steps to start the revert for again (trigger's second look): failing outright in `now`, not a new break
 * (`fresh`: revertSteps already starts those), with an open `regression` break issue for their journey (`regression`:
 * journey names), and no live revert naming them (`live`: steps on open, ready automatic reverts), nor one stopped
 * (`stopped`: journeys whose give-up issue is open). Sorted. Pure. On 7 Dec 2026 J-wallet-13 #1 to #4 failed in every
 * main run after #14471 closed, so revertSteps (passed before, failed now) never fired again.
 * `unbuilt`: steps main's journey baseline lists as `unbuilt` (baselineUnbuilt). They are red by an owner's listing with
 * their blocker named, not by a merge, so no find can trace them and none starts again (8 Dec 2026, intafaced #14704:
 * J-derivatives-27 #9 #10, unbuilt by project-state decision PR #4562, ran three finds that named no culprit and opened a
 * give-up issue whose closing would start them again).
 */
export function rearmSteps({ now, fresh = [], regression, live, stopped = new Set(), unbuilt = new Set() }) {
  const journey = (s) => s.split('#')[0];
  return [...outrightFailures(now).keys()]
    .filter((s) => !fresh.includes(s) && !unbuilt.has(s) && regression.has(journey(s)) && !live.has(s) && !stopped.has(journey(s)))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/** The step keys a journey baseline's text lists as `unbuilt`. Pure; text it cannot read lists none, so the rearm runs
 *  as it did before (it starts a find, never skips one). */
export function baselineUnbuilt(text) {
  try {
    const steps = JSON.parse(String(text ?? '')).steps;
    return new Set((Array.isArray(steps) ? steps : []).filter((e) => e?.state === 'unbuilt').map((e) => String(e.step)));
  } catch {
    return new Set();
  }
}

/**
 * How each re-armed step starts again, from main-bisect's runs ({ display_title, status }, newest first). Pure. A step
 * goes again on the newest find that named it (its `bad`, the red commit), so its red run and its passing run are known;
 * `busy` while such a run is still going; `spent` once REVERT_TRIES_MAX finds named it; `unknown` when none did (a red
 * no find started is the first trigger's, not this). Returns { groups: [{ bad, steps }], busy, spent, unknown }.
 */
export function rearmPlan(runs, steps) {
  const finds = (runs ?? [])
    .map((r) => ({ m: /^Main bisect ([0-9a-f]{40}) (\S+)$/.exec(String(r?.display_title ?? r?.name ?? '')), status: r?.status }))
    .filter((r) => r.m)
    .map((r) => ({ bad: r.m[1], steps: r.m[2].split(','), going: r.status !== 'completed' }));
  const out = { groups: [], busy: [], spent: [], unknown: [] };
  for (const step of steps) {
    const named = finds.filter((f) => f.steps.includes(step));
    if (!named.length) out.unknown.push(step);
    else if (named.some((f) => f.going)) out.busy.push(step);
    else if (named.length >= REVERT_TRIES_MAX) out.spent.push(step);
    else {
      const bad = named[0].bad;
      const group = out.groups.find((g) => g.bad === bad);
      if (group) group.steps.push(step);
      else out.groups.push({ bad, steps: [step] });
    }
  }
  return out;
}

/** The title of the one issue the revert on main opens for a journey when it stops trying (judge-down's way: one, none
 *  while one is open). */
export const GIVE_UP_PREFIX = 'Revert on main stopped: ';

/** The give-up issue for each journey of `steps`: why, and the culprit when one is named. Pure. */
export function giveUpNotes({ steps, why, culprit = null, redRunUrl = null }) {
  return journeysOf(steps).map((journey) => ({
    title: `${GIVE_UP_PREFIX}${journey}`,
    labels: ['regression'],
    body: [
      `The revert on main stopped trying for ${steps
        .filter((s) => s.split('#')[0] === journey)
        .map((s) => `\`${s.replace('#', ' #')}\``)
        .join(', ')}: ${why}.`,
      '',
      `- Culprit: ${culprit ?? 'not named'}`,
      ...(redRunUrl ? [`- Red run: ${redRunUrl}`] : []),
      '',
      `Main stays red on these steps until a person or a builder fixes it forward. Closing this issue lets the revert on main try again.`,
      '',
      `_Posted by tooling/ci/journeys-revert.mjs._`,
    ].join('\n'),
  }));
}

/** Opens each give-up issue that is not open yet (one per journey, never a second). */
async function openGiveUps(token, repo, notes) {
  if (!token) return ['- No issues token, so no give-up issue was opened.'];
  const gh = client(token);
  const lines = [];
  for (const note of notes) {
    const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${note.title}"`);
    const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
    const issue = (json?.items ?? []).find((i) => i.title === note.title);
    if (issue) {
      lines.push(`- ${note.title}: #${issue.number} is open already`);
      continue;
    }
    const made = await gh('POST', `/repos/${repo}/issues`, { title: note.title, body: note.body, labels: note.labels });
    lines.push(`- ${note.title}: opened #${made.json?.number}`);
  }
  return lines;
}

/** The journeys among `journeys` with an open issue titled `prefix` + journey. */
async function openIssuesFor(gh, repo, prefix, journeys, label = null) {
  const out = new Set();
  for (const journey of journeys) {
    const title = `${prefix}${journey}`;
    const q = encodeURIComponent(`repo:${repo} is:issue is:open${label ? ` label:${label}` : ''} in:title "${title}"`);
    const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
    if ((json?.items ?? []).some((i) => i.title === title)) out.add(journey);
  }
  return out;
}

/** Start the journeys revert for the steps no earlier run started for `bad`, one run a batch that fits GitHub's group
 *  limit (bisectDispatches). Returns `started`, the steps whose run started, and `missed`, those whose run failed to
 *  start; both empty when every step was already started. `again` (a re-arm, rearmPlan): only a run still going covers a
 *  step, since a finished one whose revert closed unmerged no longer stands for it. */
async function startRevert(gh, repo, { good, bad, steps, redRun, confirm = false, revertPr = null, settle = false, again = false }) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/main-bisect.yml/runs?per_page=50`);
  const runs = json?.workflow_runs ?? [];
  const titles = runs.filter((r) => !again || r.status !== 'completed').map((r) => r.display_title ?? r.name);
  const covered = confirm || settle ? new Set() : coveredSteps(titles, bad);
  const left = steps.filter((x) => !covered.has(x));
  if (!left.length) return { started: [], missed: [] };
  const started = [];
  const missed = [];
  for (const inputs of bisectDispatches({ good, bad, steps: left, redRun, confirm, revertPr, settle })) {
    const r = await gh('POST', `/repos/${repo}/actions/workflows/main-bisect.yml/dispatches`, { ref: 'main', inputs });
    (r.status === 204 || r.status === 0 ? started : missed).push(...inputs.journeys.split(','));
  }
  return { started, missed };
}

/** GitHub starts no run whose concurrency group passes this many characters: the run ends `failure` with no jobs
 *  (#9261, runs 44768303533 and 44768324557). */
export const BISECT_GROUP_MAX = 400;

/** main-bisect.yml's concurrency group for a journeys run's inputs (workflow-concurrency.test.mjs holds it to the
 *  workflow's own expression). Pure. */
export const bisectGroup = ({ confirm = '', base, bad, journeys }) =>
  `main-bisect-journeys${confirm === 'true' ? '-confirm' : confirm === 'settle' ? '-settle' : ''}-${base}-${bad}-${journeys}`;

/** The main-bisect.yml dispatches (their inputs) that start the journeys revert for `steps`: as few as fit, each
 *  within BISECT_GROUP_MAX, since the group holds its steps and an expression can neither measure nor hash them (#9283).
 *  A journey's steps stay in one run, so a settle opens one issue per journey; two runs that name the same culprit
 *  open one revert (its revert/auto- branch exists for the second). Pure. */
export function bisectDispatches({ good, bad, steps, redRun, confirm = false, revertPr = null, settle = false }) {
  const inputs = (list) => ({
    good,
    bad,
    journeys: list.join(','),
    red_run: String(redRun),
    base: 'main',
    ...(confirm ? { confirm: 'true', ...(revertPr ? { revert_pr: String(revertPr) } : {}) } : {}),
    ...(settle ? { confirm: 'settle' } : {}),
  });
  const fits = (list) => bisectGroup(inputs(list)).length <= BISECT_GROUP_MAX;
  // Whole journeys, in order of first mention; one too long for a run alone is split by step.
  const journeyOf = (step) => String(step).split('#')[0];
  const order = [...new Set(steps.map(journeyOf))];
  const parts = order.flatMap((j) => {
    const own = steps.filter((x) => journeyOf(x) === j);
    if (fits(own)) return [own];
    const split = [];
    for (const x of own) {
      const last = split.at(-1);
      if (last && fits([...last, x])) last.push(x);
      else split.push([x]);
    }
    return split;
  });
  const batches = [];
  for (const part of parts) {
    const last = batches.at(-1);
    if (last && fits([...last, ...part])) last.push(...part);
    else batches.push([...part]);
  }
  return batches.map(inputs);
}

/** A red no single merge explains is settled by running its steps alone on main's head (main-bisect.yml, confirm:
 *  settle). Returns startRevert's `started` and `missed`; every step is missed when main's head can't be read. */
async function startSettle(gh, repo, { steps, redRun }) {
  const { json } = await gh('GET', `/repos/${repo}/commits/main`);
  if (!SHA.test(json?.sha ?? '')) return { started: [], missed: steps };
  return startRevert(gh, repo, { good: json.sha, bad: json.sha, steps, redRun, settle: true });
}

/** The journey files the commits from `base` to `head` added or changed (revertSteps' `changed`), or null when the
 *  compare can't be read, so only steps that passed before count. */
async function changedBetween(gh, repo, base, head) {
  if (base === head) return new Set();
  const files = [];
  for (let page = 1; page <= 30; page++) {
    const { status, json } = await gh('GET', `/repos/${repo}/compare/${base}...${head}?per_page=100&page=${page}`);
    if (status !== 200 || !Array.isArray(json?.files)) return page === 1 ? null : journeyFilesChanged(files);
    files.push(...json.files);
    if (json.files.length < 100) break;
  }
  return journeyFilesChanged(files);
}

/** The steps whose pass on `prevSha` came before the stricter test the baseline on this checkout names for them
 *  (BASELINE_PATH, strengthenedSteps), read by one compare per such step. No baseline here names none. */
async function passesAheadOfStricter(gh, repo, prevSha) {
  let text = '';
  try {
    text = readFileSync(BASELINE_PATH, 'utf8');
  } catch {
    return new Set();
  }
  return unprovenPasses(strengthenedSteps(text), prevSha, async (sha, runSha) => {
    const { status, json } = await gh('GET', `/repos/${repo}/compare/${sha}...${runSha}`);
    if (status !== 200 || !json?.status) return undefined;
    return ['ahead', 'identical'].includes(json.status);
  });
}

/** Main's finished journeys runs before `run`, newest first (the runs post-merge-trust.mjs compares with). */
async function earlierRuns(gh, repo, workflowId, run) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/${workflowId}/runs?branch=main&status=completed&per_page=100`);
  return (json?.workflow_runs ?? [])
    .filter(
      (r) =>
        r.id !== run.id &&
        r.created_at < run.created_at &&
        ['push', 'workflow_dispatch', 'schedule'].includes(r.event) &&
        ['success', 'failure', 'timed_out'].includes(r.conclusion),
    )
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

/**
 * Whether main's newest finished journeys run has the failing steps back with the culprit in (stepsBack), read before a
 * revert opens. `{ close, why }`; anything unread leaves the revert needed, as `spent` leaves one open.
 */
async function backOnMain(gh, repo, { steps, culprit, redRun, token }) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=20`);
  const run = (json?.workflow_runs ?? [])
    .filter(
      (r) => ['push', 'workflow_dispatch', 'schedule'].includes(r.event) && ['success', 'failure', 'timed_out'].includes(r.conclusion),
    )
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  if (!run || !SHA.test(String(run.head_sha ?? ''))) return { close: false, why: 'none could be read' };
  const report = await runReport(gh, repo, run.id, token);
  if (!report) return { close: false, why: `run ${run.id} kept no journey report` };
  const holds = async (base) =>
    ['ahead', 'identical'].includes((await gh('GET', `/repos/${repo}/compare/${base}...${run.head_sha}`)).json?.status);
  const redHead = (await gh('GET', `/repos/${repo}/actions/runs/${redRun}`)).json?.head_sha;
  const d = stepsBack(steps, {
    states: outrightStates(report),
    holdsCulprit: await holds(culprit),
    pastRed: SHA.test(String(redHead ?? '')) ? await holds(redHead) : false,
  });
  return { close: d.close, why: `${run.run_number ?? run.id} on \`${run.head_sha.slice(0, 10)}\`: ${d.why}` };
}

// ── trigger ────────────────────────────────────────────────────────────────

async function trigger(env) {
  need(env, 'GITHUB_REPOSITORY', 'WORKFLOW_ID', 'RUN_ID', 'HEAD_SHA');
  const repo = env.GITHUB_REPOSITORY;
  const gh = client(env.GH_TOKEN);
  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${env.RUN_ID}`);
  if (!run?.created_at) throw new Error(`could not read run ${env.RUN_ID}`);
  if (run.head_branch !== 'main') return summary([`Journeys revert: run ${env.RUN_ID} is not on main; nothing to do.`]);
  // The same earlier runs post-merge-trust.mjs compares with: main's own finished runs before this one; a replaced
  // (cancelled) run is left out.
  const [prevRun] = await earlierRuns(gh, repo, env.WORKFLOW_ID, run);
  if (!prevRun) return summary(['Journeys revert: no earlier finished run on main; nothing to compare.']);
  const [now, prev] = [await runReport(gh, repo, run.id, env.GH_TOKEN), await runReport(gh, repo, prevRun.id, env.GH_TOKEN)];
  if (!now || !prev) return summary(['Journeys revert: one of the two runs kept no journey report; nothing is reverted.']);
  const steps = revertSteps(
    prev,
    now,
    await changedBetween(gh, repo, prevRun.head_sha, run.head_sha),
    await runLeftOut(gh, repo, prevRun.id, env.GH_TOKEN),
    await passesAheadOfStricter(gh, repo, prevRun.head_sha),
  );
  const fresh = await triggerFresh(gh, repo, { steps, run, prevRun });
  const again = await rearm(env, gh, repo, { now, fresh: steps });
  return fresh || again;
}

/** The first look: steps that passed in the run before and failed outright now start the revert. */
async function triggerFresh(gh, repo, { steps, run, prevRun }) {
  if (!steps.length)
    return summary([
      `Journeys revert: no step passed on \`${prevRun.head_sha.slice(0, 10)}\` (or came new in a journey file changed since) and then failed outright; nothing new to revert.`,
    ]);
  if (prevRun.head_sha === run.head_sha) {
    const { started, missed } = await startSettle(gh, repo, { steps, redRun: run.id });
    summary([
      `Journeys revert: ${steps.join(', ')} broke with no commit between the runs, so there is nothing to revert. ${started.length ? `Started the settle run: ${started.join(', ')} run alone on main's head.` : ''}${missed.length ? ` The settle run did not start for ${missed.join(', ')}.` : ''}`,
    ]);
    if (missed.length) return 1;
    return;
  }
  const { started, missed } = await startRevert(gh, repo, { good: prevRun.head_sha, bad: run.head_sha, steps, redRun: run.id });
  summary([
    `### Journeys revert`,
    '',
    `${steps.join(', ')} passed (or came new) on \`${prevRun.head_sha.slice(0, 10)}\` (run ${prevRun.id}) and failed outright on \`${run.head_sha.slice(0, 10)}\` (run ${run.id}).`,
    started.length || missed.length
      ? [
          started.length ? `Dispatched main-bisect.yml for ${started.join(', ')} to find the culprit and open its revert.` : '',
          missed.length ? `Dispatch failed for ${missed.join(', ')}.` : '',
        ]
          .filter(Boolean)
          .join(' ')
      : 'The early start (as the shards ended) already dispatched main-bisect.yml for these steps; nothing new.',
  ]);
  if (missed.length) return 1;
}

/**
 * The second look (intafaced #14658): a step still failing outright on main, whose journey has an open `regression`
 * break issue and no live revert, starts its find again on its first red (rearmPlan), so a revert closed unmerged, or
 * one that never opened, is tried again; after REVERT_TRIES_MAX finds it stops and opens one give-up issue a journey.
 */
async function rearm(env, gh, repo, { now, fresh }) {
  const red = [...outrightFailures(now).keys()].filter((s) => !fresh.includes(s));
  if (!red.length) return;
  const journeys = journeysOf(red);
  const regression = await openIssuesFor(gh, repo, BREAK_ISSUE_PREFIX, journeys, 'regression');
  if (!regression.size) return summary(['Journeys revert: no step still red has an open `regression` break issue; nothing to try again.']);
  const stopped = await openIssuesFor(gh, repo, GIVE_UP_PREFIX, [...regression]);
  const pulls = (await gh('GET', `/repos/${repo}/pulls?state=open&per_page=100`)).json ?? [];
  const live = new Set(
    pulls.filter((p) => String(p?.head?.ref ?? '').startsWith(BRANCH_PREFIX) && !p.draft).flatMap((p) => failingSteps(p.body)),
  );
  let baseline = '';
  try {
    baseline = readFileSync(BASELINE_PATH, 'utf8');
  } catch {
    // No checkout here: the rearm runs as before.
  }
  const steps = rearmSteps({ now, fresh, regression, live, stopped, unbuilt: baselineUnbuilt(baseline) });
  if (!steps.length)
    return summary([
      'Journeys revert: every step still red has a live revert, its give-up issue open, or is listed unbuilt in the baseline; nothing to try again.',
    ]);
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/main-bisect.yml/runs?per_page=100`);
  const plan = rearmPlan(json?.workflow_runs, steps);
  const lines = ['### Journeys revert: still red with no live revert', ''];
  if (plan.busy.length) lines.push(`- Still being found: ${plan.busy.join(', ')}.`);
  if (plan.unknown.length) lines.push(`- No find ever named ${plan.unknown.join(', ')}, so there is no first red to start from.`);
  let failed = false;
  for (const { bad, steps: group } of plan.groups) {
    // The first red: main's journeys run on `bad`; the passing run is the one before it.
    const runs = (await gh('GET', `/repos/${repo}/actions/workflows/${env.WORKFLOW_ID}/runs?branch=main&head_sha=${bad}&per_page=20`)).json
      ?.workflow_runs;
    const redRun = (runs ?? []).find((r) => r.conclusion === 'failure' && ['push', 'workflow_dispatch', 'schedule'].includes(r.event));
    const [goodRun] = redRun ? await earlierRuns(gh, repo, env.WORKFLOW_ID, redRun) : [];
    if (!goodRun) {
      lines.push(`- ${group.join(', ')}: the red run on \`${bad.slice(0, 10)}\` or the run before it can't be read.`);
      continue;
    }
    const { started, missed } = await startRevert(gh, repo, { good: goodRun.head_sha, bad, steps: group, redRun: redRun.id, again: true });
    if (started.length) lines.push(`- Started the find again for ${started.join(', ')} on red run ${redRun.id}.`);
    if (missed.length) {
      lines.push(`- The find did not start for ${missed.join(', ')}.`);
      failed = true;
    }
  }
  if (plan.spent.length)
    lines.push(
      ...(await openGiveUps(
        env.GH_TOKEN,
        repo,
        giveUpNotes({ steps: plan.spent, why: `${REVERT_TRIES_MAX} finds ran for them and main is still red with no live revert` }),
      )),
    );
  summary(lines);
  return failed ? 1 : undefined;
}

// ── find ───────────────────────────────────────────────────────────────────

async function find(env) {
  need(env, 'GITHUB_REPOSITORY', 'GOOD', 'BAD', 'STEPS', 'RED_RUN', 'BASE');
  const repo = env.GITHUB_REPOSITORY;
  if (!SHA.test(env.GOOD) || !SHA.test(env.BAD)) throw new Error('GOOD and BAD must be full commit shas');
  if (!BASE.test(env.BASE)) throw new Error('BASE is not a branch name');
  if (!/^\d+$/.test(env.RED_RUN)) throw new Error('RED_RUN must be a run id');
  const asked = parseSteps(env.STEPS);
  const gh = client(env.GH_TOKEN);
  // `untraced`: a confirmed red that names no single merge (OWNER 289 item 6), so settle-early starts the settle run.
  const none = (why, lines = [], untraced = false) => {
    summary(['### Journeys revert: nothing reverted', '', why, ...(lines.length ? ['', ...lines.map((l) => `- ${l}`)] : [])]);
    output({
      culprit: '',
      probe: 'false',
      ...(untraced ? { unknown: why.replace(/\s+/g, ' ').slice(0, 300), steps: steps.join(',') } : {}),
    });
  };

  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${env.RED_RUN}`);
  if (run?.name !== JOURNEYS_WORKFLOW) return none(`Run ${env.RED_RUN} is not a ${JOURNEYS_WORKFLOW} run.`);
  if (run.head_sha !== env.BAD)
    return none(`Run ${env.RED_RUN} ran \`${run.head_sha?.slice(0, 10)}\`, not the bad commit \`${env.BAD.slice(0, 10)}\`.`);
  if (run.head_branch !== env.BASE) return none(`Run ${env.RED_RUN} ran on \`${run.head_branch}\`, not \`${env.BASE}\`.`);
  // A run still going (the early start, as its shards end): the reports its finished shards kept.
  const report = await runReport(gh, repo, env.RED_RUN, env.GH_TOKEN, { partial: run.status !== 'completed' });
  if (!report) return none(`Run ${env.RED_RUN} kept no journey report.`);
  const failed = outrightFailures(report);
  const steps = asked.filter((s) => failed.has(s));
  if (!steps.length) return none(`None of ${asked.join(', ')} failed outright in run ${env.RED_RUN}: a known-good state opens no revert.`);
  const files = [...new Set(steps.map((s) => failed.get(s)).filter(Boolean))].sort();

  git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${env.BASE}:refs/remotes/origin/${env.BASE}`);
  try {
    git('merge-base', '--is-ancestor', env.GOOD, env.BAD);
  } catch {
    return none(`\`${env.GOOD.slice(0, 10)}\` is not an ancestor of \`${env.BAD.slice(0, 10)}\`.`);
  }
  const commits = git('rev-list', '--first-parent', '--reverse', `${env.GOOD}..${env.BAD}`).split('\n').filter(Boolean);
  if (commits.length > MAX_COMMITS) return none(`${commits.length} commits lie between them, more than ${MAX_COMMITS}.`, [], true);

  let reach = null;
  const map = loadMap();
  if (map) {
    const { json: runs } = await gh(
      'GET',
      `/repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=30`,
    );
    const atBad = new Set(
      git('ls-tree', '--name-only', `${env.BAD}:${REAL_APP.slice(0, -1)}`)
        .split('\n')
        .filter((f) => f.endsWith('.pw.mjs')),
    );
    reach = {
      map,
      behind: runsBehind(map, runs?.workflow_runs, repo),
      journeyFiles: atBad,
      subscribes: (p) => {
        try {
          return SUBSCRIBES.test(git('show', `${env.BAD}:${p}`));
        } catch {
          return false;
        }
      },
    };
  }
  const atHead = (p) => {
    try {
      git('cat-file', '-e', `${env.BAD}:${p}`);
      return true;
    } catch {
      return false;
    }
  };
  const result = narrow(commits, (sha) =>
    commitReaches(git('diff-tree', '--no-commit-id', '--name-only', '-r', sha).split('\n').filter(Boolean), files, reach, atHead),
  );
  const head = [
    '### Journeys revert',
    '',
    `Failing outright in [run ${env.RED_RUN}](https://github.com/${repo}/actions/runs/${env.RED_RUN}): ${steps.join(', ')} (${files.join(', ')}).`,
    `Commits between \`${env.GOOD.slice(0, 10)}\` and \`${env.BAD.slice(0, 10)}\`: ${commits.length}.`,
    ...(result.lines?.length ? ['', ...result.lines.map((l) => `- ${l}`)] : []),
    '',
  ];
  if (result.none) return none(result.none, result.lines, true);
  summary([...head, `${result.probe.length} commit(s) can reach them: the probe runs ${files.join(', ')} on them.`]);
  // `lone`: one candidate, so its revert opens as a draft at once (main-bisect.yml revert-draft) and its CI runs while the
  // probe and the control do; it becomes ready, armed, only once they name it (intafaced #14658).
  output({
    culprit: '',
    probe: 'true',
    candidates: result.probe.join(' '),
    files: files.join(' '),
    steps: steps.join(','),
    lone: result.probe.length === 1 ? result.probe[0] : '',
  });
}

// ── open ───────────────────────────────────────────────────────────────────

/** What failed, as the revert's comments and body say it: journey steps, or a CI run's test files and jobs. Pure. */
export function failingText({ kind, steps = [], tests = [], jobs = [] }) {
  if (!CHECK_REVERTS[kind]) return steps.map((s) => `\`${s.replace('#', ' #')}\``).join(', ');
  return [...tests.map((t) => `\`${t}\``), ...jobs.map((j) => `the ${j} job`)].join(', ');
}

// ── the break issue (OWNER 289 item 6) ────────────────────────────────────────

/**
 * Main trust's one issue per broken journey (post-merge-trust.mjs journeyIssueTitle). A revert starts on the first red
 * and main trust opens the issue on the second, so the revert opens that same issue when it is not there yet, labelled
 * from the moment it exists; main trust then comments on it, and there is never a second one.
 */
export const BREAK_ISSUE_PREFIX = 'Journey broken on main: ';
export const UNKNOWN_LABEL = 'main-unknown-red';

/** The journeys of the failing steps, each once, in their order. Pure. */
export function journeysOf(steps) {
  return [...new Set(steps.map((s) => s.split('#')[0]))];
}

/**
 * What goes on each failing journey's break issue: the revert's link and `regression`; when the culprit's `git revert`
 * conflicts (`conflict`: its pull request's link or sha), that and `regression`, for the culprit is named but nothing is
 * resolved by hand (the programme lead's rule, 13 Nov 2026); or, when the red traces to no single merge, why and
 * `main-unknown-red` (a builder takes only that while it is open: project-state BUILDER.md). Pure.
 */
export function breakIssueNotes({ steps, revertUrl, conflict, reason, redRunUrl }) {
  const named = Boolean(revertUrl || conflict);
  return journeysOf(steps).map((journey) => ({
    title: `${BREAK_ISSUE_PREFIX}${journey}`,
    labels: named ? ['regression'] : [UNKNOWN_LABEL],
    // Only a traced red opens its issue: an untraced one may be the stack's own, and main-unknown-red stops every builder.
    opens: named,
    body:
      conflict && !revertUrl
        ? `The revert on main traced this break ([red run](${redRunUrl})) to ${conflict}, but its \`git revert\` conflicts with main, so no revert was opened and none is resolved by hand: fix it forward. When the steps pass again on main, this issue closes itself.\n\n<!-- steps: ${steps.filter((s) => s.split('#')[0] === journey).join(', ')} -->\n_Posted by tooling/ci/journeys-revert.mjs._`
        : revertUrl
          ? `The revert on main opened ${revertUrl} for this break ([red run](${redRunUrl})). When it merges and the steps pass again on main, this issue closes itself.\n\n<!-- steps: ${steps.filter((s) => s.split('#')[0] === journey).join(', ')} -->\n_Posted by tooling/ci/journeys-revert.mjs._`
          : `The revert on main traced this red ([red run](${redRunUrl})) to no single merge: ${reason}. Nothing was reverted, so a person or a builder finds the cause.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
  }));
}

/** Comments on and labels each note's open break issue with the workflow's own token, or opens it where the note says. */
async function noteBreakIssues(token, repo, notes) {
  if (!token) return ['- No issues token, so no break issue was noted.'];
  const gh = client(token);
  const lines = [];
  for (const note of notes) {
    const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${note.title}"`);
    const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
    const issue = (json?.items ?? []).find((i) => i.title === note.title);
    if (!issue) {
      if (!note.opens) {
        lines.push(`- ${note.title}: no open issue, so none is noted (main trust opens it)`);
        continue;
      }
      const made = await gh('POST', `/repos/${repo}/issues`, { title: note.title, body: note.body, labels: note.labels });
      lines.push(`- ${note.title}: opened #${made.json?.number} (${note.labels.join(', ')})`);
      continue;
    }
    await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: note.body });
    if (note.labels.length) await gh('POST', `/repos/${repo}/issues/${issue.number}/labels`, { labels: note.labels });
    lines.push(`- #${issue.number}: ${note.labels.join(', ') || 'noted'}`);
  }
  return lines;
}

/** A confirmed journeys red (revert-find named its steps): start the settle run at once, beside the probe and the control
 *  (main-bisect.yml settle-early). Only when it can't start does each journey's break issue open, as `main-unknown-red`. */
async function settle(env) {
  need(env, 'GITHUB_REPOSITORY', 'STEPS', 'RED_RUN', 'REASON');
  if (!/^\d+$/.test(env.RED_RUN)) throw new Error('RED_RUN must be a run id');
  const repo = env.GITHUB_REPOSITORY;
  const reason = String(env.REASON);
  const steps = parseSteps(env.STEPS);
  const { started, missed: unstarted } = await startSettle(client(env.GH_TOKEN), repo, { steps, redRun: env.RED_RUN });
  const ran = `Started the settle run: ${started.join(', ')} run alone on main's head. Passing, each gets a \`flaky\` issue unless the probe names a merge; failing again, its journey gets a \`regression\` issue.`;
  // The steps whose run did not start (all of them, or a batch: bisectDispatches) get their break issues now.
  if (!unstarted.length) return summary(['### Journeys revert: the steps run alone on main', '', reason, '', ran]);
  const notes = breakIssueNotes({
    steps: unstarted,
    reason: `${reason.slice(0, 300)}; and the run of the steps alone on main's head did not start`,
    redRunUrl: `https://github.com/${repo}/actions/runs/${env.RED_RUN}`,
  }).map((n) => ({ ...n, opens: true }));
  summary([
    '### Journeys revert: the steps run alone on main',
    '',
    reason,
    '',
    ...(started.length ? [ran, ''] : []),
    ...(await noteBreakIssues(env.GH_TOKEN, repo, notes)),
  ]);
  return 1;
}

/** The automatic revert opened for red run `redRun`, among pull requests (newest first): one the App opened on a
 *  revert/auto- branch, open and ready or merged, whose body names that run. A revert closed unmerged is no longer the
 *  cause, and a draft is not yet one (the probe may withdraw it). Pure. */
export function revertForRun(pulls, redRun) {
  return (
    (pulls ?? []).find(
      (p) =>
        p?.user?.login === APP_LOGIN &&
        String(p?.head?.ref ?? '').startsWith(BRANCH_PREFIX) &&
        ((p.state === 'open' && !p.draft) || p.merged_at) &&
        new RegExp(`/actions/runs/${redRun}\\b`).test(String(p.body ?? '')),
    ) ?? null
  );
}

/** Whether an issue's texts ({ user, body }) hold the workflow's settle record for red run `redRun`. Pure. */
export function settledFor(texts, redRun) {
  return (texts ?? []).some((t) => t?.user?.login === 'github-actions[bot]' && parseSettle(t.body)?.red_run === Number(redRun));
}

/** A merge was named after the settle passed: close each step's open `flaky` issue that this red's settle opened. */
async function closeSettledFlaky(token, repo, { steps, redRun, revertUrl }) {
  if (!token) return ['- No issues token, so no flaky issue was checked.'];
  const gh = client(token);
  const lines = [];
  for (const step of steps) {
    const title = flakyStepTitle(step);
    const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
    const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
    const issue = (json?.items ?? []).find((i) => i.title === title);
    if (!issue) continue;
    const { json: comments } = await gh('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
    if (!settledFor([issue, ...(comments ?? [])], redRun)) continue;
    await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, {
      body: `The revert on main has since named the merge that broke this step in the same red and opened ${revertUrl}. The step is broken, not flaky: its journey's break issue tracks it, so this one closes.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
    });
    await gh('PATCH', `/repos/${repo}/issues/${issue.number}`, { state: 'closed', state_reason: 'not_planned' });
    lines.push(`- Closed #${issue.number}: ${title} (a merge was named)`);
  }
  return lines;
}

/** The error `open` ends with: the earlier one, kept whole, and the revoke's problem beside it. A throw inside
 *  `finally` would replace the earlier error, so the reason the revert failed would be lost. Pure. */
export function afterRevoke(earlier, problem) {
  if (!problem) return earlier ?? null;
  if (!earlier) return new Error(problem);
  return new Error(`${earlier.message}; and ${problem}`, { cause: earlier });
}

async function open(env) {
  const revoke = { problem: null };
  let failed = null;
  let out;
  try {
    out = await openRevert(env, revoke);
  } catch (e) {
    failed = e;
  }
  const err = afterRevoke(failed, revoke.problem);
  if (err) throw err;
  return out;
}

async function openRevert(env, revoke) {
  const kind = Object.hasOwn(CHECK_REVERTS, env.KIND) ? env.KIND : 'journeys';
  const check = kind !== 'journeys';
  need(env, 'GITHUB_REPOSITORY', 'CULPRIT', 'BASE', 'RED_RUN', ...(check ? [] : ['STEPS']));
  const repo = env.GITHUB_REPOSITORY;
  if (!SHA.test(env.CULPRIT)) throw new Error('CULPRIT must be a full commit sha');
  if (!BASE.test(env.BASE) || !/^\d+$/.test(env.RED_RUN)) throw new Error('BASE or RED_RUN is malformed');
  const steps = check ? [] : parseSteps(env.STEPS);
  const tests = check ? parseTests(env.TESTS) : [];
  const jobs = check ? parseJobs(env.JOBS) : [];
  if (check && !tests.length && !jobs.length) throw new Error('a CI revert needs the failing TESTS or JOBS');
  const what = { ci: 'CI', money: 'Customer Money browser checks' }[kind] ?? 'Real-app journeys';
  const sha = env.CULPRIT;
  const branch = revertBranch(sha);
  git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${env.BASE}:refs/remotes/origin/${env.BASE}`);
  try {
    git('merge-base', '--is-ancestor', sha, `origin/${env.BASE}`);
  } catch {
    return summary([`Journeys revert: \`${sha.slice(0, 10)}\` is not on \`${env.BASE}\` any more; nothing reverted.`]);
  }
  const subject = git('log', '-1', '--format=%s', sha);
  const parents = git('log', '-1', '--format=%P', sha).split(' ').filter(Boolean).length;
  const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', '-m', '--first-parent', sha).split('\n').filter(Boolean);

  const { mintToken } = await import('./app-token.mjs');
  const dry = process.env.DRY_RUN === '1';
  if (!dry) need(env, 'FACTORY_APP_KEY');
  const token = dry ? env.GH_TOKEN : await mintToken({ pem: env.FACTORY_APP_KEY, repo, spec: REVERT_TOKEN });
  if (token && !dry) console.log(`::add-mask::${token}`);
  const gh = client(token);
  try {
    // The culprit's pull request: the subject's (#n) when that pull request merged as this commit, else the API's.
    let pr = null;
    const n = subjectPr(subject);
    if (n) {
      const { json } = await gh('GET', `/repos/${repo}/pulls/${n}`);
      if (json?.merge_commit_sha === sha) pr = json;
    }
    if (!pr) {
      const { json } = await gh('GET', `/repos/${repo}/commits/${sha}/pulls`);
      pr = (json ?? []).find((p) => p.merge_commit_sha === sha) ?? null;
    }
    const comment = async (body) => pr && (await gh('POST', `/repos/${repo}/issues/${pr.number}/comments`, { body }));
    const runUrl = `https://github.com/${repo}/actions/runs/${env.RED_RUN}`;
    const stepText = failingText({ kind, steps, tests, jobs });

    const refused = refuseRevert({ subject, parents, files, pr });
    if (refused) {
      await comment(
        `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and the revert on main found this pull request's commit \`${sha.slice(0, 10)}\` as the cause. It opened no revert: ${refused}. Fix it forward or revert it by hand.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
      );
      return summary([`Journeys revert: no revert of \`${sha.slice(0, 10)}\`: ${refused}.`]);
    }
    // What this culprit's revert branch already holds (intafaced #14658): a ready revert open or merged stands; a draft
    // opened right after the find waits for the probe and the control; one closed unmerged no longer stands, so the
    // revert opens again on the same branch, up to REVERT_TRIES_MAX tries with its conflicts, then one give-up issue.
    const draftMode = env.DRAFT === '1';
    const owner = repo.split('/')[0];
    const state = revertPullState(
      (await gh('GET', `/repos/${repo}/pulls?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=100`)).json,
    );
    if (state.ready) return summary([`Journeys revert: #${state.ready.number} is open on \`${branch}\` already; nothing new.`]);
    if (state.merged) return summary([`Journeys revert: #${state.merged.number} on \`${branch}\` merged already; nothing new.`]);
    if (state.draft && draftMode) return summary([`Journeys revert: the draft #${state.draft.number} is open already; nothing new.`]);
    if (!state.draft) {
      const conflicts = pr ? conflictCount((await gh('GET', `/repos/${repo}/issues/${pr.number}/comments?per_page=100`)).json, sha) : 0;
      if (state.closed + conflicts >= REVERT_TRIES_MAX) {
        // The draft comes before the probe proves the culprit, so only the ready path gives up on it.
        if (draftMode)
          return summary([
            `Journeys revert: no draft for \`${sha.slice(0, 10)}\`: its revert was tried ${state.closed + conflicts} times; the probe decides.`,
          ]);
        const why = `its revert was tried ${state.closed + conflicts} times (${state.closed} closed unmerged, ${conflicts} conflicting with \`${env.BASE}\`)`;
        const lines =
          kind === 'journeys' && !dry
            ? await openGiveUps(
                env.ISSUES_TOKEN,
                repo,
                giveUpNotes({ steps, why, culprit: `${pr ? `#${pr.number}, ` : ''}commit \`${sha.slice(0, 10)}\``, redRunUrl: runUrl }),
              ).catch((e) => [`- Give-up issue not opened: ${e.message}`])
            : [];
        return summary([`Journeys revert: no revert of \`${sha.slice(0, 10)}\`: ${why}, the most.`, ...lines]);
      }
    }
    // The probe and the control take a while: a fix forward may have landed and passed the steps on main since the red
    // run (intafaced #9482, armed after #9483 fixed J-identity-10 #1). Then nothing opens (project-state#3637).
    if (kind === 'journeys' && env.GH_TOKEN) {
      const back = await backOnMain(client(env.GH_TOKEN), repo, { steps, culprit: sha, redRun: env.RED_RUN, token: env.GH_TOKEN });
      if (back.close) {
        if (state.draft) await gh('PATCH', `/repos/${repo}/pulls/${state.draft.number}`, { state: 'closed' });
        await comment(
          `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and the revert on main found this pull request's commit \`${sha.slice(0, 10)}\` as the cause, but main's newest journeys run ${back.why}. No revert was opened${state.draft ? ` (its draft #${state.draft.number} is closed)` : ''}.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
        );
        return summary([`Journeys revert: no revert of \`${sha.slice(0, 10)}\`: main's newest journeys run ${back.why}.`]);
      }
      summary([`Journeys revert: main's newest finished journeys run leaves the revert needed (${back.why}).`]);
    }

    const body = revertBody({
      repo,
      sha,
      subject,
      prNumber: pr?.number,
      redRun: env.RED_RUN,
      steps,
      base: env.BASE,
      failing: stepText,
      control: SHA.test(env.CONTROL ?? '') ? env.CONTROL : null,
    });
    const title = revertTitle({ prNumber: pr?.number, sha, files, redRun: env.RED_RUN, kind });
    let number;
    let nodeId;
    if (state.draft) {
      // The probe and the control named it: the draft opened right after the find becomes ready, the control in its body.
      number = state.draft.number;
      nodeId = state.draft.node_id;
      await gh('PATCH', `/repos/${repo}/pulls/${number}`, { body });
      if (!dry) {
        const r = await gh('POST', '/graphql', {
          query: 'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }',
          variables: { id: nodeId },
        });
        if (r.json?.errors?.length || r.json?.data?.markPullRequestReadyForReview?.pullRequest?.isDraft !== false)
          throw new Error(
            `could not mark the draft #${number} ready: ${String(r.json?.errors?.[0]?.message ?? `HTTP ${r.status}`).slice(0, 200)}`,
          );
      }
    } else {
      // A branch left by a revert closed unmerged is rebuilt from the base; the lease keeps any push made since it was read.
      const exists = await gh('GET', `/repos/${repo}/branches/${encodeURIComponent(branch)}`);
      const lease = exists.status === 200 ? String(exists.json?.commit?.sha ?? '') : '';
      if (exists.status === 200 && !SHA.test(lease)) throw new Error(`\`${branch}\` exists, but its head can't be read`);
      git('checkout', '--quiet', '-B', branch, `origin/${env.BASE}`);
      try {
        execFileSync(
          'git',
          [
            '-c',
            'user.name=intafaced-mac-agents[bot]',
            '-c',
            'user.email=intafaced-mac-agents[bot]@users.noreply.github.com',
            'revert',
            '--no-edit',
            sha,
          ],
          { stdio: 'pipe' },
        );
      } catch {
        execFileSync('git', ['revert', '--abort'], { stdio: 'ignore' });
        await comment(
          `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and the revert on main found this pull request's commit \`${sha.slice(0, 10)}\` as the cause. Its revert doesn't apply cleanly on \`${env.BASE}\`, so no revert was opened, and none is resolved by hand: fix it forward. Each broken journey's issue is marked \`regression\`.\n\n${conflictMark(sha)}\n_Posted by tooling/ci/journeys-revert.mjs._`,
        );
        if (kind === 'journeys' && !dry) {
          const conflict = pr ? `#${pr.number} (\`${sha.slice(0, 10)}\`)` : `\`${sha.slice(0, 10)}\``;
          const notes = breakIssueNotes({ steps, conflict, redRunUrl: runUrl });
          summary(['', ...(await noteBreakIssues(env.ISSUES_TOKEN, repo, notes).catch((e) => [`- Break issue not noted: ${e.message}`]))]);
        }
        return summary([`Journeys revert: \`git revert ${sha.slice(0, 10)}\` doesn't apply cleanly; commented instead.`]);
      }
      if (dry) {
        console.log(`DRY_RUN push ${branch}${lease ? ` (over ${lease.slice(0, 10)})` : ''}: ${git('log', '-1', '--format=%h %s')}`);
      } else {
        // The token goes to git through its environment, never its arguments or the log.
        execFileSync(
          'git',
          [
            'push',
            '--quiet',
            ...(lease ? [`--force-with-lease=refs/heads/${branch}:${lease}`] : []),
            `https://github.com/${repo}.git`,
            `HEAD:refs/heads/${branch}`,
          ],
          {
            stdio: ['ignore', 'ignore', 'pipe'],
            env: {
              ...process.env,
              GIT_CONFIG_COUNT: '1',
              GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
              GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
            },
          },
        );
      }
      const made = await gh('POST', `/repos/${repo}/pulls`, { title, head: branch, base: env.BASE, body, draft: draftMode });
      if (!dry && made.status !== 201) throw new Error(`could not open the revert pull request: HTTP ${made.status}`);
      number = made.json?.number;
      nodeId = made.json?.node_id;
    }
    if (draftMode) {
      if (number) output({ opened: String(number) });
      await comment(
        `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and this pull request's commit \`${sha.slice(0, 10)}\` is the one merge that can reach it. Its revert #${number ?? '(dry run)'} is open as a draft, so its checks run now. It becomes ready and merges by itself only once the probe proves this commit broke it and the last passing commit passes again; otherwise it is closed.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
      );
      return summary([
        `### Journeys revert`,
        '',
        `Opened the draft #${number ?? '(dry run)'}: ${title}`,
        'Not armed: the probe and the control decide.',
      ]);
    }
    let armed = 'not armed (dry run)';
    if (!dry) {
      const q = await gh('POST', '/graphql', {
        query: 'mutation($id: ID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH }) { clientMutationId } }',
        variables: { id: nodeId },
      });
      armed = q.json?.errors?.length ? `not armed: ${String(q.json.errors[0].message).slice(0, 200)}` : 'armed (squash)';
    }
    await comment(
      `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and the revert on main found this pull request's commit \`${sha.slice(0, 10)}\` as the cause. Its revert is #${number ?? '(dry run)'}, with auto-merge ${armed.startsWith('armed') ? 'on' : 'off'}. Let it merge; to keep this change, open it again in a new pull request with its fix.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
    );
    summary([
      `### Journeys revert`,
      '',
      `${state.draft ? 'Made ready' : 'Opened'} #${number ?? '(dry run)'}: ${title}`,
      `Auto-merge: ${armed}.`,
      `Culprit: ${pr ? `#${pr.number}` : 'no pull request'} \`${sha.slice(0, 10)}\` ${subject}`,
    ]);
    if (kind === 'journeys' && number && !dry) {
      // A failed note never undoes an opened revert: it is said in the summary.
      const revertUrl = `https://github.com/${repo}/pull/${number}`;
      const notes = breakIssueNotes({ steps, revertUrl, redRunUrl: runUrl });
      summary(['', ...(await noteBreakIssues(env.ISSUES_TOKEN, repo, notes).catch((e) => [`- Break issue not noted: ${e.message}`]))]);
      // The settle ran beside the probe and may have passed first: its flaky issue for this red gives way to the revert.
      summary([
        ...(await closeSettledFlaky(env.ISSUES_TOKEN, repo, { steps, redRun: env.RED_RUN, revertUrl }).catch((e) => [
          `- Flaky issues not checked: ${e.message}`,
        ])),
      ]);
    }
  } finally {
    // Never a throw here (it would hide the try's own error): the problem goes to `open`, which throws both.
    if (token && !dry) {
      // Revoke, then prove it: GitHub must refuse the token afterwards (401). A revoke takes a moment to reach every
      // GitHub front end (run 42748252246: revoke 204, then 200 at once), so the refusal is asked for a few times.
      const end = await fetch(`${API}/installation/token`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
      const after =
        end.status === 204
          ? await refusedAfterRevoke(
              async () => (await fetch(`${API}/repos/${repo}`, { headers: { authorization: `Bearer ${token}` } })).status,
            )
          : { refused: false, status: 'not asked', tries: 0 };
      if (end.status !== 204 || !after.refused)
        revoke.problem = `the revert token may still be live (revoke ${end.status}, then ${after.status} after ${after.tries} tries)`;
      else console.log(`the revert token is revoked: GitHub now refuses it (401, after ${after.tries} tries)`);
    }
  }
}

/** main-bisect's own revert: its revert/auto- branch in this repository, opened by the App as a Bot, not a draft. Pure. */
export const isAutoRevert = (pr, repo) =>
  AUTO_REVERT_BRANCH.test(String(pr?.head?.ref ?? '')) &&
  pr?.user?.login === AUTO_REVERT_AUTHOR &&
  pr?.user?.type === 'Bot' &&
  pr?.head?.repo?.full_name === repo &&
  !pr?.draft;

// ── refresh: an open revert's red checks run again on main's newer rules ──────

/** The GraphQL mutation that rebases a pull request's branch onto its base, checked against the head it was read at:
 *  `refresh` here and the held pass (journeys-revive.mjs heldTick) rebase main-bisect's revert with it. */
export const REBASE_QUERY =
  'mutation($id: ID!, $oid: GitObjectID!) { updatePullRequestBranch(input: { pullRequestId: $id, expectedHeadOid: $oid, updateMethod: REBASE }) { pullRequest { headRefOid } } }';

/** At most this many rebases of one revert by `refresh`: one per merge into main while its checks stay red. */
export const REFRESH_MAX = 4;
/** The workflows whose newest run on a revert's head decides a refresh, with the event each runs on. */
export const REFRESH_WORKFLOWS = [
  { file: 'ci.yml', event: 'pull_request' },
  { file: 'ci-review.yml', event: 'pull_request_target' },
];

/**
 * Whether `refresh` rebases this open pull request onto main, or why not. Pure. Only main-bisect's own revert (its
 * revert/auto- branch in this repository, opened by the App as a Bot, not a draft); only when the newest run of a
 * REFRESH_WORKFLOWS workflow on its head failed and started before main's head commit (`mainAt`, ms), with none of them
 * still going, or whenever it holds more than its one commit (`commits`); at most REFRESH_MAX times (`rebased`: its
 * earlier rebases, the timeline's head_ref_force_pushed events).
 * A re-run can't do it: a pull_request run's re-run keeps its merge commit and that commit's workflow file, so it
 * never reads main's newer check (intafaced #8138 after #8166: its re-run guard couldn't import exact-revert.mjs).
 */
export function refreshWhy(pr, { repo, runs, mainAt, rebased, commits = 1 }) {
  if (!isAutoRevert(pr, repo)) return { refresh: false, why: "not main-bisect's revert" };
  // A merge of main on its branch ("Update branch") leaves it more than its one revert commit, which every revert proof
  // needs (exact-revert.mjs autoRevert): a rebase drops the merge (intafaced #11548, issue #11559).
  if (commits > 1)
    return rebased >= REFRESH_MAX
      ? { refresh: false, why: `rebased ${rebased} times already, the most` }
      : { refresh: true, why: `it holds ${commits} commits, not its one revert` };
  const newest = REFRESH_WORKFLOWS.map(
    ({ file, event }) =>
      (runs[file] ?? []).filter((r) => r.event === event && r.conclusion !== 'skipped').sort((a, b) => b.run_number - a.run_number)[0],
  ).filter(Boolean);
  if (newest.some((r) => r.status !== 'completed')) return { refresh: false, why: 'a check is still going' };
  const red = newest.filter((r) => r.conclusion === 'failure');
  if (!red.length) return { refresh: false, why: 'no check red' };
  if (!red.some((r) => Date.parse(r.run_started_at ?? r.created_at) < mainAt))
    return { refresh: false, why: "its checks ran after main's head" };
  if (rebased >= REFRESH_MAX) return { refresh: false, why: `rebased ${rebased} times already, the most` };
  return { refresh: true, why: `${red.map((r) => r.name ?? r.id).join(', ')} red before main's head` };
}

/**
 * After each CI run on main (main-trust.yml revert-refresh): rebase each open automatic revert that refreshWhy picks
 * onto main, with the App's token, so its head is new and every check runs again on main's rules, with no hand. GitHub
 * refuses a rebase that conflicts; that is said, and nothing is resolved (the programme lead's rule, 13 Nov 2026). Reads
 * go with GH_TOKEN; the App token is minted only when something is rebased, and revoked at the end.
 */
async function refresh(env) {
  need(env, 'GITHUB_REPOSITORY', 'GH_TOKEN');
  const repo = env.GITHUB_REPOSITORY;
  const read = client(env.GH_TOKEN);
  const lines = ['### Refresh of open automatic reverts', ''];
  const pulls = (await read('GET', `/repos/${repo}/pulls?state=open&per_page=100`)).json ?? [];
  const mainAt = Date.parse((await read('GET', `/repos/${repo}/commits/main`)).json?.commit?.committer?.date ?? '');
  const picked = [];
  for (const pr of pulls) {
    if (!AUTO_REVERT_BRANCH.test(String(pr?.head?.ref ?? ''))) continue;
    const runs = {};
    for (const w of REFRESH_WORKFLOWS)
      runs[w.file] =
        (await read('GET', `/repos/${repo}/actions/workflows/${w.file}/runs?head_sha=${pr.head.sha}&per_page=100`)).json?.workflow_runs ??
        [];
    const events = (await read('GET', `/repos/${repo}/issues/${pr.number}/timeline?per_page=100`)).json ?? [];
    const rebased = events.filter((e) => e.event === 'head_ref_force_pushed').length;
    const commits = ((await read('GET', `/repos/${repo}/pulls/${pr.number}/commits?per_page=2`)).json ?? []).length || 1;
    const d = refreshWhy(pr, { repo, runs, mainAt, rebased, commits });
    lines.push(`- #${pr.number}: ${d.refresh ? 'rebase' : 'left'} (${d.why})`);
    if (d.refresh) picked.push(pr);
  }
  if (picked.length) {
    if (process.env.DRY_RUN !== '1') need(env, 'FACTORY_APP_KEY');
    const { mintToken } = await import('./app-token.mjs');
    const dry = process.env.DRY_RUN === '1';
    const token = dry ? env.GH_TOKEN : await mintToken({ pem: env.FACTORY_APP_KEY, repo, spec: REVERT_TOKEN });
    if (token && !dry) console.log(`::add-mask::${token}`);
    const gh = client(token);
    try {
      for (const pr of picked) {
        const r = await gh('POST', `${API}/graphql`, {
          query: REBASE_QUERY,
          variables: { id: pr.node_id, oid: pr.head.sha },
        });
        const head = r.json?.data?.updatePullRequestBranch?.pullRequest?.headRefOid;
        lines.push(
          head
            ? `- #${pr.number}: rebased onto main, head ${head.slice(0, 10)}; its checks run again`
            : `- #${pr.number}: not rebased (${String(r.json?.errors?.[0]?.message ?? `HTTP ${r.status}`).slice(0, 200)}); a conflict is left for a fix forward, never resolved by hand`,
        );
      }
    } finally {
      if (token && !dry) {
        const end = await fetch(`${API}/installation/token`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
        lines.push(`- the App token: revoke ${end.status}`);
      }
    }
  }
  summary(lines);
}

// ── spent: an open revert main no longer needs is closed ─────────────────────

/** The red run a revert's body names on its `- Red run:` line (revertBody), or null. Pure. */
export const redRunOf = (body) =>
  Number(/^- Red run: \S*\/actions\/runs\/(\d+)\b/m.exec(String(body ?? '').replace(/\r/g, ''))?.[1]) || null;

/**
 * Whether `spent` closes this open automatic revert, or why not. Pure. Main's journeys run (`states`: its outrightStates)
 * passed every step the revert's `- Failing:` line names, outright, on a head that still holds the culprit
 * (`holdsCulprit`) and is at or after the red run's head (`pastRed`): main is green with the merge the revert would
 * remove, so the revert would undo a change that is not the cause (project-state #2997: #8817 stayed armed from
 * 01:15 UTC on 18 Nov after main went green at 02:42, until a person closed it). A step the run lacks, failed or passed
 * only on its retry, or a head the compare couldn't place, leaves it.
 */
export function spentWhy(pr, { repo, states, holdsCulprit, pastRed, ci, money }) {
  if (!isAutoRevert(pr, repo)) return { close: false, why: "not main-bisect's revert" };
  const kind = checkRevertKind(pr);
  if (kind === 'money') return ciBack(money, { holdsCulprit, pastRed, what: 'Customer Money browser checks' });
  if (kind) return ciBack(ci, { holdsCulprit, pastRed });
  return stepsBack(failingSteps(pr.body), { states, holdsCulprit, pastRed });
}

/** A revert of a merge that turned main's CI red (revertTitle kind 'ci'): its `- Failing:` line names tests and jobs,
 *  never journey steps, so stepsBack never closed one (project-state #2065, 2 Dec: #12096 and #12157 stayed armed 9 to 12
 *  hours after main's CI went green with their culprits in). Pure. */
export const isCiRevert = (pr) => checkRevertKind(pr) !== null;

/** Which CHECK_REVERTS check an automatic revert undoes, by its title (revertTitle), or null for a journeys revert. A
 *  money revert is judged on main's money check, never on CI: CI green says nothing of it. Pure. */
export function checkRevertKind(pr) {
  const m = /^(?:ci: r|R)evert (?:#\d+|`[0-9a-f]+`), which turned (.+) red \(run \d+\)$/.exec(String(pr?.title ?? ''));
  return Object.entries(CHECK_REVERTS).find(([, c]) => c.what === m?.[1])?.[0] ?? null;
}

/** Whether main's CI is back with the culprit still in: `ci` is main's newest finished CI run read on its first attempt
 *  ({ conclusion, attempt }) on the head the compares placed. Green outright on a head that holds the culprit and is at or
 *  after the red run's: the revert would undo a change that is not the cause. Pure. */
export function ciBack(ci, { holdsCulprit, pastRed, what = 'CI' }) {
  if (!ci) return { close: false, why: `main's ${what} run couldn't be read` };
  if (ci.conclusion !== 'success' || ci.attempt !== 1)
    return {
      close: false,
      why: `main's newest ${what} run ${ci.id} is not green on its first attempt (${ci.conclusion}, attempt ${ci.attempt})`,
    };
  if (holdsCulprit !== true) return { close: false, why: "this run's head does not hold the culprit, or the compare couldn't say" };
  if (pastRed !== true) return { close: false, why: "this run's head is not at or after the red run's, or the compare couldn't say" };
  return { close: true, why: `main's ${what} run ${ci.id} passed on its first attempt with the culprit still in` };
}

/** Whether these failing steps are back on main with the culprit still in (spentWhy's rule, also read before a revert
 *  opens): `{ close, why }`. Pure. */
export function stepsBack(steps, { states, holdsCulprit, pastRed }) {
  if (!steps.length) return { close: false, why: 'its body names no failing step' };
  const open = steps.filter((s) => states.get(s) !== 'passed');
  if (open.length) return { close: false, why: `${open.join(', ')} did not pass outright in this run` };
  if (holdsCulprit !== true) return { close: false, why: "this run's head does not hold the culprit, or the compare couldn't say" };
  if (pastRed !== true) return { close: false, why: "this run's head is not at or after the red run's, or the compare couldn't say" };
  return { close: true, why: `${steps.join(', ')} passed outright on main with the culprit still in` };
}

/**
 * After each Real-app journeys run on main (main-trust.yml post-merge): close each open automatic revert that spentWhy
 * picks, with a comment that names the run. The culprit stays on main; a later break opens its own revert. Closing only
 * stops a merge, so GITHUB_TOKEN does it (pull-requests: write); a refusal is said and the step fails.
 */
async function spent(env) {
  need(env, 'GITHUB_REPOSITORY', 'GH_TOKEN', 'RUN_ID');
  const repo = env.GITHUB_REPOSITORY;
  const gh = client(env.GH_TOKEN);
  const lines = ['### Open automatic reverts main no longer needs', ''];
  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${env.RUN_ID}`);
  if (run?.head_branch !== 'main' || !SHA.test(String(run?.head_sha ?? '')))
    return summary([...lines, `- run ${env.RUN_ID} is not on main: nothing to do`]);
  const pulls = ((await gh('GET', `/repos/${repo}/pulls?state=open&per_page=100`)).json ?? []).filter((pr) => isAutoRevert(pr, repo));
  if (!pulls.length) return summary([...lines, '- none open']);
  const report = pulls.some((pr) => !isCiRevert(pr)) ? await runReport(gh, repo, run.id, env.GH_TOKEN) : null;
  const states = report ? outrightStates(report) : new Map();
  // A CI or money revert is judged on main's newest finished run of its own check, not this journeys run
  // (checkRevertKind). A cancelled run has no verdict; the newest with one counts.
  const newestOf = async (kind) => {
    if (!pulls.some((pr) => checkRevertKind(pr) === kind)) return null;
    const runs =
      (await gh('GET', `/repos/${repo}/actions/workflows/${CHECK_REVERTS[kind].workflow}/runs?branch=main&status=completed&per_page=20`))
        .json?.workflow_runs ?? [];
    const r = runs.find((x) => !['cancelled', 'skipped'].includes(x.conclusion));
    return r && SHA.test(String(r.head_sha ?? ''))
      ? { id: r.id, conclusion: r.conclusion, attempt: r.run_attempt, head: r.head_sha }
      : null;
  };
  const ci = await newestOf('ci');
  const money = await newestOf('money');
  const holds = async (base, head) =>
    ['ahead', 'identical'].includes((await gh('GET', `/repos/${repo}/compare/${base}...${head}`)).json?.status);
  let failed = false;
  for (const pr of pulls) {
    const kindOf = checkRevertKind(pr);
    const ciKind = kindOf !== null;
    const checkRun = kindOf === 'money' ? money : ci;
    if (!ciKind && !report) {
      lines.push(`- #${pr.number}: left (run ${run.id} kept no journey report)`);
      continue;
    }
    const head = ciKind ? checkRun?.head : run.head_sha;
    const culprit = culpritOf(pr.body) ?? AUTO_REVERT_BRANCH.exec(pr.head.ref)?.[1];
    const red = redRunOf(pr.body);
    const redHead = red && head ? (await gh('GET', `/repos/${repo}/actions/runs/${red}`)).json?.head_sha : null;
    const d = spentWhy(pr, {
      repo,
      states,
      ci,
      money,
      holdsCulprit: culprit && head ? await holds(culprit, head) : false,
      pastRed: head && SHA.test(String(redHead ?? '')) ? await holds(redHead, head) : false,
    });
    if (!d.close) {
      lines.push(`- #${pr.number}: left (${d.why})`);
      continue;
    }
    const runUrl = `https://github.com/${repo}/actions/runs/${ciKind ? checkRun.id : run.id}`;
    const said = await gh('POST', `/repos/${repo}/issues/${pr.number}/comments`, {
      body: ciKind
        ? `Main's [${kindOf === 'money' ? 'Customer Money browser checks' : 'CI'} run](${runUrl}) on \`${checkRun.head.slice(0, 10)}\` passed on its first attempt with commit \`${String(culprit).slice(0, 10)}\` still in, so this revert would undo a change that is not the cause. It closes; the change stays on main, and a later break opens its own revert.\n\n_Posted by tooling/ci/journeys-revert.mjs spent._`
        : `Main's [journeys run ${run.run_number ?? run.id}](${runUrl}) on \`${run.head_sha.slice(0, 10)}\` passed ${failingSteps(pr.body)
            .map((k) => `\`${k.replace('#', ' #')}\``)
            .join(
              ', ',
            )} outright with commit \`${String(culprit).slice(0, 10)}\` still in, so this revert would undo a change that is not the cause. It closes; the change stays on main, and a later break opens its own revert.\n\n_Posted by tooling/ci/journeys-revert.mjs spent._`,
    });
    const closed = await gh('PATCH', `/repos/${repo}/pulls/${pr.number}`, { state: 'closed' });
    const ok = [0, 200].includes(closed.status);
    if (!ok || ![0, 201].includes(said.status)) failed = true;
    lines.push(`- #${pr.number}: ${ok ? 'closed' : `close refused (HTTP ${closed.status})`} (${d.why})`);
  }
  summary(lines);
  if (failed) return 1;
}

/** How many times, and how long apart, a revoked token's refusal is asked for: about 20 s in all. */
export const REVOKE_PROBES = [0, 1000, 2000, 3000, 5000, 8000];
/**
 * Whether GitHub refuses a revoked token: `probe()` answers the HTTP status of a read made with it. Only a 401 counts as
 * refused; any other answer (200, a 5xx) is asked again after the next wait, and still not 401 after the last one is not
 * refused. `sleep` stands in for setTimeout in the tests.
 */
export async function refusedAfterRevoke(probe, { waits = REVOKE_PROBES, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let status;
  for (let i = 0; i < waits.length; i++) {
    if (waits[i]) await sleep(waits[i]);
    status = await probe();
    if (status === 401) return { refused: true, status, tries: i + 1 };
  }
  return { refused: false, status, tries: waits.length };
}

// ── early: as each shard of main's run ends ─────────────────────────────────

/** How long `early` waits between reads of the run's jobs, and at most in all (the shards' own limit is 90 minutes). */
export const EARLY_POLL_MS = 30_000;
export const EARLY_MAX_MS = 100 * 60_000;

/** The shard jobs that ended and were not read yet: [{ shard, conclusion }]. Pure. */
export function endedShards(jobs, seen) {
  return (jobs ?? [])
    .map((j) => ({ shard: shardOf(j.name), status: j.status, conclusion: j.conclusion }))
    .filter((j) => j.shard && j.status === 'completed' && !seen.has(j.shard));
}

async function early(env, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  need(env, 'GITHUB_REPOSITORY', 'WORKFLOW_ID', 'RUN_ID', 'HEAD_SHA');
  const repo = env.GITHUB_REPOSITORY;
  const gh = client(env.GH_TOKEN);
  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${env.RUN_ID}`);
  if (run?.head_branch !== 'main') return summary([`Journeys revert, early: run ${env.RUN_ID} is not on main; nothing to do.`]);
  const [prevRun] = await earlierRuns(gh, repo, env.WORKFLOW_ID, run);
  if (!prevRun || prevRun.head_sha === env.HEAD_SHA)
    return summary(['Journeys revert, early: no earlier finished run on another commit to compare with; the run-end start decides.']);
  const prev = await runReport(gh, repo, prevRun.id, env.GH_TOKEN);
  if (!prev) return summary([`Journeys revert, early: run ${prevRun.id} kept no report; the run-end start decides.`]);
  const changed = await changedBetween(gh, repo, prevRun.head_sha, env.HEAD_SHA);
  const leftOut = await runLeftOut(gh, repo, prevRun.id, env.GH_TOKEN);
  const unproven = await passesAheadOfStricter(gh, repo, prevRun.head_sha);
  const seen = new Set();
  const lines = ['### Journeys revert, as each shard ends', ''];
  const start = now();
  for (;;) {
    const jobs =
      (await runJobs(`/repos/${repo}/actions/runs/${env.RUN_ID}/jobs?filter=latest`, async (p) => (await gh('GET', p)).json)) ?? [];
    for (const { shard } of endedShards(jobs, seen)) {
      seen.add(shard);
      const report = await runReport(gh, repo, env.RUN_ID, env.GH_TOKEN, { shards: [shard] });
      if (!report) {
        lines.push(`- shard ${shard}: no report kept`);
        continue;
      }
      const steps = revertSteps(prev, report, changed, leftOut, unproven);
      if (!steps.length) continue;
      const { started, missed } = await startRevert(gh, repo, { good: prevRun.head_sha, bad: env.HEAD_SHA, steps, redRun: env.RUN_ID });
      // A step whose run did not start is left to the run-end start (`trigger`), which starts every step no run started.
      const said = [
        started.length ? `main-bisect.yml started for ${started.join(', ')}` : '',
        missed.length ? `dispatch failed for ${missed.join(', ')}, left to the run-end start` : '',
      ].filter(Boolean);
      lines.push(
        `- shard ${shard}: ${steps.join(', ')} passed (or came new) on \`${prevRun.head_sha.slice(0, 10)}\` and failed outright here: ${said.length ? said.join('; ') : 'already started'}`,
      );
    }
    const shards = jobs.filter((j) => shardOf(j.name));
    if (shards.length && shards.every((j) => j.status === 'completed')) break;
    if (now() - start > EARLY_MAX_MS) {
      lines.push('- stopped waiting after 100 minutes; the run-end start decides the rest');
      break;
    }
    await sleep(EARLY_POLL_MS);
  }
  summary([...lines, '', `Read ${seen.size} shard(s).`]);
}

// ── confirm and back: the break is back when its journey passes on main's head ──

/** The automatic revert's squash commit: `Revert #<culprit>, which turned the Real-app journeys red (run <id>) (#<pr>)`,
 *  `ci: revert …` for a gate file. The revert's own pull request number, or null. Pure. */
export function revertMergePull(subject) {
  const m = /^(?:ci: r|R)evert #\d+, which turned the Real-app journeys red \(run \d+\) \(#(\d+)\)$/.exec(
    String(subject ?? '').split('\n')[0],
  );
  return m ? Number(m[1]) : null;
}

/** The failing steps a revert's body names on its `- Failing:` line (revertBody), as J-x-01#2. Pure. */
export function failingSteps(body) {
  const line = /^- Failing: (.+)$/m.exec(String(body ?? '').replace(/\r/g, ''))?.[1] ?? '';
  return [...line.matchAll(/`(J-[a-z0-9-]+-\d+) #(\d+)`/g)].map((m) => `${m[1]}#${Number(m[2])}`);
}

/** The journey files of the steps' journeys among the head's files: `J-x-01.pw.mjs` and `J-x-01-<part>.pw.mjs`. Pure. */
export function journeyFilesOf(steps, files) {
  const journeys = journeysOf(steps);
  return [...files]
    .filter((f) =>
      journeys.some((j) => f === `${j}.pw.mjs` || (f.startsWith(`${j}-`) && /^[a-z]/.test(f.slice(j.length + 1)) && f.endsWith('.pw.mjs'))),
    )
    .sort();
}

const APP_LOGIN = 'intafaced-mac-agents[bot]';

/** The culprit's commit a revert's body names on its `- Culprit:` line (revertBody), short or full, or null. Pure. */
export function culpritOf(body) {
  return /^- Culprit: .*?commit `([0-9a-f]{7,40})`/m.exec(String(body ?? '').replace(/\r/g, ''))?.[1] ?? null;
}

/** A journeys revert's or settle's main-bisect run title: `Main bisect <bad> <steps>[ settle]` (bisectTitle), never a
 *  confirm's. { bad, steps } or null. Pure. */
export function breakTitle(title) {
  const m = /^Main bisect ([0-9a-f]{40}) (\S+)( settle)?$/.exec(String(title ?? ''));
  return m ? { bad: m[1], steps: m[2].split(',').filter((x) => STEP.test(x)) } : null;
}

/**
 * The steps a change landing on a red main is run for (confirm's repair): each step a journeys revert or settle was
 * started for (main-bisect's titles: trigger's steps, which passed in the run before and failed outright) that still
 * fails outright in main's newest finished journeys run. A step that fails only on its retry is not here, and one never
 * seen passing on main (not built yet) is not either. Sorted. Pure.
 */
export function repairSteps(titles, failed) {
  const out = new Set();
  for (const t of titles ?? []) for (const step of breakTitle(t)?.steps ?? []) if (failed.has(step)) out.add(step);
  return [...out].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

/** Main's newest finished journeys run: a push, schedule or run by hand on main that ended green or red (a replaced,
 *  cancelled run says nothing). Pure. */
export function newestMainRun(runs) {
  return (
    (runs ?? [])
      .filter(
        (r) =>
          r.head_branch === 'main' &&
          ['push', 'workflow_dispatch', 'schedule'].includes(r.event) &&
          ['success', 'failure', 'timed_out'].includes(r.conclusion),
      )
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] ?? null
  );
}

/**
 * A change that is not the automatic revert, landing on main while main's newest finished journeys run is red: run the
 * broken steps alone on it (Nino, 8 Dec 2026, his chat on project-state#4535's F3: "affected journeys first on main";
 * "I tell you green light and you just run it"). The change's own journeys already ran on its pull request's head
 * (journey-touch.mjs, the seal), so what this run adds is the broken steps on main's new head. Its pass is main repaired
 * for project-state tooling/board/four.mjs; main's full run still runs, and a red there on those steps reopens the break.
 */
export async function confirmRepair(gh, repo, env, { readReport = runReport } = {}) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=30`);
  const red = newestMainRun(json?.workflow_runs);
  if (!red) return summary(["Journeys repair: main's newest finished journeys run could not be read; nothing to do."]);
  if (red.conclusion === 'success')
    return summary([`Journeys repair: main's newest finished journeys run ${red.id} is green; nothing to do.`]);
  if (red.head_sha === env.HEAD_SHA) return summary([`Journeys repair: run ${red.id} is red on this very commit; nothing new to run.`]);
  const ahead = (await gh('GET', `/repos/${repo}/compare/${red.head_sha}...${env.HEAD_SHA}`)).json?.status;
  if (ahead !== 'ahead')
    return summary([
      `Journeys repair: \`${env.HEAD_SHA.slice(0, 10)}\` is not after red run ${red.id}'s \`${red.head_sha.slice(0, 10)}\` (${ahead ?? 'unknown'}); nothing to do.`,
    ]);
  const report = await readReport(gh, repo, red.id, env.GH_TOKEN);
  if (!report) return summary([`Journeys repair: red run ${red.id} kept no journey report; nothing to run.`]);
  const { json: bisects } = await gh('GET', `/repos/${repo}/actions/workflows/main-bisect.yml/runs?per_page=100`);
  const steps = repairSteps(
    (bisects?.workflow_runs ?? []).map((r) => r.display_title ?? r.name),
    outrightFailures(report),
  );
  if (!steps.length)
    return summary([
      `Journeys repair: no step a revert or settle was started for still fails outright in red run ${red.id}; nothing to run.`,
    ]);
  const { started, missed } = await startRevert(gh, repo, { good: env.HEAD_SHA, bad: env.HEAD_SHA, steps, redRun: red.id, confirm: true });
  summary([
    '### Journeys repair: the broken steps first',
    '',
    `Main's journeys run ${red.id} is red on \`${red.head_sha.slice(0, 10)}\`; \`${env.HEAD_SHA.slice(0, 10)}\` landed after it.`,
    started.length ? `main-bisect.yml runs ${started.join(', ')} alone on it.` : '',
    missed.length ? `Dispatch failed for ${missed.join(', ')}.` : '',
    "Main's full run still runs; a red there on these steps reopens the break.",
  ]);
  if (missed.length) return 1;
}

async function confirm(env) {
  need(env, 'GITHUB_REPOSITORY', 'HEAD_SHA', 'SUBJECT');
  const repo = env.GITHUB_REPOSITORY;
  if (!SHA.test(env.HEAD_SHA)) throw new Error('HEAD_SHA must be a full commit sha');
  const gh = client(env.GH_TOKEN);
  const n = revertMergePull(env.SUBJECT);
  if (!n) return confirmRepair(gh, repo, env);
  const { json: pr } = await gh('GET', `/repos/${repo}/pulls/${n}`);
  // Only the revert this job opened: the App's revert/auto- branch, merged as this very commit.
  if (pr?.user?.login !== APP_LOGIN || !String(pr?.head?.ref ?? '').startsWith(BRANCH_PREFIX) || pr?.merge_commit_sha !== env.HEAD_SHA)
    return confirmRepair(gh, repo, env);
  const steps = parseSteps(failingSteps(pr.body).join(','));
  const redRun = /actions\/runs\/(\d+)/.exec(String(pr.body ?? ''))?.[1];
  if (!steps.length || !redRun) return summary([`Journeys revert, confirm: #${n} names no failing step or red run; nothing to do.`]);
  const { started, missed } = await startRevert(gh, repo, {
    good: env.HEAD_SHA,
    bad: env.HEAD_SHA,
    steps,
    redRun,
    confirm: true,
    revertPr: n,
  });
  // No main journeys run is cancelled (Nino, 8 Dec 2026, project-state#4535: "A main journeys run is still never
  // cancelled"): main counts as repaired when this run passes, so the full run on the revert's head may wait its turn.
  summary([
    `### Journeys revert, confirm`,
    '',
    [
      started.length ? `#${n} merged as \`${env.HEAD_SHA.slice(0, 10)}\`: main-bisect.yml runs ${started.join(', ')} alone on it.` : '',
      missed.length ? `Dispatch failed for ${missed.join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  ]);
  if (missed.length || !started.length) return 1;
}

/** The confirm run's result on each failing journey's break issue: a comment, never a close. `back` is true (the steps
 *  pass), false (they still fail) or null (the run broke before it said). Pure. */
export function backNotes({ steps, back, sha, runUrl }) {
  const at = `main's head \`${sha.slice(0, 10)}\``;
  const link = `([confirm run](${runUrl}))`;
  return journeysOf(steps).map((journey) => {
    const list = steps
      .filter((x) => x.split('#')[0] === journey)
      .map((x) => `\`${x.replace('#', ' #')}\``)
      .join(', ');
    const said =
      back === true
        ? `${list} pass again on ${at}, run alone after the repair landed ${link}: the break is back. Main's full run still has to pass them, a red there reopens the break, and this issue closes when it does.`
        : back === false
          ? `A repair landed, but ${list} still fail on ${at}, run alone ${link}. The break is not back.`
          : `A repair landed, but the run of ${list} alone on ${at} did not finish ${link}, so it says nothing; main's full run decides.`;
    return {
      title: `${BREAK_ISSUE_PREFIX}${journey}`,
      labels: [],
      opens: false,
      body: `${said}\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
    };
  });
}

/** The settle record (v1): a red no single merge explains, run alone on main's head. One JSON line in each note, which
 *  project-state tooling/board/event.mjs can read for "settled by code". Pure. */
export const SETTLE_MARK = 'journeys-settle v1';
export const flakyStepTitle = (step) => `Flaky step on main: ${step.replace('#', ' #')}`;

/**
 * What the settle run's result opens (programme lead, 12 Nov 2026: "A red main means a step that fails again when run
 * alone on main's head"). `back` true: each step passed alone, one `flaky` issue per step, and the red is settled.
 * false: the steps fail again, one `regression` break issue per journey at once, closed by Main trust when they pass.
 * null: the run broke before it said, one `main-unknown-red` break issue per journey. Pure.
 */
export function settleNotes({ steps, back, sha, runUrl, redRunUrl, at, money = {} }) {
  const record = (list) =>
    `<!-- ${SETTLE_MARK} ${JSON.stringify({ v: 1, steps: list, red_run: Number(/runs\/(\d+)/.exec(redRunUrl)?.[1]) || null, sha, run: runUrl, result: back === true ? 'pass' : back === false ? 'fail' : 'unfinished', at })} -->`;
  const head = `main's head \`${sha.slice(0, 10)}\``;
  const tail = '_Posted by tooling/ci/journeys-revert.mjs._';
  if (back === true)
    return steps.map((step) => ({
      title: flakyStepTitle(step),
      labels: ['flaky'],
      opens: true,
      body: `\`${step.replace('#', ' #')}\` failed on main ([red run](${redRunUrl})), traced to no single merge, and passed run alone on ${head} ([settle run](${runUrl})). It is flaky, not broken: main counts it green, and it never counts as proven from the red run. Fix the race in the test or the code it checks, never by weakening the test.\n\n<!-- flaky: ${step} -->\n${(money[step] ?? true) ? `<!-- money-flaky: ${step} -->\n` : ''}${record([step])}\n${tail}`,
    }));
  return journeysOf(steps).map((journey) => {
    const list = steps.filter((s) => s.split('#')[0] === journey);
    const named = list.map((s) => `\`${s.replace('#', ' #')}\``).join(', ');
    return {
      title: `${BREAK_ISSUE_PREFIX}${journey}`,
      labels: back === false ? ['regression'] : [UNKNOWN_LABEL],
      opens: true,
      body: `${
        back === false
          ? `${named} failed on main ([red run](${redRunUrl})), traced to no single merge, and fail again run alone on ${head} ([settle run](${runUrl})): broken on main. This issue closes itself when main's full run passes them.`
          : `${named} failed on main ([red run](${redRunUrl})), traced to no single merge, and the run of them alone on ${head} did not finish ([settle run](${runUrl})), so nothing settled it.`
      }\n\n<!-- steps: ${list.join(', ')} -->\n${record(list)}\n${tail}`,
    };
  });
}

export function parseSettle(body) {
  const m = new RegExp(`<!-- ${SETTLE_MARK} (\\{.*?\\}) -->`).exec(String(body ?? ''));
  try {
    return m ? JSON.parse(m[1]) : null;
  } catch {
    return null;
  }
}

/** The recovery record (v1): what the repair did, one JSON line in a marked comment on the automatic revert, which
 *  project-state tooling/board/event.mjs reads. The full run's result is not in it: event.mjs reads that from the runs.
 *  Pure. */
export const RECORD_MARK = 'journeys-recovery v1';
export function recoveryRecord({ revertPr, revertBody: body, steps, repair, confirmRun, back, at }) {
  const text = String(body ?? '');
  const blamed = /^- Culprit: (?:#(\d+)|no pull request found), commit `([0-9a-f]{7,40})`/m.exec(text);
  const control = /^- Control: `([0-9a-f]{7,40})`/m.exec(text);
  return {
    v: 1,
    revert_pr: revertPr,
    steps,
    red_run: Number(/actions\/runs\/(\d+)/.exec(text)?.[1]) || null,
    blamed: blamed ? { pr: blamed[1] ? Number(blamed[1]) : null, sha: blamed[2] } : null,
    control: control ? { sha: control[1], passed: true } : null,
    repair,
    confirm: { run: confirmRun, result: back === true ? 'pass' : back === false ? 'fail' : 'unfinished', at },
  };
}
export const recoveryComment = (record) =>
  `<!-- ${RECORD_MARK} ${JSON.stringify(record)} -->\nRecovery: ${record.steps.map((x) => `\`${x.replace('#', ' #')}\``).join(', ')} ${record.confirm.result === 'pass' ? 'pass' : record.confirm.result === 'fail' ? 'still fail' : 'were not shown either way'} alone on \`${String(record.repair).slice(0, 10)}\` ([confirm run](${record.confirm.run})). Main's full run decides the break issue.\n\n_Posted by tooling/ci/journeys-revert.mjs._`;
export function parseRecord(body) {
  const m = new RegExp(`<!-- ${RECORD_MARK} (\\{.*?\\}) -->`).exec(String(body ?? ''));
  try {
    return m ? JSON.parse(m[1]) : null;
  } catch {
    return null;
  }
}

/** The money guard at this checkout; when it can't be read, every step counts as money ({}: unknown means money). */
function guardOrAllMoney() {
  try {
    return moneyGuardAt('.');
  } catch (e) {
    console.error(`the money guard could not be read (${e.message}): every step counts as money`);
    return {};
  }
}

async function back(env) {
  need(env, 'GITHUB_REPOSITORY', 'STEPS', 'BAD', 'RUN_URL');
  if (!SHA.test(env.BAD)) throw new Error('BAD must be a full commit sha');
  const back = env.BACK === 'true' ? true : env.BACK === 'false' ? false : null;
  if (env.SETTLE === 'true') {
    if (!/^\d+$/.test(env.RED_RUN ?? '')) throw new Error('RED_RUN must be a run id');
    const steps = parseSteps(env.STEPS);
    if (back === true) {
      // The probe beside this run named a merge first: its revert decides, so the pass opens no flaky issue.
      const { json: pulls } = await client(env.GH_TOKEN)(
        'GET',
        `/repos/${env.GITHUB_REPOSITORY}/pulls?state=all&sort=created&direction=desc&per_page=50`,
      );
      const revert = revertForRun(pulls, env.RED_RUN);
      if (revert)
        return summary([
          '### Journeys settle: passed alone, but a merge was named',
          '',
          `${steps.join(', ')} passed alone on \`${env.BAD.slice(0, 10)}\`, and the revert on main opened #${revert.number} for this red, so no \`flaky\` issue opens: the revert and its break issue decide.`,
        ]);
    }
    const notes = settleNotes({
      steps,
      back,
      sha: env.BAD,
      runUrl: env.RUN_URL,
      redRunUrl: `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.RED_RUN}`,
      at: new Date().toISOString(),
      // The set-aside's money guard at this checkout (main): a money step's flaky issue carries `money-flaky`.
      money: guardOrAllMoney(),
    });
    summary([
      `### Journeys settle: ${back === true ? 'flaky, main counts green' : back === false ? 'broken on main' : 'did not finish'}`,
      '',
      ...(await noteBreakIssues(env.GH_TOKEN, env.GITHUB_REPOSITORY, notes)),
    ]);
    return;
  }
  const notes = backNotes({ steps: parseSteps(env.STEPS), back, sha: env.BAD, runUrl: env.RUN_URL });
  const record = [];
  if (/^\d+$/.test(env.REVERT_PR ?? '')) {
    const gh = client(env.GH_TOKEN);
    const { json: pr } = await gh('GET', `/repos/${env.GITHUB_REPOSITORY}/pulls/${env.REVERT_PR}`);
    const rec = recoveryRecord({
      revertPr: Number(env.REVERT_PR),
      revertBody: pr?.body,
      steps: parseSteps(env.STEPS),
      repair: env.BAD,
      confirmRun: env.RUN_URL,
      back,
      at: new Date().toISOString(),
    });
    const r = await gh('POST', `/repos/${env.GITHUB_REPOSITORY}/issues/${env.REVERT_PR}/comments`, { body: recoveryComment(rec) });
    record.push(`- recovery record on #${env.REVERT_PR}: ${r.status === 201 || r.status === 0 ? 'written' : `HTTP ${r.status}`}`);
  }
  summary([
    `### Journeys revert, confirm: ${back === true ? 'back' : back === false ? 'still red' : 'did not finish'}`,
    '',
    ...(await noteBreakIssues(env.GH_TOKEN, env.GITHUB_REPOSITORY, notes)),
    ...record,
  ]);
  if (back !== true) return 1;
}

/** Files for the confirm run: the journey files of the steps at main's head (BAD). */
async function confirmFiles(env) {
  need(env, 'STEPS', 'BAD');
  if (!SHA.test(env.BAD)) throw new Error('BAD must be a full commit sha');
  const files = journeyFilesOf(
    parseSteps(env.STEPS),
    git('ls-tree', '--name-only', `${env.BAD}:${REAL_APP.slice(0, -1)}`)
      .split('\n')
      .filter((f) => f.endsWith('.pw.mjs')),
  );
  if (!files.length) throw new Error(`no journey file for ${env.STEPS}`);
  output({ files: files.join(' '), steps: parseSteps(env.STEPS).join(',') });
}

/** `early` as its job runs it. Its own error (a GitHub 403, a network "fetch failed") stops it, no retry, and hands the
 *  run to the run-end start (`trigger`, main trust), which reads the same reports: it never fails main's journeys run,
 *  whose conclusion is main's verdict. Twice on 19 Nov 2026 it did, with every journey green (runs 44579190194: a 403;
 *  44608160601: "fetch failed"), and main read red for a run's length (project-state#2548). */
export async function earlyJob(env, deps) {
  try {
    return await early(env, deps);
  } catch (e) {
    console.log(`::warning title=Journeys revert, early::stopped: ${e.message}; the run-end start decides`);
    summary([`Journeys revert, early: stopped (${e.message}); the run-end start (main trust) decides.`]);
    return 0;
  }
}

// ── withdraw: the draft the probe did not prove ──────────────────────────────────

/**
 * main-bisect.yml revert-withdraw: the draft revert-draft opened right after the find (its one candidate) is closed when
 * the probe named no culprit or the control failed, so it never merges on a guess (intafaced #14658). Only a draft on a
 * revert/auto- branch is closed; a ready one is left alone. GITHUB_TOKEN closes it (pull-requests: write).
 */
async function withdraw(env) {
  need(env, 'GITHUB_REPOSITORY', 'GH_TOKEN', 'PR', 'REASON');
  if (!/^\d+$/.test(env.PR)) throw new Error('PR must be a pull request number');
  const repo = env.GITHUB_REPOSITORY;
  const gh = client(env.GH_TOKEN);
  const { json: pr } = await gh('GET', `/repos/${repo}/pulls/${env.PR}`);
  if (!withdrawable(pr)) return summary([`Journeys revert: #${env.PR} is not an open draft revert; left alone.`]);
  await gh('POST', `/repos/${repo}/issues/${env.PR}/comments`, {
    body: `Closed without merging: ${String(env.REASON).slice(0, 300)}. This draft opened right after the find so its checks could run early; it merges only once the probe names its commit and the last passing commit passes again.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
  });
  const r = await gh('PATCH', `/repos/${repo}/pulls/${env.PR}`, { state: 'closed' });
  if (r.status !== 200 && r.status !== 0) throw new Error(`could not close #${env.PR}: HTTP ${r.status}`);
  summary([`Journeys revert: closed the draft #${env.PR} (${env.REASON}).`]);
}

/** Whether `withdraw` closes this pull request: an open draft on a revert/auto- branch. Pure. */
export const withdrawable = (pr) => pr?.state === 'open' && pr?.draft === true && String(pr?.head?.ref ?? '').startsWith(BRANCH_PREFIX);

const COMMANDS = { trigger, find, open, withdraw, settle, early: earlyJob, confirm, back, 'confirm-files': confirmFiles, refresh, spent };
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const cmd = COMMANDS[process.argv[2]];
  if (!cmd) {
    console.error('usage: journeys-revert.mjs trigger|find|open|settle');
    process.exit(2);
  }
  cmd(process.env)
    .then((code) => process.exit(code ?? 0))
    .catch((e) => {
      console.error(`✖ journeys-revert ${process.argv[2]}: ${e.message}`);
      process.exit(1);
    });
}

#!/usr/bin/env node
/**
 * POST-MERGE TRUST: what Main trust does when a post-merge check on main finishes (workflow: main-trust.yml).
 * It only reads runs and opens, comments on or closes issues. It never blocks a merge and never runs on a schedule of its
 * own; it does compare Real-app journeys' daily scheduled run on main like a push run.
 *
 * Order-path CX-8 and Customer Money browser checks (whole-run checks):
 *   red after a green, first attempt   re-run the failed jobs once
 *   red after a green, re-run attempt  the break is real: open (or comment on) one "Broken on main: <check>" issue
 *                                      naming the commits between the last green run and this one
 *   red after a red                    nothing new while that check's issue is open; with no open issue (a check
 *                                      already red before this job existed, or an issue closed by hand), open one
 *                                      naming the last green run and the commits since, if one is within 100 runs
 *   green                              close that check's issue when this commit includes every red it names
 *   Customer Money browser checks only, on the break: start main-bisect.yml between the last green run's commit and this
 *   one with the failed steps' Playwright configs (bisect-main.mjs BROWSER_CHECK), so the commit that broke it is found
 *   and its revert opens with no hand, as a red CI's is (intafaced#13596). A failed step that runs no config (the build,
 *   the browser) probes every config the workflow runs.
 *
 * Real-app journeys (per journey step; the run's own conclusion is its verdict against the baseline of steps not built
 * yet, tooling/ci/journey-verdict.mjs, and this job compares steps whatever that verdict is):
 *   The run is compared with the finished run before it. This job opens no break issue: a step that passed and then
 *   failed outright starts the journeys revert at once (journeys-revert.mjs trigger), which opens the journey's
 *   "Journey broken on main: <J-id>" issue with the revert, or, when no single merge explains it, runs the step alone
 *   on main's head and opens a `flaky` issue (it passes) or the `regression` break issue (it fails again). The wait for
 *   a second red run is gone (the programme lead, 12 Nov 2026). A journey's issue closes here when every step it names
 *   passes again.
 *   The run summary lists the steps newly passing and newly failing against the run before.
 *   A shard that sent no report (no `real-app-journeys-shard-<n>` artifact: abandoned, cancelled by the platform, or
 *   its stack or browser never started) on a red first attempt, after that attempt's own checks: re-run its failed jobs
 *   once, then judge the next attempt (project-state #1786, 10 Nov). Only when every failed shard job sent no report and
 *   every such shard has a job: a shard that reported keeps its reds, and the whole run is never re-run. A shard with no
 *   report on the re-run, or one not re-run, still counts its journeys as not passing.
 *   A shard that hit its time limit (the job's, or the limit the shard puts on its own journeys so it still reports):
 *   open (or comment on) one "Broken on main: Real-app journeys (time limit)" issue naming the jobs; it closes on the
 *   next run where no job hit its limit.
 *   A step the run's verdict set aside (the artifact's set-aside.json, journey-verdict.mjs: it failed, then passed on its
 *   retry, on main, and it is not money): open one "Set aside on main until <date>: <step>" issue naming its owner and
 *   end date, once per set-aside (never again once closed); its owner may close it with the fix, and it closes itself
 *   on the first run after its end date.
 *   A step that failed, then passed on its retry, on main, that no set-aside tracks (set-aside.json's `flaky`; a pass,
 *   money step or not, by the lead's decision of 12 Nov 2026 under OWNER 296 and 297): open one "Flaky step on main:
 *   <step>" issue, labelled `flaky`, naming its area, unless one is open already (or the older "Flaky money step on
 *   main" one): then comment once per run on that one, naming the run and its attempt (#8838). Its owner closes it with the fix; the step never counts as proven from that run meanwhile.
 *   A run file with no journey steps (a look sweep, a `*.pw.mjs` beside the journeys) whose test fails on every try:
 *   open one "Run file red on main: <file>" issue, labelled `regression`, naming the run and its failing tests, unless
 *   one is open already; it closes on the first run where that file ran and every test in it passed. The run's verdict
 *   counts only journey steps, so without this such a file stayed red on main unseen until the seal held a PR that
 *   edited it (#14166, #13712).
 *   An open `flaky` issue one of whose steps fails outright in this run and in the run before it, both on commits newer
 *   than the one it was filed on, also gets `regression`, so it goes out first (#11160; flakyPromotions).
 *
 * A job that hits its time limit ends "cancelled", not "timed_out", like a run replaced by a newer one. A cancelled
 * run whose job carries GitHub's "exceeded the maximum execution time" annotation counts as timed out (red).
 *
 *   DRY_RUN=1 (with the CI env below): reads for real, prints every write instead of sending it
 *   (CI) GH_TOKEN GITHUB_REPOSITORY WORKFLOW_ID WORKFLOW_NAME RUN_ID RUN_ATTEMPT CONCLUSION HEAD_SHA
 *        node tooling/ci/post-merge-trust.mjs
 */
import { runJobs } from './run-jobs.mjs';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isJourneyFile, readReport } from './journey-verdict.mjs';
import { countCall } from './api-count.mjs';

export const JOURNEYS_WORKFLOW = 'Real-app journeys';
export const JOURNEYS_ARTIFACT = 'real-app-journeys';
const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b/;
const COUNTED = new Set(['success', 'failure', 'timed_out']);
// GitHub's job limit, or the Real-app journeys shard's own limit on its journeys (the shard step names it this way).
const TIME_LIMIT = /exceeded the maximum execution time|journeys reached their time limit/i;
/** How many cancelled runs to look into for a timeout when walking back (a replaced run has no jobs, one cheap call). */
const CANCELLED_LOOKUPS = 20;

/**
 * Each journey step in a Playwright JSON report: "passed", "failed" or "skipped". The key is "J-<module>-NN#<step>",
 * as in tooling/scripts/roadmap.mjs passedSteps. A step with any test that did not end expected failed: a test that
 * passed only on its retry (Playwright's "flaky", on main since JOURNEY_RETRIES) is not a pass, money step or not, so
 * it never closes a journey's issue nor counts as passing (CI review on #7363, 1fbf031).
 */
export function stepStates(report) {
  const states = new Map();
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const m = STEP_TITLE.exec(spec.title ?? '');
      if (!m) continue;
      const key = `${m[1]}#${Number(m[2])}`;
      const tests = spec.tests ?? [];
      const state =
        tests.length && tests.every((t) => t.status === 'skipped')
          ? 'skipped'
          : tests.length && tests.every((t) => t.status === 'expected')
            ? 'passed'
            : 'failed';
      const had = states.get(key);
      states.set(key, had === 'failed' || state === 'failed' ? 'failed' : had === 'passed' || state === 'passed' ? 'passed' : 'skipped');
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return states;
}

/** Tests with no step title in journey files (journey-verdict.mjs readReport `tests`) that passed in `before`, on the
 *  first try or the retry, and failed in `now`. Sorted. */
export function newlyBrokenTests(before, now) {
  const was = readReport(before).tests;
  return Object.entries(readReport(now).tests)
    .filter(([k, s]) => s === 'failed' && (was[k] === 'passed' || was[k] === 'flaky'))
    .map(([k]) => k)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

const sortKeys = (keys) => [...keys].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

/** Steps newly passing and newly failing in `now` against `before` (a step absent or skipped in either is neither). */
export function stepChanges(before, now) {
  const newlyPassing = [];
  const newlyFailing = [];
  for (const [key, state] of now) {
    if (state === 'passed' && before.get(key) === 'failed') newlyPassing.push(key);
    if (state === 'failed' && before.get(key) === 'passed') newlyFailing.push(key);
  }
  return { newlyPassing: sortKeys(newlyPassing), newlyFailing: sortKeys(newlyFailing) };
}

/** The issue for a run file with no journey steps that is red on main (#14166). */
export const RUN_FILE_ISSUE_PREFIX = 'Run file red on main: ';
export const runFileIssueTitle = (file) => `${RUN_FILE_ISSUE_PREFIX}${file}`;

/**
 * Each run file with no journey steps in a report, by the verdict's reading (journey-verdict.mjs readReport `runTests`):
 * { red: [{ file, failing: [{ title, status, first }] }], green: [file] }. A file is green only when every test in it
 * passed (a pass on the retry counts, as it does for the seal); a file the run did not hold is neither. Pure, sorted.
 */
export function runFileStates(report) {
  const red = [];
  const green = [];
  for (const [file, byTitle] of Object.entries(readReport(report).runTests ?? {})) {
    // A journey file's tests with no step title (`part of #n`, a blocked clause) are the verdict's to judge, once they
    // have passed on main; one that never passed is work not built yet, never a regression (#14211).
    if (isJourneyFile(file)) continue;
    const failing = Object.entries(byTitle)
      .filter(([, x]) => x !== 'passed')
      .map(([title, x]) => ({ title, status: x.status, first: x.first }));
    if (failing.length) red.push({ file, failing: failing.sort((a, b) => a.title.localeCompare(b.title, 'en')) });
    else green.push(file);
  }
  const byName = (a, b) => a.localeCompare(b, 'en');
  return { red: red.sort((a, b) => byName(a.file, b.file)), green: green.sort(byName) };
}

/**
 * Which "Run file red on main" issues to open and which to close, against the open ones. An open one on a journey file
 * closes as filed in error (`journey: true`): journey files are no run files (#14211). Pure.
 */
export function runFileIssueActions({ red, green }, issues) {
  const openBy = new Map(
    issues.filter((i) => i.title.startsWith(RUN_FILE_ISSUE_PREFIX)).map((i) => [i.title.slice(RUN_FILE_ISSUE_PREFIX.length), i]),
  );
  const journey = [...openBy].filter(([file]) => isJourneyFile(file)).map(([file, issue]) => ({ file, issue, journey: true }));
  return {
    open: red.filter((r) => !openBy.has(r.file)),
    close: [...green.filter((f) => openBy.has(f)).map((file) => ({ file, issue: openBy.get(file) })), ...journey],
  };
}

/** The body of a "Run file red on main" issue. Pure. */
export function runFileIssueBody({ file, failing }, { sha, runId, runUrl }, max = 20) {
  const line = (t) => `- \`${t.title}\` (${t.status})${t.first ? `: ${t.first.slice(0, 200)}` : ''}`;
  return [
    `\`${file}\` has ${failing.length} failing test${failing.length === 1 ? '' : 's'} on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})), each on every try. It holds no journey step, so the run's verdict does not count it and the run can read green.`,
    '',
    ...failing.slice(0, max).map(line),
    ...(failing.length > max ? [`- and ${failing.length - max} more (the run's report has them all)`] : []),
    '',
    'Until it is green, the seal holds every pull request that edits this file. Fix the file or the code it reads; never skip a test to get past it.',
    '',
    '_Opened by tooling/ci/post-merge-trust.mjs. It closes itself on the first run on main where every test in this file passes._',
  ].join('\n');
}

/** What to do with a finished whole-run check. `previous` is the conclusion of the finished run before it. */
export function decideCheck({ conclusion, attempt, previous }) {
  if (conclusion === 'success') return 'green';
  if (conclusion !== 'failure' && conclusion !== 'timed_out') return 'ignore';
  if (previous !== 'success') return 'still-red';
  return attempt <= 1 ? 'rerun' : 'broken';
}

/** The jobs that hit their time limit, from each job's annotations. */
export function timedOutJobNames(jobs) {
  return jobs.filter((j) => (j.annotations ?? []).some((a) => TIME_LIMIT.test(a.message ?? ''))).map((j) => j.name);
}

/** A run's conclusion with a time-limit cancel read as "timed_out". */
export const runConclusion = (conclusion, timedOut) => (conclusion === 'cancelled' && timedOut.length ? 'timed_out' : conclusion);

/** Checks a commit can break without touching their code: the issue says so, so nobody reverts an innocent commit. */
const OUTSIDE_CAUSES = {
  'PR checks':
    'If the red job is Dependency audit, the cause is usually a new advisory on a dependency nobody changed: the job log names it. Fix that with a dependency update (or a KNOWN entry with its reason), not a revert. A red Gitleaks is the commit: revert or fix it.',
};
export const outsideCause = (check) => (OUTSIDE_CAUSES[check] ? ['', OUTSIDE_CAUSES[check]] : []);

export const checkIssueTitle = (check) => `Broken on main: ${check}`;

/** The whole-run check whose break is bisected and reverted, and the workflow its steps come from. */
export const MONEY_CHECK = 'Customer Money browser checks';
export const MONEY_WORKFLOW_FILE = '.github/workflows/customer-money-browser.yml';
/** The roll-up job's one step (#14094): red whenever a part is, never a red of its own, so it names no config. */
export const MONEY_ROLLUP_STEP = 'Every part passed';

/** Each step of the money check's workflow that runs one Playwright config, step name -> config path. Pure. */
export function browserCheckSteps(workflowText) {
  const steps = new Map();
  let name = null;
  for (const line of String(workflowText).split('\n')) {
    const n = /^\s*- name:\s*(.+?)\s*$/.exec(line);
    if (n) {
      name = n[1].replace(/^(['"])(.*)\1$/, '$2');
      continue;
    }
    const r = /^\s*run:\s*pnpm exec playwright test --config (\S+)\s*$/.exec(line);
    if (r && name) steps.set(name, r[1]);
  }
  return steps;
}

/**
 * The configs a red money run is bisected on: its failed steps' configs, the roll-up's aside. When a failed step runs no config (the build,
 * the browser, the install) or no step is marked failed (a time limit), every config the workflow runs: the probe builds
 * first, so a build break is found too. `jobs` the run's latest jobs with their steps. Pure.
 */
export function failingBrowserChecks(jobs, steps) {
  const all = [...new Set(steps.values())];
  const failed = (jobs ?? [])
    .flatMap((j) => (j.steps ?? []).filter((s) => s.conclusion === 'failure').map((s) => s.name))
    .filter((n) => n !== MONEY_ROLLUP_STEP);
  const named = failed.map((n) => steps.get(n));
  return failed.length && named.every(Boolean) ? [...new Set(named)] : all;
}

/** main-bisect.yml's dispatch for a money break between `good` and `bad`. Pure. */
export const moneyBisectDispatch = ({ good, bad, configs, runId }) => ({
  ref: 'main',
  inputs: { good, bad, tests: configs.join('\n'), red_run: String(runId) },
});

/** Start the bisect of a money break, which opens the culprit's revert (main-bisect.yml revert-open). Says what it did. */
async function startMoneyBisect({ repo, runId, sha }, good) {
  const steps = browserCheckSteps(readFileSync(MONEY_WORKFLOW_FILE, 'utf8'));
  const jobs = await runJobs(`/repos/${repo}/actions/runs/${runId}/jobs?filter=latest`, async (p) => (await gh('GET', p)).json);
  const configs = failingBrowserChecks(jobs, steps);
  if (!configs.length) return `bisect not started: ${MONEY_WORKFLOW_FILE} runs no Playwright config`;
  const r = await gh(
    'POST',
    `/repos/${repo}/actions/workflows/main-bisect.yml/dispatches`,
    moneyBisectDispatch({ good, bad: sha, configs, runId }),
  );
  return [204, 0].includes(r.status)
    ? `bisect started between ${good.slice(0, 10)} and ${sha.slice(0, 10)} on ${configs.join(', ')}`
    : `bisect not started: HTTP ${r.status}`;
}
export const timeLimitIssueTitle = (check) => `Broken on main: ${check} (time limit)`;
export const journeyIssueTitle = (journey) => `Journey broken on main: ${journey}`;
export const setAsideIssueTitle = (row) => `Set aside on main until ${String(row.until).slice(0, 10)}: ${row.step.replace('#', ' #')}`;

/** The issue for a step the verdict set aside (a row of set-aside.json). */
export function setAsideIssueBody(row, runUrl) {
  const until = String(row.until).slice(0, 16).replace('T', ' ');
  return [
    `\`${row.step.replace('#', ' #')}\` failed, then passed on its retry, on main (first in run ${row.since}; this issue comes from [this run](${runUrl})), so the machine set it aside until ${until} UTC (tooling/ci/journey-verdict.mjs).`,
    '',
    `- Owner: ${row.owner} (its journey's module in docs/roadmap/journeys.json).`,
    '- Until then it still runs and each run shows its result, it does not count as proven, and its failure does not turn main red, unless it fails outright in two runs in a row (broken, not flaky).',
    `- After ${until} UTC, a failure on every try turns main's journeys verdict red again; a pass only on its retry is a pass with its own \`flaky\` issue.`,
    `- Fix the test or the code it checks, never by weakening the test${row.file ? `: apps/customer/tests/real-app/${row.file}` : ''}.`,
    '',
    `<!-- set-aside: ${row.step} -->`,
    '_Opened by tooling/ci/post-merge-trust.mjs. A money step is never set aside._',
  ].join('\n');
}

/**
 * What to do with the set-aside issues: `rows` is set-aside.json's steps, `issues` every set-aside issue (open or closed,
 * by title). Opens one for each active row that has none yet; closes the open one of each row whose set-aside ended.
 */
export function setAsideIssueActions(rows, issues) {
  const byTitle = new Map((issues ?? []).map((i) => [i.title, i]));
  const ok = (rows ?? []).filter((r) => typeof r?.step === 'string');
  return {
    open: ok.filter((r) => r.active && !byTitle.has(setAsideIssueTitle(r))),
    close: ok
      .filter((r) => !r.active && byTitle.get(setAsideIssueTitle(r))?.state === 'open')
      .map((r) => ({ row: r, issue: byTitle.get(setAsideIssueTitle(r)) })),
  };
}
export const flakyIssueTitle = (row) => `Flaky step on main: ${row.step.replace('#', ' #')}`;
/** The title the same issue had before 12 Nov 2026, while only money steps got one: still open ones count. */
const oldFlakyIssueTitle = (row) => `Flaky money step on main: ${row.step.replace('#', ' #')}`;

/** The issue for a step that failed, then passed on its retry, on main (a row of set-aside.json's `flaky`). */
export function flakyIssueBody(row, runUrl, sha) {
  return [
    `\`${row.step.replace('#', ' #')}\` failed, then passed on its retry, on main in [this run](${runUrl}) (tooling/ci/journey-verdict.mjs).`,
    '',
    `- Owner: ${row.owner ?? 'no area named: its journey names no module in docs/roadmap/journeys.json'}.`,
    "- It is a pass: it doesn't turn main red (the lead's decision of 12 Nov 2026 under OWNER 296 and 297), but it never counts as proven from that run.",
    '- Failing on every try on main still bisects and reverts the commit that broke it.',
    `- Fix the race in the test or the code it checks, never by weakening the test${row.file ? `: apps/customer/tests/real-app/${row.file}` : ''}. A rare real bug can look like this.`,
    '',
    `<!-- flaky-step: ${row.step} -->`,
    // The commit it was filed on: a full run on a newer commit that fails it outright counts towards flakyPromotions.
    ...(sha ? [`<!-- flaky-since: ${sha} -->`] : []),
    // A money step (setAsideGuard; a row with no `money` counts as money): project-state's pull ranks its fix first.
    ...(row.money !== false ? [`<!-- money-flaky: ${row.step} -->`] : []),
    '_Opened by tooling/ci/post-merge-trust.mjs._',
  ].join('\n');
}

/**
 * What each flaky row gets: `rows` is set-aside.json's `flaky`, `issues` the open ones (by title, old or new). A step
 * with no open issue opens one; a step whose issue is open gets a comment on it, so the issue itself shows that it
 * happened again (#8838: #7962 was handed out 13 times while its recurrences showed only inside run artifacts). Pure.
 */
export function flakyIssueActions(rows, issues) {
  const open = new Map((issues ?? []).filter((i) => i.state === 'open').map((i) => [i.title, i]));
  const seen = new Set();
  const acts = { open: [], comment: [] };
  for (const r of rows ?? []) {
    if (typeof r?.step !== 'string' || seen.has(r.step)) continue;
    seen.add(r.step);
    const issue = open.get(flakyIssueTitle(r)) ?? open.get(oldFlakyIssueTitle(r));
    if (issue) acts.comment.push({ row: r, issue });
    else acts.open.push(r);
  }
  return acts;
}

const flakyAgainMark = (row, runId) => `<!-- flaky-again: ${row.step} run ${runId} -->`;

/** The comment on a step's open flaky issue when it passed only on its retry again: the fact its body states. Pure. */
export function flakyAgainBody({ row, runId, runUrl, attempt }) {
  return [
    `\`${row.step.replace('#', ' #')}\` failed, then passed on its retry, on main in [run ${runId}](${runUrl})${attempt ? `, attempt ${attempt}` : ''}.`,
    '',
    flakyAgainMark(row, runId),
    '_Written by tooling/ci/post-merge-trust.mjs._',
  ].join('\n');
}

/** Whether `comments` (an issue's) already say this step passed only on its retry in this run. Pure. */
export function flakyAgainPosted(comments, row, runId) {
  const mark = flakyAgainMark(row, runId);
  return (comments ?? []).some((c) => typeof c?.body === 'string' && c.body.includes(mark));
}

/**
 * A `flaky` step that is really broken (#11160): on 27 Nov J-wallet-01 #5 was filed flaky (#11149) because it passed
 * run alone on main's head, then failed outright on every full main run after, and sat behind other work as flaky for
 * hours. So an open `flaky` issue also gets `regression` (it goes out first, like any main red) once one of its steps
 * fails outright, on every try, in this full run and in the finished run before it, both on commits newer than the one
 * it was filed on. A pass, or a pass only on its retry, in either run leaves it flaky. It keeps `flaky`, so the seal's
 * tracking (journey-seal.mjs trackingIssue) and the pull's grouping still read it.
 */
const FLAKY_MARK = /<!-- (?:money-)?flaky(?:-step)?: (J-[\w-]+?#\d+) -->/g;
const FLAKY_TITLE_STEPS = /^Flaky (?:money )?step on main: (J-[\w-]+)((?: #\d+)+)\s*$/;

/** The steps a flaky issue names: its marks, else its title. Pure. */
export function flakyIssueSteps(issue) {
  const marked = [...String(issue?.body ?? '').matchAll(FLAKY_MARK)].map((m) => m[1]);
  if (marked.length) return [...new Set(marked)];
  const t = FLAKY_TITLE_STEPS.exec(String(issue?.title ?? ''));
  return t
    ? t[2]
        .trim()
        .split(/\s+/)
        .map((n) => `${t[1]}${n}`)
    : [];
}

/** Where a flaky issue was filed: the commit (the settle's, journeys-revert.mjs, or `flaky-since`), else its opening time. */
export function flakyIssueBase(issue) {
  const body = String(issue?.body ?? '');
  const settle = /<!-- journeys-settle v1 (\{.*?\}) -->/.exec(body);
  let sha = /<!-- flaky-since: ([0-9a-f]{7,40}) -->/.exec(body)?.[1] ?? null;
  if (!sha && settle) {
    try {
      sha = JSON.parse(settle[1]).sha ?? null;
    } catch {
      sha = null;
    }
  }
  return sha ? { sha } : { at: issue?.created_at ?? null };
}

/**
 * Which open flaky issues become regressions after this run. `issues`: open `flaky` issues; `now`, `prev`: readReport
 * states of this run and the finished run before it; `nowRun`, `prevRun`: those runs ({ head_sha, created_at });
 * `newer(base, run)`: whether the run's commit is newer than the issue's base (compare says ahead; a base time: the run
 * was created after it). Returns [{ issue, step }]. Async only for `newer`.
 */
export async function flakyPromotions({ issues, now, prev, nowRun, prevRun, newer }) {
  if (!prevRun || !nowRun) return [];
  const out = [];
  for (const issue of issues ?? []) {
    const labels = (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
    if (issue.state !== 'open' || issue.pull_request || !labels.includes('flaky') || labels.includes('regression')) continue;
    const step = flakyIssueSteps(issue).find((s) => now[s] === 'failed' && prev[s] === 'failed');
    if (!step) continue;
    const base = flakyIssueBase(issue);
    if ((await newer(base, prevRun)) && (await newer(base, nowRun))) out.push({ issue, step });
  }
  return out;
}

/** The comment on a flaky issue that becomes a regression. Pure. */
export function flakyPromotionBody({ step, nowRun, prevRun }) {
  const s = step.replace('#', ' #');
  return [
    `\`${s}\` failed outright, on every try, in two full runs on main in a row since this issue was filed: [run ${prevRun.id}](${prevRun.html_url}) on \`${prevRun.head_sha.slice(0, 10)}\` and [run ${nowRun.id}](${nowRun.html_url}) on \`${nowRun.head_sha.slice(0, 10)}\`. That is broken, not flaky: it is now a \`regression\` and goes out first, like any red on main.`,
    '',
    'Find what makes it fail in the full run (often an earlier test changing shared state), and fix it there; never by weakening the test.',
    '',
    '_Posted by tooling/ci/post-merge-trust.mjs._',
  ].join('\n');
}

const CHECK_RED = /failed twice on `([0-9a-f]{7,40})`/g;
const STEPS_MARK = /<!-- steps: ([^>]*) -->/g;

/** The commits a check's open issue names as red, from its body and later comments. */
export function checkRedShas(texts) {
  return [...new Set(texts.flatMap((t) => [...(t ?? '').matchAll(CHECK_RED)].map((m) => m[1])))];
}

/** The steps a journey's open issue names, from its body and later comments. */
export function issueSteps(texts) {
  return sortKeys(
    new Set(
      texts.flatMap((t) =>
        [...(t ?? '').matchAll(STEPS_MARK)].flatMap((m) =>
          m[1]
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ),
    ),
  );
}

/** Markdown lines for the commits between two runs, newest last; at most `max`, then a count of the rest. */
export function commitLines(commits, max = 30) {
  const lines = commits.slice(-max).map((c) => {
    const subject = (c.commit?.message ?? '').split('\n')[0];
    const who = c.author?.login ? ` by ${c.author.login}` : '';
    return `- \`${c.sha.slice(0, 10)}\` ${subject}${who}`;
  });
  if (commits.length > max) lines.unshift(`- … ${commits.length - max} older commits (see the compare link)`);
  return lines;
}

/**
 * The "breaking commit" lines of a break issue. Two runs on the same commit (the daily scheduled journeys run, or a
 * manual run) have no commit between them: then the break is not a code change, and the issue says so.
 */
export function breakingCommitLines(commits, url) {
  if (commits.length === 0)
    return ['No commit changed between these runs, so no commit broke it: the step is flaky or something outside the code changed.'];
  return [
    commits.length === 1 ? 'The breaking commit:' : `The breaking commit is one of these ${commits.length} ([compare](${url})):`,
    ...commitLines(commits),
  ];
}

// ── GitHub API ────────────────────────────────────────────────────────────
const API = 'https://api.github.com';
async function gh(method, path, body, { alreadyRunningOk = false } = {}) {
  if (process.env.DRY_RUN === '1' && method !== 'GET') {
    console.log(`DRY_RUN ${method} ${path}${body ? `\n${JSON.stringify(body, null, 2)}` : ''}`);
    return { status: 0, json: null };
  }
  const res = await fetch(path.startsWith('https://') ? path : `${API}${path}`, {
    method,
    headers: {
      ...(process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {}),
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  countCall(res);
  const text = await res.text();
  // AGENTS.md's one exception: "403 This workflow is already running" on a re-run only means the run is in progress.
  if (alreadyRunningOk && res.status === 403 && /already running/i.test(text)) return { status: 403, json: null, alreadyRunning: true };
  if (res.status === 403 || res.status === 429) {
    // AGENTS.md: a 403 or 429 from GitHub is a stop. No retry, no loop.
    throw new Error(`GitHub ${res.status} on ${method} ${path}: stopping, not retrying`);
  }
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const SHARD_JOB = /^Journeys \(shard (\d+) of (\d+)\)$/;
const SHARD_ARTIFACT = /^real-app-journeys-shard-(\d+)$/;

/**
 * The shards with no report: `jobs` the run's latest jobs, `artifacts` its artifact names. Every shard 1..N counts, N
 * from the shard jobs' "of N", since a shard GitHub abandoned may have no job at all (run 42669837919: 25 of 32 jobs).
 * Returns "shard <n> of <N>" for each shard whose `real-app-journeys-shard-<n>` artifact is missing.
 */
export function shardsWithoutReport(jobs, artifacts) {
  const totals = (jobs ?? []).map((j) => SHARD_JOB.exec(j?.name ?? '')?.[2]).filter(Boolean);
  if (!totals.length) return [];
  const total = Math.max(...totals.map(Number));
  const sent = new Set((artifacts ?? []).map((n) => SHARD_ARTIFACT.exec(n)?.[1]).filter(Boolean));
  return Array.from({ length: total }, (_, i) => String(i + 1))
    .filter((n) => !sent.has(n))
    .map((n) => `shard ${n} of ${total}`);
}

/** Whether GitHub took a re-run request: a 2xx, or the "already running" 403 that gh() lets through. */
export const rerunTaken = (r) => Boolean(r?.alreadyRunning) || (Number.isInteger(r?.status) && r.status >= 200 && r.status < 300);

/**
 * Whether to re-run a red journeys run's failed jobs once because a shard sent no report. Only on its first attempt, and
 * only when that re-run can bring back nothing but the missing reports: every shard with no report has a job (an
 * abandoned shard with none may not come back with "re-run failed jobs", and re-running the whole run would retry shards
 * that reported reds), and every failed shard job is one with no report (a failed shard that did report keeps its
 * result; a shard whose journeys failed passes its job, so it is never re-run). `jobs` the run's latest jobs, `missing`
 * shardsWithoutReport(). Otherwise its red stands as reported. Returns { rerun, why }.
 */
export function shardRerun({ attempt, conclusion, jobs, missing }) {
  if (!(attempt <= 1 && conclusion === 'failure' && missing.length > 0)) return { rerun: false };
  const shardName = (j) => {
    const m = SHARD_JOB.exec(j?.name ?? '');
    return m ? `shard ${m[1]} of ${m[2]}` : null;
  };
  const withJob = new Set((jobs ?? []).map(shardName).filter(Boolean));
  if (!missing.every((m) => withJob.has(m)))
    return { rerun: false, why: 'a shard with no report has no job (abandoned), so only a person may re-run the whole run' };
  const failed = (jobs ?? []).filter((j) => shardName(j) && j.conclusion && j.conclusion !== 'success' && j.conclusion !== 'skipped');
  if (!failed.every((j) => missing.includes(shardName(j))))
    return { rerun: false, why: 'a failed shard also sent a report, and a re-run would replace it' };
  return { rerun: true };
}

async function missingShardReports(repo, runId) {
  const jobs = await runJobs(`/repos/${repo}/actions/runs/${runId}/jobs?filter=latest`, async (p) => (await gh('GET', p)).json);
  const { json: arts } = await gh('GET', `/repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`);
  if (!Array.isArray(jobs) || !Array.isArray(arts?.artifacts)) throw new Error(`could not read run ${runId}'s jobs or artifacts`);
  const missing = shardsWithoutReport(
    jobs,
    arts.artifacts.filter((a) => !a.expired).map((a) => a.name),
  );
  return { missing, jobs };
}

/** The names of a run's jobs (latest attempt) that hit their time limit. */
async function timedOutJobs(repo, runId) {
  const all = await runJobs(`/repos/${repo}/actions/runs/${runId}/jobs`, async (p) => (await gh('GET', p)).json);
  const jobs = [];
  for (const job of all ?? []) {
    if (job.conclusion === 'success' || job.conclusion === 'skipped') continue;
    const { json: annotations } = await gh('GET', `/repos/${repo}/check-runs/${job.id}/annotations?per_page=50`);
    jobs.push({ name: job.name, annotations: annotations ?? [] });
  }
  return timedOutJobNames(jobs);
}

const MAIN_EVENTS = new Set(['push', 'workflow_dispatch', 'schedule']);

/** The newest finished green run of this workflow on main created after `createdAt`, or null. Pure. */
export function newerGreenRun(runs, runId, createdAt) {
  return (
    (runs ?? [])
      .filter(
        (r) =>
          r.id !== Number(runId) &&
          r.created_at > createdAt &&
          MAIN_EVENTS.has(r.event) &&
          (!r.status || r.status === 'completed') &&
          r.conclusion === 'success',
      )
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] ?? null
  );
}

async function completedMainRuns(repo, workflowId) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/${workflowId}/runs?branch=main&status=completed&per_page=100`);
  return json?.workflow_runs ?? [];
}

/**
 * Finished runs of this workflow on main created before `runId`, newest first, at most `want` of them. Skipped runs and
 * runs replaced by a newer one are left out; a run cancelled by a time limit counts as "timed_out".
 */
async function earlierRuns(repo, workflowId, runId, createdAt, want, completed) {
  const all = completed ?? (await completedMainRuns(repo, workflowId));
  const runs = all
    // A pull request from a fork's own `main` branch reports head_branch "main" too; only main's own runs count.
    .filter((r) => r.id !== Number(runId) && r.created_at < createdAt && MAIN_EVENTS.has(r.event))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const out = [];
  let lookups = 0;
  for (const r of runs) {
    if (out.length >= want) break;
    if (COUNTED.has(r.conclusion)) out.push(r);
    else if (r.conclusion === 'cancelled' && lookups++ < CANCELLED_LOOKUPS && (await timedOutJobs(repo, r.id)).length)
      out.push({ ...r, conclusion: 'timed_out' });
  }
  return out;
}

async function findOpenIssue(repo, title) {
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
  const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
  return (json?.items ?? []).find((i) => i.title === title) ?? null;
}

/** Open issues whose title starts with `prefix`. */
async function openIssuesTitled(repo, prefix) {
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${prefix.trim()}"`);
  const { json } = await gh('GET', `/search/issues?q=${q}&per_page=100`);
  return (json?.items ?? []).filter((i) => i.title.startsWith(prefix));
}

async function issueTexts(repo, issue) {
  const { json: comments } = await gh('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
  return [issue.body, ...(comments ?? []).map((c) => c.body)];
}

/**
 * The labels a builder's pick rule reads (project-state BUILDER.md, pick 1; OWNER 289 item 6): a journey's break issue
 * is a `regression`, as is a whole check's or a time limit's (#7910 opened bare and no builder could see it), a step that failed then passed on its retry is `flaky`. The bisect adds `main-unknown-red` when it
 * can trace a red to no single merge (journeys-revert.mjs). Every issue stays the one main trust opens: no second issue.
 */
export const ISSUE_LABELS = { break: ['regression'], setAside: ['flaky'] };

/** The POST /issues payload: the title, the body and the issue's labels, when it has any. Pure. */
export const newIssuePayload = (title, body, labels = []) => ({ title, body, ...(labels.length ? { labels } : {}) });

async function upsertIssue(repo, title, body, labels = []) {
  const existing = await findOpenIssue(repo, title);
  if (existing) {
    await gh('POST', `/repos/${repo}/issues/${existing.number}/comments`, { body });
    // An issue opened before the labels existed gets them on its next comment.
    if (labels.length) await gh('POST', `/repos/${repo}/issues/${existing.number}/labels`, { labels });
    return `commented on #${existing.number}`;
  }
  const { json } = await gh('POST', `/repos/${repo}/issues`, newIssuePayload(title, body, labels));
  return `opened #${json?.number}`;
}

async function closeIssue(repo, issue, body) {
  await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body });
  await gh('PATCH', `/repos/${repo}/issues/${issue.number}`, { state: 'closed', state_reason: 'completed' });
}

async function between(repo, from, to) {
  const { json } = await gh('GET', `/repos/${repo}/compare/${from}...${to}`);
  return { commits: json?.commits ?? [], url: `https://github.com/${repo}/compare/${from.slice(0, 10)}...${to.slice(0, 10)}` };
}

/** A JSON file of a run's journeys artifact (its report by default), or null when the run kept none (the stack or browser
 *  did not start). */
async function journeyReport(repo, runId, file = 'report.json') {
  const { json } = await gh('GET', `/repos/${repo}/actions/runs/${runId}/artifacts?name=${JOURNEYS_ARTIFACT}&per_page=5`);
  const artifact = (json?.artifacts ?? []).find((a) => a.name === JOURNEYS_ARTIFACT && !a.expired);
  if (!artifact) return null;
  const res = await fetch(artifact.archive_download_url, {
    headers: process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {},
  });
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on the artifact of run ${runId}: stopping`);
  if (!res.ok) return null;
  const dir = mkdtempSync(join(tmpdir(), 'journeys-'));
  try {
    const zip = join(dir, 'a.zip');
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    const entry = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })
      .split('\n')
      .find((e) => e.endsWith(`journeys/${file}`) || e === file);
    if (!entry) return null;
    return JSON.parse(execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function summary(lines) {
  const text = `${lines.join('\n')}\n`;
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}

async function wholeRunCheck(ctx) {
  const { repo, name, runId, attempt, conclusion, sha, runUrl, earlier, newerGreen } = ctx;
  const prev = earlier[0];
  const action = decideCheck({ conclusion, attempt, previous: prev?.conclusion });
  console.log(`${name} run ${runId} attempt ${attempt}: ${conclusion} (previous: ${prev?.conclusion ?? 'none'}) -> ${action}`);
  if (newerGreen && (action === 'rerun' || action === 'broken' || action === 'still-red')) {
    console.log(
      `${name} run ${runId} attempt ${attempt}: ${conclusion}, superseded by newer green run ${newerGreen.id} (${newerGreen.head_sha.slice(0, 10)}); no re-run or issue`,
    );
    return;
  }
  if (action === 'rerun') {
    const r = await gh('POST', `/repos/${repo}/actions/runs/${runId}/rerun-failed-jobs`, undefined, { alreadyRunningOk: true });
    console.log(
      r.alreadyRunning
        ? 'a re-run of this run is already in progress; no further action until it finishes'
        : `re-run of failed jobs requested (${r.status}); no further action until it finishes`,
    );
    return;
  }
  if (action === 'broken') {
    const { commits, url } = await between(repo, prev.head_sha, sha);
    const body = [
      `\`${name}\` failed twice on \`${sha.slice(0, 10)}\` (the failed jobs were re-run once): [run ${runId}](${runUrl}). It passed on \`${prev.head_sha.slice(0, 10)}\` ([run ${prev.id}](${prev.html_url})).`,
      '',
      ...breakingCommitLines(commits, url),
      ...outsideCause(name),
      ...(name === MONEY_CHECK
        ? ['', 'Main bisect searches these commits for the one that broke it and opens its revert, which merges by itself.']
        : []),
      '',
      '_Opened by tooling/ci/post-merge-trust.mjs. Nothing is skipped or blocked; fix or revert the commit._',
    ].join('\n');
    console.log(await upsertIssue(repo, checkIssueTitle(name), body, ISSUE_LABELS.break));
    if (name === MONEY_CHECK) console.log(await startMoneyBisect(ctx, prev.head_sha));
    return;
  }
  if (action === 'still-red') {
    if (!prev) return;
    const open = await findOpenIssue(repo, checkIssueTitle(name));
    if (open) return console.log(`#${open.number} already tracks it`);
    const lastGreen = (await earlierRuns(repo, ctx.workflowId, runId, ctx.createdAt, 100, ctx.completed)).find(
      (r) => r.conclusion === 'success',
    );
    const range = lastGreen ? await between(repo, lastGreen.head_sha, sha) : null;
    console.log(
      await upsertIssue(
        repo,
        checkIssueTitle(name),
        untrackedRedBody({ name, sha, runId, runUrl, prev, lastGreen, range }),
        ISSUE_LABELS.break,
      ),
    );
  }
  if (action === 'green') {
    const issue = await findOpenIssue(repo, checkIssueTitle(name));
    if (!issue) return console.log(`no open "${checkIssueTitle(name)}" issue`);
    const reds = checkRedShas(await issueTexts(repo, issue));
    const statuses = [];
    for (const red of reds) statuses.push((await gh('GET', `/repos/${repo}/compare/${red}...${sha}`)).json?.status);
    if (!statuses.length || !statuses.every((s) => s === 'ahead' || s === 'identical'))
      return console.log(`#${issue.number} stays open (${reds.join(', ') || 'no red commit named'}: ${statuses.join(', ')})`);
    await closeIssue(
      repo,
      issue,
      `\`${name}\` passes again on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
    );
    console.log(`closed #${issue.number}`);
  }
}

/** The issue body for a check red on two runs in a row that no open issue tracks. */
export function untrackedRedBody({ name, sha, runId, runUrl, prev, lastGreen, range }) {
  return [
    `\`${name}\` failed twice on \`${sha.slice(0, 10)}\`: [run ${runId}](${runUrl}), and the run before it on \`${prev.head_sha.slice(0, 10)}\` ([run ${prev.id}](${prev.html_url})). No open issue tracked it.`,
    '',
    ...(lastGreen
      ? [
          `It last passed on \`${lastGreen.head_sha.slice(0, 10)}\` ([run ${lastGreen.id}](${lastGreen.html_url})). The breaking commit is one of these ${range.commits.length} ([compare](${range.url})):`,
          ...commitLines(range.commits),
        ]
      : ['No green run in the last 100 finished runs on main, so no commit range can be named.']),
    ...outsideCause(name),
    '',
    '_Opened by tooling/ci/post-merge-trust.mjs. Nothing is skipped or blocked; it closes itself when the check passes again._',
  ].join('\n');
}

/** The one issue for shards that sent no report on two attempts in a row (or that GitHub wouldn't re-run). */
export const LOST_SHARD_TITLE = 'Broken on main: Real-app journeys (shard lost)';

/**
 * Opens (or comments on) the lost-shard issue, labelled so a builder's pick reads it (the lead's decision of 12 Nov 2026,
 * items 3 and 4: a shard with no report is run again by code until it has a report or has failed the same way twice,
 * then one labelled issue); closes it on a run where every shard reported.
 */
/** The lost-shard issue's body. Pure. */
export function lostShardBody({ missing, sha, runId, runUrl, attempt, why }) {
  return [
    `${missing.map((m) => `\`${m}\``).join(', ')} sent no report on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl}), attempt ${attempt}${why ? `; ${why}` : ', after its one re-run'}), so ${missing.length === 1 ? 'its' : 'their'} journeys count as not passing.`,
    '',
    "Read the shard job's log for the step that died before the tests (a runner lost, a package mirror down, the stack not starting); never skip a journey to get past it.",
    '',
    '_Opened by tooling/ci/post-merge-trust.mjs. It closes itself on the next run where every shard reports._',
  ].join('\n');
}

async function lostShardCheck({ repo, runId, sha, runUrl, attempt }, missing, why) {
  if (missing.length) {
    const body = lostShardBody({ missing, sha, runId, runUrl, attempt, why });
    return `- Shards with no report: ${missing.join(', ')}: ${await upsertIssue(repo, LOST_SHARD_TITLE, body, ISSUE_LABELS.break)}`;
  }
  const issue = await findOpenIssue(repo, LOST_SHARD_TITLE);
  if (!issue) return null;
  await closeIssue(
    repo,
    issue,
    `Every shard of [run ${runId}](${runUrl}) on \`${sha.slice(0, 10)}\` sent its report. Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
  );
  return `- Shards with no report: none, closed #${issue.number}`;
}

/** Opens (or comments on) the time-limit issue when jobs hit their limit; closes it on a run where none did. */
async function timeLimitCheck({ repo, name, runId, sha, runUrl, timedOut, newerGreen }) {
  const title = timeLimitIssueTitle(name);
  if (timedOut.length) {
    if (newerGreen)
      return `- Time limit: ${timedOut.join(', ')}: superseded by newer green [run ${newerGreen.id}](${newerGreen.html_url}) on \`${newerGreen.head_sha.slice(0, 10)}\`, no issue opened`;
    const body = [
      `${timedOut.map((j) => `\`${j}\``).join(', ')} hit a time limit on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})), so ${timedOut.length === 1 ? 'its' : 'their'} journeys did not finish and count as not passing.`,
      '',
      'Find the step that hangs, or give the journeys more shards (MAX_SHARDS in tooling/scripts/journey-shards.mjs); never shorten or skip a journey to fit.',
      '',
      '_Opened by tooling/ci/post-merge-trust.mjs. It closes itself on the next run where no job hits its limit._',
    ].join('\n');
    return `- Time limit: ${timedOut.join(', ')}: ${await upsertIssue(repo, title, body, ISSUE_LABELS.break)}`;
  }
  const issue = await findOpenIssue(repo, title);
  if (!issue) return null;
  await closeIssue(
    repo,
    issue,
    `No job hit its time limit on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
  );
  return `- Closed #${issue.number} (no job hit its time limit)`;
}

/** One issue per step the run's verdict set aside, naming its owner and end date. */
async function setAsideCheck({ repo, runId, runUrl }) {
  const list = await journeyReport(repo, runId, 'set-aside.json');
  if (!list?.steps?.length) return null;
  const q = encodeURIComponent(`repo:${repo} is:issue in:title "Set aside on main until"`);
  const { json: found } = await gh('GET', `/search/issues?q=${q}&per_page=100`);
  const { open, close } = setAsideIssueActions(list.steps, found?.items ?? []);
  const lines = [];
  for (const row of open) {
    const { json } = await gh(
      'POST',
      `/repos/${repo}/issues`,
      newIssuePayload(setAsideIssueTitle(row), setAsideIssueBody(row, runUrl), ISSUE_LABELS.setAside),
    );
    lines.push(`- ${row.step} set aside until ${row.until} (owner: ${row.owner}): opened #${json?.number}`);
  }
  for (const { row, issue } of close) {
    await closeIssue(
      repo,
      issue,
      `The set-aside of ${row.step.replace('#', ' #')} ended on ${row.until}: a failure on every try now turns main's journeys verdict red, and a pass only on its retry opens its own \`flaky\` issue ([run](${runUrl})).\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
    );
    lines.push(`- ${row.step}: set-aside ended, closed #${issue.number}`);
  }
  return lines;
}

/**
 * One open `flaky` issue per step that passed only on its retry in this run and no set-aside tracks; a step whose issue
 * is open gets one comment on it per run.
 */
async function flakyCheck({ repo, runId, runUrl, sha, attempt, createdAt }) {
  const list = await journeyReport(repo, runId, 'set-aside.json');
  // `moneyFlaky`: the same list in a run from before 12 Nov 2026.
  const rows = list?.flaky ?? list?.moneyFlaky ?? [];
  if (!rows.length) return null;
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "on main" Flaky`);
  const { json: found } = await gh('GET', `/search/issues?q=${q}&per_page=100`);
  const lines = [];
  const acts = flakyIssueActions(rows, found?.items ?? []);
  for (const { row, issue } of acts.comment) {
    // A comment for this run is newer than the run, so only those are read (an issue may hold more than a page).
    const since = createdAt ? `&since=${encodeURIComponent(createdAt)}` : '';
    const { json: comments } = await gh('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100${since}`);
    if (!Array.isArray(comments)) {
      lines.push(`- ${row.step} passed only on its retry again: #${issue.number}'s comments not read, so none written`);
      continue;
    }
    if (flakyAgainPosted(comments, row, runId)) continue;
    await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: flakyAgainBody({ row, runId, runUrl, attempt }) });
    lines.push(`- ${row.step} passed only on its retry again: commented on #${issue.number}`);
  }
  for (const row of acts.open) {
    const { json } = await gh('POST', `/repos/${repo}/issues`, {
      title: flakyIssueTitle(row),
      body: flakyIssueBody(row, runUrl, sha),
      labels: ['flaky'],
    });
    lines.push(`- ${row.step} passed only on its retry (owner: ${row.owner ?? 'none named'}): opened #${json?.number}`);
  }
  return lines;
}

/** Open flaky issues whose step failed outright in this run and the one before it become regressions (flakyPromotions). */
async function promoteFlaky({ repo, runId, sha, createdAt }, now, prev, prevRun) {
  const { json: issues } = await gh('GET', `/repos/${repo}/issues?labels=flaky&state=open&per_page=100`);
  if (!Array.isArray(issues)) return ['- Flaky issues not read, so none was checked for a regression.'];
  const nowRun = { id: runId, head_sha: sha, created_at: createdAt, html_url: `https://github.com/${repo}/actions/runs/${runId}` };
  const seen = new Map();
  const newer = async (base, run) => {
    if (!base.sha) return Boolean(base.at && run.created_at > base.at);
    const k = `${base.sha}...${run.head_sha}`;
    if (!seen.has(k)) seen.set(k, (await gh('GET', `/repos/${repo}/compare/${k}?per_page=1`)).json?.status === 'ahead');
    return seen.get(k);
  };
  const lines = [];
  const promoted = await flakyPromotions({ issues, now: readReport(now).states, prev: readReport(prev).states, nowRun, prevRun, newer });
  for (const { issue, step } of promoted) {
    await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: flakyPromotionBody({ step, nowRun, prevRun }) });
    await gh('POST', `/repos/${repo}/issues/${issue.number}/labels`, { labels: ['regression'] });
    lines.push(`- #${issue.number} (${step}) failed outright in two full runs in a row: now a regression`);
  }
  return lines;
}

/** Opens a "Run file red on main" issue for each red run file with no journey steps; closes one whose file is green. */
async function runFileCheck({ repo, runId, sha, runUrl }, report) {
  const states = runFileStates(report);
  if (!states.red.length && !states.green.length) return null;
  const { json: issues } = await gh(
    'GET',
    `/search/issues?q=${encodeURIComponent(`repo:${repo} is:issue is:open in:title "${RUN_FILE_ISSUE_PREFIX.trim()}"`)}&per_page=100`,
  );
  if (!Array.isArray(issues?.items)) return ['- Open run-file issues not read, so none was opened or closed.'];
  const { open, close } = runFileIssueActions(states, issues.items);
  const lines = [];
  for (const row of open) {
    const { json } = await gh(
      'POST',
      `/repos/${repo}/issues`,
      newIssuePayload(runFileIssueTitle(row.file), runFileIssueBody(row, { sha, runId, runUrl }), ISSUE_LABELS.break),
    );
    lines.push(`- ${row.file}: ${row.failing.length} failing, opened #${json?.number}`);
  }
  const tracked = new Set(issues.items.map((i) => i.title));
  for (const row of states.red)
    if (tracked.has(runFileIssueTitle(row.file))) lines.push(`- ${row.file}: ${row.failing.length} failing, its issue is open`);
  for (const { file, issue, journey } of close) {
    await closeIssue(
      repo,
      issue,
      journey
        ? `\`${file}\` is a journey file: the verdict judges its tests with no step title once they have passed on main, and one that never passed is work not built yet (#14211). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`
        : `Every test in \`${file}\` passes on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
    );
    lines.push(journey ? `- ${file}: a journey file, closed #${issue.number}` : `- ${file}: green again, closed #${issue.number}`);
  }
  return lines;
}

async function journeysCheck(ctx) {
  const timeLine = await timeLimitCheck(ctx);
  if (timeLine) summary(['### Journeys time limit', '', timeLine]);
  const asideLines = await setAsideCheck(ctx);
  if (asideLines?.length) summary(['### Set aside by the machine', '', ...asideLines]);
  const flakyLines = await flakyCheck(ctx);
  if (flakyLines?.length) summary(['### Steps that passed only on their retry', '', ...flakyLines]);
  // A shard that sent no report: re-run its failed jobs once, after this attempt's own checks above, and judge the next
  // attempt instead (project-state #1786, 10 Nov). Never a shard that reported, and never the whole run. When a newer
  // finished green run on main already superseded this run (#12784), neither re-run nor open a lost-shard issue.
  const { missing, jobs } = await missingShardReports(ctx.repo, ctx.runId);
  if (missing.length && ctx.newerGreen) {
    summary([
      '### Shards with no report',
      '',
      `${missing.length} shard(s) sent no report on attempt ${ctx.attempt}: ${missing.join(', ')}. Superseded by newer green [run ${ctx.newerGreen.id}](${ctx.newerGreen.html_url}) on \`${ctx.newerGreen.head_sha.slice(0, 10)}\`, so no re-run and no issue.`,
    ]);
  } else {
    const again = shardRerun({ attempt: ctx.attempt, conclusion: ctx.conclusion, jobs, missing });
    if (again.rerun) {
      const r = await gh('POST', `/repos/${ctx.repo}/actions/runs/${ctx.runId}/rerun-failed-jobs`, undefined, { alreadyRunningOk: true });
      // Hand the verdict to the next attempt only when GitHub took the re-run (or one is already going); a refused or
      // failed request falls through, so this attempt's red is still judged and reported (CI review note on 65c75ec16).
      if (rerunTaken(r))
        return summary([
          '### Shards with no report',
          '',
          `${missing.length} shard(s) sent no report on attempt ${ctx.attempt}: ${missing.join(', ')}. Re-ran the failed jobs once (${r.status}); no shard that reported is re-run, and the next attempt is judged instead.`,
        ]);
      summary([
        '### Shards with no report',
        '',
        `${missing.length} shard(s) sent no report on attempt ${ctx.attempt}: ${missing.join(', ')}. GitHub didn't take the re-run (${r.status}), so this attempt is judged as it is: their journeys count as not passing.`,
        await lostShardCheck(ctx, missing, `GitHub didn't take its re-run (${r.status})`),
      ]);
    } else if (missing.length)
      summary([
        '### Shards with no report',
        '',
        `${missing.length} shard(s) sent no report on attempt ${ctx.attempt}: ${missing.join(', ')}. Their journeys count as not passing${again.why ? `; not re-run: ${again.why}` : ''}.`,
        await lostShardCheck(ctx, missing, again.why ? `not re-run: ${again.why}` : null),
      ]);
    else {
      const closed = await lostShardCheck(ctx, [], null);
      if (closed) summary(['### Shards with no report', '', closed]);
    }
  }
  const { repo, runId, sha, runUrl, earlier } = ctx;
  const now = await journeyReport(repo, runId);
  if (!now)
    return summary([`### Journeys against earlier runs`, '', `Run ${runId} kept no journey report, so there is nothing to compare.`]);
  const nowStates = stepStates(now);
  // Run files with no journey steps: the verdict leaves them out, so their red is told here (#14166).
  const fileLines = await runFileCheck(ctx, now);
  if (fileLines?.length) summary(['### Run files with no journey steps', '', ...fileLines]);
  const [prevRun] = earlier;
  const prev = prevRun ? await journeyReport(repo, prevRun.id) : null;
  const lines = ['### Journeys against earlier runs', ''];
  if (!prev) {
    lines.push('No earlier finished run kept a journey report, so nothing is compared yet.');
    return summary(lines);
  }
  const prevStates = stepStates(prev);
  const { newlyPassing, newlyFailing } = stepChanges(prevStates, nowStates);
  lines.push(`Against [run ${prevRun.id}](${prevRun.html_url}) (\`${prevRun.head_sha.slice(0, 10)}\`):`, '');
  lines.push(`- Newly passing (${newlyPassing.length}): ${newlyPassing.join(', ') || 'none'}`);
  lines.push(
    `- Newly broken (${newlyFailing.length}): ${newlyFailing.join(', ') || 'none'}${newlyFailing.length ? ' (the journeys revert decides each one)' : ''}`,
  );
  // Tests in journey files with no step title (project-state #2232): the run's verdict turns red when one that passed
  // on main fails (journey-verdict.mjs judge), so a red here is named beside the steps. They start no revert: the
  // revert reads steps.
  const testsBroken = newlyBrokenTests(prev, now);
  lines.push(
    `- Tests with no step title newly broken (${testsBroken.length}): ${testsBroken.map((k) => `\`${k.split('#test ')[1]}\``).join(', ') || 'none'}${testsBroken.length ? " (the run's verdict judges them; no revert starts for them)" : ''}`,
  );

  lines.push(...(await promoteFlaky(ctx, now, prev, prevRun)));

  // Close journey issues whose named steps all pass now. One search for all of them (search allows 30 calls a minute).
  for (const issue of await openIssuesTitled(repo, journeyIssueTitle(''))) {
    const journey = issue.title.slice(journeyIssueTitle('').length);
    const steps = issueSteps(await issueTexts(repo, issue));
    if (!steps.length || !steps.every((s) => nowStates.get(s) === 'passed')) continue;
    await closeIssue(
      repo,
      issue,
      `${steps.join(', ')} pass again on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
    );
    lines.push(`- Closed #${issue.number} (${journey} passes again)`);
  }

  summary(lines);
}

async function main() {
  const {
    GITHUB_REPOSITORY: repo,
    WORKFLOW_ID: workflowId,
    WORKFLOW_NAME: name,
    RUN_ID: runId,
    RUN_ATTEMPT,
    CONCLUSION: rawConclusion,
    HEAD_SHA: sha,
  } = process.env;
  if (!repo || !workflowId || !name || !runId || !rawConclusion || !sha)
    throw new Error('GITHUB_REPOSITORY, WORKFLOW_ID, WORKFLOW_NAME, RUN_ID, CONCLUSION and HEAD_SHA are required');
  const attempt = Number(RUN_ATTEMPT || 1);
  const runUrl = `https://github.com/${repo}/actions/runs/${runId}`;
  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${runId}`);
  if (!run?.created_at) throw new Error(`could not read run ${runId}`);
  const timedOut = COUNTED.has(rawConclusion) || rawConclusion === 'cancelled' ? await timedOutJobs(repo, runId) : [];
  const conclusion = runConclusion(rawConclusion, timedOut);
  if (!COUNTED.has(conclusion)) return console.log(`${name} run ${runId}: ${conclusion}, nothing to compare`);
  const journeys = name === JOURNEYS_WORKFLOW;
  const completed = await completedMainRuns(repo, workflowId);
  const earlier = await earlierRuns(repo, workflowId, runId, run.created_at, 1, completed);
  const newerGreen = newerGreenRun(completed, runId, run.created_at);
  const ctx = {
    repo,
    name,
    runId,
    attempt,
    conclusion,
    sha,
    runUrl,
    earlier,
    completed,
    newerGreen,
    timedOut,
    workflowId,
    createdAt: run.created_at,
  };
  return journeys ? journeysCheck(ctx) : wholeRunCheck(ctx);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`✖ post-merge-trust: ${e.message}`);
    process.exit(1);
  });
}

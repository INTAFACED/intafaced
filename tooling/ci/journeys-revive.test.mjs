/**
 * journeys-revive.mjs: a finished journeys run on main with no report is re-run, spaced out and bounded, then named.
 * The planted case is run 4005 (43037279979) of 11 Nov 2026, which died at "Install the browser" with no report.json.
 * Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  MAX_ATTEMPT,
  PR_MAX_ATTEMPT,
  WAIT_MINUTES,
  candidates,
  decide,
  githubIo,
  HELD_CHECKS,
  failedStepsOf,
  heldChecksTick,
  heldOnly,
  heldTick,
  isRefusal,
  issueTitle,
  mainInputOnly,
  nameRefusal,
  notUpdated,
  prCandidates,
  prTick,
  rowStep,
  tick,
  verdictReds,
} from './journeys-revive.mjs';
// #13393's helpers, read off the module so this file still loads on the code before them and its tests fail by assert.
import * as revive from './journeys-revive.mjs';
import { redSummary } from './journey-verdict.mjs';

const REPO = 'INTAFACED/intafaced';
const NOW = Date.parse('2026-11-11T16:30:00Z');
const run = (over = {}) => ({
  id: 43037279979,
  run_number: 4005,
  head_branch: 'main',
  head_repository: { full_name: REPO },
  head_sha: 'f20569a2d0000000000000000000000000000000',
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
  run_attempt: 2,
  created_at: '2026-11-11T14:18:58Z',
  updated_at: '2026-11-11T15:23:40Z',
  ...over,
});

/** A fake GitHub: `reports` the run ids that have a report.json; records every write. */
function fakeIo(runs, { reports = new Set(), open = new Set(), rerunStatus = 201 } = {}) {
  const calls = { rerun: [], created: [], checked: [] };
  return {
    calls,
    io: {
      listRuns: async () => runs,
      hasReport: async (r) => {
        calls.checked.push(r.id);
        return reports.has(r.id);
      },
      rerun: async (r) => {
        calls.rerun.push(r.id);
        return { ok: rerunStatus >= 200 && rerunStatus < 300, status: rerunStatus };
      },
      openIssue: async (title) => (open.has(title) ? { title } : null),
      createIssue: async (title, body) => calls.created.push({ title, body }),
      reportLikely: async (r) => {
        calls.likely = [...(calls.likely ?? []), r.id];
        return reports.has(r.id);
      },
    },
  };
}

test('a finished main run with no report is re-run once its wait has passed', async () => {
  const { io, calls } = fakeIo([run()]);
  const lines = await tick({ repo: REPO, now: NOW, io });
  assert.deepEqual(calls.rerun, [43037279979]);
  assert.deepEqual(calls.created, []);
  assert.match(lines[0], /run 4005 .* re-run of failed jobs requested/);
});

test('a run with a report is left alone', async () => {
  const { io, calls } = fakeIo([run()], { reports: new Set([43037279979]) });
  assert.deepEqual(await tick({ repo: REPO, now: NOW, io }), []);
  assert.deepEqual(calls.rerun, []);
  assert.deepEqual(calls.created, []);
});

test('a run still going (a first run or a re-run attempt) is left alone, its report not even read', async () => {
  for (const status of ['in_progress', 'queued', 'waiting']) {
    const { io, calls } = fakeIo([run({ status, conclusion: null, run_attempt: 3 })]);
    assert.deepEqual(await tick({ repo: REPO, now: NOW, io }), []);
    assert.deepEqual(calls.checked, []);
    assert.deepEqual(calls.rerun, []);
  }
});

test('cancelled, skipped and green runs, pull request and fork runs, and runs older than the window are not read', () => {
  const left = [
    run({ conclusion: 'cancelled' }),
    run({ conclusion: 'skipped' }),
    run({ conclusion: 'success' }),
    run({ event: 'pull_request' }),
    run({ head_branch: 'feature' }),
    run({ head_repository: { full_name: 'someone/fork' } }),
    run({ created_at: '2026-11-09T14:00:00Z' }),
  ];
  assert.deepEqual(candidates(left, { repo: REPO, now: NOW }), []);
  for (const conclusion of ['failure', 'timed_out', 'startup_failure'])
    assert.equal(candidates([run({ conclusion })], { repo: REPO, now: NOW }).length, 1, conclusion);
});

test('the tries are spaced: a run that ended inside its wait is not re-run yet', async () => {
  // Attempt 2 ended 15:23:40; its wait is 60 min, so 16:20 is too soon and 16:24 is not.
  const { io, calls } = fakeIo([run()]);
  const lines = await tick({ repo: REPO, now: Date.parse('2026-11-11T16:20:00Z'), io });
  assert.deepEqual(calls.rerun, []);
  assert.match(lines[0], /waiting 60 min/);
  assert.equal(decide(run(), Date.parse('2026-11-11T16:24:00Z')), 'rerun');
  // The waits grow with each attempt, so the tries outlast an outage of hours.
  const waits = Object.values(WAIT_MINUTES);
  assert.ok(waits.every((w, i) => i === 0 || w > waits[i - 1]));
  assert.ok(waits.reduce((a, b) => a + b, 0) >= 6 * 60, 'the waits alone span at least six hours');
});

test('the tries are bounded: no re-run is asked for at or past the last attempt; the run is named in one issue, once', async () => {
  assert.equal(MAX_ATTEMPT, 5);
  for (let attempt = 1; attempt < MAX_ATTEMPT; attempt++) assert.ok(WAIT_MINUTES[attempt] > 0, `attempt ${attempt} has a wait`);
  const late = Date.parse('2026-11-12T12:00:00Z');
  for (const attempt of [MAX_ATTEMPT, MAX_ATTEMPT + 1]) {
    const { io, calls } = fakeIo([run({ run_attempt: attempt })]);
    const lines = await tick({ repo: REPO, now: late, io });
    assert.deepEqual(calls.rerun, [], `attempt ${attempt}: no re-run`);
    assert.equal(calls.created.length, 1);
    assert.equal(calls.created[0].title, 'Journeys run on main has no report: run 4005');
    assert.match(calls.created[0].body, /actions\/runs\/43037279979/);
    assert.match(lines[0], /after its last try, issue opened/);
  }
  const { io, calls } = fakeIo([run({ run_attempt: MAX_ATTEMPT })], { open: new Set([issueTitle(run())]) });
  await tick({ repo: REPO, now: late, io });
  assert.deepEqual(calls.created, [], 'an open issue is not opened again');
});

test('a re-run GitHub does not take is named at once, not asked for again every hour', async () => {
  const { io, calls } = fakeIo([run()], { rerunStatus: 422 });
  const lines = await tick({ repo: REPO, now: NOW, io });
  assert.deepEqual(calls.rerun, [43037279979]);
  assert.equal(calls.created.length, 1);
  assert.match(lines[0], /did not take its re-run \(422\), issue opened/);
});

test('11 Nov replayed: hourly ticks from attempt 2 re-run run 4005 at most three more times, then name it', async () => {
  // Each re-run attempt is planted to last 40 minutes and die again with no report.
  let r = run();
  const reruns = [];
  let issues = 0;
  for (let t = Date.parse('2026-11-11T15:43:00Z'); t < Date.parse('2026-11-13T00:00:00Z'); t += 3600_000) {
    const { io, calls } = fakeIo([r], { open: new Set(issues ? [issueTitle(r)] : []) });
    await tick({ repo: REPO, now: t, io });
    issues += calls.created.length;
    if (calls.rerun.length) {
      reruns.push(new Date(t).toISOString().slice(11, 16));
      r = run({ run_attempt: r.run_attempt + 1, updated_at: new Date(t + 40 * 60_000).toISOString() });
    }
  }
  assert.equal(reruns.length, MAX_ATTEMPT - 2, `re-runs at ${reruns.join(', ')} UTC`);
  assert.equal(r.run_attempt, MAX_ATTEMPT);
  assert.equal(issues, 1);
});

// ── Pull requests red only on main's inputs ─────────────────────────────────
// The verdict's summary lines as the job log printed them on 11 Nov 2026 (run 4047's job 130847213771 and run 4030's
// attempt 2, job 130868099809), shortened to the rows.
const T = '2026-11-11T23:07:57.0284575Z ';
const summary = (rows) =>
  [
    '### Verdict against the list of steps not built yet',
    '',
    'Baseline: run 1719 (`docs/runbooks/journey-baseline.json`).',
    `Failing or missing steps: 44; outside the list or against its rules: **${rows.length}**.`,
    '',
    ...rows.map((r) => `- ${r}`),
    '',
    '### Set aside by the machine: 3',
    '',
    '- J-home-ia-06#1: missing in this run; set aside until 2026-11-15T13:16:27.000Z (first flaky in run 2332); owner: the home-ia area',
  ]
    .map((l) => T + l)
    .join('\n');
const HISTORY =
  "(input) (money): the pass history couldn't be read: run 4005's report couldn't be read (run 43037279979's real-app-journeys artifact has no report.json), so a pass in it can't be ruled out";
// Run 4084's own verdict (43127556856, 12 Nov 2026 01:09 UTC), shortened: the installation's API budget was spent.
const NAMED_LIMITED =
  "(input) (money): the baseline's named run 1719 (42357098806) report couldn't be read: Command failed: gh run download 42357098806 --repo INTAFACED/intafaced --name real-app-journeys --dir /tmp/verdict-ON5QHZ: error fetching artifacts: HTTP 403: API rate limit exceeded for installation.";
// Every pull request's verdict after it, until its re-run was cancelled at 02:11 UTC (#8025, run 43134112457).
const HISTORY_4084 =
  "(input) (money): the pass history couldn't be read: run 4084's report couldn't be read (run 43127556856's real-app-journeys artifact has no report.json), so a pass in it can't be ruled out";
const OWN_STEP = 'J-portfolio-06#1 (money): failing, not in the baseline';
const UNBUILT = "J-agents-08#2 (money): called unbuilt, but passed on main in run 4005, after the baseline's run 1719";

const VERDICT_RED = [
  { name: 'Plan', conclusion: 'success', steps: [] },
  {
    name: 'Real-app journeys',
    conclusion: 'failure',
    steps: [
      { name: 'Red when a shard was red or sent no report', conclusion: 'success' },
      { name: 'Verdict tests', conclusion: 'success' },
      { name: 'Verdict against the list of steps not built yet', conclusion: 'failure' },
    ],
  },
];
const prRun = (over = {}) => ({
  id: 43113864635,
  run_number: 4047,
  event: 'pull_request',
  head_repository: { full_name: REPO },
  head_sha: 'dcfd924764',
  status: 'completed',
  conclusion: 'failure',
  run_attempt: 1,
  created_at: '2026-11-11T22:41:30Z',
  pull_requests: [{ number: 7990 }],
  ...over,
});
const PR_NOW = Date.parse('2026-11-11T23:51:00Z');
/** A fake GitHub for the pull request pass: main's runs and reports, and per run its jobs and its verdict's rows. */
function prIo({
  runs = [prRun()],
  main = [],
  reports = new Set([43037279979]),
  jobs = VERDICT_RED,
  rows = { 43113864635: [HISTORY] },
  pr = {},
  newer = [],
  budget = { limit: 15000, used: 100, remaining: 14900, reset: 1794452400 },
} = {}) {
  const calls = { rerun: [], logs: 0, pulls: 0, pullReads: 0 };
  return {
    calls,
    io: {
      listRuns: async () => main,
      hasReport: async (r) => reports.has(r.id),
      listPrRuns: async () => runs,
      openPulls: async () => (calls.pulls++, [{ number: 7990, state: 'open', draft: false, head: { sha: 'dcfd924764' }, ...pr }]),
      // A read of one pull request, counted: the pass reads the open list instead (#13393).
      pull: async (n) => (
        calls.pullReads++,
        n === 7990 ? { state: 'open', draft: false, head: { sha: 'dcfd924764' }, ...pr } : { state: 'closed' }
      ),
      headRuns: async () => newer,
      budget: async () => budget,
      jobs: async () => jobs,
      jobLog: async () => {
        calls.logs++;
        return summary(rows[runs[0].id] ?? []);
      },
      rerun: async (r) => {
        calls.rerun.push(r.id);
        return { ok: true, status: 201 };
      },
    },
  };
}

test("the verdict's red rows are read from its job log, and nothing is read when the summary is missing or short", () => {
  assert.deepEqual(verdictReds(summary([HISTORY])), [HISTORY]);
  assert.deepEqual(verdictReds(summary([HISTORY, OWN_STEP])), [HISTORY, OWN_STEP]);
  assert.equal(verdictReds('Error: something threw before the summary'), null);
  assert.equal(verdictReds(summary([HISTORY]).replace('**1**', '**2**')), null);
});

test("only rows about main's inputs count as input-only; a step row or this run's own report never does", () => {
  assert.deepEqual(mainInputOnly([HISTORY]), { runIds: [43037279979], namedIds: [], rateLimited: false });
  assert.deepEqual(mainInputOnly([NAMED_LIMITED]), { runIds: [42357098806], namedIds: [42357098806], rateLimited: true });
  assert.ok(mainInputOnly(["(input) (money): the baseline's named run 1719 (40200000000) report couldn't be read: HTTP 502"]));
  assert.ok(mainInputOnly(["(input) (money): the last run on main's set-aside list couldn't be read: HTTP 502"]));
  assert.equal(mainInputOnly([HISTORY, OWN_STEP]), null);
  assert.equal(mainInputOnly([UNBUILT]), null);
  assert.equal(mainInputOnly(['(input) (money): this run kept no merged journey report']), null);
  assert.equal(mainInputOnly([]), null);
  assert.equal(mainInputOnly(null), null);
});

test('a run red only on main inputs is re-run once main is back', async () => {
  const { io, calls } = prIo();
  const lines = await prTick({ repo: REPO, now: PR_NOW, io });
  assert.deepEqual(calls.rerun, [43113864635]);
  assert.match(lines[0], /#7990.*main is back, re-run of failed jobs requested/);
});

test("it waits while main is not back: the baseline's named run has no report, a run a row names is still going, a main re-run is going, or the API budget a rate-limited row hit is still short", async () => {
  const cases = [
    { rows: { 43113864635: [NAMED_LIMITED] }, reports: new Set(), why: /run 42357098806 has no report yet/ },
    { main: [run({ status: 'queued', conclusion: null, run_attempt: 1 })], why: /run 4005 is still going/ },
    { main: [run({ status: 'in_progress', conclusion: null, run_attempt: 3 })], why: /re-run is still going/ },
    {
      rows: { 43113864635: [NAMED_LIMITED] },
      reports: new Set([42357098806]),
      budget: { limit: 1000, used: 990, remaining: 10, reset: 1794452400 },
      why: /the API budget has 10 of 1000 calls left/,
    },
  ];
  for (const c of cases) {
    const { io, calls } = prIo(c);
    const lines = await prTick({ repo: REPO, now: PR_NOW, io });
    assert.deepEqual(calls.rerun, []);
    assert.match(lines[0], c.why);
  }
});

test('12 Nov replayed: a main run that finished with no report (4084) or was cancelled no longer holds the pull requests; a rate-limited row waits for the budget, then re-runs', async () => {
  const r4084 = run({
    id: 43127556856,
    run_number: 4084,
    run_attempt: 1,
    created_at: '2026-11-12T00:28:41Z',
    updated_at: '2026-11-12T01:09:48Z',
  });
  for (const main of [[r4084], [{ ...r4084, run_attempt: 2, conclusion: 'cancelled' }], []]) {
    const { io, calls } = prIo({ main, rows: { 43113864635: [HISTORY_4084] }, reports: new Set() });
    const lines = await prTick({ repo: REPO, now: Date.parse('2026-11-12T01:30:00Z'), io });
    assert.deepEqual(calls.rerun, [43113864635], JSON.stringify(main).slice(0, 80));
    assert.match(lines[0], /main is back, re-run of failed jobs requested/);
  }
  const { io, calls } = prIo({
    rows: { 43113864635: [NAMED_LIMITED] },
    reports: new Set([42357098806]),
    budget: { limit: 1000, used: 500, remaining: 500, reset: 1794452400 },
  });
  await prTick({ repo: REPO, now: Date.parse('2026-11-12T02:30:00Z'), io });
  assert.deepEqual(calls.rerun, [43113864635]);
});

test("a red of the pull request's own stays red: a step row, another failed step or job, or no summary", async () => {
  const shard = [
    { ...VERDICT_RED[1], steps: [{ name: 'Red when a shard was red or sent no report', conclusion: 'failure' }, VERDICT_RED[1].steps[2]] },
  ];
  const cases = [
    { rows: { 43113864635: [HISTORY, OWN_STEP] } },
    { rows: { 43113864635: [UNBUILT] } },
    { rows: {} },
    { jobs: shard },
    { jobs: [...VERDICT_RED, { name: 'Journeys (shard 3 of 8)', conclusion: 'failure', steps: [] }] },
  ];
  for (const c of cases) {
    const { io, calls } = prIo(c);
    const lines = await prTick({ repo: REPO, now: PR_NOW, io });
    assert.deepEqual(calls.rerun, [], JSON.stringify(c).slice(0, 80));
    assert.match(lines[0], /its own red/);
  }
});

test('bounded: per head (a moved head, a newer run, a closed or draft pull request) and per run (PR_MAX_ATTEMPT)', async () => {
  assert.equal(PR_MAX_ATTEMPT, 3);
  const cases = [
    { pr: { head: { sha: 'newer' } } },
    { pr: { state: 'closed' } },
    { pr: { draft: true } },
    { newer: [prRun({ run_number: 4050 })] },
    { runs: [prRun({ run_attempt: PR_MAX_ATTEMPT })] },
    { runs: [prRun({ conclusion: 'success' })] },
    { runs: [prRun({ status: 'in_progress', conclusion: null })] },
    { runs: [prRun({ head_repository: { full_name: 'someone/fork' } })] },
    { runs: [prRun({ created_at: '2026-11-10T20:00:00Z' })] },
  ];
  for (const c of cases) {
    const { io, calls } = prIo(c);
    assert.deepEqual(await prTick({ repo: REPO, now: PR_NOW, io }), [], JSON.stringify(c));
    assert.deepEqual(calls.rerun, []);
    assert.equal(calls.logs, 0, 'no log is read');
  }
  assert.equal(prCandidates([prRun({ run_attempt: 2 })], { repo: REPO, now: PR_NOW }).length, 1);
});

test('11 Nov replayed on the recorded verdict rows: five of six re-run at 23:00 and at 23:51; the two red ones stop', async () => {
  // Each run's rows at attempt 1 and attempt 2, as the job logs printed them (journey runs 4030 to 4048).
  const record = [
    { id: 43113864635, n: 4047, a1: [HISTORY], a2: null }, // green after the re-run
    { id: 43114148199, n: 4048, a1: [HISTORY], a2: null }, // green
    { id: 43109619673, n: 4043, a1: [HISTORY], a2: null }, // green
    { id: 43106935427, n: 4041, a1: [HISTORY], a2: null }, // green
    { id: 43107761724, n: 4042, a1: [HISTORY], a2: [UNBUILT] }, // red again, now on a step
    { id: 43086802340, n: 4030, a1: [HISTORY, OWN_STEP], a2: [OWN_STEP] }, // its own step from the start
  ];
  const tickAt = async (now, attempt, back) => {
    const reruns = [];
    for (const r of record) {
      const rows = r[`a${attempt}`];
      if (!rows) continue;
      const { io, calls } = prIo({
        runs: [prRun({ id: r.id, run_number: r.n, run_attempt: attempt })],
        rows: { [r.id]: rows },
        reports: back ? new Set([43037279979]) : new Set(),
      });
      await prTick({ repo: REPO, now, io });
      reruns.push(...calls.rerun);
    }
    return reruns;
  };
  // Since 12 Nov a finished main run with no report no longer holds them: its verdict skips run 4005, so the five are
  // re-run at 23:00 already, without waiting for 4005's report (journey-verdict.mjs readHistory).
  assert.deepEqual(
    await tickAt(Date.parse('2026-11-11T23:00:00Z'), 1, false),
    [43113864635, 43114148199, 43109619673, 43106935427, 43107761724],
  );
  assert.deepEqual(await tickAt(PR_NOW, 1, true), [43113864635, 43114148199, 43109619673, 43106935427, 43107761724]);
  assert.deepEqual(await tickAt(Date.parse('2026-11-12T00:30:00Z'), 2, true), [], 'the two red at attempt 2 are their own');
});

test('a refusal (403, 429) stops the pass at once: no later run is re-run, and the CLI names it in one issue', async () => {
  const runs = [prRun(), prRun({ id: 2, run_number: 4048 })];
  const { io, calls } = prIo({ runs, rows: { 43113864635: [HISTORY], 2: [HISTORY] } });
  io.rerun = async (r) => {
    calls.rerun.push(r.id);
    throw new Error('GitHub 429 on POST /repos/x/actions/runs/1/rerun-failed-jobs: stopping, not retrying');
  };
  await assert.rejects(prTick({ repo: REPO, now: PR_NOW, io }), (e) => isRefusal(e));
  assert.deepEqual(calls.rerun, [43113864635]);
  assert.equal(isRefusal(new Error('GitHub 403 on GET /x: stopping, not retrying')), true);
  assert.equal(isRefusal(new Error('GitHub 502 on GET /x')), false);
});

test('lazy (after each CI run on main): a run inside its wait is not read, a large artifact costs no download, a dead run is still re-run', async () => {
  const waiting = run({ id: 1, run_number: 1, updated_at: '2026-11-11T16:20:00Z' });
  const reported = run({ id: 2, run_number: 2 });
  const dead = run({ id: 3, run_number: 3 });
  const { io, calls } = fakeIo([waiting, reported, dead], { reports: new Set([2]) });
  const lines = await tick({ repo: REPO, now: NOW, io, lazy: true });
  assert.deepEqual(calls.likely, [2, 3], 'the waiting run is not read at all');
  assert.deepEqual(calls.checked, [3], 'only the run whose artifact is small is downloaded');
  assert.deepEqual(calls.rerun, [3]);
  assert.equal(lines.length, 1);
});

// ── heldTick: pull requests held by main's reds that main has since lost ──
// The planted case is 12-13 Nov 2026: main red on J-campaigns-01 #2 #3 #6 #7 (issue #8137, culprit #8113) from 15:45 UTC,
// and #8165's run 4494 red on those steps only, inherited; the money steps among them stop every pull request.

const H_NOW = Date.parse('2026-11-13T03:00:00Z');
const PR_SHA = '2d7ee0975485a5bcd801451a0e8439bc1b10aaaf';
const verdictLog = (rows) =>
  [
    '2026-11-13T00:10:00.0000000Z ## Verdict',
    `2026-11-13T00:10:00.0000000Z Failing or missing steps: 426; outside the list or against its rules: **${rows.length}**.`,
    '2026-11-13T00:10:00.0000000Z ',
    ...rows.map((r) => `2026-11-13T00:10:00.0000000Z - ${r}`),
    '2026-11-13T00:10:00.0000000Z ',
    '2026-11-13T00:10:00.0000000Z ### Set aside by the machine: 4',
  ].join('\n');
const CAMPAIGN_ROWS = [
  'J-campaigns-01#2: failing, not in the baseline',
  'J-campaigns-01#3 (money): failing, not in the baseline',
  'J-campaigns-01#6 (money): failing, not in the baseline',
  'J-campaigns-01#7: failing, not in the baseline',
];
const judgeJobs = (red) => [
  { id: 1, name: 'Journeys (shard 1 of 32)', conclusion: 'success', steps: [] },
  {
    id: 2,
    name: 'Real-app journeys',
    conclusion: red ? 'failure' : 'success',
    steps: [{ name: 'Verdict against the list of steps not built yet', conclusion: red ? 'failure' : 'success' }],
  },
];
const heldMainRun = (id, n, created, conclusion) => ({
  id,
  run_number: n,
  head_branch: 'main',
  head_repository: { full_name: REPO },
  repository: { full_name: REPO },
  head_sha: String(id).padEnd(40, '0'),
  event: 'push',
  path: '.github/workflows/real-app-journeys.yml',
  status: 'completed',
  conclusion,
  run_attempt: 1,
  created_at: created,
});
const heldPrRun = (over = {}) => ({
  id: 43332027270,
  run_number: 4494,
  head_sha: PR_SHA,
  event: 'pull_request',
  status: 'completed',
  conclusion: 'failure',
  run_attempt: 1,
  created_at: '2026-11-12T23:49:00Z',
  ...over,
});
const heldPull = (over = {}) => ({
  number: 8165,
  state: 'open',
  draft: false,
  auto_merge: { merge_method: 'squash' },
  head: { sha: PR_SHA, repo: { full_name: REPO } },
  ...over,
});

/** main: [{ run, rows }] (newest last is fine; heldTick sorts); prs: [{ pr, run, rows, jobs? }]. */
function heldIo({ main, prs, update = 202, message, changed = new Set(), mergeable = true, listed = true }) {
  const calls = { updated: [], rebased: [], logs: [], changedReads: [], headReads: [] };
  const logs = new Map();
  const jobsOf = new Map();
  for (const m of main) {
    jobsOf.set(
      m.run.id,
      judgeJobs(m.rows.length > 0).map((j) => ({ ...j, id: m.run.id * 10 + j.id })),
    );
    logs.set(m.run.id * 10 + 2, verdictLog(m.rows));
  }
  for (const p of prs) {
    jobsOf.set(
      p.run.id,
      (p.jobs ?? judgeJobs(true)).map((j) => ({ ...j, id: p.run.id * 10 + j.id })),
    );
    logs.set(p.run.id * 10 + 2, p.log ?? verdictLog(p.rows));
  }
  return {
    calls,
    io: {
      listRuns: async () => main.map((m) => m.run),
      openPulls: async () => prs.map((p) => p.pr),
      headRuns: async (sha) => (calls.headReads.push(sha), prs.filter((p) => p.run.head_sha === sha).map((p) => p.run)),
      // The workflow's newest runs, one page (runsOnHeads); `listed: false` lists none, so every head is read alone.
      workflowRuns: async (file, page) => (
        assert.equal(file, 'real-app-journeys.yml'),
        listed && page === 1 ? prs.map((p) => p.run).sort((a, b) => b.run_number - a.run_number) : []
      ),
      jobs: async (r) => jobsOf.get(r.id),
      jobLog: async (j) => (calls.logs.push(j.id), logs.get(j.id) ?? ''),
      updateBranch: async (pr) => (calls.updated.push(pr.number), { ok: update >= 200 && update < 300, status: update, message }),
      rebaseBranch: async (pr) => (calls.rebased.push(pr.number), { ok: update >= 200 && update < 300, status: update, message }),
      pull: async (n) => ({ number: n, mergeable }),
      // A green head's seal: passed, so no carry is walked (carriedCase sets it red).
      sealRed: async () => false,
      testsChangedSince: async (head, mainSha, ids) => {
        calls.changedReads.push([head, mainSha, ids]);
        if (changed instanceof Error) throw changed;
        return new Set(ids.filter((j) => changed.has(j)));
      },
    },
  };
}
const RED_MAIN = { run: heldMainRun(43288342173, 4487, '2026-11-12T19:15:47Z', 'failure'), rows: CAMPAIGN_ROWS };
const GREEN_MAIN = { run: heldMainRun(43400000000, 4600, '2026-11-13T02:00:00Z', 'success'), rows: [] };

test('rowStep reads the step of a verdict row, money or not, and nothing from an (input) row', () => {
  assert.equal(rowStep('J-campaigns-01#3 (money): failing, not in the baseline'), 'J-campaigns-01#3');
  assert.equal(rowStep('J-charts-desk-04#2: failing, not in the baseline'), 'J-charts-desk-04#2');
  assert.equal(rowStep("(input) (money): the pass history couldn't be read: x"), null);
});

test('main has lost the reds a pull request was held by: its branch is updated from main, once', async () => {
  const { io, calls } = heldIo({ main: [RED_MAIN, GREEN_MAIN], prs: [{ pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS }] });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, [8165]);
  assert.match(
    lines[0],
    /#8165: run 4494 red only on J-campaigns-01#2, J-campaigns-01#3, J-campaigns-01#6, J-campaigns-01#7, .* 4600 is no longer red on; branch updated from main/,
  );
});

test("main-bisect's revert held only by main's lost reds is rebased onto main, never given a merge commit", async () => {
  // intafaced #11548 (issue #11559): opened while J-support-public-20 #2 was red on main; #11545 fixed #2, nothing ran its
  // journeys again, and a merge of main dropped its one-commit exemption. A rebase keeps it one `git revert` commit.
  const revert = heldPull({
    number: 11548,
    user: { login: 'intafaced-mac-agents[bot]', type: 'Bot' },
    head: { ref: 'revert/auto-1d7106c2e1', sha: PR_SHA, repo: { full_name: REPO } },
  });
  const { io, calls } = heldIo({ main: [RED_MAIN, GREEN_MAIN], prs: [{ pr: revert, run: heldPrRun(), rows: CAMPAIGN_ROWS }] });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, [], 'no merge commit');
  assert.deepEqual(calls.rebased, [11548]);
  assert.match(lines[0], /#11548: .*; rebased onto main, still its one revert commit, a fresh head/);
});

// A pull request's run is judged alone since #13711 (5 Dec 2026) and says "red: **N**.": the held pass read every pull
// request as "no verdict summary" until it read that wording too (#13417, #14063 on 6 Dec; project-state#2548).
const ownVerdictLog = (rows) =>
  [
    "2026-12-06T08:43:46.0000000Z ### Verdict on this run's own report, against the proven list",
    `2026-12-06T08:43:46.0000000Z ${redSummary({ failing: 317, red: rows }, { own: true })}`,
    '2026-12-06T08:43:46.0000000Z ',
    ...rows.map((r) => `2026-12-06T08:43:46.0000000Z - ${r}`),
    '2026-12-06T08:43:46.0000000Z ',
    '2026-12-06T08:43:46.0000000Z ### Retired: proven, no longer on the journey list, missing now: 0',
  ].join('\n');

test("verdictReds reads the verdict's red rows in either wording it writes, a pull request's and main's", () => {
  const rows = ['J-agents-08#7 (money): proven on main, failing in this run'];
  assert.deepEqual(verdictReds(ownVerdictLog(rows)), rows);
  const mainLog = [`x ${redSummary({ failing: 54, testsFailing: 0, red: rows }, { own: false })}`, 'x ', ...rows.map((r) => `x - ${r}`)]
    .join('\n')
    .replaceAll('x ', '2026-12-06T08:43:46.0000000Z ');
  assert.deepEqual(verdictReds(mainLog), rows);
  assert.equal(verdictReds(ownVerdictLog([]).replace('red: **0**', 'red: **1**')), null, 'a count the rows do not match is no summary');
  // An earlier line in the same wording (a test's output before the verdict) never stands for the verdict below it.
  const own = ['J-academy-16#5 (money): proven on main, failing in this run'];
  assert.deepEqual(verdictReds(`${ownVerdictLog(rows)}\n${ownVerdictLog(own)}`), own);
});

test("a pull request's own red run, held only by a step main has lost, gets a fresh head", async () => {
  const { io, calls } = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [{ pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS, log: ownVerdictLog(CAMPAIGN_ROWS) }],
  });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, [8165]);
  assert.match(lines[0], /#8165: run 4494 red only on J-campaigns-01#2, .*; branch updated from main/);
});

// #14018 on 6 Dec 2026 (project-state#2548): its head 67fd4fc270 only changed a unit test, so its own journeys run waited
// for the run on c7faa70af2 it carries and went green in 42 s; the seal read that carried run, red only on J-agents-08#7,
// a step main had red until its revert. The held pass read the head's green run alone and skipped it.
const CARRIED_SHA = 'c7faa70af2'.padEnd(40, 'a');
const greenJobs = [
  { id: 1, name: 'Journeys (shard 1 of 32)', conclusion: 'skipped', steps: [] },
  { id: 2, name: 'Real-app journeys', conclusion: 'success', steps: [] },
];
function carriedCase({ compare, sealRed = true } = {}) {
  const headRun = heldPrRun({ id: 43400000200, run_number: 4612, conclusion: 'success', created_at: '2026-11-13T00:40:00Z' });
  const carriedRun = heldPrRun({ id: 43332027271, run_number: 4495, head_sha: CARRIED_SHA });
  const jobs = greenJobs;
  const { io, calls } = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [
      { pr: heldPull({ number: 14018 }), run: headRun, rows: [], jobs },
      { pr: heldPull({ number: 14018 }), run: carriedRun, rows: CAMPAIGN_ROWS, log: ownVerdictLog(CAMPAIGN_ROWS) },
    ],
  });
  // The one pull request, listed once.
  io.openPulls = async () => [heldPull({ number: 14018 })];
  io.prCommits = async () => [CARRIED_SHA, PR_SHA];
  io.compare =
    compare ??
    (async (base, head) => {
      assert.deepEqual([base, head], [CARRIED_SHA, PR_SHA]);
      return { status: 'ahead', files: [{ filename: 'apps/customer/src/app/kit-rooms.test.ts', status: 'modified' }] };
    });
  io.blobText = async () => null;
  io.sealRed = async (sha) => (assert.equal(sha, PR_SHA), sealRed);
  return { io, calls };
}

test("a green head that carries an earlier commit's run red only on main's lost reds gets a fresh head", async () => {
  const { io, calls } = carriedCase();
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, [14018]);
  assert.match(lines[0], /#14018: run 4495 red only on J-campaigns-01#2, .* 4600 is no longer red on; branch updated from main/);
});

test("a carried run is read only when the head's seal is red, and a carry that can't be read leaves it as it is", async () => {
  const sealGreen = carriedCase({ sealRed: false });
  sealGreen.io.prCommits = async () => assert.fail('a head its seal passes is not walked');
  assert.deepEqual(await heldTick({ repo: REPO, now: H_NOW, io: sealGreen.io }), []);
  assert.deepEqual(sealGreen.calls.updated, []);
  const unread = carriedCase({
    compare: async () => {
      throw new Error('GitHub 502 on GET /compare');
    },
  });
  assert.deepEqual(await heldTick({ repo: REPO, now: H_NOW, io: unread.io }), []);
  assert.deepEqual(unread.calls.updated, []);
  // A code change since the earlier commit carries nothing: the head's own green run is all the seal reads.
  const code = carriedCase({
    compare: async () => ({ status: 'ahead', files: [{ filename: 'apps/customer/src/app/LegacyRoom.tsx', status: 'modified' }] }),
  });
  assert.deepEqual(await heldTick({ repo: REPO, now: H_NOW, io: code.io }), []);
  // A refusal still stops the pass.
  const refused = carriedCase({
    compare: async () => {
      throw new Error('GitHub 403 on GET /compare: stopping, not retrying');
    },
  });
  await assert.rejects(heldTick({ repo: REPO, now: H_NOW, io: refused.io }), /GitHub 403/);
});

test('main still red on the steps: nothing moves', async () => {
  const stillRed = { run: heldMainRun(43337933887, 4527, '2026-11-13T00:33:00Z', 'failure'), rows: CAMPAIGN_ROWS };
  const { io, calls } = heldIo({ main: [RED_MAIN, stillRed], prs: [{ pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS }] });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, []);
  assert.match(lines[0], /still red on main's newest run 4527/);
});

test('a pull request red on a step of its own stays red, even beside the inherited ones', async () => {
  const rows = [...CAMPAIGN_ROWS, 'J-academy-16#5 (money): failing, not in the baseline'];
  const { io, calls } = heldIo({ main: [RED_MAIN, GREEN_MAIN], prs: [{ pr: heldPull(), run: heldPrRun(), rows }] });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, []);
  assert.match(lines[0], /its own red \(J-academy-16#5/);
});

test('a red shard, a draft, an unarmed pull request or a fork is left as it is', async () => {
  const shardRed = [{ id: 1, name: 'Journeys (shard 1 of 32)', conclusion: 'failure', steps: [] }, ...judgeJobs(true).slice(1)];
  for (const p of [
    { pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS, jobs: shardRed },
    { pr: heldPull({ draft: true }), run: heldPrRun(), rows: CAMPAIGN_ROWS },
    { pr: heldPull({ auto_merge: null }), run: heldPrRun(), rows: CAMPAIGN_ROWS },
    { pr: heldPull({ head: { sha: PR_SHA, repo: { full_name: 'someone/fork' } } }), run: heldPrRun(), rows: CAMPAIGN_ROWS },
  ]) {
    const { io, calls } = heldIo({ main: [RED_MAIN, GREEN_MAIN], prs: [p] });
    await heldTick({ repo: REPO, now: H_NOW, io });
    assert.deepEqual(calls.updated, []);
  }
});

test('bounded: a run started after main recovered (the fresh head) is never updated again', async () => {
  const fresh = heldPrRun({ id: 43400000100, run_number: 4610, created_at: '2026-11-13T02:10:00Z' });
  const { io, calls } = heldIo({ main: [RED_MAIN, GREEN_MAIN], prs: [{ pr: heldPull(), run: fresh, rows: CAMPAIGN_ROWS }] });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, []);
  assert.match(lines[0], /started after main's newest run 4600/);
});

test("main's newest run with no readable verdict moves nothing", async () => {
  const dead = { run: heldMainRun(43400000000, 4600, '2026-11-13T02:00:00Z', 'failure'), rows: [] };
  const { io, calls } = heldIo({ main: [RED_MAIN, dead], prs: [{ pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS }] });
  // A dead run's log has no verdict summary.
  io.jobLog = async () => 'no summary here';
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, []);
  assert.match(lines.at(-1), /no readable verdict: nothing moved/);
});

test('a refused update (403) stops the pass, never retried', async () => {
  const { io, calls } = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [
      { pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS },
      {
        pr: heldPull({ number: 8152, head: { sha: 'b'.repeat(40), repo: { full_name: REPO } } }),
        run: heldPrRun({ id: 2, run_number: 4495, head_sha: 'b'.repeat(40) }),
        rows: CAMPAIGN_ROWS,
      },
    ],
  });
  io.updateBranch = async (pr) => {
    calls.updated.push(pr.number);
    throw new Error(`GitHub 403 on PUT /repos/${REPO}/pulls/${pr.number}/update-branch: stopping, not retrying`);
  };
  await assert.rejects(heldTick({ repo: REPO, now: H_NOW, io }), (e) => isRefusal(e));
  assert.deepEqual(calls.updated, [8165]);
});

test('a conflict GitHub will not update (422) is named and the pass goes on', async () => {
  const { io, calls } = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [{ pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS }],
    update: 422,
  });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, [8165]);
  assert.match(lines[0], /GitHub did not update it \(422\)/);
});

test('heldOnly is false for a pull request whose head moved past its run', () => {
  const main = { newest: GREEN_MAIN.run, now: new Set(), before: new Set(CAMPAIGN_ROWS.map(rowStep)) };
  const r = heldOnly({
    repo: REPO,
    pr: heldPull({ head: { sha: 'c'.repeat(40), repo: { full_name: REPO } } }),
    run: heldPrRun(),
    jobs: judgeJobs(true),
    rows: CAMPAIGN_ROWS,
    main,
  });
  assert.equal(r.held, undefined);
});

// project-state#2065 d32 (a), Main trust run 43388036218 (07:45 UTC 13 Nov): twelve pull requests stayed held on
// J-copy-bots-otc-15 #1 #2, which main never had red: the test raced on pull requests and #8226 fixed it on main at
// 06:50 UTC, after their heads left main. Main changed that journey's test since, so they are main's to clear.
const OTC_ROWS = [
  "J-copy-bots-otc-15#1 (money): called unbuilt, but passed on main in run 4724, after the baseline's run 1719",
  "J-copy-bots-otc-15#2 (money): called unbuilt, but passed on main in run 4724, after the baseline's run 1719",
];

test("a red main never had, on a journey whose test main changed since the head left it: main's, so the branch is updated", async () => {
  const { io, calls } = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [{ pr: heldPull(), run: heldPrRun(), rows: OTC_ROWS }],
    changed: new Set(['J-copy-bots-otc-15']),
  });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, [8165]);
  assert.deepEqual(calls.changedReads, [[PR_SHA, GREEN_MAIN.run.head_sha, ['J-copy-bots-otc-15']]]);
  assert.match(lines[0], /main changed the test of J-copy-bots-otc-15 since this head\); branch updated from main/);
});

test("planted: a red main never had, whose test main didn't change, or whose read fails, stays the pull request's own", async () => {
  for (const changed of [new Set(), new Set(['J-other-01']), new Error('GitHub 500 on GET')]) {
    const { io, calls } = heldIo({ main: [RED_MAIN, GREEN_MAIN], prs: [{ pr: heldPull(), run: heldPrRun(), rows: OTC_ROWS }], changed });
    const lines = await heldTick({ repo: REPO, now: H_NOW, io });
    assert.deepEqual(calls.updated, []);
    assert.match(lines[0], /its own red \(J-copy-bots-otc-15#1/);
  }
  // Mixed with a step of its own that main never had red and never changed: still its own.
  const rows = [...OTC_ROWS, 'J-academy-16#5 (money): failing, not in the baseline'];
  const { io, calls } = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [{ pr: heldPull(), run: heldPrRun(), rows }],
    changed: new Set(['J-copy-bots-otc-15']),
  });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.deepEqual(calls.updated, []);
  assert.match(lines[0], /its own red \(J-academy-16#5/);
  // A step still red on main's newest run never moves, whatever main changed.
  const red = { run: heldMainRun(43400000000, 4600, '2026-11-13T02:00:00Z', 'failure'), rows: [OTC_ROWS[0]] };
  const still = heldIo({
    main: [RED_MAIN, red],
    prs: [{ pr: heldPull(), run: heldPrRun(), rows: OTC_ROWS }],
    changed: new Set(['J-copy-bots-otc-15']),
  });
  assert.match((await heldTick({ repo: REPO, now: H_NOW, io: still.io }))[0], /still red on main's newest run 4600/);
  assert.deepEqual(still.calls.updated, []);
});

test('a pull request the pull holds (blocked, parked, factory-fix) is left as it is, as #8157 (parked) should have been', async () => {
  for (const name of ['blocked', 'parked', 'factory-fix']) {
    const { io, calls } = heldIo({
      main: [RED_MAIN, GREEN_MAIN],
      prs: [{ pr: heldPull({ labels: [{ name }] }), run: heldPrRun(), rows: CAMPAIGN_ROWS }],
    });
    const lines = await heldTick({ repo: REPO, now: H_NOW, io });
    assert.deepEqual(calls.updated, []);
    assert.equal(lines[0], `#8165: labelled ${name}, left as it is`);
  }
});

test('a design pull request held only by main is brought onto main like any other (decision project-state#3428)', async () => {
  const { io, calls } = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [{ pr: heldPull({ labels: [{ name: 'design' }] }), run: heldPrRun(), rows: CAMPAIGN_ROWS }],
  });
  const lines = await heldTick({ repo: REPO, now: H_NOW, io });
  assert.equal(calls.updated.length, 1);
  assert.match(lines[0], /branch updated from main, a fresh head/);
});

test('a pull request that conflicts with main is not sent to GitHub, and a 422 says why', async () => {
  const conflict = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [{ pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS }],
    mergeable: false,
  });
  assert.match(
    (await heldTick({ repo: REPO, now: H_NOW, io: conflict.io }))[0],
    /it conflicts with main, so GitHub can't update it: its builder merges main/,
  );
  assert.deepEqual(conflict.calls.updated, []);
  const said = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [{ pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS }],
    update: 422,
    message: 'merge conflict between base and head',
  });
  assert.match((await heldTick({ repo: REPO, now: H_NOW, io: said.io }))[0], /it conflicts with main, so GitHub did not update it \(422\)/);
  const moved = heldIo({
    main: [RED_MAIN, GREEN_MAIN],
    prs: [{ pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS }],
    update: 422,
    message: 'expected head sha didn’t match current head ref.',
  });
  assert.match((await heldTick({ repo: REPO, now: H_NOW, io: moved.io }))[0], /its head moved since it was read \(422\)/);
});

test("18 Nov replayed: a run's jobs come in pages of 30, so the attempt GitHub answers 502 at per_page=100 is read whole", async () => {
  // Run 44350969050 attempt 2: 71 jobs; GitHub gave 502 on every try at per_page=100 and the jobs at 50, and that one
  // 502 stopped Main trust's revive for every pull request and main (factory red project-state#2548).
  const all = Array.from({ length: 71 }, (_, i) => ({ id: i + 1, name: `shard ${i + 1}` }));
  const asked = [];
  const realFetch = globalThis.fetch;
  const realToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token'; // a token: githubFetch is plain fetch, which this test stands in for
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    asked.push(u.pathname + u.search);
    const per = Number(u.searchParams.get('per_page'));
    if (per > 30) return new Response('{"message":"Server Error"}', { status: 502 });
    const page = Number(u.searchParams.get('page') ?? 1);
    const jobs = all.slice((page - 1) * per, page * per);
    return new Response(JSON.stringify({ total_count: all.length, jobs }), { status: 200 });
  };
  try {
    const jobs = await githubIo(REPO).jobs({ id: 44350969050, run_attempt: 2 });
    assert.deepEqual(
      jobs.map((j) => j.id),
      all.map((j) => j.id),
    );
    assert.deepEqual(asked, [
      '/repos/INTAFACED/intafaced/actions/runs/44350969050/attempts/2/jobs?per_page=30&page=1',
      '/repos/INTAFACED/intafaced/actions/runs/44350969050/attempts/2/jobs?per_page=30&page=2',
      '/repos/INTAFACED/intafaced/actions/runs/44350969050/attempts/2/jobs?per_page=30&page=3',
    ]);
  } finally {
    globalThis.fetch = realFetch;
    if (realToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = realToken;
  }
});

test('19 Nov replayed (#9093): a spent hourly budget stops the tick and opens no issue; any other refusal opens one', async () => {
  // Main trust run 44583025342: GET …/real-app-journeys.yml/runs got 403 "API rate limit exceeded for installation" with
  // x-ratelimit-remaining 0, resets 18:06:22Z, and the tick opened #9093, the third such issue (#8197, #8202).
  const realFetch = globalThis.fetch;
  const realToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'test-token'; // a token: githubFetch is plain fetch, which this test stands in for
  const answer = { headers: {}, message: '' };
  globalThis.fetch = async () => new Response(JSON.stringify({ message: answer.message }), { status: 403, headers: answer.headers });
  const spent = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.parse('2026-11-19T18:06:22Z') / 1000) };
  const stopOf = async () => {
    try {
      await githubIo(REPO).openIssue('x');
    } catch (e) {
      return e;
    }
    throw new Error('the 403 did not stop the call');
  };
  const named = async (e) => {
    const created = [];
    await nameRefusal({ openIssue: async () => null, createIssue: async (t, b) => created.push({ t, b }) }, e);
    return created;
  };
  try {
    answer.headers = spent;
    answer.message = 'API rate limit exceeded for installation.';
    const e = await stopOf();
    assert.equal(isRefusal(e), true, 'a spent budget still stops the tick, never retried');
    assert.equal(e.budgetSpentUntil, '2026-11-19T18:06:22.000Z');
    assert.deepEqual(await named(e), [], 'no issue: the next tick after the reset starts again');

    answer.headers = { 'x-ratelimit-remaining': '4321', 'retry-after': '60' };
    answer.message = 'You have exceeded a secondary rate limit.';
    const secondary = await stopOf();
    assert.equal(secondary.budgetSpentUntil, null);
    assert.equal((await named(secondary)).length, 1, 'a secondary limit is a refusal to read');

    answer.headers = { 'x-ratelimit-remaining': '4321' };
    answer.message = 'Resource not accessible by integration';
    assert.equal((await named(await stopOf())).length, 1, 'a missing permission is a refusal to read');
  } finally {
    globalThis.fetch = realFetch;
    if (realToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = realToken;
  }
});

test('22 Nov replayed (project-state #3718): the held pass reads on the job token and mints the App token only to update a branch', async () => {
  // Main trust's held pass at 10:47 UTC on 22 Nov stopped on "API rate limit exceeded for installation" of the App every
  // agent reads through: it had put the App's token in GH_TOKEN, so each of its reads spent the App's hourly budget.
  const realFetch = globalThis.fetch;
  const realToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'job-token';
  const asked = [];
  globalThis.fetch = async (url, init) => {
    asked.push(`${init.method} ${new URL(url).pathname} ${init.headers.authorization}`);
    if (init.method === 'PUT') return new Response('{"message":"Updating pull request branch."}', { status: 202 });
    if (new URL(url).pathname.endsWith('/logs')) return new Response('log', { status: 200 });
    return new Response(JSON.stringify(new URL(url).pathname.endsWith('/pulls') ? [] : { workflow_runs: [] }), { status: 200 });
  };
  let mints = 0;
  const io = githubIo(REPO, { writeToken: async () => (mints++, 'app-token') });
  try {
    await io.openPulls();
    await io.headRuns('f20569a2d0000000000000000000000000000000');
    await io.jobLog({ id: 7 });
    assert.equal(mints, 0, 'a read minted the App token');
    const r = await io.updateBranch({ number: 9700, head: { sha: 'a'.repeat(40) } });
    assert.equal(r.ok, true);
    assert.equal(mints, 1);
    assert.deepEqual(asked, [
      'GET /repos/INTAFACED/intafaced/pulls Bearer job-token',
      'GET /repos/INTAFACED/intafaced/actions/workflows/real-app-journeys.yml/runs Bearer job-token',
      'GET /repos/INTAFACED/intafaced/actions/jobs/7/logs Bearer job-token',
      'PUT /repos/INTAFACED/intafaced/pulls/9700/update-branch Bearer app-token',
    ]);
    // main-bisect's revert: a rebase on the same App token, on the head it was read at (#11559).
    asked.length = 0;
    const head = 'b'.repeat(40);
    globalThis.fetch = async (url, init) => {
      asked.push(`${init.method} ${new URL(url).pathname} ${init.headers.authorization} ${JSON.parse(init.body).variables.oid}`);
      return new Response(JSON.stringify({ data: { updatePullRequestBranch: { pullRequest: { headRefOid: 'c'.repeat(40) } } } }), {
        status: 200,
      });
    };
    assert.equal((await io.rebaseBranch({ number: 11548, node_id: 'PR_1', head: { sha: head } })).ok, true);
    assert.deepEqual(asked, [`POST /graphql Bearer app-token ${head}`]);
    globalThis.fetch = async () => new Response(JSON.stringify({ data: null, errors: [{ message: 'merge conflict' }] }), { status: 200 });
    const refused = await io.rebaseBranch({ number: 11548, node_id: 'PR_1', head: { sha: head } });
    assert.deepEqual(
      [refused.ok, refused.status, notUpdated(refused)],
      [false, 422, notUpdated({ status: 422, message: 'merge conflict' })],
    );
  } finally {
    globalThis.fetch = realFetch;
    if (realToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = realToken;
  }
});

test('3 Dec replayed (#12784): a dead main run older than a newer finished green main run is not re-run or named', async () => {
  // Run 16738 (47120319720) on e8148738ab failed its build with no report; newer runs 16745 (3cd581f6ea) and 16750
  // (a0d88c9b92) then finished green on main. Reviving 16738 again burned 90 shards on a broken commit and re-opened #12784.
  const dec3 = Date.parse('2026-12-03T15:30:00Z');
  const dead = run({
    id: 47120319720,
    run_number: 16738,
    head_sha: 'e8148738ab80aff1ffe9f9ca5ceaab0ef1d26df0',
    run_attempt: 2,
    created_at: '2026-12-03T13:52:26Z',
    updated_at: '2026-12-03T14:24:11Z',
  });
  const green = run({
    id: 47127349099,
    run_number: 16745,
    head_sha: '3cd581f6ea6bfa18bf631ff72fda16bc6a39f3f5',
    conclusion: 'success',
    run_attempt: 1,
    created_at: '2026-12-03T14:29:59Z',
    updated_at: '2026-12-03T15:01:30Z',
  });
  const { io, calls } = fakeIo([green, dead]);
  assert.deepEqual(await tick({ repo: REPO, now: dec3, io }), []);
  assert.deepEqual(calls.checked, [], 'superseded dead run is not even read');
  assert.deepEqual(calls.rerun, [], 'superseded dead run is not re-run');
  assert.deepEqual(calls.created, [], 'superseded dead run opens no issue');

  // Planted faults that MUST still be revived:
  // 1. A dead run newer than the latest green main run.
  const newerDead = run({
    id: 47140000000,
    run_number: 16751,
    run_attempt: 1,
    created_at: '2026-12-03T14:55:00Z',
    updated_at: '2026-12-03T14:58:00Z',
  });
  assert.deepEqual(
    candidates([green, dead, newerDead], { repo: REPO, now: dec3 }).map((r) => r.id),
    [47140000000],
    'only the dead run newer than the latest green main run stays a candidate',
  );
  // 2. A newer green pull_request run, fork run, or in-progress main run never suppresses reviving.
  const prGreen = { ...green, id: 1, run_number: 16760, event: 'pull_request' };
  const forkGreen = { ...green, id: 2, run_number: 16761, head_repository: { full_name: 'someone/fork' } };
  const inProgress = { ...green, id: 3, run_number: 16762, status: 'in_progress', conclusion: null };
  assert.deepEqual(
    candidates([dead, prGreen, forkGreen, inProgress], { repo: REPO, now: dec3 }).map((r) => r.id),
    [47120319720],
    'non-main or unfinished newer runs never suppress reviving',
  );
});

// ── heldChecksTick: pull requests held by a Money browser checks step main has since lost ──
// 4 Dec 2026 replayed (project-state#2548): main red on "Perp desk frame on the demo world" in runs 7347 (08:07 UTC) and
// 7352 (08:14), green again from 7370 (08:53, #13111); #13070's run 7318 and #12989's run 7319 (07:44) red on that step
// alone, every other workflow on their heads green and the seal red after them. Recorded from GitHub at 09:51 UTC.
const C_NOW = Date.parse('2026-12-04T09:51:00Z');
const PERP = 'Perp desk frame on the demo world';
const moneyJobs = (failed = [], { other } = {}) => [
  {
    id: 1,
    name: 'Money browser checks',
    conclusion: failed.length ? 'failure' : 'success',
    steps: [
      { name: 'Money screen in the harness', conclusion: failed.includes('Money screen in the harness') ? 'failure' : 'success' },
      { name: PERP, conclusion: failed.includes(PERP) ? 'failure' : 'success' },
    ],
  },
  { id: 2, name: 'Start the seal', conclusion: other ?? 'success', steps: [] },
];
const moneyMain = (id, n, created, conclusion) => ({
  ...heldMainRun(id, n, created, conclusion),
  name: 'Customer Money browser checks',
  path: '.github/workflows/customer-money-browser.yml',
});
const C_MAIN = [
  [moneyMain(47290547538, 7310, '2026-12-04T07:36:16Z', 'success'), []],
  [moneyMain(47291334581, 7316, '2026-12-04T07:42:08Z', 'cancelled'), []],
  [moneyMain(47294793997, 7347, '2026-12-04T08:07:24Z', 'failure'), [PERP]],
  [moneyMain(47295821611, 7352, '2026-12-04T08:14:37Z', 'failure'), [PERP]],
  [moneyMain(47301417083, 7370, '2026-12-04T08:53:00Z', 'success'), []],
  [moneyMain(47307466335, 7421, '2026-12-04T09:32:25Z', 'success'), []],
];
const C_FILES = {
  'CI merge seal': 'merge-seal.yml',
  'CI review': 'ci-review.yml',
  'PR checks': 'pr-checks.yml',
  'Real-app journeys': 'real-app-journeys.yml',
  'Model check': 'model-check.yml',
  'Customer Money browser checks': 'customer-money-browser.yml',
  CI: 'ci.yml',
};
const headRun = (id, n, name, created, conclusion, status = 'completed') => ({
  id,
  run_number: n,
  name,
  path: `.github/workflows/${C_FILES[name]}`,
  event: name === 'CI merge seal' ? 'pull_request_target' : 'pull_request',
  status,
  conclusion: status === 'completed' ? conclusion : null,
  run_attempt: 1,
  created_at: created,
});
/** #13070 at 864488a657: its runs as GitHub listed them. */
const c13070Runs = () => [
  headRun(47294926671, 18693, 'CI merge seal', '2026-12-04T08:08:19Z', 'failure'),
  headRun(47294926756, 19326, 'CI review', '2026-12-04T08:08:19Z', 'skipped'),
  headRun(47294678224, 19324, 'CI review', '2026-12-04T08:06:36Z', 'success'),
  headRun(47294677459, 19834, 'PR checks', '2026-12-04T08:06:35Z', 'success'),
  headRun(47294677351, 17411, 'Real-app journeys', '2026-12-04T08:06:35Z', 'success'),
  headRun(47291600698, 18628, 'CI merge seal', '2026-12-04T07:44:08Z', 'success'),
  headRun(47291600861, 7653, 'Model check', '2026-12-04T07:44:08Z', 'success'),
  headRun(47291600796, 17366, 'Real-app journeys', '2026-12-04T07:44:08Z', 'success'),
  headRun(47291600762, 7318, 'Customer Money browser checks', '2026-12-04T07:44:08Z', 'failure'),
  headRun(47291600973, 29658, 'CI', '2026-12-04T07:44:08Z', 'success'),
];
const C_SHA = '864488a6575c7c92a1f93cdced3d742aac7faa45';
const c13070 = (over = {}) =>
  heldPull({
    number: 13070,
    base: { ref: 'main' },
    head: { ref: 'fix/12937-pictures-customer-2', sha: C_SHA, repo: { full_name: REPO } },
    ...over,
  });

/** main: [[run, failedSteps]]; prs: [{ pr, runs, jobs? }] (jobs: the Money browser checks run's). */
function checksIo({ main = C_MAIN, prs, update = 202, mergeable = true, holds = false, listed = true }) {
  const calls = { updated: [], rebased: [], jobsRead: [], contains: [], headReads: [] };
  const jobsOf = new Map(main.map(([r, failed]) => [r.id, moneyJobs(failed)]));
  for (const p of prs) for (const r of p.runs) if (r.name === HELD_CHECKS[0].workflow) jobsOf.set(r.id, p.jobs ?? moneyJobs([PERP]));
  return {
    calls,
    io: {
      openPulls: async () => prs.map((p) => p.pr),
      allHeadRuns: async (sha) => (calls.headReads.push(sha), prs.find((p) => p.pr.head.sha === sha)?.runs ?? []),
      // The check's newest pull request runs, one page (runsOnHeads); `listed: false` lists none.
      workflowRuns: async (file, page, event) => (
        assert.deepEqual([file, event], ['customer-money-browser.yml', 'pull_request']),
        listed && page === 1
          ? prs
              .flatMap((p) => p.runs.map((r) => ({ head_sha: p.pr.head.sha, ...r })))
              .filter((r) => r.name === HELD_CHECKS[0].workflow && r.event === 'pull_request')
          : []
      ),
      checkRuns: async (file) => (assert.equal(file, 'customer-money-browser.yml'), main.map(([r]) => r)),
      jobs: async (r) => (calls.jobsRead.push(r.id), jobsOf.get(r.id)),
      pull: async (n) => ({ number: n, mergeable }),
      contains: async (base, head) => (calls.contains.push([base, head]), holds),
      updateBranch: async (pr) => (calls.updated.push(pr.number), { ok: update >= 200 && update < 300, status: update }),
      rebaseBranch: async (pr) => (calls.rebased.push(pr.number), { ok: update >= 200 && update < 300, status: update }),
    },
  };
}

test('4 Dec replayed: a pull request red only on a Money browser checks step main has since lost gets a fresh head', async () => {
  const { io, calls } = checksIo({ prs: [{ pr: c13070(), runs: c13070Runs() }] });
  const lines = await heldChecksTick({ repo: REPO, now: C_NOW, io });
  assert.deepEqual(calls.updated, [13070]);
  assert.match(
    lines[0],
    /^#13070: Customer Money browser checks run 7318 red only on Perp desk frame on the demo world, which main was red on until run 7370; branch updated from main, a fresh head$/,
  );
});

test("failedStepsOf: the check job's failed steps, or null when another job is red", () => {
  assert.deepEqual(failedStepsOf(moneyJobs([PERP]), 'Money browser checks'), [PERP]);
  assert.equal(failedStepsOf(moneyJobs([PERP], { other: 'failure' }), 'Money browser checks'), null);
  assert.deepEqual(failedStepsOf(moneyJobs([]), 'Money browser checks'), []);
});

test("planted: a step main was never red on, another red on the head, or a run still going there stays the pull request's", async () => {
  const cases = [
    [{ jobs: moneyJobs([PERP, 'Money screen in the harness']) }, /its own red \(Money screen in the harness\)/],
    [{ jobs: moneyJobs([PERP], { other: 'failure' }) }, /its own red \(another job\)/],
    [{ runs: [headRun(1, 29700, 'CI', '2026-12-04T09:00:00Z', 'failure'), ...c13070Runs()] }, /CI failure on its head too/],
    [
      { runs: [headRun(1, 17500, 'Real-app journeys', '2026-12-04T09:00:00Z', null, 'in_progress'), ...c13070Runs()] },
      /Real-app journeys in_progress on its head too/,
    ],
  ];
  for (const [over, why] of cases) {
    const { io, calls } = checksIo({ prs: [{ pr: c13070(), runs: c13070Runs(), ...over }] });
    const lines = await heldChecksTick({ repo: REPO, now: C_NOW, io });
    assert.deepEqual(calls.updated, [], String(why));
    assert.match(lines[0], why);
  }
});

test('bounded: a run started after main recovered (the fresh head) is never updated again', async () => {
  const runs = c13070Runs().map((r) =>
    r.name === 'Customer Money browser checks' ? { ...r, id: 47302000000, created_at: '2026-12-04T09:00:00Z' } : r,
  );
  const { io, calls } = checksIo({ prs: [{ pr: c13070(), runs }] });
  const lines = await heldChecksTick({ repo: REPO, now: C_NOW, io });
  assert.deepEqual(calls.updated, []);
  assert.match(lines[0], /started after main recovered in run 7370/);
});

test('main still red, or never red in the window: nothing moves', async () => {
  for (const main of [C_MAIN.slice(0, 4), C_MAIN.filter(([, f]) => !f.length)]) {
    const { io, calls } = checksIo({ main, prs: [{ pr: c13070(), runs: c13070Runs() }] });
    io.openPulls = async () => assert.fail('no pull request is read while main has no recovery');
    const lines = await heldChecksTick({ repo: REPO, now: C_NOW, io });
    assert.deepEqual(calls.updated, []);
    assert.deepEqual(lines, ["main's newest Customer Money browser checks run is not green, or none was red in the window: nothing read"]);
  }
});

test('a draft, an unarmed, a labelled or a conflicting pull request is left as it is; a green one is not read', async () => {
  for (const pr of [c13070({ draft: true }), c13070({ auto_merge: null }), c13070({ labels: [{ name: 'blocked' }] })]) {
    const { io, calls } = checksIo({ prs: [{ pr, runs: c13070Runs() }] });
    await heldChecksTick({ repo: REPO, now: C_NOW, io });
    assert.deepEqual(calls.updated, []);
  }
  const conflict = checksIo({ prs: [{ pr: c13070(), runs: c13070Runs() }], mergeable: false });
  assert.match((await heldChecksTick({ repo: REPO, now: C_NOW, io: conflict.io }))[0], /conflicts with main, so GitHub can't update it/);
  assert.deepEqual(conflict.calls.updated, []);
  const green = c13070Runs().map((r) => (r.name === 'Customer Money browser checks' ? { ...r, conclusion: 'success' } : r));
  const g = checksIo({ prs: [{ pr: c13070(), runs: green }] });
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: C_NOW, io: g.io }), []);
  const mainJobReads = C_MAIN.filter(([r]) => r.conclusion === 'failure').map(([r]) => r.id);
  assert.deepEqual(g.calls.jobsRead.sort(), mainJobReads.sort(), "a green pull request costs no job read, only main's red runs are read");
});

test('main-trust.yml runs the held pass after each Money browser checks run on main, in held-checks mode', () => {
  const trust = readFileSync(new URL('../../.github/workflows/main-trust.yml', import.meta.url), 'utf8');
  const job = trust.slice(trust.indexOf('\n  held:\n'), trust.indexOf('\n  revive:\n'));
  assert.ok(trust.includes('workflows: [CI, Order-path CX-8, Customer Money browser checks, Real-app journeys, PR checks]'));
  assert.ok(job.includes(`github.event.workflow_run.name == '${HELD_CHECKS[0].workflow}'`));
  // Main's own runs alone: a pull request's run of either workflow never starts it.
  assert.ok(
    job.includes(
      "(github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'workflow_dispatch' ||\n      github.event.workflow_run.event == 'schedule')",
    ),
  );
  assert.ok(job.includes("MODE: ${{ github.event.workflow_run.name == 'Real-app journeys' && 'held' || 'held-checks' }}"));
  assert.ok(job.includes('run: node tooling/ci/journeys-revive.mjs "$MODE" "$CHECK"'));
  const money = readFileSync(new URL(`../../.github/workflows/${HELD_CHECKS[0].file}`, import.meta.url), 'utf8');
  assert.match(money, new RegExp(`^name: ${HELD_CHECKS[0].workflow}$`, 'm'));
  assert.match(money, new RegExp(`\\n    name: ${HELD_CHECKS[0].job}\\n`));
  assert.ok(money.includes(`- name: ${PERP}\n`), 'the replayed step still has its name');
});

test('a recovery over RECOVERY_HOURS old reads no pull request', async () => {
  const { io } = checksIo({ prs: [{ pr: c13070(), runs: c13070Runs() }] });
  io.openPulls = async () => assert.fail('no pull request is read');
  const later = Date.parse('2026-12-04T08:53:00Z') + 6 * 3600_000 + 60_000;
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: later, io }), ['main recovered in run 7370, over 6 h ago: nothing read']);
});

test("GPT's read of #13196: a dispatch, a seal still running, another base or a head holding main's recovery is left as it is", async () => {
  // A green dispatch of the check on the same head never stands in for the pull request's red run, nor hides it.
  const dispatch = { ...headRun(1, 7400, 'Customer Money browser checks', '2026-12-04T09:00:00Z', 'success'), event: 'workflow_dispatch' };
  const d = checksIo({ prs: [{ pr: c13070(), runs: [dispatch, ...c13070Runs()] }] });
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: C_NOW, io: d.io }).then(() => d.calls.updated), [13070]);
  const redDispatch = { ...dispatch, conclusion: 'failure' };
  const rd = checksIo({ prs: [{ pr: c13070(), runs: [redDispatch, ...c13070Runs()] }] });
  assert.match((await heldChecksTick({ repo: REPO, now: C_NOW, io: rd.io }))[0], /Customer Money browser checks failure on its head too/);
  // The seal still running is waited for.
  const sealGoing = headRun(2, 18700, 'CI merge seal', '2026-12-04T09:00:00Z', null, 'in_progress');
  const s = checksIo({ prs: [{ pr: c13070(), runs: [sealGoing, ...c13070Runs()] }] });
  assert.match((await heldChecksTick({ repo: REPO, now: C_NOW, io: s.io }))[0], /CI merge seal in_progress on its head too/);
  // GitHub's update merges the pull request's own base: one stacked on another branch is never read.
  const stacked = checksIo({ prs: [{ pr: c13070({ base: { ref: 'fix/other' } }), runs: c13070Runs() }] });
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: C_NOW, io: stacked.io }), []);
  // A head already holding main's recovery commit (a re-run of main moved the recovery later) is its own.
  const holds = checksIo({ prs: [{ pr: c13070(), runs: c13070Runs() }], holds: true });
  assert.match((await heldChecksTick({ repo: REPO, now: C_NOW, io: holds.io }))[0], /already holds main's recovery in run 7370/);
  assert.deepEqual(holds.calls.updated, []);
  assert.deepEqual(holds.calls.contains, [[C_MAIN[4][0].head_sha, C_SHA]]);
});

// ── heldChecksTick: a Money browser checks job stopped by its time limit is a red on the step it was stopped in ──
// 5-6 Dec 2026 replayed (project-state#2548): every Money browser checks run on main from 8923 (created 23:52 UTC) to 9001
// stopped at its 20-minute limit, all tests so far green, on the perp desk step or the one after it; #13883's run 8942
// stopped there too, its seal failed "cancelled" and every other workflow on its head was green. GitHub calls a job stopped
// by its limit and one stopped by a newer run both `cancelled`. Recorded from GitHub at 01:45 UTC on 6 Dec; run 9010, main
// green again once #13961 put the perp desk's tests on two workers, is planted.
const T_LIMIT = 20;
const PHONE = 'Phone menus clear of the bottom dock on the demo world';
const D_NOW = Date.parse('2026-12-06T02:30:00Z');
/** A Money browser checks job stopped at `stopped` in step `step` (its later steps skipped), from `started`. */
const stoppedJobs = (step, started, stopped) => [
  {
    id: 1,
    name: 'Money browser checks',
    conclusion: 'cancelled',
    started_at: started,
    completed_at: stopped,
    steps: [
      { name: 'Money screen in the harness', conclusion: 'success' },
      { name: PERP, conclusion: step === PERP ? 'cancelled' : 'success' },
      { name: PHONE, conclusion: step === PHONE ? 'cancelled' : 'skipped' },
    ],
  },
  { id: 2, name: 'Start the seal', conclusion: 'success', steps: [] },
];
const timedMain = (id, n, created, conclusion, started, updated) => ({
  ...moneyMain(id, n, created, conclusion),
  run_started_at: started,
  updated_at: updated,
});
const D_MAIN = [
  [timedMain(47579752688, 8912, '2026-12-05T22:57:25Z', 'success', '2026-12-05T23:20:17Z', '2026-12-05T23:59:40Z'), moneyJobs([])],
  [
    timedMain(47584706759, 8923, '2026-12-05T23:52:13Z', 'cancelled', '2026-12-06T00:20:13Z', '2026-12-06T01:00:35Z'),
    stoppedJobs(PERP, '2026-12-06T00:40:19Z', '2026-12-06T01:00:34Z'),
  ],
  // Stopped a minute in by a newer push: no verdict, and never read.
  [timedMain(47589661803, 8964, '2026-12-06T00:47:42Z', 'cancelled', '2026-12-06T00:47:42Z', '2026-12-06T00:48:58Z'), null],
  [
    timedMain(47589767573, 8972, '2026-12-06T00:48:57Z', 'cancelled', '2026-12-06T00:48:57Z', '2026-12-06T01:21:54Z'),
    stoppedJobs(PHONE, '2026-12-06T01:01:36Z', '2026-12-06T01:21:53Z'),
  ],
  [
    timedMain(47591951714, 9001, '2026-12-06T01:13:28Z', 'cancelled', '2026-12-06T01:13:28Z', '2026-12-06T01:42:12Z'),
    stoppedJobs(PERP, '2026-12-06T01:21:55Z', '2026-12-06T01:42:12Z'),
  ],
  [timedMain(47600000000, 9010, '2026-12-06T01:50:00Z', 'success', '2026-12-06T01:50:00Z', '2026-12-06T02:04:00Z'), moneyJobs([])],
];
const D_SHA = '76968e67393dfce64950f81a51d7e63025c7ba57';
/** #13883 at 76968e6739: its runs as GitHub listed them at 01:45 UTC. */
const d13883Runs = (money = {}) => [
  headRun(47586888930, 22953, 'CI review', '2026-12-06T00:16:41Z', 'skipped'),
  headRun(47586888995, 22340, 'CI merge seal', '2026-12-06T00:16:41Z', 'failure'),
  headRun(47586718711, 31576, 'CI', '2026-12-06T00:14:51Z', 'success'),
  headRun(47586718714, 19723, 'Real-app journeys', '2026-12-06T00:14:51Z', 'success'),
  {
    ...headRun(47586718715, 8942, 'Customer Money browser checks', '2026-12-06T00:14:51Z', 'cancelled'),
    run_attempt: 2,
    run_started_at: '2026-12-06T00:45:16Z',
    updated_at: '2026-12-06T01:10:13Z',
    ...money,
  },
  headRun(47586718686, 22148, 'PR checks', '2026-12-06T00:14:50Z', 'success'),
  headRun(47586718577, 22335, 'CI merge seal', '2026-12-06T00:14:50Z', 'success'),
  headRun(47586718672, 9325, 'Model check', '2026-12-06T00:14:50Z', 'success'),
  headRun(47586718620, 22948, 'CI review', '2026-12-06T00:14:50Z', 'success'),
];
const d13883 = () => heldPull({ number: 13883, base: { ref: 'main' }, head: { ref: 'fix/13879', sha: D_SHA, repo: { full_name: REPO } } });
/** checksIo with D_MAIN's jobs, the time limit read as the workflow sets it, and #13883's job `prJobs`. */
function timeoutIo({
  main = D_MAIN,
  runs = d13883Runs(),
  prJobs = stoppedJobs(PERP, '2026-12-06T00:45:19Z', '2026-12-06T01:05:36Z'),
} = {}) {
  const c = checksIo({ main: main.map(([r]) => [r, []]), prs: [{ pr: d13883(), runs, jobs: prJobs }] });
  const jobs = new Map(main.map(([r, j]) => [r.id, j]));
  const own = c.io.jobs;
  c.io.jobs = async (r) =>
    jobs.has(r.id) ? (c.calls.jobsRead.push(r.id), jobs.get(r.id) ?? assert.fail(`run ${r.run_number} is read`)) : own(r);
  return c;
}

test("6 Dec replayed: a pull request whose Money browser checks job its time limit stopped, as main's did, gets a fresh head once main runs inside it", async () => {
  const { io, calls } = timeoutIo();
  const lines = await heldChecksTick({ repo: REPO, now: D_NOW, io });
  assert.deepEqual(calls.updated, [13883]);
  assert.deepEqual(lines, [
    `#13883: Customer Money browser checks run 8942 red only on ${PERP}, which main was red on until run 9010; branch updated from main, a fresh head`,
  ]);
  // Main is read back to the stopped runs alone: the run a newer push stopped a minute in, and the green one before, are not.
  assert.deepEqual(calls.jobsRead.filter((id) => id !== 47586718715).sort(), [47584706759, 47589767573, 47591951714]);
});

test('the time limit is read from the workflow, and only a job that ran that long counts as stopped by it', () => {
  assert.equal(revive.checkLimitMinutes?.(HELD_CHECKS[0]), T_LIMIT);
  assert.equal(revive.checkLimitMinutes?.(HELD_CHECKS[1]), null, "CI's held pass reads test files, not stopped steps");
  const money = readFileSync(new URL(`../../.github/workflows/${HELD_CHECKS[0].file}`, import.meta.url), 'utf8');
  // #14094: the roll-up only judges; its parts run the steps, and every part the check names is a job of the workflow.
  for (const part of HELD_CHECKS[0].parts) assert.equal(revive.jobLimitMinutes?.(money, part), T_LIMIT, `${part}: a job of the workflow`);
  assert.equal(revive.jobLimitMinutes?.(money, HELD_CHECKS[0].job), 5, "the roll-up's own limit is not the parts'");
  assert.equal(revive.jobLimitMinutes?.(money, 'Start the seal'), 70, "the next job's limit is its own");
  assert.equal(revive.jobLimitMinutes?.(money, 'No such job'), null);
  const stopped = stoppedJobs(PERP, '2026-12-06T00:45:19Z', '2026-12-06T01:05:36Z');
  assert.equal(revive.timedOut?.(stopped[0], T_LIMIT), true);
  assert.equal(revive.timedOut?.({ ...stopped[0], completed_at: '2026-12-06T00:47:00Z' }, T_LIMIT), false, 'a newer run stopped it');
  assert.equal(revive.timedOut?.(stopped[0], null), false);
  assert.deepEqual(failedStepsOf(stopped, 'Money browser checks', T_LIMIT), [PERP]);
  assert.deepEqual(failedStepsOf(stopped, 'Money browser checks'), [], 'with no limit a cancelled step is no red, as before');
});

test("#14094: a red desk part and the roll-up after it are the check's own red; any other red job is the pull request's", () => {
  const { job, parts } = HELD_CHECKS[0];
  const run = (deskConclusion, other) => [
    { id: 1, name: 'Money rooms', conclusion: 'success', steps: [{ name: 'Money screen in the harness', conclusion: 'success' }] },
    { id: 2, name: 'Perp desk frame (1/2)', conclusion: 'success', steps: [{ name: PERP, conclusion: 'success' }] },
    { id: 3, name: 'Perp desk frame (2/2)', conclusion: deskConclusion, steps: [{ name: PERP, conclusion: deskConclusion }] },
    { id: 4, name: job, conclusion: deskConclusion, steps: [{ name: 'Every part passed', conclusion: deskConclusion }] },
    { id: 5, name: 'Start the seal', conclusion: other ?? 'success', steps: [] },
  ];
  assert.deepEqual(failedStepsOf(run('failure'), job, T_LIMIT, parts), [PERP, 'Every part passed']);
  assert.equal(failedStepsOf(run('failure', 'failure'), job, T_LIMIT, parts), null);
  assert.equal(failedStepsOf(run('failure'), job, T_LIMIT), null, 'without its parts, a desk part is another job');
  assert.equal(revive.isCheckJob('Perp desk frame (2/2) again', job, parts), false);
});

test('planted: a run a newer push stopped, main still stopped by its limit, or a stop on a step main never stopped on stays as it is', async () => {
  // #13883's run stopped by a newer push after two minutes: no verdict, nothing said, nothing updated.
  const pushed = timeoutIo({ prJobs: stoppedJobs(PERP, '2026-12-06T00:45:19Z', '2026-12-06T00:47:19Z') });
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: D_NOW, io: pushed.io }), []);
  assert.deepEqual(pushed.calls.updated, []);
  // A short cancelled run on the head is never read at all.
  const short = timeoutIo({ runs: d13883Runs({ run_started_at: '2026-12-06T00:45:16Z', updated_at: '2026-12-06T00:47:30Z' }) });
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: D_NOW, io: short.io }), []);
  assert.ok(!short.calls.jobsRead.includes(47586718715));
  // Main's newest run still stopped by its limit (before #13961): main has not recovered, no pull request is read.
  const still = timeoutIo({ main: D_MAIN.slice(0, 5) });
  still.io.openPulls = async () => assert.fail('no pull request is read while main is still stopped by its limit');
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: D_NOW, io: still.io }), [
    "main's newest Customer Money browser checks run is not green, or none was red in the window: nothing read",
  ]);
  // Main stopped only on the phone menus step: the pull request's stop on the perp desk step is its own.
  const own = timeoutIo({ main: D_MAIN.filter(([r]) => ![47584706759, 47591951714].includes(r.id)) });
  assert.match((await heldChecksTick({ repo: REPO, now: D_NOW, io: own.io }))[0], new RegExp(`its own red \\(${PERP}\\)`));
  assert.deepEqual(own.calls.updated, []);
});

// ── heldChecksTick on CI: pull requests held by a CI test file main has since lost ──
// 5 Dec 2026 replayed (project-state#2548): main red on the perp desk's live book test (and the /login render record) from
// #12953 at 14:56 UTC, in CI runs 31273 (16:03) to 31312 (17:49); #13823 fixed it at 18:54. #13816 at a03a158 had CI run
// 31260 (15:52) red on those two files alone, every other workflow on its head green and the seal red after it; it and
// 10 more armed pull requests stayed red after the fix, each waiting for its builder. Recorded from GitHub at 19:10 UTC;
// main's green run 31340 is planted (main's CI runs from the fix to 19:10 were all cancelled by newer merges).
const CI_CHECK = HELD_CHECKS.find((c) => c.workflow === 'CI');
const T_NOW = Date.parse('2026-12-05T19:40:00Z');
const BOOK = 'src/screens/trade/perps/live-book-column.render.test.tsx';
const LOGIN = 'src/app/render-record/render.compare.tsx';
const failingStep = (files) =>
  `Failing:  Failed:    customer#test; ${files.map((f) => `FAIL  ${f} > the perp desk's book > opens one live stream`).join('; ')};`;
/** A CI run's jobs: `files` failing in Tests (shard) and a year ahead there; `ahead` false: a year ahead green. */
const ciJobs = (files = [], { shard = '1/16', ahead = files.length > 0, other, named = true } = {}) => [
  {
    id: 1,
    name: `Tests (${shard})`,
    conclusion: files.length ? 'failure' : 'success',
    steps: [
      { name: 'Run pnpm test --continue', conclusion: files.length ? 'failure' : 'success' },
      ...(files.length && named ? [{ name: failingStep(files), conclusion: 'success' }] : []),
    ],
  },
  { id: 2, name: `Tests a year ahead (${shard})`, conclusion: ahead ? 'failure' : 'success', steps: [] },
  { id: 3, name: 'Doctrine gates', conclusion: other ?? 'success', steps: [] },
  { id: 4, name: 'CI jobs', conclusion: files.length || ahead || other ? 'failure' : 'success', steps: [] },
];
const ciMain = (id, n, created, conclusion) => ({
  ...heldMainRun(id, n, created, conclusion),
  name: 'CI',
  path: '.github/workflows/ci.yml',
});
const T_MAIN = [
  [ciMain(47536790000, 31250, '2026-12-05T14:40:00Z', 'success'), []],
  [ciMain(47539804232, 31273, '2026-12-05T16:03:57Z', 'failure'), [LOGIN, BOOK]],
  [ciMain(47549623973, 31310, '2026-12-05T17:44:53Z', 'failure'), [LOGIN, BOOK]],
  [ciMain(47550101305, 31312, '2026-12-05T17:49:52Z', 'failure'), [LOGIN, BOOK]],
  [ciMain(47556418784, 31318, '2026-12-05T18:54:02Z', 'cancelled'), []],
  [ciMain(47558000000, 31340, '2026-12-05T19:20:00Z', 'success'), []],
];
const T_SHA = 'a03a1580f8a2c61e473a240f8f1311c2a963afb2';
/** #13816 at a03a158: its runs as GitHub listed them. */
const t13816Runs = () => [
  headRun(47541442097, 21802, 'CI merge seal', '2026-12-05T16:20:28Z', 'failure'),
  headRun(47538671466, 21760, 'PR checks', '2026-12-05T15:52:04Z', 'success'),
  headRun(47538671397, 9064, 'Model check', '2026-12-05T15:52:04Z', 'success'),
  headRun(47538671463, 19346, 'Real-app journeys', '2026-12-05T15:52:04Z', 'success'),
  headRun(47538671155, 22349, 'CI review', '2026-12-05T15:52:04Z', 'success'),
  headRun(47538671545, 8691, 'Customer Money browser checks', '2026-12-05T15:52:04Z', 'success'),
  headRun(47538671379, 31260, 'CI', '2026-12-05T15:52:04Z', 'failure'),
];
const t13816 = (over = {}) =>
  heldPull({
    number: 13816,
    base: { ref: 'main' },
    head: { ref: 'test/13244-chart-keeps-candles', sha: T_SHA, repo: { full_name: REPO } },
    ...over,
  });
function ciHeldIo({ main = T_MAIN, runs = t13816Runs(), jobs = ciJobs([LOGIN, BOOK], { shard: 'changed' }), pr = t13816() } = {}) {
  const calls = { updated: [], jobsRead: [] };
  const jobsOf = new Map(main.map(([r, files]) => [r.id, ciJobs(files)]));
  for (const r of runs) if (r.name === 'CI') jobsOf.set(r.id, jobs);
  return {
    calls,
    io: {
      openPulls: async () => [pr],
      allHeadRuns: async (sha) => (sha === pr.head.sha ? runs : []),
      workflowRuns: async (file, page, event) => (
        assert.deepEqual([file, event], ['ci.yml', 'pull_request']),
        page === 1 ? runs.filter((r) => r.name === 'CI').map((r) => ({ head_sha: pr.head.sha, ...r })) : []
      ),
      checkRuns: async (file) => (assert.equal(file, 'ci.yml'), main.map(([r]) => r)),
      jobs: async (r) => (calls.jobsRead.push(r.id), jobsOf.get(r.id)),
      pull: async (n) => ({ number: n, mergeable: true }),
      contains: async () => false,
      updateBranch: async (p) => (calls.updated.push(p.number), { ok: true, status: 202 }),
      rebaseBranch: async () => assert.fail('no revert here'),
    },
  };
}

test('5 Dec replayed: a pull request red only on CI test files main has since lost gets a fresh head', async () => {
  assert.ok(CI_CHECK, 'HELD_CHECKS holds CI');
  const { io, calls } = ciHeldIo();
  const lines = await heldChecksTick({ repo: REPO, now: T_NOW, io, check: CI_CHECK });
  assert.deepEqual(calls.updated, [13816]);
  assert.equal(
    lines[0],
    `#13816: CI run 31260 red only on ${LOGIN}, ${BOOK}, which main was red on until run 31340; branch updated from main, a fresh head`,
  );
});

test("failedTestFiles: CI's red as test files, or null when a red there names none", () => {
  const files = revive.failedTestFiles;
  assert.deepEqual(files(ciJobs([BOOK, LOGIN])), [LOGIN, BOOK]);
  assert.deepEqual(files(ciJobs([])), []);
  // Recorded: #13816's CI run 31260 job by job, its Tests (changed) step names as GitHub gave them.
  const recorded = [
    { name: 'Tests a year ahead (changed)', conclusion: 'failure', steps: [{ name: 'Run pnpm test a year ahead', conclusion: 'failure' }] },
    {
      name: 'Tests (changed)',
      conclusion: 'failure',
      steps: [
        { name: 'Failures main already has', conclusion: 'failure' },
        {
          name: "Failing:  Failed:    customer#test; FAIL  src/app/render-record/render.compare.tsx > the Customer app renders what main recorded, part by part > ; FAIL  src/screens/trade/perps/live-book-column.render.test.tsx > the perp desk's book > opens one live stream; FAIL  src/screens/trade/perps/live-book-column.render.test.tsx > the perp desk's book > when the stream drops;",
          conclusion: 'success',
        },
      ],
    },
    { name: 'CI jobs', conclusion: 'failure', steps: [{ name: 'Require needed jobs', conclusion: 'failure' }] },
    { name: 'Typecheck & build', conclusion: 'success', steps: [] },
  ];
  assert.deepEqual(files(recorded), [LOGIN, BOOK]);
  // Planted: another job red, a shard that names no file, a year ahead red while today passed.
  assert.equal(files(ciJobs([BOOK], { other: 'failure' })), null);
  assert.equal(files(ciJobs([BOOK], { named: false })), null);
  assert.equal(files(ciJobs([], { ahead: true })), null);
  assert.equal(files([{ name: 'CI jobs', conclusion: 'failure', steps: [] }, ...ciJobs([BOOK], { shard: '2/16' }).slice(0, 2)]).length, 1);
});

test("planted on CI: a file main was never red on, another job, a run after main's recovery, or main still red stays the pull request's", async () => {
  const own = ciHeldIo({ jobs: ciJobs([BOOK, 'src/own.test.ts'], { shard: 'changed' }) });
  assert.match((await heldChecksTick({ repo: REPO, now: T_NOW, io: own.io, check: CI_CHECK }))[0], /its own red \(src\/own\.test\.ts\)/);
  const gates = ciHeldIo({ jobs: ciJobs([BOOK], { shard: 'changed', other: 'failure' }) });
  assert.match(
    (await heldChecksTick({ repo: REPO, now: T_NOW, io: gates.io, check: CI_CHECK }))[0],
    /its own red \(another job, or a red no failing test file explains\)/,
  );
  const ahead = ciHeldIo({ jobs: ciJobs([], { shard: 'changed', ahead: true }) });
  assert.match((await heldChecksTick({ repo: REPO, now: T_NOW, io: ahead.io, check: CI_CHECK }))[0], /its own red/);
  const later = ciHeldIo({ runs: t13816Runs().map((r) => (r.name === 'CI' ? { ...r, created_at: '2026-12-05T19:25:00Z' } : r)) });
  assert.match(
    (await heldChecksTick({ repo: REPO, now: T_NOW, io: later.io, check: CI_CHECK }))[0],
    /started after main recovered in run 31340/,
  );
  const still = ciHeldIo({ main: T_MAIN.slice(0, 5) });
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: T_NOW, io: still.io, check: CI_CHECK }), [
    "main's newest CI run is not green, or none was red in the window: nothing read",
  ]);
  for (const c of [own, gates, ahead, later, still]) assert.deepEqual(c.calls.updated, []);
});

test("a recovery over RECOVERY_HOURS old reads no run's jobs and no pull request", async () => {
  const { io, calls } = ciHeldIo();
  io.openPulls = async () => assert.fail('no pull request is read');
  const late = Date.parse('2026-12-05T19:20:00Z') + 6 * 3600_000 + 60_000;
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: late, io, check: CI_CHECK }), [
    'main recovered in run 31340, over 6 h ago: nothing read',
  ]);
  assert.deepEqual(calls.jobsRead, []);
});

test('main-trust.yml runs the CI held pass after each green CI run on main, naming its workflow', () => {
  const trust = readFileSync(new URL('../../.github/workflows/main-trust.yml', import.meta.url), 'utf8');
  const job = trust.slice(trust.indexOf('\n  held:\n'), trust.indexOf('\n  revive:\n'));
  assert.ok(job.includes("(github.event.workflow_run.name == 'CI' && github.event.workflow_run.conclusion == 'success')"));
  assert.ok(job.includes('CHECK: ${{ github.event.workflow_run.name }}'));
  assert.ok(job.includes('run: node tooling/ci/journeys-revive.mjs "$MODE" "$CHECK"'));
  const ci = readFileSync(new URL(`../../.github/workflows/${CI_CHECK.file}`, import.meta.url), 'utf8');
  assert.match(ci, /^name: CI$/m);
  assert.ok(ci.includes('    name: Tests (${{ matrix.shard }})\n'));
  assert.ok(ci.includes('    name: Tests a year ahead (${{ matrix.shard }})\n'));
  assert.ok(ci.includes('    name: CI jobs\n'));
  assert.ok(ci.includes("- name: 'Failing: ${{ env.FAILED_SHORT }}'"));
});

// ── #13393: the passes read what many pull requests share once ────────────
test('#13393 prTick reads the open pull requests once, not once per red run, and judges each run as before', async () => {
  // Three red runs of the same open pull request, one of a pull request no longer open: one list read for all four.
  const runs = [
    prRun(),
    prRun({ id: 1, run_number: 4040, head_sha: 'old1' }),
    prRun({ id: 2, run_number: 4041, head_sha: 'old2' }),
    prRun({ id: 3, run_number: 4042, pull_requests: [{ number: 7001 }] }),
  ];
  const { io, calls } = prIo({ runs });
  const lines = await prTick({ repo: REPO, now: PR_NOW, io });
  assert.equal(calls.pullReads, 0, 'no pull request is read alone');
  assert.equal(calls.pulls, 1);
  assert.deepEqual(calls.rerun, [43113864635], 'only the run on the open head, as a read per run re-ran');
  assert.equal(lines.length, 1);
  // No candidate: the list is not read at all.
  const none = prIo({ runs: [] });
  await prTick({ repo: REPO, now: PR_NOW, io: none.io });
  assert.equal(none.calls.pulls, 0);
});

test('#13393 runsOnHeads stops once every head is found, stops at a short page, and leaves an unlisted head to its own read', async () => {
  assert.equal(typeof revive.runsOnHeads, 'function', "the held passes share one listing of a workflow's runs");
  const pages = {
    1: Array.from({ length: 100 }, (_, i) => ({ id: 1000 - i, head_sha: i === 5 ? 'a' : `x${i}` })),
    2: [
      { id: 800, head_sha: 'b' },
      { id: 799, head_sha: 'a' },
    ],
  };
  const asked = [];
  const io = { workflowRuns: async (file, page, event) => (asked.push([file, page, event]), pages[page] ?? []) };
  const both = await revive.runsOnHeads(io, 'real-app-journeys.yml', ['a', 'b']);
  assert.deepEqual(
    asked.map((a) => a[1]),
    [1, 2],
  );
  assert.deepEqual(
    both.get('a').map((r) => r.id),
    [995, 799],
  );
  assert.deepEqual(
    both.get('b').map((r) => r.id),
    [800],
  );
  asked.length = 0;
  const onlyA = await revive.runsOnHeads(io, 'real-app-journeys.yml', ['a'], 'pull_request');
  assert.deepEqual(asked, [['real-app-journeys.yml', 1, 'pull_request']], 'every head found on page 1: page 2 is never read');
  assert.equal(onlyA.get('a').length, 1);
  asked.length = 0;
  const missing = await revive.runsOnHeads(io, 'real-app-journeys.yml', ['a', 'nowhere']);
  assert.deepEqual(
    asked.map((a) => a[1]),
    [1, 2],
    'page 2 is short: no page 3',
  );
  assert.equal(missing.has('nowhere'), false);
  asked.length = 0;
  const full = {
    workflowRuns: async (f, page) => (asked.push(page), Array.from({ length: 100 }, (_, i) => ({ id: page * 1000 + i, head_sha: 'z' }))),
  };
  await revive.runsOnHeads(full, 'f.yml', ['nowhere']);
  assert.deepEqual(
    asked,
    Array.from({ length: revive.HEAD_PAGES }, (_, i) => i + 1),
    'at most HEAD_PAGES pages',
  );
  assert.equal((await revive.runsOnHeads(full, 'f.yml', [])).size, 0);
});

test('#13393 heldTick: a listed head is not read alone, an unlisted one is, and every verdict is what a read per head gave', async () => {
  const prs = [
    { pr: heldPull(), run: heldPrRun(), rows: CAMPAIGN_ROWS },
    {
      pr: heldPull({ number: 8170, head: { sha: 'f'.repeat(40), repo: { full_name: REPO } } }),
      run: heldPrRun({ id: 5, run_number: 4495, head_sha: 'f'.repeat(40), conclusion: 'success' }),
      rows: [],
    },
  ];
  const listed = heldIo({ main: [RED_MAIN, GREEN_MAIN], prs });
  const alone = heldIo({ main: [RED_MAIN, GREEN_MAIN], prs, listed: false });
  const a = await heldTick({ repo: REPO, now: H_NOW, io: listed.io });
  const b = await heldTick({ repo: REPO, now: H_NOW, io: alone.io });
  assert.deepEqual(a, b);
  assert.deepEqual(listed.calls.updated, [8165]);
  assert.deepEqual(alone.calls.updated, [8165]);
  assert.deepEqual(listed.calls.headReads, [], 'both heads were in the listing');
  assert.deepEqual(alone.calls.headReads, [PR_SHA, 'f'.repeat(40)]);
});

test('#13393 heldChecksTick: a head whose newest check run is not red costs no read of its own; a red or unlisted one is read whole as before', async () => {
  const green = c13070Runs().map((r) => (r.name === 'Customer Money browser checks' ? { ...r, conclusion: 'success' } : r));
  const g = checksIo({ prs: [{ pr: c13070(), runs: green }] });
  assert.deepEqual(await heldChecksTick({ repo: REPO, now: C_NOW, io: g.io }), []);
  assert.deepEqual(g.calls.headReads, [], 'a green head is passed over from the listing');
  // The same planted cases as a read per head: every answer is the same, listed or not.
  const cases = [
    { pr: c13070(), runs: c13070Runs() },
    { pr: c13070(), runs: green },
    { pr: c13070(), runs: [headRun(1, 29700, 'CI', '2026-12-04T09:00:00Z', 'failure'), ...c13070Runs()] },
    {
      pr: c13070(),
      runs: [
        { ...headRun(3, 7400, 'Customer Money browser checks', '2026-12-04T09:00:00Z', 'failure'), event: 'workflow_dispatch' },
        ...c13070Runs(),
      ],
    },
    {
      pr: c13070(),
      runs: [headRun(4, 7401, 'Customer Money browser checks', '2026-12-04T09:00:00Z', null, 'in_progress'), ...c13070Runs()],
    },
    { pr: c13070(), jobs: moneyJobs([PERP, 'Money screen in the harness']), runs: c13070Runs() },
  ];
  for (const p of cases) {
    const listed = checksIo({ prs: [p] });
    const alone = checksIo({ prs: [p], listed: false });
    const a = await heldChecksTick({ repo: REPO, now: C_NOW, io: listed.io });
    const b = await heldChecksTick({ repo: REPO, now: C_NOW, io: alone.io });
    assert.deepEqual(a, b, JSON.stringify(p.runs[0]).slice(0, 120));
    assert.deepEqual(listed.calls.updated, alone.calls.updated);
    assert.deepEqual(alone.calls.headReads, [C_SHA]);
  }
});

test("#13393 githubIo: open pull requests are read page after page; one page of a workflow's runs names its event", async () => {
  const realFetch = globalThis.fetch;
  const realToken = process.env.GH_TOKEN;
  process.env.GH_TOKEN = 'job-token';
  const asked = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    asked.push(`${u.pathname}?${u.searchParams}`);
    if (u.pathname.endsWith('/pulls')) {
      const n = u.searchParams.get('page') === '1' ? 100 : 7;
      return new Response(JSON.stringify(Array.from({ length: n }, (_, i) => ({ number: i }))), { status: 200 });
    }
    return new Response(JSON.stringify({ workflow_runs: [{ id: 1 }] }), { status: 200 });
  };
  try {
    const io = githubIo(REPO);
    assert.equal((await io.openPulls()).length, 107);
    assert.deepEqual(await io.workflowRuns('customer-money-browser.yml', 2, 'pull_request'), [{ id: 1 }]);
    await io.workflowRuns('real-app-journeys.yml', 1);
    assert.deepEqual(asked, [
      '/repos/INTAFACED/intafaced/pulls?state=open&per_page=100&page=1',
      '/repos/INTAFACED/intafaced/pulls?state=open&per_page=100&page=2',
      '/repos/INTAFACED/intafaced/actions/workflows/customer-money-browser.yml/runs?event=pull_request&per_page=100&page=2',
      '/repos/INTAFACED/intafaced/actions/workflows/real-app-journeys.yml/runs?per_page=100&page=1',
    ]);
  } finally {
    globalThis.fetch = realFetch;
    if (realToken === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = realToken;
  }
});

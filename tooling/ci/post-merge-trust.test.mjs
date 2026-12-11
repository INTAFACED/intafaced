// post-merge-trust: the pure pieces Main trust decides with, on fixtures, and the script run as Main trust runs it.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  ISSUE_LABELS,
  LOST_SHARD_TITLE,
  MONEY_WORKFLOW_FILE,
  browserCheckSteps,
  failingBrowserChecks,
  MONEY_ROLLUP_STEP,
  moneyBisectDispatch,
  breakingCommitLines,
  checkRedShas,
  commitLines,
  decideCheck,
  flakyIssueActions,
  flakyIssueBase,
  flakyIssueSteps,
  flakyPromotionBody,
  flakyPromotions,
  flakyIssueBody,
  flakyIssueTitle,
  issueSteps,
  lostShardBody,
  newIssuePayload,
  newlyBrokenTests,
  rerunTaken,
  runConclusion,
  setAsideIssueActions,
  setAsideIssueBody,
  setAsideIssueTitle,
  shardRerun,
  shardsWithoutReport,
  stepChanges,
  stepStates,
  timedOutJobNames,
  untrackedRedBody,
} from './post-merge-trust.mjs';
// Read off the module, not imported by name, so the code before #8838 fails these tests by their asserts, not at load.
import * as trust from './post-merge-trust.mjs';

// Equal as JSON, the comparison every case here was written against.
const eq = (got, want, m) => assert.equal(JSON.stringify(got), JSON.stringify(want), m);

// ---- post-merge-trust.mjs run as Main trust runs it, with DRY_RUN=1 (each write is printed, not sent) and its GETs
// answered from routes, so a test reads every issue it would open ----
const STUB_FETCH = `import { readFileSync } from 'node:fs';
const routes = JSON.parse(readFileSync(process.env.STUB_ROUTES, 'utf8'));
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const path = u.pathname + u.search;
  const r = routes.find((x) => new RegExp(x.path).test(path));
  if (!r) return new Response(JSON.stringify({ message: 'Not Found: ' + path }), { status: 404 });
  return new Response(JSON.stringify(r.json), { status: 200 });
};
`;
const ROOT_DIR = fileURLToPath(new URL('../..', import.meta.url));
/** Runs post-merge-trust.mjs with `env` and `routes`: { status, stdout, writes: [{ method, path, body }] }. */
function mainTrust(env, routes) {
  const dir = mkdtempSync(join(tmpdir(), 'main-trust-'));
  try {
    writeFileSync(join(dir, 'stub.mjs'), STUB_FETCH);
    writeFileSync(join(dir, 'routes.json'), JSON.stringify(routes));
    const r = spawnSync(
      process.execPath,
      ['--import', pathToFileURL(join(dir, 'stub.mjs')).href, join(ROOT_DIR, 'tooling/ci/post-merge-trust.mjs')],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          STUB_ROUTES: join(dir, 'routes.json'),
          DRY_RUN: '1',
          GITHUB_REPOSITORY: 'o/r',
          WORKFLOW_ID: '1',
          RUN_ID: '9',
          HEAD_SHA: 'c'.repeat(40),
          ...env,
        },
      },
    );
    const writes = [...r.stdout.matchAll(/^DRY_RUN (\w+) (\S+)(?:\n(\{[\s\S]*?\n\}))?$/gm)].map((m) => ({
      method: m[1],
      path: m[2],
      body: m[3] ? JSON.parse(m[3]) : null,
    }));
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, writes };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const trustRun = (id, conclusion, at) => ({
  id,
  conclusion,
  event: 'push',
  created_at: at,
  head_sha: String(id).padStart(40, 'b'),
  html_url: `u/${id}`,
});
/** The GETs Main trust reads: this run, its jobs and their annotations, main's runs before it, an issue search. */
const trustRoutes = ({ previous, jobs = [], annotations = [], found = [] }) => [
  { path: '^/repos/o/r/actions/runs/9$', json: { id: 9, created_at: '2026-11-20T00:00:00Z' } },
  { path: '^/repos/o/r/actions/runs/9/jobs', json: { total_count: jobs.length, jobs } },
  { path: '^/repos/o/r/check-runs/\\d+/annotations', json: annotations },
  { path: '^/repos/o/r/actions/workflows/1/runs', json: { workflow_runs: [previous] } },
  { path: '^/repos/o/r/actions/runs/9/artifacts', json: { artifacts: [] } },
  { path: '^/search/issues', json: { items: found } },
  { path: '^/repos/o/r/compare/', json: { commits: [] } },
];
const opened = (r) =>
  r.writes.filter((w) => w.method === 'POST' && w.path === '/repos/o/r/issues').map((w) => [w.body.title, w.body.labels]);

test('journey step states, newly passing and failing steps, newly broken tests', () => {
  const spec = (title, ...statuses) => ({ title, tests: statuses.map((status) => ({ status })) });
  const report = (...specs) => ({ suites: [{ title: 'a.pw.mjs', specs: specs.slice(0, 2), suites: [{ specs: specs.slice(2) }] }] });
  const r1 = report(
    spec('J-a-01 #1 x', 'expected'),
    spec('J-a-01 #2 y', 'unexpected'),
    spec('J-b-02 #1 z', 'skipped'),
    spec('not a journey', 'unexpected'),
  );
  eq(
    [...stepStates(r1)],
    [
      ['J-a-01#1', 'passed'],
      ['J-a-01#2', 'failed'],
      ['J-b-02#1', 'skipped'],
    ],
    'step states, nested suites',
  );
  eq(
    [...stepStates(report(spec('J-a-01 #1 x', 'expected'), spec('J-a-01 #1 dup', 'unexpected')))],
    [['J-a-01#1', 'failed']],
    'a failing duplicate title wins',
  );
  eq([...stepStates(report(spec('J-a-01 #1 x', 'flaky')))], [['J-a-01#1', 'failed']], 'a pass only on the retry is not a pass');
  eq(
    [...stepStates(report(spec('J-a-01 #1 x', 'expected'), spec('J-a-01 #1 y', 'flaky')))],
    [['J-a-01#1', 'failed']],
    'one test passing only on its retry fails the step',
  );
  const m = (o) => new Map(Object.entries(o));
  eq(
    stepChanges(
      m({ 'J-a-01#1': 'failed', 'J-a-01#2': 'passed', 'J-a-01#3': 'passed', 'J-a-01#10': 'passed' }),
      m({ 'J-a-01#1': 'passed', 'J-a-01#2': 'failed', 'J-a-01#3': 'skipped', 'J-a-01#10': 'failed', 'J-c-01#1': 'failed' }),
    ),
    { newlyPassing: ['J-a-01#1'], newlyFailing: ['J-a-01#2', 'J-a-01#10'] },
    'newly passing and failing; skipped and new steps are neither; numeric order',
  );
  {
    const t = (title, status) => ({ title, file: 'J-a-01.pw.mjs', tests: [{ status }] });
    const r = (...specs) => ({ suites: [{ file: 'J-a-01.pw.mjs', specs }] });
    const before = r(t('J-a-01, part of #1: ledger', 'expected'), t('J-a-01 starts: unbuilt', 'unexpected'), t('J-a-01 #2 y', 'expected'));
    const now = r(t('J-a-01, part of #1: ledger', 'unexpected'), t('J-a-01 starts: unbuilt', 'unexpected'), t('J-a-01 #2 y', 'unexpected'));
    eq(
      newlyBrokenTests(before, now),
      ['J-a-01#test J-a-01.pw.mjs › J-a-01, part of #1: ledger'],
      'a test with no step title that passed and now fails is named; one never passing and a step are not',
    );
    eq(newlyBrokenTests(before, before), [], 'known-good: nothing newly broken');
  }
});

test('decideCheck: re-run, break, still red, green or ignore', () => {
  eq(decideCheck({ conclusion: 'failure', attempt: 1, previous: 'success' }), 'rerun', 'first red after green re-runs');
  eq(decideCheck({ conclusion: 'failure', attempt: 2, previous: 'success' }), 'broken', 'red after re-run is a break');
  eq(decideCheck({ conclusion: 'timed_out', attempt: 2, previous: 'success' }), 'broken', 'a timeout counts as red');
  eq(decideCheck({ conclusion: 'failure', attempt: 1, previous: 'failure' }), 'still-red', 'red after red opens nothing new');
  eq(decideCheck({ conclusion: 'failure', attempt: 1, previous: undefined }), 'still-red', 'no earlier run: nothing to blame');
  eq(decideCheck({ conclusion: 'success', attempt: 1, previous: 'failure' }), 'green', 'green');
  eq(decideCheck({ conclusion: 'cancelled', attempt: 1, previous: 'success' }), 'ignore', 'cancelled ignored');
});

test('break issue texts: an untracked red, red shas and issue steps', () => {
  const run = (id, sha) => ({ id, head_sha: sha, html_url: `https://x/runs/${id}` });
  const untracked = untrackedRedBody({
    name: 'Order-path CX-8',
    sha: 'c'.repeat(40),
    runId: 3,
    runUrl: 'https://x/runs/3',
    prev: run(2, 'b'.repeat(40)),
    lastGreen: run(1, 'a'.repeat(40)),
    range: { commits: [{ sha: 'b'.repeat(40), commit: { message: 'feat: x (#9)' }, author: null }], url: 'https://x/compare' },
  });
  eq(checkRedShas([untracked]), ['cccccccccc'], 'an untracked red names its sha, so a later green closes it');
  eq(untracked.includes('`bbbbbbbbbb` feat: x (#9)'), true, 'an untracked red lists the commits since the last green');
  eq(untracked.includes('new advisory'), false, 'a code check carries no outside-cause line');
  eq(
    untrackedRedBody({
      name: 'PR checks',
      sha: 'c'.repeat(40),
      runId: 3,
      runUrl: 'u',
      prev: run(2, 'b'.repeat(40)),
      lastGreen: null,
    }).includes('not a revert'),
    true,
    'a Dependency audit red says the cause can be outside the commits',
  );
  eq(
    untrackedRedBody({ name: 'x', sha: 'c'.repeat(40), runId: 3, runUrl: 'u', prev: run(2, 'b'.repeat(40)), lastGreen: null }).includes(
      'No green run',
    ),
    true,
    'no green in reach: says so',
  );
  eq(
    checkRedShas([
      '`Order-path CX-8` failed twice on `46b3f74801` (x)',
      null,
      'failed twice on `46b3f74801`, failed twice on `abcdef1234`',
    ]),
    ['46b3f74801', 'abcdef1234'],
    'red shas, deduped',
  );
  eq(
    issueSteps(['x <!-- steps: J-a-01#2, J-a-01#1 -->', 'y <!-- steps: J-a-01#1 -->', null]),
    ['J-a-01#1', 'J-a-01#2'],
    'issue steps, merged',
  );
});

test('time limits: a time-limit cancel counts as timed out', () => {
  const limitJobs = [
    { name: 'Journeys (shard 3 of 8)', annotations: [{ message: 'The job has exceeded the maximum execution time of 1h0m0s' }] },
    { name: 'Journeys (shard 4 of 8)', annotations: [{ message: 'The operation was canceled.' }] },
    { name: 'Real-app journeys', annotations: [] },
  ];
  eq(timedOutJobNames(limitJobs), ['Journeys (shard 3 of 8)'], 'a time-limit annotation marks the job');
  eq(
    timedOutJobNames([
      {
        name: 'Journeys (shard 9 of 12)',
        annotations: [
          { message: "this shard's journeys reached their time limit (60 minutes); the journeys it did not reach count as not run" },
        ],
      },
    ]),
    ['Journeys (shard 9 of 12)'],
    "a shard's own journey limit marks the job",
  );
  eq(runConclusion('cancelled', timedOutJobNames(limitJobs)), 'timed_out', 'a time-limit cancel is a timeout');
  eq(runConclusion('cancelled', []), 'cancelled', 'a replaced run stays cancelled');
  eq(runConclusion('failure', ['x']), 'failure', 'a red run with a timed-out job stays red');
  eq(
    decideCheck({ conclusion: runConclusion('cancelled', ['x']), attempt: 2, previous: 'success' }),
    'broken',
    'a time-limit cancel after a green re-run is a break',
  );
});

test('commit lines and the breaking commit', () => {
  const c = (sha, message, login) => ({ sha, commit: { message }, author: login ? { login } : null });
  eq(
    commitLines([c('a'.repeat(40), 'feat: one (#1)\n\nbody', 'alice'), c('b'.repeat(40), 'fix: two (#2)')]),
    ['- `aaaaaaaaaa` feat: one (#1) by alice', '- `bbbbbbbbbb` fix: two (#2)'],
    'commit lines',
  );
  eq(
    commitLines([c('a'.repeat(40), 'x'), c('b'.repeat(40), 'y'), c('c'.repeat(40), 'z')], 2)[0],
    '- … 1 older commits (see the compare link)',
    'long ranges are cut',
  );
  eq(breakingCommitLines([], 'u')[0].startsWith('No commit changed between these runs'), true, 'same commit: no breaking commit named');
  eq(breakingCommitLines([c('a'.repeat(40), 'x')], 'u'), ['The breaking commit:', '- `aaaaaaaaaa` x'], 'one breaking commit');
});

test('set-aside and flaky step issues', () => {
  const row = {
    step: 'J-a-01#3',
    until: '2026-11-14T06:00:00.000Z',
    since: 1700,
    active: true,
    owner: 'the alpha area',
    file: 'J-a-01.pw.mjs',
  };
  eq(setAsideIssueTitle(row), 'Set aside on main until 2026-11-14: J-a-01 #3', 'set-aside issue title');
  const mf = { step: 'J-a-05#1', file: 'J-a-05.pw.mjs', owner: 'the alpha area' };
  eq(flakyIssueTitle(mf), 'Flaky step on main: J-a-05 #1', 'flaky issue title');
  eq(
    flakyIssueActions(
      [mf, mf, { ...mf, step: 'J-a-05#2' }, { ...mf, step: 'J-a-05#3' }, { ...mf, step: 'J-a-05#4' }, { file: 'x' }],
      [
        { title: flakyIssueTitle({ step: 'J-a-05#2' }), state: 'open' },
        { title: flakyIssueTitle({ step: 'J-a-05#3' }), state: 'closed' },
        { title: 'Flaky money step on main: J-a-05 #4', state: 'open' },
      ],
    ).open?.map((r) => r.step),
    ['J-a-05#1', 'J-a-05#3'],
    'a flaky step gets one issue while none is open (an older money-flaky title counts): once per step, again after its last one closed',
  );
  if (!/never counts as proven/.test(flakyIssueBody(mf, 'u'))) throw new Error('the flaky issue says it is never proven');
  // A money step's issue carries a mark so its fix can be ranked first.
  eq(flakyIssueBody({ ...mf, money: true }, 'u').includes('<!-- money-flaky: J-a-05#1 -->'), true, 'a money step is marked money-flaky');
  eq(flakyIssueBody({ ...mf, money: false }, 'u').includes('money-flaky'), false, 'a non-money step is not');
  eq(flakyIssueBody(mf, 'u').includes('<!-- money-flaky: J-a-05#1 -->'), true, 'a row with no money field counts as money');
  const ended = { ...row, step: 'J-a-01#4', active: false };
  const acts = setAsideIssueActions(
    [row, ended, { ...row, step: 'J-a-01#5' }, { ...row, step: 'J-a-01#6' }],
    [
      { title: setAsideIssueTitle(ended), state: 'open', number: 4 },
      { title: setAsideIssueTitle({ ...row, step: 'J-a-01#5' }), state: 'open', number: 5 },
      { title: setAsideIssueTitle({ ...row, step: 'J-a-01#6' }), state: 'closed', number: 6 },
    ],
  );
  eq(
    acts.open.map((r) => r.step),
    ['J-a-01#3'],
    'an issue opens once per active set-aside, never again once closed',
  );
  eq(
    acts.close.map((c) => c.issue.number),
    [4],
    'an ended set-aside closes its open issue',
  );
  const body = setAsideIssueBody(row, 'https://x/runs/9');
  eq(
    ['Owner: the alpha area', '2026-11-14 06:00 UTC', 'J-a-01.pw.mjs', 'does not count as proven'].every((t) => body.includes(t)),
    true,
    'set-aside issue names owner, end date and file',
  );
});

test('#8838: a step that passes only on its retry again comments once per run on its open flaky issue', () => {
  const row = { step: 'J-merchant-01#4', file: 'J-merchant-01.pw.mjs', owner: 'the merchant area' };
  const other = { ...row, step: 'J-merchant-01#5' };
  const fresh = { ...row, step: 'J-merchant-01#6' };
  const acts = flakyIssueActions(
    [row, other, fresh, row],
    [
      { number: 7962, title: flakyIssueTitle(row), state: 'open' },
      { number: 7000, title: 'Flaky money step on main: J-merchant-01 #5', state: 'open' },
    ],
  );
  eq(
    acts.comment?.map((c) => [c.row.step, c.issue.number]),
    [
      ['J-merchant-01#4', 7962],
      ['J-merchant-01#5', 7000],
    ],
    'an open issue under either title gets one comment action, once per step',
  );
  eq(
    acts.open.map((r) => r.step),
    ['J-merchant-01#6'],
    'only the step with no open issue opens one, as today',
  );
  eq(typeof trust.flakyAgainBody, 'function', 'a comment body is written for a recurrence');
  eq(typeof trust.flakyAgainPosted, 'function', 'a recurrence already written is found');
  const body = trust.flakyAgainBody({ row, runId: 6894, runUrl: 'https://github.com/o/r/actions/runs/6894', attempt: 2 });
  eq(
    body.split('\n')[0],
    '`J-merchant-01 #4` failed, then passed on its retry, on main in [run 6894](https://github.com/o/r/actions/runs/6894), attempt 2.',
    'the comment names the step, the run and its attempt',
  );
  eq(trust.flakyAgainPosted([], row, 6894), false, 'not yet commented: comment');
  eq(trust.flakyAgainPosted([{ body }], row, 6894), true, 'the same run read twice comments once');
  eq(trust.flakyAgainPosted([{ body }], row, 6895), false, 'a later run comments again');
  eq(trust.flakyAgainPosted([{ body }], other, 6894), false, 'another step of the same run is its own comment');
});

test('lost shard reports: the issue, and the one re-run of a shard that sent no report', () => {
  const lost = lostShardBody({ missing: ['shard 2 of 4'], sha: 'a'.repeat(40), runId: 9, runUrl: 'u', attempt: 2, why: null });
  if (!/`shard 2 of 4` sent no report on `aaaaaaaaaa` \(\[run 9\]\(u\), attempt 2, after its one re-run\)/.test(lost))
    throw new Error('the lost-shard issue names the shard, the commit, the run and its attempt');
  eq(LOST_SHARD_TITLE, 'Broken on main: Real-app journeys (shard lost)', 'one lost-shard issue title');
  eq(newIssuePayload(LOST_SHARD_TITLE, lost, ISSUE_LABELS.break).labels, ['regression'], 'the lost-shard issue opens labelled');
  const shardJobs = [1, 2, 3, 4].map((n) => ({ name: `Journeys (shard ${n} of 4)` })).concat([{ name: 'Real-app journeys' }]);
  eq(
    shardsWithoutReport(shardJobs, ['real-app-journeys-shard-1', 'real-app-journeys-shard-3', 'real-app-journeys', 'x-shard-2']),
    ['shard 2 of 4', 'shard 4 of 4'],
    'the shards that sent no report, by their own artifact only',
  );
  eq(
    shardsWithoutReport(shardJobs.slice(0, 2), ['real-app-journeys-shard-1', 'real-app-journeys-shard-2']),
    ['shard 3 of 4', 'shard 4 of 4'],
    'a shard with no job at all (abandoned) still counts as sending no report',
  );
  eq(shardsWithoutReport([{ name: 'Real-app journeys' }], []), [], 'no shard job: nothing ran to count');
  eq(
    shardsWithoutReport(
      shardJobs,
      [1, 2, 3, 4].map((n) => `real-app-journeys-shard-${n}`),
    ),
    [],
    'every shard reported',
  );
  const jobsOf = (states) => Object.entries(states).map(([n, c]) => ({ name: `Journeys (shard ${n} of 4)`, conclusion: c }));
  const shardsOk = jobsOf({ 1: 'success', 2: 'failure', 3: 'success', 4: 'success' });
  eq(rerunTaken({ status: 201, json: null }), true, 'a 201 re-run is taken');
  eq(rerunTaken({ status: 403, json: null, alreadyRunning: true }), true, 'already running is taken');
  for (const status of [404, 422, 500, 0]) eq(rerunTaken({ status, json: null }), false, `a ${status} re-run is not taken`);
  const go = (o) => shardRerun({ attempt: 1, conclusion: 'failure', jobs: shardsOk, missing: ['shard 2 of 4'], ...o }).rerun;
  eq(go({}), true, 'a red first attempt whose only failed shard sent no report re-runs its failed jobs');
  eq(go({ attempt: 2 }), false, 'once only: the re-run is judged as it is');
  eq(go({ missing: [] }), false, 'every shard reported: no re-run');
  eq(go({ conclusion: 'success' }), false, 'a green run is not re-run');
  eq(
    go({ jobs: jobsOf({ 1: 'failure', 2: 'failure', 3: 'success', 4: 'success' }) }),
    false,
    'a failed shard that sent its report is never re-run: its reds stand',
  );
  eq(go({ jobs: jobsOf({ 1: 'success', 3: 'success', 4: 'success' }) }), false, 'a missing shard with no job: no re-run of the whole run');
});

test('issue labels: every issue for a red main opens labelled', () => {
  // The break issue is labelled regression and the set-aside issue flaky, so a builder's pick finds them.
  eq(
    newIssuePayload('Journey broken on main: J-a-01', 'b', ISSUE_LABELS.break),
    { title: 'Journey broken on main: J-a-01', body: 'b', labels: ['regression'] },
    'a break issue opens labelled regression',
  );
  eq(
    newIssuePayload('Set aside on main until x: J-a-01 #1', 'b', ISSUE_LABELS.setAside).labels,
    ['flaky'],
    'a set-aside issue opens labelled flaky',
  );
  eq(newIssuePayload('Broken on main: CI', 'b'), { title: 'Broken on main: CI', body: 'b' }, 'no labels asked, none sent');
  // Every path that opens an issue for a red main passes its labels: no path opens one bare. Each is run here: a check
  // failed twice, a check still red that no issue tracks, a journeys run cut by its time limit with a shard that sent no
  // report, and an issue already open (it gets the labels with its comment).
  const broken = mainTrust(
    { WORKFLOW_NAME: 'PR checks', CONCLUSION: 'failure', RUN_ATTEMPT: '2' },
    trustRoutes({ previous: trustRun(8, 'success', '2026-11-19T00:00:00Z') }),
  );
  eq(opened(broken), [['Broken on main: PR checks', ['regression']]], `a check failed twice: ${broken.stdout}${broken.stderr}`);
  const stillRed = mainTrust(
    { WORKFLOW_NAME: 'PR checks', CONCLUSION: 'failure', RUN_ATTEMPT: '1' },
    trustRoutes({ previous: trustRun(8, 'failure', '2026-11-19T00:00:00Z') }),
  );
  eq(
    opened(stillRed),
    [['Broken on main: PR checks', ['regression']]],
    `a check still red, untracked: ${stillRed.stdout}${stillRed.stderr}`,
  );
  const cut = mainTrust(
    { WORKFLOW_NAME: 'Real-app journeys', CONCLUSION: 'cancelled', RUN_ATTEMPT: '1' },
    trustRoutes({
      previous: trustRun(8, 'success', '2026-11-19T00:00:00Z'),
      jobs: [{ id: 5, name: 'Journeys (shard 1 of 1)', conclusion: 'cancelled' }],
      annotations: [{ message: 'The job has exceeded the maximum execution time of 30m0s' }],
    }),
  );
  eq(
    opened(cut),
    [
      ['Broken on main: Real-app journeys (time limit)', ['regression']],
      [LOST_SHARD_TITLE, ['regression']],
    ],
    `a time limit and a lost shard: ${cut.stdout}${cut.stderr}`,
  );
  const tracked = mainTrust(
    { WORKFLOW_NAME: 'PR checks', CONCLUSION: 'failure', RUN_ATTEMPT: '2' },
    trustRoutes({ previous: trustRun(8, 'success', '2026-11-19T00:00:00Z'), found: [{ number: 41, title: 'Broken on main: PR checks' }] }),
  );
  eq(opened(tracked), [], 'an open issue is commented on, not opened again');
  eq(
    tracked.writes.filter((w) => w.path === '/repos/o/r/issues/41/labels').map((w) => w.body),
    [{ labels: ['regression'] }],
    'an issue opened before the labels existed gets them on its next comment',
  );
});

// #11160: 27 Nov 2026. #11149 filed J-wallet-01 #5 flaky (it passed run alone on 62be92b, settle run 46009828564),
// then it failed outright in every full main run after. The runs, their commits (in main's order) and the step's state
// are read from each run's real-app-journeys report (every one "unexpected: failed/failed"). Main trust runs as each run
// finishes, against the newest run created before it that had finished by then (earlierRuns).
const MAIN_ORDER = [
  '9a143510875a4560f07f37d4d6b1e55161458630',
  '62be92b2a5dd1d06fec1778a1231efdd677b6514',
  '30d1f5d523e65da97d032c99908f725a1af7ceee',
  '2738089d4822ca8b15ce025c32c8fd14aa601d83',
  '71dbbf2172f522c2487ce1940eafc5679304f7c5',
  'f121d622538f79fa914e92b0f7f24319df9e6537',
];
const NOV27_RUNS = [
  { id: 46004958494, head_sha: MAIN_ORDER[0], created_at: '2026-11-27T13:11:25Z', updated_at: '2026-11-27T13:47:05Z' },
  { id: 46006145880, head_sha: MAIN_ORDER[1], created_at: '2026-11-27T13:19:41Z', updated_at: '2026-11-27T15:03:54Z' },
  { id: 46010928139, head_sha: MAIN_ORDER[2], created_at: '2026-11-27T13:52:54Z', updated_at: '2026-11-27T14:46:17Z' },
  { id: 46021278410, head_sha: MAIN_ORDER[3], created_at: '2026-11-27T15:02:21Z', updated_at: '2026-11-27T15:34:16Z' },
  { id: 46025439088, head_sha: MAIN_ORDER[4], created_at: '2026-11-27T15:30:01Z', updated_at: '2026-11-27T16:03:56Z' },
  { id: 46029980405, head_sha: MAIN_ORDER[5], created_at: '2026-11-27T16:01:15Z', updated_at: '2026-11-27T16:34:49Z' },
].map((r) => ({ ...r, html_url: `https://github.com/INTAFACED/intafaced/actions/runs/${r.id}` }));
const ISSUE_11149 = {
  number: 11149,
  state: 'open',
  created_at: '2026-11-27T14:00:30Z',
  title: 'Flaky step on main: J-wallet-01 #5',
  labels: [{ name: 'flaky' }, { name: 'beta' }],
  body: '`J-wallet-01 #5` failed on main ([red run](https://github.com/INTAFACED/intafaced/actions/runs/46004958494)), traced to no single merge, and passed run alone on main\'s head `62be92b2a5` ([settle run](https://github.com/INTAFACED/intafaced/actions/runs/46009828564)).\n\n<!-- flaky: J-wallet-01#5 -->\n<!-- money-flaky: J-wallet-01#5 -->\n<!-- journeys-settle v1 {"v":1,"steps":["J-wallet-01#5"],"red_run":46004958494,"sha":"62be92b2a5dd1d06fec1778a1231efdd677b6514","run":"https://github.com/INTAFACED/intafaced/actions/runs/46009828564","result":"pass","at":"2026-11-27T14:00:30.173Z"} -->',
};
// GitHub's compare base...head: ahead when the head is a later commit on main.
const newerOnMain = async (base, run) =>
  base.sha ? MAIN_ORDER.indexOf(run.head_sha) > MAIN_ORDER.indexOf(base.sha) : run.created_at > base.at;

/** Replays the runs in the order they finished; `state(run)` is the step's state in each. Returns the run that promoted, or null. */
async function replay(state) {
  const issue = structuredClone(ISSUE_11149);
  const done = [];
  for (const nowRun of [...NOV27_RUNS].sort((a, b) => (a.updated_at < b.updated_at ? -1 : 1))) {
    const prevRun = done.filter((r) => r.created_at < nowRun.created_at).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
    done.push(nowRun);
    // The red run itself is before the issue existed: Main trust saw no flaky issue then.
    if (nowRun.updated_at < issue.created_at) continue;
    const got = await flakyPromotions({
      issues: [issue],
      now: { 'J-wallet-01#5': state(nowRun) },
      prev: { 'J-wallet-01#5': prevRun ? state(prevRun) : undefined },
      nowRun,
      prevRun,
      newer: newerOnMain,
    });
    if (got.length) {
      assert.deepEqual(
        got.map((g) => [g.issue.number, g.step]),
        [[11149, 'J-wallet-01#5']],
      );
      return { nowRun, prevRun };
    }
  }
  return null;
}

test('#14166: a red run file with no journey steps opens one regression issue, and closes it once the file is green', () => {
  // The shape of main's report on run 47642659556 (817c650f6), which read green with 11 of registry-blockers' tests red.
  const fail = (title, message) => ({
    title,
    file: 'registry-blockers.pw.mjs',
    tests: [{ status: 'unexpected', results: [1, 2].map(() => ({ status: 'failed', error: { message } })) }],
  });
  const pass = (title, file) => ({ title, file, tests: [{ status: 'expected', results: [{ status: 'passed' }] }] });
  const report = {
    suites: [
      {
        file: 'registry-blockers.pw.mjs',
        specs: [
          fail('registry blocker: repeat-buy', 'Error: repeat-buy: its room names no blocker where the person sees it'),
          fail('registry blocker: bank-salary', 'Error: bank-salary: its room names no blocker'),
          pass('registry blocker: card-pin', 'registry-blockers.pw.mjs'),
        ],
      },
      { file: 'rooms-fit.pw.mjs', specs: [pass('every room fits', 'rooms-fit.pw.mjs')] },
      { file: 'J-a-01.pw.mjs', specs: [pass('J-a-01 #1 x', 'J-a-01.pw.mjs')] },
    ],
  };
  for (const fn of ['runFileStates', 'runFileIssueActions', 'runFileIssueTitle', 'runFileIssueBody'])
    assert.equal(typeof trust[fn], 'function', `Main trust reads run files with no journey steps (${fn})`);
  const states = trust.runFileStates(report);
  eq(states.green, ['rooms-fit.pw.mjs'], 'a file whose every test passed is green; a journey file is no run file');
  eq(
    states.red.map((r) => [r.file, r.failing.map((f) => f.title)]),
    [['registry-blockers.pw.mjs', ['registry blocker: bank-salary', 'registry blocker: repeat-buy']]],
    'the red file names its failing tests only',
  );

  const none = trust.runFileIssueActions(states, []);
  eq(
    none.open.map((r) => r.file),
    ['registry-blockers.pw.mjs'],
    'no open issue: one opens',
  );
  eq(none.close, [], 'nothing to close');
  const title = trust.runFileIssueTitle('registry-blockers.pw.mjs');
  assert.equal(title, 'Run file red on main: registry-blockers.pw.mjs');
  eq(trust.runFileIssueActions(states, [{ number: 5, title }]).open, [], 'its issue open: no second one');

  const body = trust.runFileIssueBody(states.red[0], { sha: 'a'.repeat(40), runId: 47642659556, runUrl: 'u/1' });
  assert.match(body, /`registry-blockers\.pw\.mjs` has 2 failing tests on `aaaaaaaaaa` \(\[run 47642659556\]\(u\/1\)\)/);
  assert.match(body, /- `registry blocker: repeat-buy` \(unexpected\): Error: repeat-buy: its room names no blocker/);
  assert.match(body, /closes itself/);
  eq(trust.ISSUE_LABELS.break, ['regression'], 'opened as a pick 1 label');

  const green = trust.runFileStates({
    suites: [{ file: 'registry-blockers.pw.mjs', specs: [pass('registry blocker: repeat-buy', 'registry-blockers.pw.mjs')] }],
  });
  const shut = trust.runFileIssueActions(green, [
    { number: 5, title },
    { number: 6, title: trust.runFileIssueTitle('rooms-fit.pw.mjs') },
  ]);
  eq(
    shut.close.map((c) => [c.file, c.issue.number]),
    [['registry-blockers.pw.mjs', 5]],
    'green again: its issue closes',
  );
  eq(
    trust.runFileIssueActions({ red: [], green: [] }, [{ number: 6, title: trust.runFileIssueTitle('rooms-fit.pw.mjs') }]).close,
    [],
    'a file the run did not hold leaves its issue open',
  );
});

test("#14211: a journey file's blocked or never-passed test opens no run-file issue, and one filed in error closes", () => {
  // The shape of main's report on run 47651024274 (85651657bf): J-pay-03's `part of #1 … (blocked: …)` test is red by
  // name on every stack, and Main trust filed it as a red run file with "no journey steps".
  const spec = (title, file, ok) => ({
    title,
    file,
    tests: [
      ok
        ? { status: 'expected', results: [{ status: 'passed' }] }
        : {
            status: 'unexpected',
            results: [{ status: 'failed', error: { message: 'Error: blocked: handles are live, so Receive shows the handle' } }],
          },
    ],
  });
  const states = trust.runFileStates({
    suites: [
      {
        file: 'J-pay-03.pw.mjs',
        specs: [
          spec('J-pay-03 #1 picks a handle', 'J-pay-03.pw.mjs', true),
          spec(
            'J-pay-03 part of #1 with no handles live, the Account ID in mono (blocked: handles are live on every stack; identity always serves me)',
            'J-pay-03.pw.mjs',
            false,
          ),
        ],
      },
      { file: 'registry-blockers.pw.mjs', specs: [spec('registry blocker: card-pin', 'registry-blockers.pw.mjs', true)] },
    ],
  });
  eq(states.red, [], "a journey file's red test with no step title is the verdict's, not a run file's");
  eq(states.green, ['registry-blockers.pw.mjs'], 'a journey file is neither red nor green here');

  const misfiled = { number: 14211, title: trust.runFileIssueTitle('J-pay-03.pw.mjs') };
  const kept = { number: 14196, title: trust.runFileIssueTitle('registry-blockers.pw.mjs') };
  const acts = trust.runFileIssueActions({ red: [], green: [] }, [misfiled, kept]);
  eq(
    acts.close.map((c) => [c.file, c.issue.number, c.journey]),
    [['J-pay-03.pw.mjs', 14211, true]],
    'the issue filed on a journey file closes; a run file the run did not hold keeps its issue',
  );
});

test('#11160: 27 Nov replayed, #11149 becomes a regression after the second full red since it was filed', async () => {
  const hit = await replay(() => 'failed');
  // The first full red on a newer commit than the settle's is 46010928139 (30d1f5d); the second is 46021278410 (2738089).
  assert.equal(hit?.nowRun.id, 46021278410);
  assert.equal(hit.prevRun.id, 46010928139);
  const body = flakyPromotionBody({ step: 'J-wallet-01#5', ...hit });
  assert.match(body, /J-wallet-01 #5` failed outright, on every try, in two full runs on main in a row/);
  assert.match(body, /runs\/46010928139\) on `30d1f5d523`/);
  assert.match(body, /runs\/46021278410\) on `2738089d48`/);
});

test('#11160: a pass, or a pass only on its retry, between the full reds leaves the step flaky', async () => {
  for (const between of ['passed', 'flaky']) {
    // 46021278410 is the one in between; 46025439088 then fails with a pass before it: still flaky.
    const hit = await replay((r) => (r.id === 46021278410 ? between : r.id === 46029980405 ? 'passed' : 'failed'));
    assert.equal(hit, null, `with ${between} between`);
  }
});

test('#11160: already a regression, closed, or on the settle commit itself, nothing changes', async () => {
  const [, onSettle, first, second] = NOV27_RUNS;
  const args = { now: { 'J-wallet-01#5': 'failed' }, prev: { 'J-wallet-01#5': 'failed' }, newer: newerOnMain };
  assert.deepEqual(
    await flakyPromotions({
      ...args,
      issues: [{ ...ISSUE_11149, labels: [{ name: 'flaky' }, { name: 'regression' }] }],
      nowRun: second,
      prevRun: first,
    }),
    [],
  );
  assert.deepEqual(await flakyPromotions({ ...args, issues: [{ ...ISSUE_11149, state: 'closed' }], nowRun: second, prevRun: first }), []);
  assert.deepEqual(await flakyPromotions({ ...args, issues: [ISSUE_11149], nowRun: first, prevRun: onSettle }), []);
  assert.equal((await flakyPromotions({ ...args, issues: [ISSUE_11149], nowRun: second, prevRun: first })).length, 1);
});

test('#11160: a flaky issue names its steps and where it was filed', () => {
  assert.deepEqual(flakyIssueSteps(ISSUE_11149), ['J-wallet-01#5']);
  assert.deepEqual(flakyIssueSteps({ title: 'Flaky step on main: J-p2p-21 #1 #3', body: '' }), ['J-p2p-21#1', 'J-p2p-21#3']);
  assert.deepEqual(flakyIssueBase(ISSUE_11149), { sha: '62be92b2a5dd1d06fec1778a1231efdd677b6514' });
  const mine = flakyIssueBody({ step: 'J-x-01#2', money: false }, 'u', 'abcdef1234567');
  assert.deepEqual(flakyIssueSteps({ body: mine }), ['J-x-01#2']);
  assert.deepEqual(flakyIssueBase({ body: mine }), { sha: 'abcdef1234567' });
  assert.deepEqual(flakyIssueBase({ body: 'no mark', created_at: '2026-11-27T14:00:30Z' }), { at: '2026-11-27T14:00:30Z' });
});

test('#12784: a red or lost-shard run superseded by a newer finished green main run opens no break issue and asks no re-run', () => {
  // 3 Dec 2026: run 47120319720 on e8148738ab (created 13:52:26Z) finished attempt 3 at 15:43:02Z with 90 lost shards,
  // after newer main runs 47127349099 (14:29:59Z) and 47132233214 (14:54:58Z) had already finished green.
  const newerGreen = trustRun(10, 'success', '2026-11-20T01:00:00Z');
  const olderGreen = trustRun(8, 'success', '2026-11-19T00:00:00Z');
  const newerPrGreen = { ...newerGreen, id: 11, event: 'pull_request' };
  const newerRed = trustRun(12, 'failure', '2026-11-20T02:00:00Z');
  const newerRunning = { ...newerGreen, id: 13, status: 'in_progress', conclusion: null };
  eq(typeof trust.newerGreenRun, 'function', 'newerGreenRun is exported');
  eq(
    trust.newerGreenRun([olderGreen, newerPrGreen, newerRed, newerRunning], 9, '2026-11-20T00:00:00Z'),
    null,
    'no newer completed main green',
  );
  eq(trust.newerGreenRun([olderGreen, newerGreen, newerRed], 9, '2026-11-20T00:00:00Z')?.id, 10, 'finds newer completed main green');

  const withWorkflowRuns = (runs, extra = {}) =>
    trustRoutes({ previous: olderGreen, ...extra }).map((r) =>
      r.path === '^/repos/o/r/actions/workflows/1/runs' ? { ...r, json: { workflow_runs: runs } } : r,
    );

  // Superseded lost-shard run (attempt 3, and attempt 1): no re-run, no lost-shard or time-limit issue.
  for (const attempt of ['1', '3']) {
    const res = mainTrust(
      { WORKFLOW_NAME: 'Real-app journeys', CONCLUSION: 'failure', RUN_ATTEMPT: attempt },
      withWorkflowRuns([newerGreen, olderGreen], {
        jobs: [{ id: 5, name: 'Journeys (shard 1 of 1)', conclusion: 'failure' }],
        annotations: [{ message: 'The job has exceeded the maximum execution time of 30m0s' }],
      }),
    );
    eq(res.status, 0, `superseded journeys attempt ${attempt} exits clean: ${res.stderr}`);
    eq(res.writes, [], `superseded journeys attempt ${attempt} writes nothing (no re-run, no issue): ${res.stdout}`);
    assert.match(res.stdout, /Superseded by newer green \[run 10\]/);
  }

  // Superseded whole-run check (attempt 1 and 2): no re-run, no break issue.
  for (const attempt of ['1', '2']) {
    const res = mainTrust(
      { WORKFLOW_NAME: 'PR checks', CONCLUSION: 'failure', RUN_ATTEMPT: attempt },
      withWorkflowRuns([newerGreen, olderGreen]),
    );
    eq(res.status, 0, `superseded whole-run attempt ${attempt} exits clean: ${res.stderr}`);
    eq(res.writes, [], `superseded whole-run attempt ${attempt} writes nothing: ${res.stdout}`);
  }

  // Planted fault: with only a newer red run or newer PR green run (no newer main green), the lost-shard issue STILL opens.
  const unsuperseded = mainTrust(
    { WORKFLOW_NAME: 'Real-app journeys', CONCLUSION: 'failure', RUN_ATTEMPT: '2' },
    withWorkflowRuns([newerPrGreen, newerRed, olderGreen], {
      jobs: [{ id: 5, name: 'Journeys (shard 1 of 1)', conclusion: 'failure' }],
    }),
  );
  eq(
    opened(unsuperseded),
    [[LOST_SHARD_TITLE, ['regression']]],
    `without a newer main green, lost-shard issue still opens: ${unsuperseded.stdout}`,
  );
});

test("a money check break is bisected on its failed steps' configs, read from the workflow itself (intafaced#13596)", () => {
  const steps = browserCheckSteps(readFileSync(MONEY_WORKFLOW_FILE, 'utf8'));
  assert.ok(steps.size >= 6, `every harness step of the money check is found (${steps.size})`);
  for (const [name, cfg] of steps) assert.ok(existsSync(cfg), `${name}: ${cfg} exists`);
  const coin = steps.get('Coin room in the harness');
  assert.equal(coin, 'apps/customer/src/features/coin/screen/coin.playwright.config.mjs');
  const job = (...failed) => [
    {
      name: 'Money browser checks',
      steps: [...steps.keys(), 'Install', 'Build the packages the customer app imports'].map((name) => ({
        name,
        conclusion: failed.includes(name) ? 'failure' : 'success',
      })),
    },
  ];
  assert.deepEqual(failingBrowserChecks(job('Coin room in the harness'), steps), [coin], 'only the failed step is probed');
  assert.deepEqual(
    failingBrowserChecks(job('Build the packages the customer app imports'), steps),
    [...new Set(steps.values())],
    'a build red probes every config (the probe builds first)',
  );
  assert.deepEqual(failingBrowserChecks(job(), steps), [...new Set(steps.values())], 'no step marked failed (a time limit): every config');
  // #14094: the desk runs in its own job; the roll-up job's step, red whenever a part is, names no config of its own.
  const desk = steps.get('Perp desk frame on the demo world');
  assert.equal(desk, 'apps/customer/src/features/trade/screen/perps/perps-fit.playwright.config.mjs');
  assert.ok(readFileSync(MONEY_WORKFLOW_FILE, 'utf8').includes(`- name: ${MONEY_ROLLUP_STEP}\n`), 'the roll-up step is named so');
  const split = [
    { name: 'Perp desk frame (2/2)', steps: [{ name: 'Perp desk frame on the demo world', conclusion: 'failure' }] },
    { name: 'Money browser checks', steps: [{ name: MONEY_ROLLUP_STEP, conclusion: 'failure' }] },
  ];
  assert.deepEqual(failingBrowserChecks(split, steps), [desk], 'a red desk part probes the desk config alone');
  assert.deepEqual(
    moneyBisectDispatch({ good: 'a'.repeat(40), bad: 'b'.repeat(40), configs: [coin], runId: 47 }),
    { ref: 'main', inputs: { good: 'a'.repeat(40), bad: 'b'.repeat(40), tests: coin, red_run: '47' } },
    "main-bisect's own inputs: no new input, the configs ride `tests`",
  );
  const quoted = browserCheckSteps(
    "      - name: 'A step'\n        run: pnpm exec playwright test --config apps/customer/src/a.playwright.config.mjs\n",
  );
  assert.equal(quoted.get('A step'), 'apps/customer/src/a.playwright.config.mjs', 'a quoted step name');
});

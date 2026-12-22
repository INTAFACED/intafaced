import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ISSUE_LABELS,
  LOST_SHARD_TITLE,
  flakyIssueActions,
  flakyPromotionBody,
  flakyPromotions,
  flakyIssueBody,
  flakyIssueTitle,
  lostShardBody,
  newIssuePayload,
  newlyBrokenTests,
  rerunTaken,
  setAsideIssueActions,
  setAsideIssueBody,
  setAsideIssueTitle,
  shardRerun,
  shardsWithoutReport,
  stepChanges,
  stepStates,
} from './post-merge-trust.mjs';
import * as trust from './post-merge-trust.mjs';

const eq = (got, want, m) => assert.equal(JSON.stringify(got), JSON.stringify(want), m);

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
          GH_TOKEN: 't',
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
  const moneyBody = flakyIssueBody({ ...mf, money: true }, 'u');
  const plainBody = flakyIssueBody({ ...mf, money: false }, 'u');
  const defaultBody = flakyIssueBody(mf, 'u');
  eq(moneyBody.includes('<!-- money-flaky: J-a-05#1 -->'), true, 'a money step is marked money-flaky');
  eq(plainBody.includes('money-flaky'), false, 'a non-money step is not');
  eq(defaultBody.includes('<!-- money-flaky: J-a-05#1 -->'), true, 'a row with no money field counts as money');
  const screenshotCheck = /failure screenshot.*write the cause/i;
  eq(screenshotCheck.test(moneyBody), true, 'a money flaky issue tells the builder to read the failure screenshot and write the cause');
  eq(
    screenshotCheck.test(defaultBody),
    true,
    'a row with no money field also requires reading the failure screenshot and writing the cause',
  );
  eq(screenshotCheck.test(plainBody), false, 'a non-money flaky issue does not carry the money screenshot instruction');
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
const newerOnMain = async (base, run) =>
  base.sha ? MAIN_ORDER.indexOf(run.head_sha) > MAIN_ORDER.indexOf(base.sha) : run.created_at > base.at;

async function replay(state) {
  const issue = structuredClone(ISSUE_11149);
  const done = [];
  for (const nowRun of [...NOV27_RUNS].sort((a, b) => (a.updated_at < b.updated_at ? -1 : 1))) {
    const prevRun = done.filter((r) => r.created_at < nowRun.created_at).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
    done.push(nowRun);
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

test('#11160: 27 Nov replayed, #11149 becomes a regression after the second full red since it was filed', async () => {
  const hit = await replay(() => 'failed');
  assert.equal(hit?.nowRun.id, 46021278410);
  assert.equal(hit.prevRun.id, 46010928139);
  const body = flakyPromotionBody({ step: 'J-wallet-01#5', ...hit });
  assert.match(body, /J-wallet-01 #5` failed outright, on every try, in two full runs on main in a row/);
  assert.match(body, /runs\/46010928139\) on `30d1f5d523`/);
  assert.match(body, /runs\/46021278410\) on `2738089d48`/);
});

test('#11160: a pass, or a pass only on its retry, between the full reds leaves the step flaky', async () => {
  for (const between of ['passed', 'flaky']) {
    const hit = await replay((r) => (r.id === 46021278410 ? between : r.id === 46029980405 ? 'passed' : 'failed'));
    assert.equal(hit, null, `with ${between} between`);
  }
});

test('#12784: a red or lost-shard run superseded by a newer finished green main run opens no break issue and asks no re-run', () => {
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

  for (const attempt of ['1', '2']) {
    const res = mainTrust(
      { WORKFLOW_NAME: 'PR checks', CONCLUSION: 'failure', RUN_ATTEMPT: attempt },
      withWorkflowRuns([newerGreen, olderGreen]),
    );
    eq(res.status, 0, `superseded whole-run attempt ${attempt} exits clean: ${res.stderr}`);
    eq(res.writes, [], `superseded whole-run attempt ${attempt} writes nothing: ${res.stdout}`);
  }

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

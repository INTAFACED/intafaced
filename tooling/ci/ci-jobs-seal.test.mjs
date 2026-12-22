import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SHARD_COUNT } from './ci-affected.mjs';
import { GATES } from './gates.mjs';
import {
  CI_WORKFLOW_PATH,
  FRESH_MAIN_STEP,
  MONEY_JOB,
  MONEY_PATHS,
  MONEY_WORKFLOW_PATH,
  MODEL_PATHS,
  MODEL_WORKFLOW_PATH,
  touchesModel,
  RULE_MARGIN_MS,
  RULE_PATHS,
  LINT_PATHS,
  GATE_PATHS,
  ciRunFor,
  jobResults,
  judgedOnFreshMain,
  judgeCiJobs,
  modelVerdict,
  moneyVerdict,
  RERUN_POLLS,
  RERAN,
  GATES_WAIT_POLLS,
  awaitGatesRerun,
  MERGED_JOB,
  MERGED_STEP,
  RECORD_PATH,
  mergedVerdict,
  judgeWaitingOnGates,
  RERUN_ROUNDS,
  reran,
  rerunStaleGates,
  gateScripts,
  mainRuleScripts,
  mainRuleSteps,
  ruleChanges,
  rulesTakenAt,
  watchedRules,
  rulesVerdict,
  staleRulesRerun,
  touchesMoney,
} from './ci-jobs-seal.mjs';
import { pathToFileURL } from 'node:url';

const SHA = 'a'.repeat(40);
const run = (id, over = {}) => ({ id, head_sha: SHA, event: 'pull_request', path: CI_WORKFLOW_PATH, status: 'completed', ...over });
const job = (id, name, conclusion = 'success', status = 'completed') => ({ id, name, status, conclusion });
const green = (tests = ['Tests (changed)']) => [
  job(1, 'Affected tests'),
  job(2, 'Doctrine gates'),
  job(3, 'Rules from main'),
  job(4, 'Typecheck & build'),
  ...tests.map((t, i) => job(10 + i, t)),
];
const product = ['services/svc-pay/src/a.ts'];

test('the newest ci.yml run of the event on the head decides; other workflows, events and heads never do', () => {
  const runs = [
    run(5),
    run(9, { path: '.github/workflows/fake.yml' }),
    run(8, { event: 'pull_request_target' }),
    run(7, { head_sha: 'b'.repeat(40) }),
    run(6),
  ];
  assert.equal(ciRunFor(runs, { sha: SHA, event: 'pull_request' }).id, 6);
  assert.equal(ciRunFor([], { sha: SHA, event: 'pull_request' }), null);
});

test('known good: every job green passes', () => {
  const v = judgeCiJobs({ run: run(1), jobs: green(), files: product });
  assert.equal(v.ok, true, v.lines.join('\n'));
});

test('a run still going waits (red) and says the seal re-runs; none says to merge main or push again', () => {
  for (const [r, said] of [
    [null, /no CI ran .* merge origin\/main if it conflicts/],
    [run(1, { status: 'in_progress' }), /re-runs/],
  ]) {
    const v = judgeCiJobs({ run: r, jobs: [], files: product });
    assert.equal(v.ok, false);
    assert.equal(v.wait, true);
    assert.match(v.lines[0], said);
  }
});

test('planted: a red or missing required job fails', () => {
  assert.equal(
    judgeCiJobs({
      run: run(1),
      jobs: green().map((j) => (j.name === 'Typecheck & build' ? { ...j, conclusion: 'failure' } : j)),
      files: product,
    }).ok,
    false,
  );
  assert.equal(judgeCiJobs({ run: run(1), jobs: green().filter((j) => j.name !== 'Doctrine gates'), files: product }).ok, false);
});

test('project-state#4413: every pull request needs the Rules from main job; missing, skipped or red fails', () => {
  const without = green().filter((j) => j.name !== 'Rules from main');
  const missing = judgeCiJobs({ run: run(1), jobs: without, files: product });
  assert.equal(missing.ok, false);
  assert.match(missing.lines.join('\n'), /rules was missing .*merge origin\/main and push/);
  for (const conclusion of ['skipped', 'failure', 'cancelled']) {
    const v = judgeCiJobs({ run: run(1), jobs: [...without, job(3, 'Rules from main', conclusion)], files: ['docs/a.md'] });
    assert.equal(v.ok, false, conclusion);
    assert.match(v.lines.join('\n'), new RegExp(`rules was ${conclusion}`));
  }
});

test('the Format job is no longer required: a run without it passes, and a red one, like any job that ran red, still fails', () => {
  assert.equal(judgeCiJobs({ run: run(1), jobs: green(), files: product }).ok, true);
  const red = judgeCiJobs({ run: run(1), jobs: [...green(), job(3, 'Format', 'failure')], files: product });
  assert.equal(red.ok, false);
  assert.match(red.lines.join('\n'), /Format was failure/);
});

test('planted: a pull request whose own ci.yml skips the tests its change needs fails (the base classifies)', () => {
  const v = judgeCiJobs({ run: run(1), jobs: green([]), files: product });
  assert.equal(v.ok, false);
  assert.match(v.lines.join('\n'), /tests-full was missing/);
  const skipped = judgeCiJobs({
    run: run(1),
    jobs: green(['Tests (changed)']).map((j) => (j.name.startsWith('Tests') ? { ...j, conclusion: 'skipped' } : j)),
    files: product,
  });
  assert.equal(skipped.ok, false);
});

test('one red shard of many fails; docs only needs no test job', () => {
  const shards = Array.from({ length: 16 }, (_, i) => `Tests (${i + 1}/16)`);
  const jobs = green(shards).map((j) => (j.name === 'Tests (7/16)' ? { ...j, conclusion: 'failure' } : j));
  assert.equal(judgeCiJobs({ run: run(1), jobs, files: ['.github/workflows/x.yml'] }).ok, false);
  assert.equal(judgeCiJobs({ run: run(1), jobs: green([]), files: ['docs/a.md'] }).ok, true);
});

test('files unreadable whole (null) need the full suite', () => {
  assert.equal(judgeCiJobs({ run: run(1), jobs: green([]), files: null }).ok, false);
});

test('jobResults counts a repeated name by its newest job', () => {
  const r = jobResults([job(1, 'Doctrine gates', 'failure'), job(2, 'Doctrine gates', 'success')]);
  assert.equal(r.gates, 'success');
});

test('planted: a full-suite change whose own ci.yml ran one shard fails; the whole matrix passes', () => {
  const full = ['packages/ledger-client/src/a.ts', '.github/workflows/ci.yml'];
  const one = judgeCiJobs({ run: run(1), jobs: green(['Tests (changed)']), files: full });
  assert.equal(one.ok, false);
  assert.match(one.lines.join('\n'), /of its \d+ shards never ran/);
  const all = Array.from({ length: SHARD_COUNT }, (_, i) => `Tests (${i + 1}/${SHARD_COUNT})`);
  assert.equal(judgeCiJobs({ run: run(1), jobs: green([...all, 'Rust']), files: full }).ok, true);
  assert.equal(judgeCiJobs({ run: run(1), jobs: green([...all.slice(1), 'Rust']), files: full }).ok, false, 'one shard short');
  const width = SHARD_COUNT + 4;
  const wider = Array.from({ length: width }, (_, i) => `Tests (${i + 1}/${width})`);
  assert.equal(judgeCiJobs({ run: run(1), jobs: green([...wider, 'Rust']), files: full }).ok, true, 'a whole wider matrix');
  assert.equal(judgeCiJobs({ run: run(1), jobs: green([...wider.slice(1), 'Rust']), files: full }).ok, false, 'a wider matrix one short');
  const narrower = Array.from({ length: 8 }, (_, i) => `Tests (${i + 1}/8)`);
  assert.equal(judgeCiJobs({ run: run(1), jobs: green([...narrower, 'Rust']), files: full }).ok, false, 'never a narrower one');
  const tShards = ['1/4', '2/4', '3/4', '4/4'].map((s) => `Tooling tests (${s})`);
  assert.equal(judgeCiJobs({ run: run(1), jobs: green([...all, ...tShards, 'Rust']), files: full }).ok, true, 'all 4 tooling shards pass');
  assert.equal(
    judgeCiJobs({ run: run(1), jobs: green([...all, ...tShards.slice(1), 'Rust']), files: full }).ok,
    false,
    'missing tooling shard fails',
  );
});

test('planted: a change that reaches Rust fails without a green Rust job; Rust files alone need no test shard', () => {
  const rust = ['crates/svc-tax/src/lib.rs'];
  assert.equal(judgeCiJobs({ run: run(1), jobs: green(['Rust']), files: rust }).ok, true);
  const missing = judgeCiJobs({ run: run(1), jobs: green([]), files: rust });
  assert.equal(missing.ok, false);
  assert.match(missing.lines.join('\n'), /rust was missing/);
  assert.equal(
    judgeCiJobs({ run: run(1), jobs: green(['Rust']).map((j) => (j.name === 'Rust' ? { ...j, conclusion: 'failure' } : j)), files: rust })
      .ok,
    false,
  );
  assert.equal(
    judgeCiJobs({ run: run(1), jobs: green(['Rust']).map((j) => (j.name === 'Rust' ? { ...j, conclusion: 'skipped' } : j)), files: rust })
      .ok,
    false,
  );
  assert.equal(judgeCiJobs({ run: run(1), jobs: green(), files: product }).ok, true, 'a TypeScript change needs no Rust job');
});

test('a CI run back in progress only because its own seal job is being re-run is still judged (CI review on 7a7eb9a0)', () => {
  const jobs = [...green(), { id: 99, name: 'CI merge seal', status: 'in_progress', conclusion: null }];
  assert.equal(judgeCiJobs({ run: run(1, { status: 'in_progress', run_attempt: 2 }), jobs, files: product }).ok, true);
  const running = jobs.map((j) => (j.name === 'Typecheck & build' ? { ...j, status: 'in_progress', conclusion: null } : j));
  assert.equal(judgeCiJobs({ run: run(1, { status: 'in_progress' }), jobs: running, files: product }).wait, true);
  assert.equal(judgeCiJobs({ run: run(1, { status: 'in_progress' }), jobs: [], files: product }).wait, true, 'no jobs read yet');
});

const MSHA = 'a'.repeat(40);
const mrun = (id, over = {}) => ({ id, head_sha: MSHA, event: 'pull_request', path: MONEY_WORKFLOW_PATH, run_attempt: 1, ...over });
const mjob = (status, conclusion) => [{ id: 1, name: MONEY_JOB, status, conclusion }];

test('#8708: a change that touches no money path owes no run and is not held', () => {
  for (const files of [['services/svc-bank/src/a.ts'], ['docs/x.md'], ['apps/customerx/a.ts'], []]) {
    const v = moneyVerdict({ every: true, runs: [], jobs: [], files, sha: MSHA });
    assert.equal(v.ok, true, files.join());
  }
});

test('#8708: when they ran on the exact head, the newest run decides: passed is green, anything else holds the merge', () => {
  const files = ['apps/customer/src/features/money/screen/Deposit.tsx'];
  assert.equal(moneyVerdict({ every: true, runs: [mrun(5)], jobs: mjob('completed', 'success'), files, sha: MSHA }).ok, true);
  for (const [runs, jobs, wait, why] of [
    [[mrun(5)], mjob('completed', 'failure'), false, 'red'],
    [[mrun(5)], mjob('completed', 'cancelled'), false, 'cancelled'],
    [[mrun(5)], mjob('completed', 'skipped'), false, 'skipped'],
    [[mrun(5)], mjob('in_progress', null), true, 'going'],
    [[mrun(5, { status: 'in_progress' })], [], true, 'no job yet'],
    [[mrun(5, { status: 'completed' })], [], false, 'finished with no money job'],
    [[mrun(5), mrun(4)], mjob('completed', 'failure'), false, 'the newest is red, an older one green'],
  ]) {
    const v = moneyVerdict({ every: true, runs, jobs, files, sha: MSHA });
    assert.deepEqual([v.ok, v.wait], [false, wait], why);
  }
  for (const runs of [
    [],
    [mrun(5, { head_sha: 'b'.repeat(40) })],
    [mrun(5, { event: 'push' })],
    [mrun(5, { path: '.github/workflows/other.yml' })],
  ])
    assert.equal(moneyVerdict({ every: true, runs, jobs: mjob('completed', 'failure'), files, sha: MSHA }).ok, true);
  assert.equal(
    moneyVerdict({ every: true, runs: [mrun(5)], jobs: mjob('completed', 'failure'), files: null, sha: MSHA }).ok,
    false,
    'unreadable files count as touching',
  );
  assert.equal(moneyVerdict({ every: true, runs: [mrun(5)], jobs: mjob('in_progress', null), files, sha: MSHA }).wait, true);
});

// Catches: the seal waits for, or fails on, the mocked browser checks a pull request no longer runs, so no change merges.
test('project-state#5091: a pull request owes no money browser run unless PR_JOURNEYS is all', () => {
  const files = ['apps/customer/src/features/money/screen/Deposit.tsx'];
  for (const c of ['failure', 'skipped'])
    assert.equal(moneyVerdict({ every: false, runs: [mrun(5)], jobs: mjob('completed', c), files, sha: MSHA }).ok, true, c);
});

test("#8708: MONEY_PATHS are the money workflow's pull_request paths, and the pull request trigger is there", () => {
  const text = readFileSync(MONEY_WORKFLOW_PATH, 'utf8');
  const lists = [...text.matchAll(/\n {4}paths:\n((?: {6}- '[^']+'\n)+)/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  assert.deepEqual(lists, [MONEY_PATHS]);
  assert.match(text, /\non:\n  workflow_dispatch:\n  pull_request:\n    paths:\n/);
  assert.equal(touchesMoney([MONEY_WORKFLOW_PATH]), true, 'a change to the workflow itself owes a run');
  assert.equal(touchesMoney(['packages/contracts/src/index.ts']), true);
});

const xrun = (id, over = {}) => ({
  id,
  head_sha: SHA,
  event: 'pull_request',
  path: MODEL_WORKFLOW_PATH,
  status: 'completed',
  run_attempt: 1,
  ...over,
});
const xstep = (name, conclusion) => ({ name, status: 'completed', conclusion });
const xjob = (conclusion, steps, status = 'completed') => [{ id: 1, name: 'Model check', status, conclusion, steps }];
const VERDICT = (c) => [xstep('Read the models', 'success'), xstep('Judge down', 'skipped'), xstep('Verdict', c)];
const DOWN = [xstep('Read the models', 'success'), xstep('Judge down', 'success'), xstep('Verdict', 'skipped')];

test('project-state#2962: the Model check passed on the exact head is green; a broken rule, a cancel or no run fails', () => {
  assert.equal(modelVerdict({ runs: [xrun(5)], jobs: xjob('success', VERDICT('success')), sha: SHA }).ok, true);
  for (const [runs, jobs, wait, why] of [
    [[xrun(5)], xjob('failure', VERDICT('failure')), false, 'a rule broke'],
    [[xrun(5)], xjob('cancelled', []), false, 'cancelled'],
    [[xrun(5)], xjob('skipped', []), false, 'skipped'],
    [[xrun(5)], [], false, 'finished with no Model check job'],
    [[xrun(5, { status: 'in_progress' })], xjob(null, [], 'in_progress'), true, 'going'],
    [[xrun(5), xrun(4)], xjob('failure', VERDICT('failure')), false, 'the newest is red, an older one green'],
    [[], [], false, 'no run'],
    [[xrun(5, { head_sha: 'b'.repeat(40) })], xjob('success', VERDICT('success')), false, 'another head'],
    [[xrun(5, { event: 'workflow_dispatch' })], xjob('success', VERDICT('success')), false, 'a dispatch is not the pull request run'],
  ]) {
    const v = modelVerdict({ runs, jobs, sha: SHA });
    assert.deepEqual([v.ok, v.wait, Boolean(v.down)], [false, wait, false], why);
  }
});

test('project-state#2962: a run that could not check is judge down, no verdict: never a pass and never a red on the change', () => {
  const v = modelVerdict({ runs: [xrun(5)], jobs: xjob('success', DOWN), sha: SHA });
  assert.deepEqual([v.ok, v.wait, v.down], [false, true, true]);
  assert.match(v.lines[0], /^judge down: .*could not check/);
  const both = [xstep('Judge down', 'success'), xstep('Verdict', 'failure')];
  assert.equal(modelVerdict({ runs: [xrun(5)], jobs: xjob('failure', both), sha: SHA }).down, undefined);
  assert.equal(
    modelVerdict({ runs: [], jobs: [], files: ['apps/customer/src/app/Home.tsx'], sha: SHA }).ok,
    true,
    'non-modelled paths owe no run',
  );
  assert.equal(
    modelVerdict({ runs: [], jobs: [], files: ['services/svc-pay/src/index.ts'], sha: SHA }).ok,
    false,
    'modelled paths still fail closed',
  );
  assert.equal(modelVerdict({ runs: [], jobs: [], files: ['docs/stray.tla'], sha: SHA }).ok, false, 'any .tla file owes a run');
  assert.equal(touchesModel([MODEL_WORKFLOW_PATH]), true);
  assert.equal(touchesModel(['apps/customer/src/app/Home.tsx']), false);
  const modelYml = readFileSync(MODEL_WORKFLOW_PATH, 'utf8');
  const modelLists = [...modelYml.matchAll(/\n {4}paths:\n((?: {6}- [^\n]+\n)+)/g)].map((m) =>
    [...m[1].matchAll(/- '?([^'\n]+)'?\n/g)].map((x) => x[1]),
  );
  assert.equal(modelLists.length, 2, 'one list under pull_request and one under push');
  for (const l of modelLists) assert.deepEqual(l, MODEL_PATHS);
});

test('project-state#3326: main changing a rule after CI took its rules fails and says to merge main and push', () => {
  const ci = run(44331599180, { created_at: '2026-11-18T15:05:39Z' });
  const change = { sha: '927d7178e8'.padEnd(40, '0'), date: '2026-11-18T15:31:21Z', title: 'fix(journeys): restartService (#8916)' };
  const v = rulesVerdict({
    run: ci,
    changes: [
      { ...change, path: 'tooling/lint/' },
      { ...change, path: '.oxlintrc.json' },
    ],
  });
  assert.equal(v.ok, false);
  assert.equal(v.lines.length, 1, 'one line per commit, naming every rule path it changed');
  assert.match(v.lines[0], /tooling\/lint\/, \.oxlintrc\.json in 927d7178e8/);
  assert.match(v.lines[0], /re-run it \(gh run rerun 44331599180 --job <its id>\)/);
});

test('project-state#3326: a lint change is cleared by a Doctrine gates job that started after it; a gate-list change only by a new head', () => {
  const ci = run(44178387624, { created_at: '2026-11-17T21:17:17Z' });
  const lint = { sha: 'c'.repeat(40), date: '2026-11-17T21:28:03Z', title: 'a lint rule', path: 'tooling/lint/' };
  const gate = { sha: 'd'.repeat(40), date: '2026-11-17T21:28:03Z', title: 'knip (#8797)', path: 'tooling/ci/gates.mjs' };
  const early = [{ id: 2, name: 'Doctrine gates', status: 'completed', conclusion: 'success', started_at: '2026-11-17T21:18:00Z' }];
  const rerun = [{ id: 9, name: 'Doctrine gates', status: 'completed', conclusion: 'success', started_at: '2026-11-17T21:40:00Z' }];
  const before = rulesVerdict({ run: ci, jobs: early, changes: [lint] });
  assert.equal(before.ok, false);
  assert.match(before.lines[0], /gh run rerun 44178387624 --job 2/);
  assert.equal(rulesVerdict({ run: ci, jobs: [...early, ...rerun], changes: [lint] }).ok, true, 'the newest job decides');
  const g = rulesVerdict({ run: ci, jobs: [...early, ...rerun], changes: [gate] });
  assert.equal(g.ok, false);
  assert.match(g.lines[0], /merge origin\/main and push/);
  assert.equal(rulesVerdict({ run: ci, jobs: rerun, changes: [{ ...lint, date: '2026-11-17T21:39:00Z' }] }).ok, true);
});

test('project-state#3035: a gate-list change is cleared by re-running a Doctrine gates job that judges on main afresh', () => {
  const ci = run(44656912296, { created_at: '2026-11-20T01:53:53Z' });
  const gate = {
    sha: 'f8f945e416af154cde1c9e300d27d1ff07530ba0',
    date: '2026-11-20T02:02:04Z',
    title: 'fix(tooling): one type-check command (#9163)',
    path: 'tooling/ci/gates.mjs',
  };
  const step = (conclusion) => ({ name: FRESH_MAIN_STEP, status: 'completed', conclusion });
  const gates = (id, started_at, steps) => ({ id, name: 'Doctrine gates', status: 'completed', conclusion: 'success', started_at, steps });
  const first = gates(136025275837, '2026-11-20T01:53:56Z', [step('success')]);
  const before = rulesVerdict({ run: ci, jobs: [first], changes: [gate] });
  assert.equal(before.ok, false);
  assert.match(before.lines[0], /gh run rerun 44656912296 --job 136025275837/);
  assert.doesNotMatch(before.lines[0], /merge origin\/main/);
  const rerun = gates(136025999999, '2026-11-20T02:10:00Z', [step('success')]);
  assert.equal(rulesVerdict({ run: ci, jobs: [first, rerun], changes: [gate] }).ok, true);
  assert.equal(rulesVerdict({ run: ci, jobs: [first, { ...rerun, started_at: '2026-11-20T02:02:00Z' }], changes: [gate] }).ok, false);
  for (const steps of [[], [step('skipped')], [step('failure')], undefined]) {
    const v = rulesVerdict({ run: ci, jobs: [first, { ...rerun, steps }], changes: [gate] });
    assert.equal(v.ok, false, JSON.stringify(steps));
    assert.match(v.lines[0], /merge origin\/main and push/);
  }
  assert.equal(judgedOnFreshMain(undefined), false);
});

test('project-state#4254: a main with no commit in the window reads as no rule change, not a seal that can never pass', () => {
  const r = mainAndSeal([
    { date: '2026-11-20T10:00:00Z', title: 'base', files: { 'tooling/ci/secret-scan.mjs': 'v1', 'apps/a.ts': '1' } },
    { date: '2026-11-21T10:00:00Z', title: 'the last change before a quiet week', files: { 'tooling/ci/secret-scan.mjs': 'v2' } },
  ]);
  try {
    assert.deepEqual(ruleChanges({ since: '2026-11-28T10:00:00Z', cwd: r.seal }), []);
    assert.deepEqual(ruleChanges({ since: '2026-11-28T10:00:00Z', cwd: r.seal }), []);
    const git = (args, env = {}) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], {
        cwd: r.main,
        env: { ...process.env, ...env },
        stdio: 'ignore',
      });
    writeFileSync(join(r.main, 'tooling/ci/secret-scan.mjs'), 'v3');
    git(['commit', '-qam', 'scan v3'], { GIT_AUTHOR_DATE: '2026-11-29T10:00:00Z', GIT_COMMITTER_DATE: '2026-11-29T10:00:00Z' });
    assert.deepEqual(
      ruleChanges({ since: '2026-11-28T10:00:00Z', cwd: r.seal }).map((c) => [c.path, c.title]),
      [['tooling/ci/secret-scan.mjs', 'scan v3']],
    );
    rmSync(r.main, { recursive: true, force: true });
    assert.throws(() => ruleChanges({ since: '2026-11-28T10:00:00Z', cwd: r.seal }), /Command failed: git fetch/);
  } finally {
    r.done();
  }
});

test('project-state#3599: the seal re-runs a Doctrine gates job a lint change on main made stale, and asks no other re-run', () => {
  const ci = run(44912458884, { created_at: '2026-11-21T14:10:00Z' });
  const lint = { sha: '01354ce8b2'.padEnd(40, '0'), date: '2026-11-21T14:10:35Z', title: 'test(lint) (#9422)', path: 'tooling/lint/' };
  const gatesJob = {
    id: 136871122503,
    name: 'Doctrine gates',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-11-21T14:10:05Z',
  };
  const rules = rulesVerdict({ run: ci, jobs: [gatesJob], changes: [lint] });
  const pass = { ok: true, lines: [] };
  const fail = { ok: false, lines: ['x'] };
  assert.deepEqual(staleRulesRerun({ ci: pass, money: pass, model: pass, rules }), { runId: 44912458884, jobId: 136871122503 });
  for (const other of ['ci', 'money', 'model']) {
    const vs = { ci: pass, money: pass, model: pass, rules, [other]: fail };
    assert.equal(staleRulesRerun(vs), null, other);
  }
  assert.equal(staleRulesRerun({ ci: fail, money: pass, model: pass, rules: { ok: true, lines: [], rerun: null } }), null);
  assert.equal(staleRulesRerun({ ci: pass, money: pass, model: pass, rules: { ok: true, lines: [], rerun: null } }), null);
  const gate = { ...lint, path: 'tooling/ci/gates.mjs' };
  const g = rulesVerdict({ run: ci, jobs: [gatesJob], changes: [lint, { ...gate, sha: 'e'.repeat(40) }] });
  assert.equal(g.ok, false);
  assert.equal(staleRulesRerun({ ci: pass, money: pass, model: pass, rules: g }), null);
  assert.equal(rulesVerdict({ run: ci, jobs: [], changes: [{ ...lint, date: '2026-11-21T14:20:00Z' }] }).rerun, null);
  const after = rulesVerdict({ run: ci, jobs: [{ ...gatesJob, id: 136871999999, started_at: '2026-11-21T14:44:00Z' }], changes: [lint] });
  assert.equal(after.ok, true);
  assert.equal(staleRulesRerun({ ci: pass, money: pass, model: pass, rules: after }), null);
});

test('project-state#3599: rerunStaleGates waits for the CI run to finish, then re-runs that one job; a refusal is printed, not thrown', async () => {
  const step = { runId: 44912458884, jobId: 136871122503 };
  const calls = [];
  const states = ['in_progress', 'in_progress', 'completed'];
  const line = await rerunStaleGates({
    repo: 'o/r',
    step,
    get: async (p) => (calls.push(['get', p]), { status: states.shift() }),
    post: async (p) => (calls.push(['post', p]), { status: 201 }),
    sleep: async () => {},
  });
  assert.deepEqual(
    calls.filter((c) => c[0] === 'post'),
    [['post', '/repos/o/r/actions/jobs/136871122503/rerun']],
  );
  assert.equal(calls.filter((c) => c[0] === 'get').length, 3);
  assert.match(line, /re-ran Doctrine gates job 136871122503 of CI run 44912458884/);
  const refused = await rerunStaleGates({
    repo: 'o/r',
    step,
    get: async () => ({ status: 'completed' }),
    post: async () => ({ status: 403, message: 'Resource not accessible by integration' }),
    sleep: async () => {},
  });
  assert.match(refused, /could not re-run .*403 Resource not accessible by integration.*by hand/);
  let posts = 0;
  const never = await rerunStaleGates({
    repo: 'o/r',
    step,
    get: async () => ({ status: 'in_progress' }),
    post: async () => (posts++, { status: 201 }),
    sleep: async () => {},
  });
  assert.equal(posts, 0, 'never posts into a running run');
  assert.match(never, new RegExp(`had not finished after ${RERUN_POLLS * 10} s`));
});

test('project-state#3820: the seal waits in its own job for the Doctrine gates job it re-runs, and passes once it has judged', async () => {
  const ci = run(45007856468, { created_at: '2026-11-22T09:30:50Z' });
  const fresh = [{ name: FRESH_MAIN_STEP, status: 'completed', conclusion: 'success' }];
  const gatesJob = (id, started_at, conclusion = 'success', steps = fresh) => ({
    id,
    name: 'Doctrine gates',
    status: 'completed',
    conclusion,
    started_at,
    steps,
  });
  const first = gatesJob(137163526193, '2026-11-22T09:30:57Z');
  const later = { sha: '44afbc587e'.padEnd(40, '0'), date: '2026-11-22T09:54:01Z', title: 'design(volt) (#9736)' };
  const pass = { ok: true, lines: [] };
  const flow = async ({ changes, jobsAfter, waited = true, steps = fresh }) => {
    const jobs = [...green().filter((j) => j.name !== 'Doctrine gates'), { ...first, steps }];
    const calls = [];
    const logs = [];
    const v = await judgeWaitingOnGates({
      judge: async () => ({
        ci: judgeCiJobs({ run: ci, jobs, files: product }),
        money: pass,
        model: pass,
        rules: rulesVerdict({ run: ci, jobs, changes }),
      }),
      rerun: async (step) => (calls.push(step), jobs.push(...jobsAfter), `${RERAN} ${step.jobId} of CI run ${step.runId}`),
      wait: async () => ({ done: waited, line: waited ? 'ended' : 'had not ended' }),
      log: (l) => logs.push(l),
    });
    return { v, calls, logs };
  };
  for (const path of ['tooling/lint/', 'tooling/ci/gates.mjs']) {
    const ok = await flow({ changes: [{ ...later, path }], jobsAfter: [gatesJob(137170000000, '2026-11-22T09:58:00Z')] });
    assert.deepEqual(ok.calls, [{ runId: 45007856468, jobId: 137163526193 }], path);
    assert.equal(ok.v.rules.ok && ok.v.ci.ok, true, `${path}: green once the re-run judged on main's rules now`);
    assert.ok(!ok.logs.some((l) => l.startsWith('✖')), 'no red line while it waits');
    const red = await flow({ changes: [{ ...later, path }], jobsAfter: [gatesJob(137170000000, '2026-11-22T09:58:00Z', 'failure')] });
    assert.equal(red.v.ci.ok, false, path);
    assert.match(red.v.ci.lines.join(), /gates was failure/);
    const slow = await flow({ changes: [{ ...later, path }], jobsAfter: [], waited: false });
    assert.equal(slow.v.rules.ok, false, path);
  }
  const stale = await flow({ changes: [{ ...later, path: 'tooling/ci/gates.mjs' }], jobsAfter: [], steps: [] });
  assert.deepEqual(stale.calls, []);
  assert.equal(stale.v.rules.ok, false);
  assert.match(stale.v.rules.lines[0], /merge origin\/main and push/);
  let waits = 0;
  const refused = await judgeWaitingOnGates({
    judge: async () => ({
      ci: pass,
      money: pass,
      model: pass,
      rules: rulesVerdict({ run: ci, jobs: [first], changes: [{ ...later, path: 'tooling/lint/' }] }),
    }),
    rerun: async () => 'could not re-run Doctrine gates job 1 (403 x); re-run it by hand',
    wait: async () => (waits++, { done: true, line: '' }),
    log: () => {},
  });
  assert.equal(waits, 0);
  assert.equal(refused.rules.ok, false);
  let n = 0;
  const posted = [];
  const said = [];
  const restless = await judgeWaitingOnGates({
    judge: async () => ({
      ci: pass,
      money: pass,
      model: pass,
      rules: rulesVerdict({ run: ci, jobs: [first], changes: [{ ...later, sha: String(++n).padEnd(40, '0'), path: 'tooling/lint/' }] }),
    }),
    rerun: async (step) => (posted.push(step), `${RERAN} ${step.jobId} of CI run ${step.runId}`),
    wait: async () => (waits++, { done: true, line: 'ended' }),
    log: (l) => said.push(l),
  });
  assert.equal(restless.rules.ok, false);
  assert.equal(posted.length, RERUN_ROUNDS + 1, said.join('\n'));
  assert.equal(waits, RERUN_ROUNDS, 'the last re-run is not waited for');
  assert.match(said.at(-1), /this seal ends here and that job's end starts it again/);
});

test('project-state#3820: awaitGatesRerun waits for the newest Doctrine gates job to be another job and finished', async () => {
  const step = { runId: 7, jobId: 100 };
  const pages = [
    [{ id: 100, name: 'Doctrine gates', status: 'completed', conclusion: 'success' }],
    [
      { id: 100, name: 'Doctrine gates', status: 'completed', conclusion: 'success' },
      { id: 200, name: 'Doctrine gates', status: 'queued' },
    ],
    [{ id: 200, name: 'Doctrine gates', status: 'in_progress' }],
    [{ id: 200, name: 'Doctrine gates', status: 'completed', conclusion: 'failure' }],
  ];
  const asked = [];
  const w = await awaitGatesRerun({
    repo: 'o/r',
    step,
    get: async (p) => (asked.push(p), { jobs: pages.shift(), total_count: 1 }),
    sleep: async () => {},
  });
  assert.equal(w.done, true);
  assert.match(w.line, /job 200 of CI run 7 ended failure/);
  assert.equal(asked.length, 4);
  assert.match(asked[0], /^\/repos\/o\/r\/actions\/runs\/7\/jobs\?filter=latest&per_page=30&page=1$/);
  let n = 0;
  const never = await awaitGatesRerun({
    repo: 'o/r',
    step,
    get: async () => (n++, { jobs: [{ id: 100, name: 'Doctrine gates', status: 'completed', conclusion: 'success' }] }),
    sleep: async () => {},
  });
  assert.equal(never.done, false);
  assert.equal(n, GATES_WAIT_POLLS);
});

test("project-state#3599: merge-seal.yml's seal job may re-run a job (actions: write), and its script still never checks out the pull request", () => {
  const text = readFileSync('.github/workflows/merge-seal.yml', 'utf8');
  const seal = text.split('\n  seal:\n')[1];
  assert.match(seal, /\n {6}actions: write\b/);
  assert.doesNotMatch(text, /ref: \$\{\{ github\.event\.pull_request/);
});

test("project-state#3035: ci.yml's Doctrine gates job merges the head onto main fetched afresh before any gate or install", () => {
  const yml = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = yml.slice(yml.indexOf('    name: Doctrine gates\n'), yml.indexOf('\n  changes:\n'));
  assert.ok(job.length > 0, 'the Doctrine gates job');
  const at = job.indexOf(`- name: ${FRESH_MAIN_STEP}\n`);
  assert.ok(at > job.indexOf('actions/checkout@') && at > 0, 'after the checkout');
  assert.ok(at < job.indexOf('- run: pnpm install') && at < job.indexOf('run: pnpm gates'), 'before the install and the gates');
  const body = job.slice(at, job.indexOf('- uses:', at));
  assert.match(body, /if: github\.event_name == 'pull_request'\n/);
  assert.match(body, /head=\$\(git rev-parse --verify HEAD\^2\)/, "the pull request's head is the merge commit's second parent");
  assert.match(body, /git fetch --no-tags --quiet origin \+refs\/heads\/main:refs\/remotes\/origin\/main/, 'main afresh, as origin/main');
  assert.match(body, /git checkout --quiet --detach refs\/remotes\/origin\/main/, 'main is the first parent');
  assert.match(body, /merge --quiet --no-ff --no-edit "\$head"/, 'the head is the second');
  assert.match(body, /exit 1/, 'a conflict fails the job');
});

test('project-state#3326: no rule change since CI took the rules passes; no CI run is for judgeCiJobs to hold', () => {
  const ci = run(7, { created_at: '2026-11-18T15:05:39Z' });
  assert.equal(rulesVerdict({ run: ci, changes: [] }).ok, true);
  assert.equal(rulesVerdict({ run: null, changes: [] }).ok, true);
});

test('project-state#3326: the rules are taken a margin before the run is created, and a re-run keeps its first created_at', () => {
  assert.equal(rulesTakenAt(run(7, { created_at: '2026-11-18T15:05:39Z', run_attempt: 3 })), '2026-11-18T15:04:39.000Z');
  assert.equal(RULE_MARGIN_MS, 60_000);
  assert.equal(rulesTakenAt(null), null);
});

test('project-state#3326: every RULE_PATHS entry exists, so a moved rule file is not silently unwatched', () => {
  for (const p of RULE_PATHS) assert.ok(existsSync(new URL(`../../${p}`, import.meta.url)), `${p} is missing`);
  for (const p of ['.oxlintrc.json', 'tooling/lint/', 'tooling/ci/gates.mjs']) assert.ok(RULE_PATHS.includes(p), p);
  assert.deepEqual(RULE_PATHS, [...LINT_PATHS, ...GATE_PATHS]);
});

function mainAndSeal(commits) {
  const tmp = mkdtempSync(join(tmpdir(), 'seal-rules-'));
  const git = (cwd, args, env = {}) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const main = join(tmp, 'main');
  mkdirSync(main);
  git(main, ['init', '-q', '-b', 'main']);
  const sha = [];
  for (const c of commits) {
    for (const [f, text] of Object.entries(c.files)) {
      mkdirSync(dirname(join(main, f)), { recursive: true });
      writeFileSync(join(main, f), text);
    }
    git(main, ['add', '-A']);
    git(main, ['commit', '-q', '-m', c.title], { GIT_AUTHOR_DATE: c.date, GIT_COMMITTER_DATE: c.date });
    sha.push(git(main, ['rev-parse', 'HEAD']));
  }
  const seal = join(tmp, 'seal');
  git(tmp, ['clone', '-q', '--depth=1', pathToFileURL(main).href, seal]);
  return { main, seal, sha, done: () => rmSync(tmp, { recursive: true, force: true }) };
}

test("the seal watches every gate's script, read from gates.mjs, and the script of every ci.yml step that runs main's copy", () => {
  const rules = watchedRules();
  assert.deepEqual(gateScripts(), [...new Set(GATES.map((g) => g.script))], "gates.mjs's text reads as its GATES");
  for (const g of GATES) assert.ok(rules.inTree.includes(g.script), g.script);
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const steps = ci.match(/^ +- name: [^\n]*\(rules from main\)$/gm) ?? [];
  assert.equal(mainRuleScripts().length, steps.length, 'one script per "(rules from main)" step, or a new step shape is unwatched');
  for (const s of mainRuleSteps()) assert.match(s.job ?? '', /^[^$'"]+$/, `${s.path}: its job has a plain name`);
  for (const s of ['tooling/ci/test-diff-guard.mjs', 'tooling/ci/journey-baseline-guard.mjs']) assert.ok(rules.atStart.includes(s), s);
  for (const s of ['tooling/ci/test-diff-guard.mjs', 'tooling/ci/look-drift.mjs']) assert.equal(rules.readBy?.[s], 'Rules from main', s);
  for (const p of [...rules.atStart, ...rules.inTree]) assert.ok(existsSync(new URL(`../../${p}`, import.meta.url)), `${p} is missing`);
  for (const b of ['tooling/ci/dead-code-baseline.json', 'tooling/ci/conflict-keys-baseline.json'])
    assert.ok(![...rules.atStart, ...rules.inTree].some((p) => (p.endsWith('/') ? b.startsWith(p) : b === p)), b);
  assert.deepEqual(gateScripts("export const GATES = [\n  {\n    id: 'new',\n    script: 'tooling/ci/new-scan.mjs',\n  },\n];\n"), [
    'tooling/ci/new-scan.mjs',
  ]);
  const yml = [
    '    steps:',
    '      - name: New guard (rules from main)',
    '        run: |',
    '          guard=tooling/ci/new-guard.mjs',
    '          node "$guard"',
    '      - name: Not from main',
    '        run: x=tooling/ci/other.mjs',
    '  next:',
  ].join('\n');
  assert.deepEqual(mainRuleScripts(yml), ['tooling/ci/new-guard.mjs']);
});

const REPLAY = { runId: 46261428677, createdAt: '2026-11-29T12:16:49Z', jobId: 141341790989, startedAt: '2026-11-29T12:16:51Z' };
const SCAN_TITLE = 'refactor(svc-ops): announcements.save gets its record (#11547)';
test('a gate script main changes after the Doctrine gates ran makes the seal re-run them; a shrunk baseline does not', () => {
  const r = mainAndSeal([
    {
      date: '2026-11-29T10:00:00Z',
      title: 'base',
      files: { 'tooling/ci/secret-scan.mjs': 'v1', 'tooling/ci/dead-code-baseline.json': '[1,2]', 'apps/a.ts': '1' },
    },
    { date: '2026-11-29T12:20:00Z', title: 'a product change', files: { 'apps/a.ts': '2' } },
    { date: '2026-11-29T12:39:58Z', title: SCAN_TITLE, files: { 'tooling/ci/secret-scan.mjs': 'v2', 'apps/b.ts': '1' } },
    { date: '2026-11-29T12:40:30Z', title: 'dead-code: one entry fewer', files: { 'tooling/ci/dead-code-baseline.json': '[1]' } },
    { date: '2026-11-29T12:41:00Z', title: 'another product change', files: { 'apps/a.ts': '3' } },
  ]);
  try {
    const ci = run(REPLAY.runId, { created_at: REPLAY.createdAt });
    const gatesJob = {
      id: REPLAY.jobId,
      name: 'Doctrine gates',
      status: 'completed',
      conclusion: 'success',
      started_at: REPLAY.startedAt,
      steps: [{ name: FRESH_MAIN_STEP, conclusion: 'success' }],
    };
    const rules = watchedRules();
    const changes = ruleChanges({ since: rulesTakenAt(ci), rules, cwd: r.seal });
    assert.deepEqual(changes, [{ path: 'tooling/ci/secret-scan.mjs', sha: r.sha[2], date: '2026-11-29T12:39:58Z', title: SCAN_TITLE }]);
    const verdict = rulesVerdict({ run: ci, jobs: [gatesJob], changes, rules });
    const pass = { ok: true, lines: [] };
    assert.equal(verdict.ok, false);
    assert.match(verdict.lines[0], /tooling\/ci\/secret-scan\.mjs/);
    assert.deepEqual(staleRulesRerun({ ci: pass, money: pass, model: pass, rules: verdict }), { runId: REPLAY.runId, jobId: REPLAY.jobId });
    const before = { atStart: LINT_PATHS, inTree: GATE_PATHS };
    assert.deepEqual(ruleChanges({ since: rulesTakenAt(ci), rules: before, cwd: r.seal, fetch: false }), []);
    const rerun = { ...gatesJob, id: REPLAY.jobId + 1, started_at: '2026-11-29T12:45:00Z' };
    assert.equal(rulesVerdict({ run: ci, jobs: [gatesJob, rerun], changes, rules }).ok, true);
  } finally {
    r.done();
  }
});

test('project-state#4254: main changing the bug test script after the Bug test job ran makes the seal re-run that job', async () => {
  const r = mainAndSeal([
    { date: '2026-12-02T08:00:00Z', title: 'base', files: { 'tooling/ci/bug-test-base.mjs': 'v1', 'apps/a.ts': '1' } },
    { date: '2026-12-02T09:30:00Z', title: 'fix(ci): bug test reads more', files: { 'tooling/ci/bug-test-base.mjs': 'v2' } },
  ]);
  try {
    const ci = run(46900000000, { created_at: '2026-12-02T09:00:00Z' });
    const gatesJob = {
      id: 1001,
      name: 'Doctrine gates',
      status: 'completed',
      conclusion: 'success',
      started_at: '2026-12-02T09:00:05Z',
      steps: [{ name: FRESH_MAIN_STEP, conclusion: 'success' }],
    };
    const bugJob = {
      id: 1002,
      name: 'Bug test on the base',
      status: 'completed',
      conclusion: 'success',
      started_at: '2026-12-02T09:01:00Z',
    };
    const rules = watchedRules();
    assert.equal(rules.readBy?.['tooling/ci/bug-test-base.mjs'], 'Bug test on the base', "ci.yml's step runs main's copy");
    const changes = ruleChanges({ since: rulesTakenAt(ci), rules, cwd: r.seal });
    assert.deepEqual(
      changes.map((c) => c.path),
      ['tooling/ci/bug-test-base.mjs'],
    );
    const pass = { ok: true, lines: [] };
    const verdict = rulesVerdict({ run: ci, jobs: [gatesJob, bugJob], changes, rules });
    assert.equal(verdict.ok, false);
    assert.match(verdict.lines[0], /after the Bug test on the base job read main's copy .*--job 1002/);
    const step = staleRulesRerun({ ci: pass, money: pass, model: pass, rules: verdict });
    assert.deepEqual(step, { runId: 46900000000, jobId: 1002, name: 'Bug test on the base' });
    const jobs = [gatesJob, bugJob];
    const logs = [];
    const v = await judgeWaitingOnGates({
      judge: async () => ({ ci: pass, money: pass, model: pass, rules: rulesVerdict({ run: ci, jobs, changes, rules }) }),
      rerun: async (s) => {
        const posted = [];
        const said = await rerunStaleGates({
          repo: 'o/r',
          step: s,
          get: async () => ({ status: 'completed' }),
          post: async (p) => (posted.push(p), { status: 201 }),
          sleep: async () => {},
        });
        assert.deepEqual(posted, ['/repos/o/r/actions/jobs/1002/rerun']);
        jobs.push({ ...bugJob, id: 1003, status: 'queued', started_at: null });
        return said;
      },
      wait: async (s) => {
        const got = await awaitGatesRerun({
          repo: 'o/r',
          step: s,
          get: async () => ({ jobs: [gatesJob, { ...bugJob, id: 1003, started_at: '2026-12-02T09:40:00Z' }] }),
          sleep: async () => {},
        });
        jobs[2] = { ...bugJob, id: 1003, started_at: '2026-12-02T09:40:00Z' };
        return got;
      },
      log: (l) => logs.push(l),
    });
    assert.equal(v.rules.ok, true, logs.join('\n'));
    assert.ok(
      logs.some((l) => l.startsWith('re-ran Bug test on the base job 1002 ')),
      logs.join('\n'),
    );
    assert.ok(
      logs.some((l) => l.startsWith('Bug test on the base job 1003 of CI run 46900000000 ended success')),
      logs.join('\n'),
    );
    const gatesAgain = { ...gatesJob, id: 1004, started_at: '2026-12-02T09:45:00Z' };
    assert.equal(rulesVerdict({ run: ci, jobs: [gatesJob, bugJob, gatesAgain], changes, rules }).ok, false);
    const both = [...changes, { path: 'tooling/lint/', sha: 'a'.repeat(40), date: '2026-12-02T09:20:00Z', title: 'lint' }];
    assert.deepEqual(
      staleRulesRerun({
        ci: pass,
        money: pass,
        model: pass,
        rules: rulesVerdict({ run: ci, jobs: [gatesJob, bugJob], changes: both, rules }),
      }),
      {
        runId: 46900000000,
        jobId: 1001,
      },
    );
    const skipped = { ...bugJob, conclusion: 'skipped' };
    assert.equal(rulesVerdict({ run: ci, jobs: [gatesJob, skipped], changes, rules }).ok, true);
    const unnamed = rulesVerdict({ run: ci, jobs: [gatesJob], changes, rules });
    assert.equal(unnamed.ok, false);
    assert.equal(unnamed.rerun, null);
    assert.match(unnamed.lines[0], /has no Bug test on the base job .*merge origin\/main and push/);
    const before = { atStart: rules.atStart.filter((p) => p !== 'tooling/ci/bug-test-base.mjs'), inTree: rules.inTree };
    assert.deepEqual(ruleChanges({ since: rulesTakenAt(ci), rules: before, cwd: r.seal, fetch: false }), []);
  } finally {
    r.done();
  }
});

test("ruleChanges reads a commit at the shallow history's edge against its parent, never as every file added", () => {
  const r = mainAndSeal([
    { date: '2026-11-10T10:00:00Z', title: 'base', files: { 'tooling/ci/secret-scan.mjs': 'v1', 'apps/a.ts': '1' } },
    { date: '2026-11-28T16:19:57Z', title: 'a product change', files: { 'apps/a.ts': '2' } },
    { date: '2026-11-28T16:40:00Z', title: 'another', files: { 'apps/a.ts': '3' } },
  ]);
  try {
    assert.deepEqual(ruleChanges({ since: '2026-11-28T16:00:00Z', cwd: r.seal }), []);
    assert.equal(ruleChanges({ since: '2026-11-28T16:00:00Z', cwd: r.seal, until: '2026-11-28T16:30:00Z' }).length, 0);
    assert.deepEqual(
      ruleChanges({ since: '2026-11-01T00:00:00Z', cwd: r.seal, fetch: false }).map((c) => c.sha),
      [r.sha[0]],
      'the root commit adds the scan',
    );
  } finally {
    r.done();
  }
});

test('a test shard that ran red fails the seal even when this head asks for no tests (the run judged main merged in)', () => {
  const jobs = [...green([]), job(10, 'Tests (changed)', 'failure')];
  assert.equal(judgeCiJobs({ run: run(1), jobs, files: ['docs/a.md'] }).ok, false);
  assert.equal(judgeCiJobs({ run: run(1), jobs: [...green([]), job(10, 'Tests (changed)', 'skipped')], files: ['docs/a.md'] }).ok, true);
});

test('jobResults: a failed shard beside skipped ones reads as failure', () => {
  const jobs = [job(10, 'Tests (1/16)', 'skipped'), job(11, 'Tests (2/16)', 'failure'), job(12, 'Tests (3/16)')];
  assert.equal(jobResults(jobs)['tests-full'], 'failure');
  assert.equal(jobResults([job(10, 'Tests (1/16)', 'skipped'), job(12, 'Tests (3/16)')])['tests-full'], 'skipped');
});

const PR_9920 = JSON.parse(readFileSync(new URL('./fixtures/ci-jobs-seal-9920.json', import.meta.url), 'utf8'));
const withRules = (jobs) => [...jobs, { id: 1, name: 'Rules from main', status: 'completed', conclusion: 'success' }];
const lookGreen = (jobs) =>
  withRules(jobs.map((j) => (j.name.startsWith('Look / ') ? { ...j, conclusion: 'success' } : j)).filter((j) => j.name !== 'CI jobs'));

test('#9920: the real run with two red Look gate shards fails the seal and names the Look gate', () => {
  const v = judgeCiJobs({ run: PR_9920.run, jobs: PR_9920.jobs, files: PR_9920.files });
  assert.equal(v.ok, false, v.lines.join('\n'));
  assert.equal(v.wait, false);
  assert.ok(
    v.lines.some((l) => /look was failure \(the change draws a Customer room\)/.test(l)),
    v.lines.join('\n'),
  );
});

test('#9920 known good: the same run with the Look gate green passes', () => {
  const v = judgeCiJobs({ run: PR_9920.run, jobs: lookGreen(PR_9920.jobs), files: PR_9920.files });
  assert.equal(v.ok, true, v.lines.join('\n'));
});

test('#9920: a change that draws a Customer room needs the Look job: missing or skipped fails', () => {
  const noLook = lookGreen(PR_9920.jobs).filter((j) => !j.name.startsWith('Look'));
  for (const jobs of [noLook, [...noLook, job(99, 'Look', 'skipped')]]) {
    const v = judgeCiJobs({ run: PR_9920.run, jobs, files: PR_9920.files });
    assert.equal(v.ok, false);
    assert.ok(
      v.lines.some((l) => /look was (missing|skipped)/.test(l)),
      v.lines.join('\n'),
    );
  }
  assert.ok(judgeCiJobs({ run: PR_9920.run, jobs: noLook, files: null }).lines.some((l) => /look was missing/.test(l)));
});

test('#9920: a red Look job fails even when this head draws no room; a skipped one beside no room passes', () => {
  const red = [...green(), job(50, 'Look / Build (after)'), job(51, 'Look / Look gate on the rooms it changes (1/3)', 'failure')];
  assert.equal(judgeCiJobs({ run: run(1), jobs: red, files: product }).ok, false);
  assert.equal(judgeCiJobs({ run: run(1), jobs: [...green(), job(50, 'Look', 'skipped')], files: product }).ok, true);
});

test('jobResults: the Look job and its reusable workflow jobs (`Look / …`) read as one result; a red one outranks the rest', () => {
  assert.equal(jobResults(PR_9920.jobs).look, 'failure');
  assert.equal(jobResults(lookGreen(PR_9920.jobs)).look, 'success');
  assert.equal(jobResults([job(1, 'Look', 'skipped')]).look, 'skipped');
  assert.equal(jobResults(green()).look, undefined);
  assert.equal(jobResults([job(1, 'Lookout')]).look, undefined);
});

test('any other job of the run that ran red fails the seal, whatever sealNeeded knows of it; the seal jobs themselves do not', () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure']) {
    const v = judgeCiJobs({ run: run(1), jobs: [...green(), job(40, 'Fast gates', conclusion)], files: product });
    assert.equal(v.ok, false, conclusion);
    assert.ok(
      v.lines.some((l) => l.includes(`Fast gates was ${conclusion}`)),
      v.lines.join('\n'),
    );
    assert.equal(judgeCiJobs({ run: run(1), jobs: [...green(), job(40, 'A job added later', conclusion)], files: product }).ok, false);
  }
  for (const conclusion of ['success', 'skipped', 'neutral'])
    assert.equal(judgeCiJobs({ run: run(1), jobs: [...green(), job(40, 'Fast gates', conclusion)], files: product }).ok, true, conclusion);
  for (const name of ['CI jobs', 'CI merge seal', 'Start the seal'])
    assert.equal(judgeCiJobs({ run: run(1), jobs: [...green(), job(40, name, 'failure')], files: product }).ok, true, name);
});

test('the beta lane, planted look failure: #9920 run with its Look gate red passes a beta pull request, says the look is advisory, and holds any other', () => {
  const beta = judgeCiJobs({ run: PR_9920.run, jobs: withRules(PR_9920.jobs), files: PR_9920.files, betaPull: true });
  assert.equal(beta.ok, true, beta.lines.join('\n'));
  assert.ok(
    beta.lines.some((l) => /look was failure: advisory on a beta pull request \(the beta lane\), so it holds nothing/.test(l)),
    beta.lines.join('\n'),
  );
  assert.equal(
    judgeCiJobs({ run: PR_9920.run, jobs: withRules(PR_9920.jobs), files: PR_9920.files }).ok,
    false,
    'another pull request is held',
  );
  const testRed = withRules(PR_9920.jobs).map((j) => (j.name.startsWith('Tests (') ? { ...j, conclusion: 'failure' } : j));
  assert.ok(
    testRed.some((j) => j.name.startsWith('Tests (')),
    'the fixture has a test job',
  );
  assert.equal(judgeCiJobs({ run: PR_9920.run, jobs: testRed, files: PR_9920.files, betaPull: true }).ok, false);
  const gatesRed = withRules(PR_9920.jobs).map((j) => (j.name === 'Doctrine gates' ? { ...j, conclusion: 'failure' } : j));
  assert.equal(judgeCiJobs({ run: PR_9920.run, jobs: gatesRed, files: PR_9920.files, betaPull: true }).ok, false);
  const green = judgeCiJobs({ run: PR_9920.run, jobs: lookGreen(PR_9920.jobs), files: PR_9920.files, betaPull: true });
  assert.deepEqual([green.ok, green.lines.some((l) => /advisory/.test(l))], [true, false]);
});

// Catches: #15336, #15357: a change tested at 12:26 merged at 13:03 beside one that merged at 12:53, and main went red.
test('main changed the app after the change was tested: the seal re-runs the merged job once, waits for it, and lets main move on', async () => {
  const ci = run(7, { created_at: '2026-12-12T12:26:39Z' });
  const at = (id, started_at, steps = []) => ({ ...job(id, MERGED_JOB), started_at, steps });
  const idle = at(100, '2026-12-12T12:27:00Z', [{ name: MERGED_STEP, conclusion: 'skipped' }]);
  const looked = at(200, '2026-12-12T12:56:00Z', [{ name: MERGED_STEP, conclusion: 'success' }]);
  const commit = (date) => ({ path: 'apps/customer/', sha: 'b'.repeat(40), date, title: 'the app shell (#15134)' });
  const files = ['apps/customer/src/features/more/Agents.tsx'];
  const verdict = (jobs, changes, over = {}) =>
    mergedVerdict({ run: ci, jobs, files, changes, now: Date.parse('2026-12-12T13:03:00Z'), ...over });
  const shell = [commit('2026-12-12T12:53:00Z')];

  const stale = verdict([idle], shell);
  assert.equal(stale.ok, false);
  assert.match(stale.lines[0], /the app shell \(#15134\).*gh run rerun 7 --job 100/);
  const pass = { ok: true, lines: [] };
  const step = staleRulesRerun({ ci: pass, money: pass, model: pass, rules: pass, merged: stale });
  assert.equal(step.jobId, 100);
  assert.equal(
    staleRulesRerun({ ci: { ok: false }, money: pass, model: pass, rules: pass, merged: stale }),
    null,
    'a red run is not re-run',
  );

  const later = [...shell, commit('2026-12-12T13:01:00Z')];
  assert.equal(verdict([idle, looked], later).ok, true, 'main may move on for 30 minutes after it');
  assert.equal(
    verdict(
      [idle, looked],
      [...later, { path: RECORD_PATH, sha: 'c'.repeat(40), date: '2026-12-12T13:01:00Z', title: 're-record (#15134)' }],
      {
        files: ['apps/customer/render-record/agents.html'],
      },
    ).ok,
    false,
    'crossing render-record PRs bypass the 30-minute freshness window (project-state#4834)',
  );
  assert.equal(verdict([idle, looked], later, { now: Date.parse('2026-12-12T13:40:00Z') }).ok, false);
  assert.equal(verdict([idle], []).ok, true);
  assert.equal(verdict([idle], shell, { files: ['services/svc-pay/src/a.ts'] }).ok, true);
  assert.equal(verdict([], shell).ok, true, 'a run from before the job existed');

  const asked = [];
  const pages = [
    [looked, { ...job(201, 'CI time', null, 'queued') }],
    [looked, job(201, 'CI time'), job(202, 'Start the seal', null, 'in_progress')],
  ];
  const got = await awaitGatesRerun({
    repo: 'o/r',
    step,
    get: async (p) => (asked.push(p), { jobs: pages.shift(), total_count: 1 }),
    sleep: async (ms) => assert.equal(ms, step.pollMs),
  });
  assert.equal(got.done, true);
  assert.equal(asked.length, 2, 'it waits for every job the re-run starts, not for the one that starts the seal');
});

// Catches: #15457, #15479, #15502: #15504 made three jobs stale and the app moved too; the seal re-ran three, then went red.
test('project-state#2548: one commit on main makes four jobs stale: the seal re-runs each in turn and passes', async () => {
  const ci = run(49023281474, { created_at: '2026-12-12T20:36:41Z' });
  const rules = {
    atStart: ['tooling/ci/test-diff-guard.mjs', 'tooling/ci/bug-test-base.mjs'],
    inTree: ['tooling/ci/gates.mjs'],
    readBy: { 'tooling/ci/test-diff-guard.mjs': 'Rules from main', 'tooling/ci/bug-test-base.mjs': 'Bug test on the base' },
  };
  const commit = (path, date) => ({ path, sha: 'd'.repeat(40), date, title: 'one GitHub client (#15504)' });
  const changes = [...rules.inTree, ...rules.atStart].map((p) => commit(p, '2026-12-12T20:43:43Z'));
  const app = [commit('apps/customer/', '2026-12-12T21:06:21Z')];
  const steps = [FRESH_MAIN_STEP, MERGED_STEP].map((name) => ({ name, conclusion: 'success' }));
  const names = ['Doctrine gates', 'Rules from main', 'Bug test on the base', MERGED_JOB];
  const jobs = names.map((name, i) => ({
    ...job(i + 1, name),
    started_at: '2026-12-12T20:36:46Z',
    steps: name === MERGED_JOB ? [] : steps,
  }));
  const pass = { ok: true, lines: [] };
  const calls = [];
  const v = await judgeWaitingOnGates({
    judge: async () => ({
      ci: pass,
      money: pass,
      model: pass,
      rules: rulesVerdict({ run: ci, jobs, changes, rules }),
      merged: mergedVerdict({ run: ci, jobs, files: ['apps/customer/src/a.tsx'], changes: app, now: Date.parse('2026-12-12T21:20:00Z') }),
    }),
    rerun: async (step) => {
      const name = step.name ?? 'Doctrine gates';
      calls.push(name);
      jobs.push({ ...job(100 + calls.length, name), started_at: '2026-12-12T21:10:00Z', steps });
      return `${reran(step.name)} ${step.jobId} of CI run ${step.runId}`;
    },
    wait: async () => ({ done: true, line: 'ended' }),
    log: () => {},
  });
  assert.deepEqual(calls, names);
  assert.equal(v.rules.ok && v.merged.ok, true, [...v.rules.lines, ...v.merged.lines].join('\n'));
});

// Catches: the job or its step renamed in ci.yml alone, so the seal finds neither and every change passes unlooked.
test('the merged job is in ci.yml under the names the seal reads, and Start the seal waits for it', () => {
  const ci = readFileSync(CI_WORKFLOW_PATH, 'utf8');
  const merged = ci.split('\n  merged:\n')[1].split(/\n {2}[a-z][\w-]*:\n/)[0];
  assert.match(merged, new RegExp('^ {4}name: ' + MERGED_JOB + '$', 'm'));
  assert.match(merged, new RegExp('^ {6}- name: ' + MERGED_STEP + '$', 'm'));
  assert.match(ci.split('\n  seal-start:\n')[1].split('runs-on')[0], /\bmerged\b/);
});

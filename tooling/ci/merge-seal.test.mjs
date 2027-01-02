import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { SHARD_COUNT } from './ci-affected.mjs';
import {
  areas,
  changedSince,
  editedEntries,
  judgeCi,
  judgeJourneys,
  judgePull,
  listed,
  judgeReview,
  judgeStaleMain,
  mainReference,
  needsReviewPass,
  post,
  redsOnMain,
  stay,
  steplessReds,
} from './merge-seal.mjs';
import { findModels, trackedFiles } from './model-check.mjs';
import { readReport } from './journey-verdict.mjs';
import { repairs } from './seal-repair.mjs';
import { building } from './phase.mjs';

const done = { id: 1, status: 'completed' };
const job = (name, conclusion = 'success', id = 1) => ({ id, name, conclusion });
const BASE = [
  'Affected tests',
  'Doctrine gates',
  'Rules from main',
  'Typecheck & build',
  'Gitleaks',
  'Dependency audit',
  ...[1, 2, 3, 4].map((n) => `Tooling tests (${n}/4)`),
].map((name) => job(name));
const ci = (files, jobs) => judgeCi({ run: done, files, jobs }).state;

// Catches: a commit whose CI is red, unfinished or never ran a job the change needs merging.
test('CI: green only when every job the change needs ran and none is red', () => {
  assert.equal(ci(['docs/a.md'], BASE), 'pass');
  assert.equal(judgeCi({ run: null, files: [], jobs: [] }).state, 'wait');
  assert.equal(judgeCi({ run: { status: 'in_progress' }, files: [], jobs: [] }).state, 'wait');
  for (const { name } of BASE) {
    assert.equal(
      ci(
        ['docs/a.md'],
        BASE.filter((j) => j.name !== name),
      ),
      'fail',
      `${name} never ran`,
    );
    for (const end of ['failure', 'cancelled', 'timed_out', null])
      assert.equal(ci(['docs/a.md'], [...BASE, job(name, end, 2)]), 'fail', `${name} ended ${end}`);
    assert.equal(ci(['docs/a.md'], [...BASE, job(name, 'skipped', 2)]), 'fail', `${name} was skipped`);
  }
  const noTooling = BASE.filter((j) => !j.name.startsWith('Tooling'));
  assert.equal(ci(['docs/a.md'], noTooling), 'fail', 'no tooling test ran');
  assert.equal(ci(['docs/a.md'], [...noTooling, job('Tooling tests (1/2)'), job('Tooling tests (2/2)')]), 'pass');
  assert.equal(ci(['docs/a.md'], [...noTooling, job('Tooling tests (2/2)')]), 'fail', 'one of its groups never ran');
  const gates = (steps) => noTooling.map((j) => (j.name === 'Doctrine gates' ? { ...j, steps } : j));
  assert.equal(ci(['docs/a.md'], gates([{ name: 'Tooling tests', conclusion: 'success' }])), 'pass', 'a step of the gates');
  for (const conclusion of ['skipped', 'failure', null])
    assert.equal(ci(['docs/a.md'], gates([{ name: 'Tooling tests', conclusion }])), 'fail', `the step ended ${conclusion}`);
  assert.equal(ci(['docs/a.md'], [...BASE, job('A job nobody listed', 'failure')]), 'fail');
  const apps = 'Typecheck & build (apps)';
  assert.equal(ci(['docs/a.md'], [...BASE, job(apps)]), 'pass');
  for (const end of ['failure', 'skipped', null])
    assert.equal(ci(['docs/a.md'], [...BASE, job(apps, end)]), 'fail', `the apps ended ${end}`);
  const service = ['services/svc-pay/src/a.ts'];
  assert.equal(ci(service, BASE), 'fail', 'its unit tests never ran');
  assert.equal(ci(service, [...BASE, job('Tests (1/2)'), job('Tests (2/2)')]), 'pass');
  const rust = [job('Rust (clippy & guards)'), job('Rust (rest)')];
  assert.equal(ci(['crates/svc-tax/src/lib.rs'], BASE), 'fail', 'its Rust never ran');
  assert.equal(ci(['crates/svc-tax/src/lib.rs'], [...BASE, ...rust]), 'pass');
  for (const one of rust) assert.equal(ci(['crates/svc-tax/src/lib.rs'], [...BASE, one]), 'fail', `only ${one.name} ran`);
  // Catches: a change to a modelled service merging with its model never checked.
  const modelled = ['services/svc-ws/src/a.ts'];
  assert.equal(ci(modelled, [...BASE, job('Tests (1/1)')]), 'fail', 'its model was never checked');
  assert.equal(ci(modelled, [...BASE, job('Tests (1/1)'), job('Model check', 'skipped')]), 'fail', 'its model was skipped');
  assert.equal(ci(modelled, [...BASE, job('Tests (1/1)'), job('Model check')]), 'pass');
  const shards = Array.from({ length: SHARD_COUNT }, (_, i) => job(`Tests (${i + 1}/${SHARD_COUNT})`));
  const everything = [...BASE, job('Model check'), ...shards, ...rust];
  assert.equal(ci(null, everything), 'pass', 'files that could not be listed need every job');
  for (const { name } of everything) {
    const others = everything.filter((j) => j.name !== name);
    assert.equal(ci(null, others), 'fail', `${name} never ran`);
    assert.equal(ci(null, [...others, job(name, 'failure')]), 'fail', `${name} is red`);
  }
  const next = ['apps/customer/src/next/live/act.ts'];
  assert.equal(ci(next, BASE), 'fail', "the new front's own tests never ran");
  assert.equal(ci(next, [...BASE, job('Tests (next)')]), 'pass');
  assert.equal(
    ci(
      null,
      everything.filter((j) => j !== shards[3]),
    ),
    'fail',
  );
  // Catches: a change that takes tests out held for ever, because its run is split into fewer groups than main's.
  const others = everything.filter((j) => !shards.includes(j));
  const fewer = Array.from({ length: SHARD_COUNT - 1 }, (_, i) => job(`Tests (${i + 1}/${SHARD_COUNT - 1})`));
  assert.equal(ci(null, [...others, ...fewer]), 'pass');
  assert.equal(ci(null, [...others, ...fewer.slice(1)]), 'fail', 'one of its own groups never ran');
  assert.equal(ci(null, others), 'fail', 'no group ran');
});

// Catches: a folder of ours that none of the three build jobs type-checks and builds.
test('CI builds in three jobs, and each folder belongs to exactly one', () => {
  const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  const folders = (text) => text.match(/[a-z]+(?=\/\*)/g);
  const ci = read('.github/workflows/ci.yml');
  const left = new Map([...ci.matchAll(/ (\w+)\) others=\(([^)]*)\)/g)].map(([, part, list]) => [part, folders(list)]));
  const jobs = [...ci.matchAll(/name: Typecheck & build(?: \(\w+\))?\n(?: {4}.*\n)*? {4}env: \{ PART: (\w+) \}\n/g)].map(
    ([, part]) => part,
  );
  assert.deepEqual([...left.keys()].sort(), jobs.sort());
  for (const folder of new Set(folders(read('pnpm-workspace.yaml'))))
    assert.equal(jobs.filter((part) => !left.get(part).includes(folder)).length, 1, folder);
});

// Catches: a review's FAIL waved through by a re-run, or a change to a check merging with no PASS.
test('the review: a FAIL stands, and a change to the checks, the screens or a journey test needs a PASS', () => {
  const review = (verdict, over = {}) => ({
    name: 'CI review',
    status: 'completed',
    steps: [{ name: 'Verdict', conclusion: verdict }],
    ...over,
  });
  const judged = (attempts, files = ['services/svc-pay/src/a.ts'], early = true) => judgeReview({ attempts, files, early }).state;
  assert.equal(judged([]), 'wait');
  assert.equal(judged([[review('success')]]), 'pass');
  assert.equal(judged([[review('failure')], [review('success')]]), 'fail');
  assert.equal(judged([[review(null, { status: 'in_progress' })]]), 'wait');
  const silent = [[review('skipped', { conclusion: 'failure' })]];
  assert.equal(judged(silent), 'pass', 'the reviewer was down, and this change does not need its PASS');
  for (const f of [
    'tooling/ci/merge-seal.mjs',
    '.github/workflows/ci.yml',
    'AGENTS.md',
    'apps/customer/tests/real-app/J-ops-console-07.pw.mjs',
    'apps/customer/tests/real-app/next-front-venue.pw.mjs',
    'apps/customer/src/features/pay/screen/Pay.tsx',
  ]) {
    assert.ok(needsReviewPass([f]), f);
    assert.equal(judged(silent, [f]), 'wait', f);
  }
  assert.equal(judged(silent, null), 'wait', 'files that could not be listed');

  // Catches: once real money moves, a change to what moves it, signs it or lets somebody in merging while the reviewer is down.
  for (const f of [
    'crates/svc-ledger/src/posting.rs',
    'packages/ledger-client/src/recipes.ts',
    'services/svc-protocol/src/venue/withdraw.ts',
    'services/svc-identity/src/auth/auth-service.ts',
    'services/svc-identity/drizzle/0001.sql',
    'packages/auth/src/scopes.ts',
    'packages/real-money-lock/src/lock.ts',
    'packages/venue-hyperliquid/src/sign.ts',
    'crates/trade-signer/src/lib.rs',
    'services/svc-trade/src/venue/place.ts',
    'services/svc-payout-desk/contracts/PayoutDesk.sol',
    'services/svc-money/src/promises.ts',
    'tooling/host/host.mjs',
  ]) {
    assert.equal(judged(silent, [f]), 'pass', `${f}: as until now`);
    assert.equal(judged(silent, [f], false), 'wait', f);
    assert.equal(judged([[review('success')]], [f], false), 'pass', f);
  }
  for (const f of ['services/svc-academy/src/a.ts', 'services/svc-money/README.md']) assert.equal(judged(silent, [f], false), 'pass', f);
});

// Catches: a change that breaks a critical journey, or claims a step that doesn't pass, merging.
test('the walks: no step it breaks, none left out, and each step the title claims passes', () => {
  const picked = ['J-wallet-01.pw.mjs'];
  const report = (states, ran = picked) => ({ states, ran });
  const red = (step, over = {}) => ({ step, why: 'failed', kind: 'failed', money: false, ...over });
  const judged = (over) => judgeJourneys({ picked, claimed: [], run: done, report: report({}), red: [], ...over }).state;
  assert.equal(judged({}), 'pass');
  assert.equal(judged({ run: null }), 'wait');
  assert.equal(judged({ report: null }), 'fail');
  assert.equal(
    judged({ report: report({}, ['J-wallet-01-custodial.pw.mjs']) }),
    'fail',
    'a walk it needs never ran, though its journey did',
  );
  assert.equal(judged({ picked: [], claimed: ['J-wallet-01#2'] }), 'fail', 'it claims a step no walk tests');
  assert.equal(judged({ claimed: ['J-wallet-01#2'], report: report({ 'J-wallet-01#2': 'failed' }) }), 'fail');
  assert.equal(judged({ claimed: ['J-wallet-01#2'], report: report({ 'J-wallet-01#2': 'passed' }) }), 'pass');
  assert.equal(judged({ red: [red('J-wallet-01#1')] }), 'fail');
  const one = red('J-wallet-01#1');
  const main = (kind) => redsOnMain([{ ...one, kind }]);
  assert.equal(judged({ red: [one], mainRed: main('failed') }), 'pass', 'main has it red the same way');
  assert.equal(judged({ red: [one], mainRed: main('skipped') }), 'fail');
  assert.equal(judged({ red: [one], mainRed: redsOnMain([]) }), 'fail', 'main passes it');
  for (const kind of ['missing', 'passed', 'flaky'])
    assert.equal(judged({ red: [{ ...one, kind }], mainRed: main(kind) }), 'fail', `${kind} on main is no red to share`);
  const entry = { n: 1, money: false };
  const listed = (steps) => [{ id: 'J-wallet-01', steps }];
  for (const [mine, theirs] of [
    [[entry], []],
    [[], [entry]],
    [[{ ...entry, waits: 'the venue' }], [entry]],
  ]) {
    const edited = editedEntries(listed(mine), listed(theirs));
    assert.equal(judged({ red: [one], edited, mainRed: main('failed') }), 'fail', 'it edits the entry of that very step');
  }
  assert.equal(editedEntries(listed([entry]), listed([{ ...entry }])).size, 0);
});

// Catches: a money walk whose tests carry no step number failing unseen, because the verdict on steps never reads them.
test('a failing test without a step number holds the change, unless main fails it the same way', () => {
  const file = 'J-wallet-01-custodial.pw.mjs';
  const read = (status) =>
    readReport({
      suites: [{ file, specs: [{ title: 'the pickers match', file, tests: [{ status, results: [{ error: { message: 'no' } }] }] }] }],
    });
  const reds = (status) => steplessReds(read(status), [file]);
  const judged = (mine, mains) =>
    judgeJourneys({ picked: [file], claimed: [], run: done, report: read(mine), red: reds(mine), mainRed: redsOnMain(reds(mains)) }).state;
  assert.equal(judged('expected', 'expected'), 'pass');
  assert.equal(judged('unexpected', 'expected'), 'fail');
  assert.equal(judged('skipped', 'expected'), 'fail');
  assert.equal(judged('unexpected', 'unexpected'), 'pass');
  assert.equal(judged('unexpected', 'skipped'), 'fail');
  assert.deepEqual(steplessReds(read('unexpected'), ['J-wallet-01.pw.mjs']), [], 'a walk it does not wait for');
});

// Catches: a pull request that breaks a step merging because a later main broke it too, or because main lost a shard.
test("main's run to judge against: the newest whole one the commit holds, else the newest whole one", async () => {
  const run = (id) => ({
    id,
    head_sha: `m${id}`,
    head_branch: 'main',
    event: 'push',
    conclusion: 'failure',
    head_repository: { full_name: 'o/r' },
  });
  const report = (status, title = 'J-wallet-01 #1', file = 'J-wallet-01.pw.mjs') => ({
    suites: [{ file, specs: [{ title, file, tests: [{ status }] }] }],
  });
  const asked = async (reports, held) => {
    const ids = Object.keys(reports).map(Number);
    const main = await mainReference({
      repo: 'o/r',
      head: 'h',
      journeys: new Set(['J-wallet-01']),
      io: {
        get: async () => ({ workflow_runs: ids.sort((a, b) => b - a).map(run) }),
        holds: async (_, sha) => held.includes(Number(sha.slice(1))),
      },
      download: (_, id) => reports[id],
    });
    return main?.states['J-wallet-01#1'];
  };
  const [red, green] = [report('unexpected'), report('expected')];
  const lost = report('expected', 'J-home-ia-01 #1', 'J-home-ia-01.pw.mjs');
  assert.equal(await asked({ 3: red, 2: green, 1: red }, [1, 2]), 'passed', 'the one it holds, though the newest is red');
  assert.equal(await asked({ 3: red, 2: lost, 1: green }, [1, 2]), 'passed', 'a run that lost the shard is passed over');
  assert.equal(await asked({ 3: lost, 2: red }, []), 'failed', 'it holds none: the newest whole one');
  assert.equal(await asked({ 3: lost, 2: null }, [2, 3]), undefined);
});

// Catches: two changes to one file, or to one money service, each green alone, merging untested together; and a finished
// change checked again because something else changed (the owner, 22 Dec 2026, project-state#5338).
test('main moved: only the same file holds a change, and for money, sign-in and permissions the code around it', async () => {
  const main =
    (filename, ahead_by = 1) =>
    async () => ({ ahead_by, files: filename ? [{ filename }] : [] });
  const judged = async (files, compare) => (await judgeStaleMain({ head: 'h', files, compare, early: false })).state;
  const mine = ['services/svc-pay/src/a.ts'];
  assert.equal(await judged(mine, main(null, 0)), 'pass');
  assert.equal(await judged(mine, main('services/svc-pay/src/b.ts')), 'fail', 'money: the same service');
  assert.equal(await judged(mine, main('crates/svc-pay/src/b.rs')), 'fail', 'the same service in Rust');
  assert.equal(await judged(mine, main('services/svc-trade/src/b.ts')), 'pass');
  const care = {
    'packages/auth/src/a.ts': 'packages/auth/src/b.ts',
    'services/svc-edge/src/a.ts': 'services/svc-edge/src/b.ts',
    'apps/customer/src/features/session/a.ts': 'apps/customer/src/features/session/b.ts',
    'crates/svc-ledger/src/a.rs': 'crates/svc-ledger/src/b.rs',
    'crates/svc-bank/src/loans/a.rs': 'crates/svc-bank/src/cards/b.rs',
  };
  for (const [ours, theirs] of Object.entries(care)) assert.equal(await judged([ours], main(theirs)), 'fail', ours);
  for (const ours of ['services/svc-support/src/a.ts', 'apps/customer/src/features/markets/a.tsx']) {
    assert.equal(await judged([ours], main(ours.replace(/[^/]+$/, 'b.ts'))), 'pass', `beside ${ours}`);
    assert.equal(await judged([ours], main(ours)), 'fail', `${ours} itself`);
  }
  for (const ours of ['tooling/ci/a.mjs', 'tooling/scripts/local-test-stack.mjs', 'package.json', 'docs/a.md'])
    assert.equal(await judged([ours], main(ours)), 'pass', `${ours} is no product code`);
  // GitHub cuts the list at 300 files. The whole trees then say what moved, or the change is not judged at all.
  const cut = (moved, truncated = false) => ({
    repo: 'o/r',
    base: 'h',
    head: 'main',
    get: async (path) => {
      if (path.includes('/compare/'))
        return { ahead_by: 2, files: Array(300).fill({ filename: 'docs/a.md' }), merge_base_commit: { sha: 'old' } };
      const blob = (name, sha) => ({ type: 'blob', mode: '100644', path: name, sha });
      const same = [{ type: 'tree', path: 'services', sha: path }, blob('services/svc-pay/src/a.ts', '1')];
      return { truncated, tree: [...same, ...moved.map((name) => blob(name, path.includes('/main?') ? '2' : '1'))] };
    },
  });
  const big = (...args) => judged(mine, () => changedSince(cut(...args)));
  assert.equal(await big(['services/svc-trade/src/b.ts']), 'pass', 'a big clean-up elsewhere');
  assert.equal(await big(['services/svc-pay/src/b.ts']), 'fail', 'a big clean-up here too');
  await assert.rejects(big(['services/svc-trade/src/b.ts'], true), /could not be listed whole/);
  assert.equal(await judged(null, main('docs/a.md')), 'fail', 'files that could not be listed');
  assert.deepEqual([...areas(['docs/a.md', 'services/svc-pay/src/a.test.ts'])], []);
  // Until the launch main may move in the very same file: git's own conflict is all that sends a change round again.
  const early = await judgeStaleMain({ head: 'h', files: mine, compare: main(mine[0]), early: true });
  assert.equal(early.state, 'pass');
});

test('the verdict is written on the commit, and a waiting one is finished rather than doubled', async () => {
  const calls = [];
  const said = [];
  const call = (open) => async (method, path, body) => {
    calls.push([method, path, body?.conclusion ?? body?.status]);
    return { check_runs: open };
  };
  const say = (state, open) => post({ repo: 'o/r', sha: 's', verdict: { state, parts: [] }, runUrl: 'u', call: call(open) });
  await say('wait', []);
  await say('pass', [{ id: 7, status: 'in_progress' }]);
  await say('fail', []);
  await post({
    repo: 'o/r',
    sha: 's',
    verdict: { state: 'pass', parts: [], counted: ['10.1', '20.2'] },
    runUrl: 'u',
    call: async (method, path, body) => (method === 'POST' && said.push(body.external_id), { check_runs: [] }),
  });
  assert.deepEqual(said, ['10.1 20.2'], 'it says which finished runs it was judged with');
  assert.deepEqual(
    calls.filter(([m]) => m !== 'GET'),
    [
      ['POST', '/repos/o/r/check-runs', 'in_progress'],
      ['PATCH', '/repos/o/r/check-runs/7', 'success'],
      ['POST', '/repos/o/r/check-runs', 'failure'],
    ],
  );
});

// Catches: the seal's repair path letting in a change to anything else, or one that CI, the review or the factory switch stops.
test('a repair of the seal passes alone, on green CI, a PASS and a running factory only', async () => {
  const ask = ({ files = ['tooling/ci/merge-seal.mjs'], ci = 'success', verdicts = ['success'], factory = 'run\n', writes = false } = {}) =>
    repairs({
      repo: 'o/r',
      pull: { number: 1, head: { sha: 's' } },
      asksToWriteChecks: () => writes,
      get: async (path) => {
        if (path.includes('/files')) return files.map((filename) => ({ filename }));
        if (path.includes('/FACTORY')) return { content: Buffer.from(factory).toString('base64') };
        if (path.includes('/ci.yml/')) return { workflow_runs: [{ id: 1, status: 'completed', conclusion: ci }] };
        if (path.includes('/ci-review.yml/')) return { workflow_runs: [{ id: 2, run_attempt: verdicts.length }] };
        const n = Number(/attempts\/(\d+)/.exec(path)[1]);
        return { jobs: [{ name: 'CI review', steps: [{ name: 'Verdict', conclusion: verdicts[n - 1] }] }] };
      },
    });
  assert.equal(await ask(), true);
  assert.equal(await ask({ files: ['tooling/ci/merge-seal.mjs', 'services/svc-pay/src/a.ts'] }), false);
  assert.equal(await ask({ files: ['tooling/ci/journey-verdict.mjs'] }), false);
  assert.equal(await ask({ ci: 'failure' }), false);
  assert.equal(await ask({ verdicts: ['failure', 'success'] }), false, 'one FAIL stands');
  assert.equal(await ask({ verdicts: ['skipped'] }), false);
  assert.equal(await ask({ factory: 'pause\n' }), false);
  assert.equal(await ask({ files: ['.github/workflows/merge-seal.yml'] }), true);
  assert.equal(await ask({ files: ['.github/workflows/merge-seal.yml'], writes: true }), false);
});

// Catches: judgePull serializing files/CI/review fetches, dropping errors from pre-started promises, or calling git/trees in building phase.
test('judgePull starts files, CI, and review fetches concurrently and fails closed when a pre-started fetch rejects', async () => {
  const started = [];
  let releaseFiles;
  const filesReady = new Promise((r) => (releaseFiles = r));
  const reviewJob = { name: 'CI review', status: 'completed', steps: [{ name: 'Verdict', conclusion: 'success' }] };
  const treesCalled = [];
  const io = {
    files: async () => {
      started.push('files');
      await filesReady;
      return ['docs/a.md'];
    },
    runs: async (workflow) => {
      started.push(`runs:${workflow}`);
      if (workflow === 'ci.yml') return [{ id: 10, status: 'completed' }];
      if (workflow === 'ci-review.yml') return [{ id: 20, run_attempt: 2, status: 'in_progress', check_suite_id: 21 }];
      return [];
    },
    jobs: async (run, attempt) => {
      started.push(`jobs:${run.id}:${attempt ?? 0}`);
      return run.id === 10 ? BASE : [reviewJob];
    },
    get: async (path) => {
      treesCalled.push(path);
      return { truncated: false, tree: [] };
    },
    compare: async () => ({ ahead_by: 0, files: [] }),
  };

  // Start judgePull and verify ci.yml & ci-review.yml runs begin before io.files resolves.
  const verdictP = judgePull({
    repo: 'o/r',
    pull: { number: 1, head: { sha: 'a'.repeat(40) } },
    io,
    token: 't',
    switchCheck: async () => null,
  });
  await new Promise((r) => setImmediate(r));
  assert.ok(started.includes('files'));
  assert.ok(started.includes('runs:ci.yml'), 'CI runs fetch starts before files resolves');
  assert.ok(started.includes('runs:ci-review.yml'), 'CI review runs fetch starts before files resolves');
  releaseFiles();
  const verdict = await verdictP;
  assert.equal(verdict.state, 'pass');
  assert.deepEqual(
    verdict.parts.map((p) => p.state),
    ['pass', 'pass', 'pass', 'pass', 'pass', 'pass'],
  );
  assert.deepEqual([verdict.counted, verdict.running], [['10.1'], [21]], 'the runs it was judged with, and the ones still going');
  if (building) assert.deepEqual(treesCalled, [], 'building phase skips git/trees API call for journeys');

  // Pre-started CI or review fetch rejection fails closed without an unhandled rejection.
  const failingIo = {
    ...io,
    files: async () => ['docs/a.md'],
    runs: async (workflow) => {
      if (workflow === 'ci.yml') throw new Error('HTTP 502');
      return [{ id: 20, run_attempt: 1 }];
    },
  };
  const failed = await judgePull({
    repo: 'o/r',
    pull: { number: 1, head: { sha: 'a'.repeat(40) } },
    io: failingIo,
    token: 't',
    switchCheck: async () => null,
  });
  assert.equal(failed.state, 'fail');
  assert.equal(failed.parts[0].state, 'fail');
  assert.match(failed.parts[0].why, /HTTP 502/);

  // Concurrent review-attempt job fetches are capped (<= 4 in flight) to avoid GitHub secondary rate limits.
  let inFlight = 0;
  let maxInFlight = 0;
  const seenAttempts = [];
  const burstIo = {
    ...io,
    files: async () => ['docs/a.md'],
    runs: async (workflow) => {
      if (workflow === 'ci.yml') return [{ id: 10, status: 'completed' }];
      if (workflow === 'ci-review.yml') return [{ id: 20, run_attempt: 7 }];
      return [];
    },
    jobs: async (run, attempt) => {
      if (run.id === 10) return BASE;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setImmediate(r));
      seenAttempts.push(attempt);
      inFlight -= 1;
      return [reviewJob];
    },
  };
  const burst = await judgePull({
    repo: 'o/r',
    pull: { number: 1, head: { sha: 'a'.repeat(40) } },
    io: burstIo,
    token: 't',
    switchCheck: async () => null,
  });
  assert.equal(burst.state, 'pass');
  assert.equal(seenAttempts.length, 7);
  assert.ok(maxInFlight <= 4, `expected <= 4 concurrent attempt fetches, got ${maxInFlight}`);
});

// Catches: a green change that waited for ever, because GitHub's list of its runs was empty when the seal was asked again (#19605).
test('an empty list of runs is read again when the seal is asked again, and only then', async () => {
  const ask = async (lists, again) => {
    const waits = [];
    let reads = 0;
    const runs = await listed(async () => (reads++, lists.shift() ?? []), { again, sleep: async (ms) => waits.push(ms) });
    return { ids: runs.map((r) => r.id), reads, waits: waits.length };
  };
  assert.deepEqual(await ask([[], [], [{ id: 1 }]], true), { ids: [1], reads: 3, waits: 2 });
  assert.deepEqual(await ask([[{ id: 1 }]], true), { ids: [1], reads: 1, waits: 0 });
  assert.deepEqual(await ask([[], [{ id: 1 }]], false), { ids: [], reads: 1, waits: 0 }, 'a change that just opened may have none yet');
  assert.deepEqual(await ask([], true), { ids: [], reads: 5, waits: 4 }, 'one that stays empty is not made up');
  await assert.rejects(
    listed(async () => Promise.reject(new Error('HTTP 502')), { again: true, sleep: async () => {} }),
    /HTTP 502/,
  );
});

// Catches: a seal that comes only after two more machines have started, one that leaves before CI has ended, and one that never leaves.
test('a verdict that waits is given again as soon as a run it waits for has ended, and is left when nothing can change it', async () => {
  const follow = async (verdicts, lists = []) => {
    let clock = 0;
    let looks = 0;
    const rounds = [];
    const state = await stay({
      judge: async (round) => (rounds.push(round), verdicts.length > 1 ? verdicts.shift() : verdicts[0]),
      suites: async () => {
        looks += 1;
        const list = lists.length > 1 ? lists.shift() : lists[0];
        if (list === 'unreadable') throw new Error('HTTP 502');
        return Object.entries(list).map(([id, status]) => ({ id: Number(id), status }));
      },
      now: () => clock,
      sleep: async (ms) => (clock += ms),
    });
    return { state, rounds: rounds.length, looks, seconds: clock / 1000 };
  };
  const stillFor = (...running) => ({ state: 'wait', running });
  const going = { 7: 'in_progress', 8: 'in_progress', 9: 'completed' };
  const review = { ...going, 8: 'completed' };
  const all = { ...review, 7: 'completed' };

  assert.deepEqual(await follow([{ state: 'pass' }]), { state: 'pass', rounds: 1, looks: 0, seconds: 0 });
  assert.deepEqual(
    await follow([stillFor(7, 8), stillFor(7), { state: 'pass' }], [going, going, review, review, all]),
    { state: 'pass', rounds: 3, looks: 5, seconds: 10 },
    'a round after the review, a round after CI, and none for a run that had ended before',
  );
  assert.equal((await follow([stillFor(7, 8), { state: 'fail' }], [review])).state, 'fail', 'a failed review ends it while CI still runs');
  assert.deepEqual(
    await follow([stillFor(7), stillFor(7), { state: 'pass' }], [all]),
    { state: 'pass', rounds: 3, looks: 2, seconds: 4 },
    'the list of runs may lag behind the end of one',
  );
  assert.deepEqual(await follow([stillFor()]), { state: 'wait', rounds: 4, looks: 0, seconds: 6 }, 'nothing runs that could change it');
  assert.deepEqual(await follow([stillFor(7)], ['unreadable']), { state: 'wait', rounds: 1, looks: 1, seconds: 2 });
  const hung = await follow([stillFor(7)], [going]);
  assert.equal(hung.state, 'wait');
  assert.ok(hung.seconds > 1200 && hung.seconds < 1210, `${hung.seconds} s for a run that hangs`);
});

// Catches: merge-seal.yml sparse-checkout omitting a file that merge-seal.mjs, model-check.mjs, test-shards.mjs, workflow-writes.mjs or outsideReaders() read from disk.
test('merge-seal.yml sparse-checkout covers every file the seal reads from disk', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const yml = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const block = /sparse-checkout:\s*\|\n((?: {12}.+\n)+)/.exec(yml)?.[1];
  assert.ok(block, 'merge-seal.yml defines a sparse-checkout list');
  const patterns = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const toRe = (pat) => {
    const dir = pat.endsWith('/');
    const body = (pat.startsWith('/') ? pat.slice(1) : pat).replace(/\/$/, '');
    const re = body
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\//g, '\0')
      .replace(/\*/g, '[^/]*')
      .replace(/\0/g, '(?:.*/)?');
    return new RegExp(`^${re}${dir ? '/.*' : '$'}`);
  };
  const matchers = patterns.map(toRe);
  const covered = (path) => matchers.some((re) => re.test(path));

  const files = trackedFiles(root);
  const { models } = findModels(root, files);
  const required = [
    'tooling/ci/merge-seal.mjs',
    'tooling/ci/test-seconds.json',
    'tooling/ci/test-read-edges.json',
    'docs/roadmap/journeys.json',
    '.github/workflows/merge-seal/package.json',
    '.github/workflows/merge-seal/package-lock.json',
    ...files.filter((f) => /^crates\/[^/]+\/Cargo\.toml$/.test(f)),
    ...files.filter((f) => /^(?:apps|services|packages)\/[^/]+\/package\.json$/.test(f)),
    ...files.filter((f) => /^(?:apps|services|packages)\/.*\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f)),
    ...models.flatMap((m) => files.filter((f) => f.startsWith(`${m.dir}/`) && f.endsWith('COVERS.md'))),
  ];
  const missing = required.filter((f) => !covered(f));
  assert.deepEqual(missing, [], `merge-seal.yml sparse-checkout leaves out: ${missing.slice(0, 5).join(', ')}`);
});

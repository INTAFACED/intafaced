import assert from 'node:assert/strict';
import test from 'node:test';
import { SHARD_COUNT } from './ci-affected.mjs';
import {
  areas,
  changedSince,
  editedEntries,
  judgeCi,
  judgeJourneys,
  judgeReview,
  judgeStaleMain,
  mainReference,
  needsReviewPass,
  post,
  pureRevert,
  redsOnMain,
  steplessReds,
} from './merge-seal.mjs';
import { readReport } from './journey-verdict.mjs';
import { repairs } from './seal-repair.mjs';

const done = { id: 1, status: 'completed' };
const job = (name, conclusion = 'success', id = 1) => ({ id, name, conclusion });
const BASE = [
  'Affected tests',
  'Doctrine gates',
  'Rules from main',
  'Typecheck & build',
  'Gitleaks',
  'Dependency audit',
  'Model check',
  'Money browser checks',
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
  assert.equal(ci(['docs/a.md'], [...BASE, job('A job nobody listed', 'failure')]), 'fail');
  const service = ['services/svc-pay/src/a.ts'];
  assert.equal(ci(service, BASE), 'fail', 'its unit tests never ran');
  assert.equal(ci(service, [...BASE, job('Tests (1/2)'), job('Tests (2/2)')]), 'pass');
  assert.equal(ci(['crates/svc-tax/src/lib.rs'], BASE), 'fail', 'its Rust never ran');
  const shards = Array.from({ length: SHARD_COUNT }, (_, i) => job(`Tests (${i + 1}/${SHARD_COUNT})`));
  const everything = [...BASE, ...shards, job('Rust'), job('Look gate / Look (1)'), job('Money rooms (1/4)')];
  assert.equal(ci(null, everything), 'pass', 'files that could not be listed need every job');
  // Catches: a changed screen merging without the money, sign-in and desk screens' own browser checks.
  const noRooms = everything.slice(0, -1);
  for (const file of ['packages/ui/src/theme.ts', 'apps/customer/src/shared/api.ts', 'apps/customer/tests/demo-world/page.mjs']) {
    assert.equal(ci([file], noRooms), 'fail', file);
    assert.equal(ci([file], everything), 'pass', file);
  }
  assert.equal(ci(null, noRooms), 'fail');
  for (const file of ['apps/customer/tests/real-app/J-identity-01.pw.mjs', 'apps/customer/src/shared/api.test.ts'])
    assert.equal(ci([file], noRooms), 'pass', `none of them loads ${file}`);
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

// Catches: a review's FAIL waved through by a re-run, or a change to a check merging with no PASS.
test('the review: a FAIL stands, and a change to the checks, the screens or a journey test needs a PASS', () => {
  const review = (verdict, over = {}) => ({
    name: 'CI review',
    status: 'completed',
    steps: [{ name: 'Verdict', conclusion: verdict }],
    ...over,
  });
  const judged = (attempts, files = ['services/svc-pay/src/a.ts']) => judgeReview({ attempts, files }).state;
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
    'apps/customer/tests/real-app/J-wallet-01.pw.mjs',
    'apps/customer/src/features/pay/screen/Pay.tsx',
  ]) {
    assert.ok(needsReviewPass([f]), f);
    assert.equal(judged(silent, [f]), 'wait', f);
  }
  assert.equal(judged(silent, null), 'wait', 'files that could not be listed');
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
  assert.equal(judged({ red: [{ step: '(input)', why: 'x', money: true }], mainRed: main('failed') }), 'fail', 'an unreadable list');
  const aside = new Set(['J-wallet-01#1']);
  assert.equal(judged({ red: [red('J-wallet-01#1')], aside }), 'pass');
  assert.equal(judged({ red: [red('J-wallet-01#1', { money: true })], aside }), 'fail', 'a money step is never set aside');
  assert.equal(judged({ red: [red('J-wallet-01#1')], aside, changed: new Set(['J-wallet-01']) }), 'fail', 'it changes that very test');
  const entry = { step: 'J-wallet-01#1', state: 'unbuilt', money: false };
  for (const [mine, theirs] of [
    [[entry], []],
    [[], [entry]],
    [[{ ...entry, money: true }], [entry]],
  ]) {
    const edited = editedEntries({ steps: mine }, { steps: theirs });
    assert.equal(judged({ red: [one], edited, aside, mainRed: main('failed') }), 'fail', 'it edits the entry of that very step');
  }
  assert.equal(editedEntries({ steps: [entry] }, { steps: [{ ...entry }] }).size, 0);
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
    const { main } = await mainReference({
      repo: 'o/r',
      head: 'h',
      journeys: new Set(['J-wallet-01']),
      io: {
        get: async () => ({ workflow_runs: ids.sort((a, b) => b - a).map(run) }),
        holds: async (_, sha) => held.includes(Number(sha.slice(1))),
      },
      download: (_, id, name) => (name === 'report.json' ? reports[id] : null),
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
// change checked again because something else changed (Nino, 22 Dec 2026, project-state#5338).
test('main moved: only the same file holds a change, and for money, sign-in and permissions the code around it', async () => {
  const main =
    (filename, ahead_by = 1) =>
    async () => ({ ahead_by, files: filename ? [{ filename }] : [] });
  const judged = async (files, compare) => (await judgeStaleMain({ head: 'h', files, compare })).state;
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
  for (const ours of ['services/svc-academy/src/a.ts', 'apps/customer/src/features/markets/a.tsx']) {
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
});

// Catches: a hand-made branch passing as the automatic revert, which skips the journeys.
test('an automatic revert skips the journeys only when it undoes one whole commit and main left its files alone', async () => {
  const sha = 'a'.repeat(40);
  const pull = {
    number: 9,
    user: { login: 'intafaced-mac-agents[bot]', type: 'Bot' },
    head: { ref: `revert/auto-${sha.slice(0, 10)}`, sha: 'head' },
  };
  const files = ['services/svc-pay/src/a.ts'];
  const io = (moved = [], message = `Revert\n\nThis reverts commit ${sha}.`) => ({
    repo: 'o/r',
    files,
    get: async (path) =>
      path.includes('/pulls/')
        ? [{ commit: { message } }]
        : { parents: [{ sha: 'before' }], files: files.map((filename) => ({ filename })) },
    compare: async () => ({ files: moved.map((filename) => ({ filename })) }),
  });
  assert.equal((await pureRevert({ pull, ...io() }))?.state, 'pass');
  assert.equal(await pureRevert({ pull, ...io(files) }), null);
  assert.equal(await pureRevert({ pull, ...io([], 'something else') }), null);
  assert.equal(await pureRevert({ pull, ...io(), files: [...files, 'services/svc-pay/src/b.ts'] }), null);
  assert.equal(await pureRevert({ pull: { ...pull, user: { login: 'someone', type: 'User' } }, ...io() }), null);
});

test('the verdict is written on the commit, and a waiting one is finished rather than doubled', async () => {
  const calls = [];
  const call = (open) => async (method, path, body) => {
    calls.push([method, path, body?.conclusion ?? body?.status]);
    return { check_runs: open };
  };
  const say = (state, open) => post({ repo: 'o/r', sha: 's', verdict: { state, parts: [] }, runUrl: 'u', call: call(open) });
  await say('wait', []);
  await say('pass', [{ id: 7, status: 'in_progress' }]);
  await say('fail', []);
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  commitReaches,
  culpritOf,
  failingSteps,
  isAutoRevert,
  narrow,
  REAL_APP,
  redRunOf,
  REFRESH_MAX,
  refreshWhy,
  refuseRevert,
  revertBody,
  revertMergePull,
  revertSteps,
  revertTitle,
  settleNotes,
  spentWhy,
} from './journeys-revert.mjs';
import * as revert from './journeys-revert.mjs';

const spec = (title, ...statuses) => ({ title, file: 'J-a-01.pw.mjs', tests: statuses.map((status) => ({ status })) });
const report = (...specs) => ({ suites: [{ title: 'J-a-01.pw.mjs', file: 'J-a-01.pw.mjs', specs }] });
const A = 'a'.repeat(40);

test('a step that passed and now fails on every try starts a revert; a pass on the retry, or a step already red, starts none', () => {
  const pass = report(spec('J-a-01 #1 x', 'expected'), spec('J-a-01 #2 y', 'expected'));
  const red = report(spec('J-a-01 #1 x', 'expected'), spec('J-a-01 #2 y', 'unexpected'));
  const flaky = report(spec('J-a-01 #1 x', 'expected'), spec('J-a-01 #2 y', 'flaky'));
  assert.deepEqual(revertSteps(pass, red), ['J-a-01#2']);
  for (const [before, now] of [
    [pass, flaky],
    [pass, pass],
    [red, red],
  ])
    assert.deepEqual(revertSteps(before, now), []);
  const older = report(spec('J-a-01 #1 x', 'expected'));
  assert.deepEqual(revertSteps(older, red, new Set(['J-a-01.pw.mjs'])), ['J-a-01#2'], 'a new step that fails on its first run on main');
  assert.deepEqual(revertSteps(older, red, new Set(['J-a-01.pw.mjs']), new Set(['J-a-01#2'])), [], 'the run before left it out as red');
  assert.deepEqual(revertSteps(older, red, null), [], 'the compare was not read');
});

test('a commit is a candidate when it changed the running app or a failing journey, and never for documents, tests or tools', () => {
  const reaches = (path) => commitReaches([path], ['J-a-01.pw.mjs']).reaches;
  for (const path of [
    'services/svc-x/src/a.ts',
    'crates/svc-x/src/lib.rs',
    'apps/customer/src/app/routes.ts',
    'packages/ui/src/index.ts',
    'pnpm-lock.yaml',
    'docker-compose.yml',
    'tooling/scripts/local-test-stack.mjs',
    'tooling/scripts/journey-world.mjs',
    'tooling/scripts/owner-settings.mjs',
    'tooling/profiles/test-owner-values/bank.json',
    'tooling/infra/postgres-init/01.sql',
    'tooling/ci/journey-shard.sh',
    'tooling/ci/brand-scan.mjs',
    'services/svc-trade/fixtures/btc-usdt-swap.TEST.json',
    '.github/actions/test-infra/action.yml',
    'tooling/a-new-folder/x.mjs',
    `${REAL_APP}harness/session.mjs`,
    `${REAL_APP}J-a-01.pw.mjs`,
  ])
    assert.equal(reaches(path), true, path);
  for (const path of [
    'docs/a.md',
    'services/svc-x/README.md',
    'services/svc-x/src/a.test.ts',
    'tooling/ci/gates.mjs',
    `${REAL_APP}J-b-02.pw.mjs`,
  ])
    assert.equal(reaches(path), false, path);
  assert.deepEqual(narrow(['x', 'y'], (sha) => ({ reaches: sha === 'y', why: '' })).probe, ['y']);
  assert.match(narrow(['x'], () => ({ reaches: false, why: '' })).none, /^no commit in the range/);
});

test('never reverted by itself: a revert, a merge commit, a workflow change', () => {
  const ok = { subject: 'feat: x (#1)', parents: 1, files: ['apps/x.ts'], pr: { number: 1, head: { ref: 'feat/x' } } };
  assert.equal(refuseRevert(ok), null);
  for (const bad of [
    { subject: 'Revert "feat: x" (#2)' },
    { pr: { number: 2, head: { ref: 'revert/auto-abc' } } },
    { parents: 2 },
    { files: ['.github/workflows/ci.yml'] },
  ])
    assert.notEqual(refuseRevert({ ...ok, ...bad }), null, JSON.stringify(bad));
});

test("the revert's own words are read back: its steps, its red run and its culprit", () => {
  const body = revertBody({ repo: 'o/r', sha: A, subject: 's (#7)', prNumber: 7, redRun: 9, steps: ['J-a-01#2'], base: 'main' });
  assert.deepEqual(failingSteps(body), ['J-a-01#2']);
  assert.equal(String(redRunOf(body)), '9');
  assert.ok(A.startsWith(culpritOf(body)));
  const title = revertTitle({ prNumber: 7, sha: A, files: ['apps/x.ts'], redRun: 9 });
  assert.equal(revertMergePull(`${title} (#8)`), 8);
  assert.equal(revertMergePull('Revert "x" (#5)'), null);
});

test('only the factory App opens an automatic revert, and only a red older than main rebases it', () => {
  const pr = {
    draft: false,
    user: { login: 'intafaced-mac-agents[bot]', type: 'Bot' },
    head: { ref: 'revert/auto-2481c93533', repo: { full_name: 'o/r' } },
  };
  const run = { event: 'pull_request', status: 'completed', conclusion: 'failure', run_started_at: '2026-11-12T16:00:00Z', run_number: 1 };
  const why = (over = {}, more = {}) =>
    refreshWhy({ ...pr, ...over }, { repo: 'o/r', mainAt: Date.parse('2026-11-13'), rebased: 0, runs: { 'ci.yml': [run] }, ...more })
      .refresh;
  assert.equal(why(), true);
  assert.equal(why({ user: { login: 'someone', type: 'User' } }), false);
  assert.equal(why({ head: { ...pr.head, repo: { full_name: 'x/y' } } }), false);
  assert.equal(why({}, { mainAt: Date.parse('2026-11-12') }), false);
  assert.equal(why({}, { rebased: REFRESH_MAX }), false);
});

test('a step that passes alone opens one flaky issue and says when it is money; one that fails again is a regression', () => {
  const settle = (back) =>
    settleNotes({
      steps: ['J-a-01#2', 'J-b-01#1', 'J-c-01#1'],
      back,
      sha: A,
      runUrl: 'u',
      redRunUrl: 'https://x/actions/runs/42',
      at: 't',
      money: { 'J-a-01#2': true, 'J-b-01#1': false },
    });
  assert.deepEqual(
    settle(true).map((n) => [n.labels, /<!-- money-flaky: (\S+) -->/.exec(n.body)?.[1] ?? null]),
    [
      [['flaky'], 'J-a-01#2'],
      [['flaky'], null],
      [['flaky'], 'J-c-01#1'],
    ],
  );
  assert.ok(settle(false).every((n) => n.labels[0] === 'regression' && n.opens));
  assert.ok(
    settle(null).every((n) => n.labels[0] === 'main-unknown-red' && n.opens),
    'a run that broke is never silent',
  );
});

test('spent: an open automatic revert closes once main passes its failing steps outright with the culprit still in', () => {
  const body = [
    'Automatic revert by the revert on main (tooling/ci/journeys-revert.mjs, OWNER 249 (3): "a red main is reverted").',
    '',
    '- Red run: https://github.com/o/r/actions/runs/44208633045 on `main`',
    '- Failing: `J-portfolio-01 #1`, `J-portfolio-01 #3`',
    '- Culprit: #8811, commit `061984dd94` fix(local-stack): x (#8811)',
  ].join('\n');
  const pr = (over = {}) => ({
    number: 8817,
    draft: false,
    body,
    user: { login: 'intafaced-mac-agents[bot]', type: 'Bot' },
    head: { ref: 'revert/auto-061984dd94', sha: 'c'.repeat(40), repo: { full_name: 'o/r' } },
    ...over,
  });
  const states = (one = 'passed', three = 'passed') =>
    new Map([
      ['J-portfolio-01#1', one],
      ['J-portfolio-01#3', three],
    ]);
  const at = { repo: 'o/r', holdsCulprit: true, pastRed: true };
  assert.equal(redRunOf(body), 44208633045);
  assert.equal(redRunOf('no line'), null);
  assert.equal(isAutoRevert(pr(), 'o/r'), true);
  const d = spentWhy(pr(), { ...at, states: states() });
  assert.equal(d.close, true, '#8817: main green with its culprit in: closed');
  assert.match(d.why, /J-portfolio-01#1, J-portfolio-01#3 passed outright on main with the culprit still in/);
  const left = (over, why) => assert.equal(spentWhy(over.pr ?? pr(), { ...at, states: states(), ...over }).close, false, why);
  left({ states: states('passed', 'failed') }, 'a failing step still red: left');
  left({ states: states('passed', 'flaky') }, 'a pass only on the retry: left');
  left({ states: new Map([['J-portfolio-01#1', 'passed']]) }, 'a step the run lacks: left');
  left({ holdsCulprit: false }, 'the merge already gone from this head: left');
  left({ holdsCulprit: undefined }, "a compare that couldn't say: left");
  left({ pastRed: false }, "a run on a head before the red run's: left");
  left(
    { pr: pr({ body: body.replace(/^- Failing: .*$/m, '- Failing: `apps/x.test.ts`, the Build job') }) },
    "main's CI revert names no step: left",
  );
  left({ pr: pr({ user: { login: 'ZenYoda3', type: 'User' } }) }, "a person's pull request: never");
  left({ pr: pr({ head: { ...pr().head, ref: 'fix/x' } }) }, 'another branch: never');
  left({ pr: pr({ head: { ...pr().head, repo: { full_name: 'x/y' } } }) }, 'a fork: never');
  left({ pr: pr({ draft: true }) }, 'a draft: never');
});

test('7 Dec 2026 replayed: main still red after its revert closed unmerged starts the revert again, bounded (intafaced #14658)', () => {
  const BAD = '65ef3c5f8dc4c69b25091de58c205b66c3b34f19';
  const steps = ['J-wallet-13#1', 'J-wallet-13#2', 'J-wallet-13#3', 'J-wallet-13#4'];
  const wallet13 = (status) => ({
    suites: [
      {
        title: 'J-wallet-13.pw.mjs',
        file: 'J-wallet-13.pw.mjs',
        specs: [1, 2, 3, 4].map((n) => ({ title: `J-wallet-13 #${n} x`, file: 'J-wallet-13.pw.mjs', tests: [{ status }] })),
      },
    ],
  });
  const red = wallet13('unexpected');
  assert.deepEqual(revertSteps(red, red), []);
  const regression = new Set(['J-wallet-13']);
  assert.deepEqual(
    revert.rearmSteps?.({ now: red, regression, live: new Set() }) ?? [],
    steps,
    'still red with no live revert: the revert starts again',
  );
  const { REVERT_TRIES_MAX, conflictCount, conflictMark, giveUpNotes, rearmPlan, rearmSteps, revertPullState, withdrawable } = revert;
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(steps) }), []);
  assert.deepEqual(rearmSteps({ now: red, regression: new Set(), live: new Set() }), []);
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(), stopped: regression }), []);
  assert.deepEqual(rearmSteps({ now: wallet13('expected'), regression, live: new Set() }), []);
  assert.deepEqual(rearmSteps({ now: red, fresh: steps, regression, live: new Set() }), [], "a new break is the first look's");

  const find = (status) => ({ display_title: `Main bisect ${BAD} ${steps.join(',')}`, status });
  const settle = { display_title: `Main bisect eac7c4ff5167b63baf3fab25723d4a25c13b686f ${steps.join(',')} settle`, status: 'completed' };
  assert.deepEqual(rearmPlan([settle, find('completed')], steps), { groups: [{ bad: BAD, steps }], busy: [], spent: [], unknown: [] });
  assert.deepEqual(rearmPlan([find('in_progress'), find('completed')], steps).busy, steps, 'a find still going: wait for it');
  assert.deepEqual(rearmPlan(Array(REVERT_TRIES_MAX).fill(find('completed')), steps).spent, steps, 'bounded: then it stops');
  assert.deepEqual(rearmPlan([settle], steps).unknown, steps, 'a settle run is no find');

  const pull = (o) => ({ number: 14471, head: { ref: 'revert/auto-f5d9dee22d' }, state: 'open', draft: false, merged_at: null, ...o });
  assert.deepEqual(revertPullState([pull({ state: 'closed' })]), { ready: null, draft: null, merged: null, closed: 1 });
  assert.equal(revertPullState([pull({})]).ready?.number, 14471, 'one open and ready stands');
  assert.equal(revertPullState([pull({ state: 'closed', merged_at: '2026-12-07T12:00:00Z' })]).merged?.number, 14471);
  assert.equal(revertPullState([pull({ draft: true })]).draft?.number, 14471, 'a draft waits for the probe');
  assert.equal(revertPullState([pull({ state: 'closed', draft: true })]).closed, 0, 'a withdrawn draft is no try');
  assert.equal(revertPullState([pull({ head: { ref: 'fix/14471' } })]).ready, null, 'only a revert/auto- branch');

  const SHA = 'f5d9dee22d0000000000000000000000000000aa';
  const app = (body) => ({ user: { login: 'intafaced-mac-agents[bot]' }, body });
  assert.equal(
    conflictCount([app(`x ${conflictMark(SHA)}`), app('no mark'), { user: { login: 'someone' }, body: conflictMark(SHA) }], SHA),
    1,
  );
  assert.equal(conflictCount([app(conflictMark('0'.repeat(40)))], SHA), 0);

  const notes = giveUpNotes({ steps, why: 'tried 3 times', culprit: '#14444, commit `f5d9dee22d`' });
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'Revert on main stopped: J-wallet-13');
  assert.match(notes[0].body, /#14444/);
  assert.match(notes[0].body, /tried 3 times/);

  assert.equal(withdrawable(pull({ draft: true })), true);
  assert.equal(withdrawable(pull({})), false, 'a ready revert is never withdrawn');
  assert.equal(withdrawable(pull({ draft: true, state: 'closed' })), false);
  assert.equal(withdrawable(pull({ draft: true, head: { ref: 'fix/1' } })), false);
});

test('8 Dec 2026 replayed: a step main lists as unbuilt starts no find again, however red (intafaced #14704)', () => {
  const steps = ['J-derivatives-27#9', 'J-derivatives-27#10'];
  const red = {
    suites: [
      {
        title: 'J-derivatives-27.pw.mjs',
        file: 'J-derivatives-27.pw.mjs',
        specs: [9, 10].map((n) => ({
          title: `J-derivatives-27 #${n} x`,
          file: 'J-derivatives-27.pw.mjs',
          tests: [{ status: 'unexpected' }],
        })),
      },
    ],
  };
  const regression = new Set(['J-derivatives-27']);
  const { baselineUnbuilt, rearmSteps } = revert;
  const baseline = JSON.stringify({
    steps: [
      { step: 'J-derivatives-27#9', state: 'unbuilt', issue: 14474 },
      { step: 'J-derivatives-27#10', state: 'unbuilt', issue: 14474 },
      { step: 'J-wallet-13#1', state: 'regression', issue: 14400 },
    ],
  });
  const unbuilt = baselineUnbuilt?.(baseline) ?? new Set();
  assert.deepEqual([...unbuilt].sort(), steps.slice().sort(), 'only the unbuilt entries');
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set() }), steps);
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(), unbuilt }), []);
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(), unbuilt: new Set([steps[0]]) }), [steps[1]]);
  assert.equal(baselineUnbuilt('not json').size, 0);
  assert.equal(baselineUnbuilt(undefined).size, 0);
  assert.equal(baselineUnbuilt('{"steps":{}}').size, 0);
  const real = baselineUnbuilt(readFileSync(new URL('../../docs/runbooks/journey-baseline.json', import.meta.url), 'utf8'));
  for (const s of steps) assert.ok(real.has(s), `${s} is unbuilt on main`);
});

test("journeys-revert: a pass ahead of the baseline's stricter test starts no find (intafaced #14703)", async () => {
  const STRICT = 'f5d9dee22d7c462f691af126f7815092f3cda2b0';
  const GOOD = '65ef3c5f8dc4c69b25091de58c205b66c3b34f19';
  const AFTER = '2d6d0243a5db8fb39eb40a120ee765bcbb8cdb8d';
  const baseline = JSON.stringify({
    steps: [
      { step: 'J-derivatives-07#6', state: 'unbuilt', strengthenedBy: STRICT },
      { step: 'J-derivatives-07#7', state: 'unbuilt', strengthenedBy: STRICT },
      { step: 'J-x-01#1', state: 'unbuilt' },
      { step: 'J-x-01#2', state: 'red', strengthenedBy: STRICT },
    ],
  });
  const strengthened = revert.strengthenedSteps(baseline);
  assert.deepEqual([...strengthened.keys()], ['J-derivatives-07#6', 'J-derivatives-07#7'], 'only unbuilt entries with a stricter commit');
  assert.equal(revert.strengthenedSteps('not json').size, 0, 'an unreadable baseline names none');
  const contains = async (sha, runSha) => (runSha === GOOD ? false : runSha === AFTER ? true : undefined);
  let compares = 0;
  const unproven = await revert.unprovenPasses(strengthened, GOOD, (sha, runSha) => (compares++, contains(sha, runSha)));
  assert.equal(compares, 1, 'one compare for the two steps one stricter commit names');
  assert.deepEqual([...unproven], ['J-derivatives-07#6', 'J-derivatives-07#7']);
  assert.equal((await revert.unprovenPasses(strengthened, AFTER, contains)).size, 0, 'a pass with the stricter test in still counts');
  assert.equal(
    (await revert.unprovenPasses(strengthened, 'f'.repeat(40), contains)).size,
    0,
    'an unread compare keeps the pass (fail closed)',
  );

  const s = (title, status) => ({ title, file: 'J-derivatives-07.pw.mjs', tests: [{ status }] });
  const at = (specs) => ({ suites: [{ title: 'J-derivatives-07.pw.mjs', file: 'J-derivatives-07.pw.mjs', specs }] });
  const prev = at([s('J-derivatives-07 #5 a', 'expected'), s('J-derivatives-07 #6 b', 'expected'), s('J-derivatives-07 #7 c', 'expected')]);
  const now = at([
    s('J-derivatives-07 #5 a', 'unexpected'),
    s('J-derivatives-07 #6 b', 'unexpected'),
    s('J-derivatives-07 #7 c', 'unexpected'),
  ]);
  assert.deepEqual(
    revert.revertSteps(prev, now, new Set(), new Set(), unproven),
    ['J-derivatives-07#5'],
    'only the step whose pass proved the test it runs now',
  );
  assert.deepEqual(
    revert.revertSteps(prev, now, new Set(), new Set()),
    ['J-derivatives-07#5', 'J-derivatives-07#6', 'J-derivatives-07#7'],
    'planted fault: without it, the pass from before the stricter test starts finds for the unbuilt steps',
  );
});

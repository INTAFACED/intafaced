import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canReach,
  joined,
  judges,
  lastThatSays,
  mergedIn,
  message,
  newlyFailing,
  oldAlarms,
  pullsOf,
  redsOf,
  repairOf,
  REPAIR,
  sort,
  toJudge,
  walksFailed,
} from './main-trust.mjs';

const run = (n, conclusion) => ({
  id: 100 + n,
  run_number: n,
  head_sha: String(n).repeat(40).slice(0, 40),
  html_url: `https://github.com/o/r/actions/runs/${100 + n}`,
  created_at: `2026-12-24T0${n}:00:00Z`,
  path: '.github/workflows/real-app-journeys.yml',
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
});
const judged = (ended, ...runs) =>
  toJudge(
    runs.find((r) => r.run_number === ended),
    runs,
  ).map(({ red, before }) => [red.run_number, before[0].run_number]);

// Catches: words somebody typed when they started another workflow by hand, which name its jobs, as the heading of an alarm
test('only CI and the launch walks are judged', () => {
  const of = (path) => judges({ path });
  assert.ok(of('.github/workflows/ci.yml') && of('.github/workflows/real-app-journeys.yml'));
  for (const path of ['launch-rehearsal.yml', 'trip.yml', 'ci-review.yml', 'x-real-app-journeys.yml'])
    assert.ok(!of(`.github/workflows/${path}`), path);
});

// Catches: a break nobody hears of because main's runs overlap, or one pinned on the wrong change.
test('a red run is judged against the run before it, once both have ended', () => {
  assert.deepEqual(judged(2, run(1, 'success'), run(2, 'failure')), [[2, 1]]);
  assert.deepEqual(judged(2, run(1, null), run(2, 'failure')), [], 'the run before it may break the same thing');
  assert.deepEqual(judged(1, run(1, 'success'), run(2, 'failure')), [[2, 1]], 'and its end judges the one after it');
  assert.deepEqual(judged(1, run(0, 'success'), run(1, 'failure'), run(2, 'failure')), [[1, 0], [2, 1]]); // prettier-ignore
  assert.deepEqual(judged(3, run(1, 'success'), run(2, 'cancelled'), run(3, 'failure')), [[3, 1]], 'a cancelled run says nothing');
  assert.deepEqual(judged(2, run(1, 'success'), run(2, 'success'), run(3, null)), []);
  assert.deepEqual(judged(1, run(1, 'failure')), [], 'with nothing before it, nobody is blamed');
  const late = [run(1, 'success'), run(2, 'success'), run(3, 'success'), run(4, 'failure')];
  assert.deepEqual(judged(1, ...late), [[4, 3]], 'the end of an old run brings back what had to wait for it');
});

test('only what is newly red is told; a run that could not say what fails still is', () => {
  const [a, b] = [{ what: 'J-a › one' }, { what: 'J-b › two' }];
  assert.deepEqual(newlyFailing([a, b], [a]), [b]);
  assert.deepEqual(newlyFailing([a], [a, b]), []);
  assert.equal(newlyFailing(null, []).length, 1);
});

// Catches: 24 Dec 2026, #17241 (only docs) told that it broke five walks: their file already failed, and this time it never ran (#17268).
test('a walk that never ran is not new while its file still fails what it failed before', () => {
  const walk = (n, skipped = false, file = 'J-a.pw.mjs') => ({ what: `${file} › J-a #${n}`, file, skipped });
  assert.deepEqual(newlyFailing([walk(2, true), walk(3, true)], [walk(2)]), []);
  assert.deepEqual(newlyFailing([walk(2), walk(3)], [walk(2)]), [walk(3)], 'one that ran and failed is new');
  assert.deepEqual(newlyFailing([walk(3, true)], [walk(2)]), [walk(3, true)], 'the old failure is gone, so the skip is new');
  const other = walk(3, true, 'J-b.pw.mjs');
  assert.deepEqual(newlyFailing([walk(2), other], [walk(2)]), [other], 'a file that did not fail before');
});

// Catches: 22 Dec 2026, #16549 told that it broke two walks which had failed before it: the run before it left no list.
test('a run that left no list of what it failed clears nobody: the one before it is asked', async () => {
  const old = [{ what: 'J-a › one' }];
  const lists = { 101: old, 102: null };
  const before = [run(3, null), run(2, 'failure'), run(1, 'failure')];
  assert.deepEqual(await lastThatSays(before, async (r) => lists[r.id]), { run: before[2], failed: old });
  assert.equal(await lastThatSays([before[1]], async () => null), null);
});

test('the pull request is read from the squash commit, and never from the words before it', () => {
  const commits = ['Pay again (#12)\n\nCloses (#7)', 'Reverts (#3) by hand', 'fix: (#4) and more (#15)'].map((message) => ({
    commit: { message },
  }));
  assert.deepEqual(mergedIn(commits), [12, 15]);
});

test('the message names the walks, both ways out, and nobody by accident', () => {
  const failing = [{ what: 'J-wallet-05.pw.mjs › J-wallet-05 #3', why: 'Error: `@someone` 1.00,\nnot 2.00' }];
  const say = (others) => message({ red: run(2, 'failure'), before: run(1, 'success'), failing, pull: 12, others, repo: 'o/r', repair: 9 });
  assert.match(say([]), /^<!-- main-broke: 102 -->\n\*\*Main fails since this change came in\.\*\*/);
  assert.match(say([]), /- `J-wallet-05\.pw\.mjs › J-wallet-05 #3`: `Error: {2}?@someone {1,2}1\.00, not 2\.00`/);
  assert.match(say([]), /gh pr revert 12 -R o\/r/);
  assert.match(say([15]), /Main fails since this change and #15 came in/);
});

// The alarms as GitHub lists them, and what the judge does with a run that fails `failing`.
const alarmOf = (number, failing, over = {}) => ({
  number,
  state: 'open',
  created_at: '2026-12-24T01:00:00Z',
  closed_at: null,
  state_reason: null,
  body: repairOf({ red: run(1, 'failure'), before: run(0, 'success'), failing, pulls: [number + 1], repo: 'o/r' }).body,
  ...over,
});
const closed = (at, state_reason = 'completed') => ({ state: 'closed', closed_at: `2026-12-24T${at}:00Z`, state_reason });
const told = (failing, { known = [], alarms = [] } = {}) => {
  const got = sort({ red: run(3, 'failure'), failing, known, alarms });
  const names = (rows) => rows.map((f) => f.what);
  return Object.fromEntries(
    Object.entries({
      fresh: names(got.fresh),
      also: names(got.also),
      lost: [...got.lost.values()].map(names),
      old: got.old.map(({ f, was }) => [f.what, was?.number ?? null]),
      joins: [...got.joins].map(([alarm, rows]) => [alarm.number, ...names(rows)]),
    }).filter(([, rows]) => rows.length),
  );
};
const fails = (what, why, over) => ({ what, why, file: what.split(' ')[0], money: true, state: 'failed', ...over });
const PAID = fails('J-wallet-05.pw.mjs › J-wallet-05 #3', 'Error: 1.00, not 2.00', { state: 'flaky' });
const SIGN_IN = 'Error: auth.loginCodeRequest refused: 502 {"error":"No connection. Check your network."}';
const RESTART = 'Error: tool local-test-stack.mjs restart trade exit 1';

// Catches: a wrong amount, or an order sent twice, that no alarm tells because a second try passed, or another alarm was there.
test('a real fault always reaches an alarm', () => {
  assert.deepEqual(told([PAID]), { fresh: [PAID.what] }, 'one that passed when it was run again');
  const outage = alarmOf(20, [fails('J-a.pw.mjs › one', SIGN_IN), fails('J-b.pw.mjs › two', RESTART)]);
  assert.deepEqual(told([PAID], { alarms: [outage] }), { fresh: [PAID.what] }, 'beside an open alarm about something else');
  const slow = alarmOf(21, [{ ...PAID, why: 'Error: expect(locator).toBeVisible() failed' }]);
  assert.deepEqual(
    told([PAID], { alarms: [slow] }),
    { fresh: [PAID.what] },
    'nor does an open alarm about the same walk, for another reason',
  );
  assert.match(
    joined(slow, run(3, 'failure'), [PAID]),
    /Since then also in .*:\n\n- `J-wallet-05\.pw\.mjs › J-wallet-05 #3`: `Error: 1\.00, not 2\.00`/,
  );
  const gone = { ...slow, ...closed('04:00') };
  assert.deepEqual(told([PAID], { alarms: [gone] }), { fresh: [PAID.what] }, 'a repair of something else does not answer for it');
  const slower = [{ ...PAID, why: 'Error: expect(locator).toBeVisible() failed' }];
  assert.deepEqual(
    told([PAID], { known: slower, alarms: [slow] }),
    { joins: [[21, PAID.what]] },
    'a walk that never stopped failing says its new reason there',
  );
  const stale = alarmOf(24, [PAID], { created_at: '2026-12-23T20:00:00Z' });
  assert.deepEqual(told([PAID], { alarms: [stale] }), { fresh: [PAID.what] }, 'an alarm left open since yesterday answers for nothing new');
  assert.deepEqual(told([PAID], { known: slower, alarms: [gone] }), { fresh: [PAID.what] }, 'nor when the walk failed for that already');
  const before = alarmOf(22, [PAID], closed('02:00'));
  assert.deepEqual(told([PAID], { alarms: [before] }), { fresh: [PAID.what] }, 'it is back after its repair');
  assert.deepEqual(
    told([PAID], { known: [PAID], alarms: [before] }),
    { old: [[PAID.what, 22]] },
    'its alarm was closed, and it never stopped',
  );
  assert.deepEqual(told([PAID], { known: [PAID] }), { old: [[PAID.what, null]] }, 'the alarm about it was never opened');
  const twin = { ...PAID, what: 'J-wallet-06.pw.mjs › J-wallet-06 #1' };
  assert.deepEqual(
    told([twin], { alarms: [alarmOf(23, [PAID])] }),
    { fresh: [twin.what] },
    'the same words in another walk are no proof of one cause',
  );
});

// Catches: 24 Dec 2026, 19 of 45 alarms told a cause that already had one, or a walk that never ran (#17255, #17330, #17391, #17440).
test('a cause that has its alarm opens no second one', () => {
  const signIn = alarmOf(20, [
    fails('J-a.pw.mjs › one', 'Error: kyc.bindDocument refused (502): [502]'),
    fails('J-b.pw.mjs › two', SIGN_IN),
  ]);
  const next = fails('J-c.pw.mjs › three', SIGN_IN.replace('No connection', 'Try later'));
  assert.deepEqual(told([next], { alarms: [signIn] }), { joins: [[20, next.what]] }, 'the walk that ran next on that machine');
  assert.deepEqual(told([next], { alarms: [{ ...signIn, ...closed('04:00') }] }), {}, 'repaired after this version came in');
  assert.deepEqual(
    told([next], { alarms: [{ ...signIn, ...closed('02:00') }] }),
    { fresh: [next.what] },
    'and told again when it is back after that',
  );
  assert.deepEqual(told([PAID], { alarms: [alarmOf(20, [PAID])] }), {}, 'the same run, judged twice');
  assert.deepEqual(
    told([PAID], { known: [PAID], alarms: [alarmOf(20, [PAID], closed('02:00', 'duplicate'))] }),
    {},
    'closed as a duplicate',
  );
  const hangs = fails('J-d.pw.mjs › four', 'Test timeout of 480000ms exceeded.', { machine: 7 });
  const behind = fails('J-e.pw.mjs › five', '', { state: 'skipped', skipped: true, machine: 7 });
  assert.deepEqual(told([hangs, behind]), { fresh: [hangs.what], also: [behind.what] });
  assert.deepEqual(told([hangs, behind], { alarms: [alarmOf(20, [hangs])] }), { also: [behind.what] });
  const both = { red: run(1, 'failure'), before: run(0, 'success'), failing: [hangs], also: [behind], pulls: [], repo: 'o/r' };
  const hung = alarmOf(20, [hangs], { body: repairOf(both).body });
  const ran = (why) => told([{ ...PAID, what: behind.what, why }], { known: [hangs, behind], alarms: [hung] });
  assert.deepEqual(ran(PAID.why), { fresh: [behind.what] }, 'once it runs, what it finds is its own');
  assert.deepEqual(ran(hangs.why), { joins: [[20, behind.what]] }, 'unless that is what the others met');
  assert.deepEqual(
    told([hangs, { ...behind, machine: 8 }]),
    { fresh: [hangs.what, behind.what] },
    'on another machine nothing explains it',
  );
});

test('a walk that never ran is told by the step its machine stopped at, and a short walk by the test that failed', () => {
  const step = 'Start the local test stack (TEST funds only)';
  const job = (n, name) => ({ name: `Journeys (shard ${n} of 3)`, conclusion: 'failure', steps: [{ name, conclusion: 'failure' }] });
  const said = {
    failed: [],
    missing: ['J-a.pw.mjs', 'J-b.pw.mjs', 'J-c.pw.mjs'],
    shards: ['J-a.pw.mjs J-b.pw.mjs', 'J-d.pw.mjs', 'J-c.pw.mjs'],
  };
  const failing = walksFailed({ said, jobs: [job(1, step), job(3, 'Journeys in the running app (this shard)')] });
  const lost = { lost: [['J-a.pw.mjs did not run', 'J-b.pw.mjs did not run'], ['J-c.pw.mjs did not run']] };
  assert.deepEqual(told(failing), lost, 'one that stopped among the walks stands alone');
  const again = walksFailed({ said: { ...said, missing: ['J-d.pw.mjs'] }, jobs: [job(2, step)] });
  assert.deepEqual(told(again, { alarms: [alarmOf(20, failing)] }), { joins: [[20, 'J-d.pw.mjs did not run']] });

  const spec = {
    title: 'signs in again',
    tests: [{ status: 'unexpected', results: [{ status: 'failed', error: { message: 'Error: late' } }] }],
  };
  const short = [{ suites: [{ file: 'front.pw.mjs', specs: [spec] }] }];
  const [named, ...rest] = walksFailed({
    said: { failed: [{ file: 'front.pw.mjs', walk: 'signs in again', state: 'flaky', why: 'Error: late' }], missing: [] },
    short,
  });
  assert.deepEqual([named.what, rest], ['front.pw.mjs › signs in again', []], 'the short walk and the long one are one failure');
  assert.equal(walksFailed({ said: null, short })[0].what, named.what);
});

// Catches: a failure pinned on the changes an old alarm named, or one judged while the run it began in still works.
test('what is not new is told with the changes that came in where it began', async () => {
  const runs = [run(5, 'failure'), run(4, 'failure'), run(3, 'failure'), run(2, 'success'), run(1, 'success')];
  const ask = (was, line = runs) =>
    oldAlarms({
      old: [{ f: PAID, was }],
      red: line[0],
      earlier: line.slice(1),
      failing: async (r) => (r.conclusion === 'success' ? [] : [PAID]),
      between: async (from, to) => [from.run_number, to.run_number],
    });
  const [never] = await ask(null);
  assert.deepEqual([never.pulls, never.red, never.again], [[2, 3], runs[2], undefined]);
  const [other] = await ask(alarmOf(20, [PAID], closed('02:30')));
  assert.deepEqual(other.pulls, [2, 3], 'the old alarm closed before this began');
  const [still] = await ask(alarmOf(20, [PAID], closed('04:30')));
  assert.deepEqual([still.pulls, still.red, still.again.number], [[21], runs[0], 20], 'it closed, and this went on');
  assert.match(repairOf({ ...still, repo: 'o/r' }).body, /came in after #20 about them was closed:[^]*Between the two came #21\./);
  assert.deepEqual(await ask(null, [runs[0], runs[1], run(3, null), runs[3]]), []);
});

// Catches: 24 Dec 2026, 04:24: 507 walks failed at once, GitHub refused the long text, and nobody heard of it.
test('an alarm names every walk of an outage in a text GitHub takes, and the numbers project-state looks for', () => {
  const all = Array.from({ length: 600 }, (_, i) =>
    fails(`J-${i}.pw.mjs › J-${i} #1 ${'long '.repeat(60)}`, `Error: ${i} ${'x'.repeat(300)}`),
  );
  const issue = repairOf({ red: run(2, 'failure'), before: run(1, 'success'), failing: all, pulls: [12, 15], repo: 'o/r' });
  assert.ok(issue.body.length < 65_536, `${issue.body.length}`);
  assert.deepEqual(told(all, { alarms: [{ ...alarmOf(1, all), body: issue.body }] }), {});
  assert.deepEqual([issue.labels, REPAIR], [['regression'], 'regression']);
  assert.match(issue.title, /^Main is red: J-0\.pw\.mjs › J-0 #1 .* and 599 more$/);
  assert.match(issue.body, /\nBetween the two came #12, #15\. Find out first/);
  assert.deepEqual(pullsOf(issue), [12, 15]);
});

// Catches: a job that dies early going untold, and the same failure told twice because it ran on two machines.
test('a red job of CI is told once by its own name, with what failed in it', () => {
  const job = (name, step, conclusion = 'failure') => ({ name, conclusion, steps: [{ name: step, conclusion }] });
  const jobs = [
    job('Tests (3/14)', 'Failing: svc-pay#test'),
    job('Tests (4/14)', 'Failing: svc-pay#test'),
    job('Typecheck & build', 'Install', 'timed_out'),
    job('Gitleaks', 'Scan', 'success'),
  ];
  assert.deepEqual(redsOf(jobs), [
    { what: 'Tests of svc-pay', why: 'svc-pay#test', packages: ['svc-pay'] },
    { what: 'Typecheck & build', why: 'Install' },
  ]);
  const died = job('Tests (5/14)', 'Install', 'timed_out');
  assert.deepEqual(
    redsOf([died, jobs[0]]).map((f) => f.what),
    ['Tests', 'Tests of svc-pay'],
    'one that died early is not lost behind another',
  );
});

// Catches: 1 January 2027, #22339: a real break of svc-trade that stood unseen in the alarm of a test that had failed by chance.
test('a test of CI is told by its own file', () => {
  const job = (name, step) => ({ name, conclusion: 'failure', html_url: 'https://log', steps: [{ name: step, conclusion: 'success' }] });
  const failing = redsOf([
    job('Tests (8/118)', 'Failing: Failed:    svc-partner-desk#test; FAIL  test/e2e/fair.test.ts > a busy group is asked to wait;'),
    job('Tests (9/118)', 'Failing: Failed:    svc-trade#test; FAIL  src/env.test.ts > one; FAIL  src/env.test.ts > two;'),
  ]);
  const [fair, env] = failing;
  assert.deepEqual(env, { what: 'svc-trade › src/env.test.ts', why: 'one; two', packages: ['svc-trade'], log: 'https://log' });
  assert.deepEqual(told([env], { known: [fair], alarms: [alarmOf(20, [fair])] }), { fresh: [env.what] });
  const two = job('Tests (7/118)', 'Failing: Failed:    svc-a#test, svc-b#test; FAIL  src/a.test.ts > one;');
  const names = (holds) => redsOf([two], holds).map((f) => f.what);
  assert.deepEqual(
    names((name) => name === 'svc-a'),
    ['svc-a › src/a.test.ts'],
    'the name stays when the other package is repaired',
  );
  assert.deepEqual(
    names(() => false),
    ['svc-a, svc-b › src/a.test.ts'],
    'a file nobody has any more',
  );
});

// Catches: a builder called away for a test their change can't reach, and a break that is theirs told to nobody.
test('a change is named only when it can reach what fails', () => {
  const f = { what: 'svc-savings › test/by-number.test.ts', packages: ['svc-savings'] };
  const reached = (files) => (files.includes('pnpm-lock.yaml') ? null : files.map((file) => `@intafaced/${file.split('/')[1]}`));
  const came = (...names) => names.map((filename) => ({ filename, status: 'modified' }));
  const trade = came('services/svc-trade/src/a.ts');
  assert.equal(canReach(f, trade, reached), false);
  assert.equal(canReach(f, [...trade, ...came('services/svc-savings/src/b.ts')], reached), true);
  for (const [why, row, files] of [
    ['everything is tested', f, came('pnpm-lock.yaml')],
    ['the files are unknown', f, undefined],
    ['GitHub cut the list', f, came(...Array(300).fill('docs/a.md'))],
    ['a file that went', f, [{ ...trade[0], status: 'removed' }]],
    ['a file that moved', f, [{ ...trade[0], status: 'renamed' }]],
    ['a crate, which tests read as text', f, came('crates/svc-bank/src/a.rs')],
    ['a walk or a build', { what: 'next-a.pw.mjs › one' }, came('docs/a.md')],
  ])
    assert.equal(canReach(row, files, reached), true, why);
  const broken = () => assert.fail('the packages could not be read');
  assert.equal(canReach(f, trade, broken), true, 'a fault in here never costs the alarm');
  const issue = repairOf({ red: run(2, 'failure'), before: run(1, 'success'), failing: [f], pulls: [], unreached: [22437], repo: 'o/r' });
  assert.match(issue.body, /\(pull request 22437\) doesn't reach this test/);
  assert.doesNotMatch(issue.body, /#\d{4}|gh pr revert/, 'project-state wakes the builder of every number it finds');
  assert.deepEqual(issue.labels, [REPAIR], 'it is still an alarm');
  const again = repairOf({ red: run(3, 'failure'), before: run(2, 'failure'), failing: [f], pulls: [], again: { number: 9 }, repo: 'o/r' });
  assert.doesNotMatch(again.body, /No pull request came in/, 'told again, it claims no more than is known');
});

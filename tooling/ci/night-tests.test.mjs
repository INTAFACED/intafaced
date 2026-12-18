import test from 'node:test';
import assert from 'node:assert/strict';
import { CANARY, pullPick, journeyTouch } from './journey-touch.mjs';
import { lastRan, nightBreakNotes, revertSteps } from './journeys-revert.mjs';
import { historyThrough, passedSteps, passedTests, readReport } from './journey-verdict.mjs';
import { BETA_SCREENS } from './menu-reach.mjs';
import { carryNight, leaveForNight, nightFiles, nightSteps } from './night-tests.mjs';

const REAL_APP = 'apps/customer/tests/real-app/';
const SHA_NIGHT = 'a'.repeat(40);
const SHA_DAY = 'b'.repeat(40);
const ran = { id: 7, sha: SHA_NIGHT, at: '2026-12-17T20:45:11Z' };
const now = Date.parse('2026-12-18T08:00:00Z');

const spec = (title, screens, status = 'expected') => ({
  title,
  tests: [
    {
      status,
      annotations: screens ? [{ type: BETA_SCREENS, description: JSON.stringify(screens) }] : [],
      results: [{ status: status === 'expected' ? 'passed' : 'failed', error: status === 'expected' ? undefined : { message: 'no' } }],
    },
  ],
});
const suite = (file, ...specs) => ({ file, title: file, specs });
const hidden = (paths) => paths.filter((p) => p.startsWith('/hidden'));
const listed = (suites, more = {}) => Object.keys(nightFiles({ suites, ...more }, { hidden, run: ran, unbuilt: new Set(['J-x-06#1']) }));

// Catches: a test for a screen customers can open leaves the daytime runs (project-state decision PR #5008).
test('a file waits for the night only when every step shows a hidden screen, beside the way in, and is green', () => {
  assert.deepEqual(
    listed([
      suite('J-x-01.pw.mjs', spec('J-x-01 #1 a', ['/login', '/hidden/a']), spec('J-x-01 #2 b', ['/hidden/b'])),
      suite('J-x-02.pw.mjs', spec('J-x-02 #1 a', ['/hidden/a']), spec('J-x-02 #2 an open screen too', ['/hidden/a', '/wallet'])),
      suite('J-x-03.pw.mjs', spec('J-x-03 #1 a', ['/hidden/a']), spec('J-x-03 #2 only the way in', ['/home'])),
      suite('J-x-04.pw.mjs', spec('J-x-04 #1 no screen recorded', null)),
      suite('J-x-05.pw.mjs', spec('J-x-05 #1 red', ['/hidden/a'], 'unexpected')),
      suite('J-x-06.pw.mjs', spec('J-x-06 #1 not built yet', ['/hidden/a'], 'unexpected')),
      suite('J-x-07.pw.mjs', spec('J-x-07 #1 passed on its retry', ['/hidden/a'], 'flaky')),
      suite('J-x-08.pw.mjs', spec('J-x-08 #1 a', ['/hidden/a']), spec('a test with no step, red', null, 'unexpected')),
    ]),
    ['J-x-01.pw.mjs', 'J-x-06.pw.mjs'],
  );
});

// Catches: a step on the proven list stops running after each merge.
test('a file that holds a proven step never waits', () => {
  const suites = [
    suite('J-x-01.pw.mjs', spec('J-x-01 #1 a', ['/hidden/a']), spec('J-x-01 #2 proven', ['/hidden/b'])),
    suite('J-x-02.pw.mjs', spec('J-x-02 #1 a', ['/hidden/a'])),
  ];
  assert.deepEqual(Object.keys(nightFiles({ suites }, { hidden, run: ran, proven: new Set(['J-x-01#2']) })), ['J-x-02.pw.mjs']);
});

// Catches: a pass carried over from the night is stored as a pass on a commit the test never ran on.
test('the pass history takes only what a run really ran, from its own report and from an older one it reads', () => {
  const from = { suites: [suite('J-x-01.pw.mjs', spec('J-x-01 #1 a', ['/hidden/a']), spec('J-x-01: a part', ['/hidden/a']))] };
  const day = { suites: [suite('J-x-02.pw.mjs', spec('J-x-02 #1 a', ['/wallet']))] };
  const report = readReport(carryNight(day, from, { 'J-x-01.pw.mjs': ran }));
  assert.equal(report.states['J-x-01#1'], 'passed');
  assert.deepEqual([passedSteps(report), passedTests(report)], [['J-x-02#1'], []]);
  const got = historyThrough([{ id: 9, run_number: 12, run_attempt: 1 }], { stored: null, read: () => report });
  assert.deepEqual(got.entries[9].passed, ['J-x-02#1']);
  assert.deepEqual(got.entries[9].leftForNight, ['J-x-01#1'], 'named as waiting, so the beta does not read it as lost');
  assert.deepEqual(got.reports, [[12, { states: { 'J-x-02#1': 'passed' }, tests: {} }]]);
});

// Catches: a hidden screen's tests never run because each daytime run passes on an ever older result.
test('a result carried over keeps the run it really came from, and runs out after a missed night', () => {
  const report = { suites: [suite('J-x-01.pw.mjs', spec('J-x-01 #1 a', ['/hidden/a']))], night: { files: { 'J-x-01.pw.mjs': ran } } };
  const files = nightFiles(report, { hidden, run: { id: 9, sha: SHA_DAY, at: '2026-12-18T07:00:00Z' } });
  assert.deepEqual(files, { 'J-x-01.pw.mjs': ran });
  const leave = (over) => Object.keys(leaveForNight(files, { changedSince: () => [], now, ...over }));
  assert.deepEqual(leave(), ['J-x-01.pw.mjs']);
  assert.deepEqual(leave({ now: Date.parse('2026-12-19T03:00:00Z') }), [], 'the next night run never came');
});

// Catches: a screen opens on the beta, or its test changes, and main's run still leaves the test out.
test('a changed hiding rule brings every test back, a changed test brings itself back, and an unread history all of them', () => {
  const files = { 'J-x-01.pw.mjs': ran, 'J-x-02.pw.mjs': ran };
  const leave = (changed) => Object.keys(leaveForNight(files, { changedSince: () => changed, now }));
  assert.deepEqual(leave(['services/svc-bank/src/main.ts']), ['J-x-01.pw.mjs', 'J-x-02.pw.mjs']);
  assert.deepEqual(leave(['apps/customer/src/app/beta-screens.json']), []);
  assert.deepEqual(leave(['apps/customer/src/app/rooms/money.ts']), []);
  assert.deepEqual(leave([`${REAL_APP}J-x-01.pw.mjs`]), ['J-x-02.pw.mjs']);
  assert.deepEqual(leave(null), []);
});

// Catches: main reads red because a test that waits for the night is missing from its report.
test('a daytime report holds the carried results, never over its own, and says which they are', () => {
  const from = {
    suites: [suite('J-x-01.pw.mjs', spec('J-x-01 #1 a', ['/hidden/a'])), suite('J-x-02.pw.mjs', spec('J-x-02 #1 a', ['/wallet']))],
  };
  const day = { suites: [suite('J-x-02.pw.mjs', spec('J-x-02 #1 a', ['/wallet'], 'unexpected'))] };
  const out = carryNight(day, from, { 'J-x-01.pw.mjs': ran, 'J-x-02.pw.mjs': ran });
  assert.deepEqual(readReport(out).states, { 'J-x-02#1': 'failed', 'J-x-01#1': 'passed' });
  assert.deepEqual([...nightSteps(out)], [['J-x-01#1', ran]]);
  assert.throws(() => carryNight(day, from, { 'J-x-09.pw.mjs': ran }), /holds no result for J-x-09/);
});

// Catches: a night failure takes back the last merge of the day, or opens no issue.
test('a step red at night is searched from the run that last really ran it, and opens its own issue', () => {
  const from = { suites: [suite('J-x-01.pw.mjs', spec('J-x-01 #1 a', ['/hidden/a']))] };
  const day = { suites: [suite('J-x-02.pw.mjs', spec('J-x-02 #1 a', ['/wallet']))] };
  const prev = carryNight(day, from, { 'J-x-01.pw.mjs': ran });
  const red = {
    suites: [
      suite('J-x-01.pw.mjs', spec('J-x-01 #1 a', ['/hidden/a'], 'unexpected')),
      suite('J-x-02.pw.mjs', spec('J-x-02 #1 a', ['/wallet'], 'unexpected')),
    ],
  };
  const prevRun = { id: 8, head_sha: SHA_DAY };
  const groups = lastRan(revertSteps(prev, red), prev, prevRun);
  assert.deepEqual(groups, [
    { ran: { id: 7, head_sha: SHA_NIGHT }, steps: ['J-x-01#1'] },
    { ran: prevRun, steps: ['J-x-02#1'] },
  ]);
  const [note] = nightBreakNotes({ steps: ['J-x-01#1'], ran: groups[0].ran, redRun: 10, sha: 'c'.repeat(40), repo: 'o/r' });
  assert.equal(note.title, 'Journey broken on main: J-x-01');
  assert.equal(note.opens, true);
  assert.match(note.body, /<!-- steps: J-x-01#1 -->/);
});

const files = new Set([...CANARY, 'J-x-01.pw.mjs', 'J-x-02.pw.mjs']);
const journeys = [...files].sort();
const at = (f) => journeys.indexOf(f);
const reach = {
  map: {
    v: 1,
    mode: 'reach',
    runs: [1, 2, 3].map((id) => ({ id, created: '2026-12-18T01:00:00Z' })),
    journeys,
    full: {},
    services: { 'services/svc-a': [at('J-x-01.pw.mjs'), at('J-x-02.pw.mjs')], 'services/svc-b': [at('J-x-01.pw.mjs')] },
    packages: {},
    customer: {},
    consumers: {},
    harness: [],
    subscribers: [],
    night: ['J-x-01.pw.mjs'],
  },
  behind: 0,
  journeyFiles: files,
  subscribes: () => false,
};
const picked = (paths, with_ = reach, named = null) =>
  pullPick(
    paths,
    journeyTouch(paths, () => true, with_, named),
    { reach: with_, named },
  ).files;

// Catches: a pull request still runs the tests that wait for the night, or stops running a test it changes or names.
test('a pull request runs no test that waits for the night, unless it changes or names it or changes what the beta hides', () => {
  assert.deepEqual(picked(['services/svc-a/src/main.ts']), ['J-x-02.pw.mjs']);
  assert.deepEqual(picked(['services/svc-b/src/main.ts']), CANARY, 'never an empty pick, which would be the full suite');
  assert.ok(picked(['services/svc-a/src/main.ts', `${REAL_APP}J-x-01.pw.mjs`]).includes('J-x-01.pw.mjs'));
  assert.ok(
    picked(['services/svc-a/src/main.ts'], reach, { ids: ['J-x-01'], files: ['J-x-01.pw.mjs'], journeyFiles: files }).includes(
      'J-x-01.pw.mjs',
    ),
  );
  assert.ok(picked(['services/svc-a/src/main.ts', 'tooling/ci/beta-proof-held.json']).includes('J-x-01.pw.mjs'));
  assert.ok(picked(['services/svc-a/src/main.ts'], { ...reach, behind: 99 }).includes('J-x-01.pw.mjs'), 'a stale map says nothing');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { casesAdded, casesInAnnotations, casesOf, failedInAnnotations, failedInLog, freed, newest, testsAdded } from './test-catches.mjs';

// A held failure is this change's catch; one main already fails ("Excused") is not (run 47871 on #14581, 7 Dec).
test('annotations: a held vitest failure counts, an excused one does not', () => {
  const ann = [
    { path: 'services/svc-market/scripts/migrate.down.test.ts', title: 'x', message: 'AssertionError' },
    { path: 'services/svc-pay/src/a.test.ts', title: 'y', message: 'AssertionError' },
    { path: '.github', title: 'Held', message: '@intafaced/svc-market › services/svc-market/scripts/migrate.down.test.ts › refuses: why' },
    { path: '.github', title: 'Excused: main fails it too', message: '@intafaced/svc-pay › services/svc-pay/src/a.test.ts › b: reason' },
  ];
  assert.deepEqual(failedInAnnotations(ann), ['services/svc-market/scripts/migrate.down.test.ts']);
});

test('logs: node:test names the failed file by `test at`, runner paths made repo-relative', () => {
  const log = [
    '2026-12-07T16:57:10.1Z \x1b[31m✖ failing tests:\x1b[0m',
    '2026-12-07T16:57:10.1Z test at tooling/board/four.test.mjs:12:3',
    '2026-12-07T16:57:10.1Z test at /home/runner/work/intafaced/intafaced/tooling/ci/gates.test.mjs:40:1',
    '2026-12-07T16:57:10.1Z test at tooling/board/four.mjs:1:1',
  ].join('\n');
  assert.deepEqual(failedInLog(log), ['tooling/board/four.test.mjs', 'tooling/ci/gates.test.mjs']);
});

// The tap reporter (project-state's light check before the dot reporter, job 129006281528, 9 Nov): a `not ok` names its
// file only in its `location:`; a passing test's location is not a failure.
test('logs: a TAP not ok names its file by its location', () => {
  const log = [
    '2026-11-09T06:10:00.1Z ok 1 - passes',
    "2026-11-09T06:10:00.1Z   location: '/home/runner/work/project-state/project-state/tooling/a.test.mjs:3:1'",
    '2026-11-09T06:10:00.1Z not ok 2 - forecast fault',
    '2026-11-09T06:10:00.1Z   ---',
    "2026-11-09T06:10:00.1Z   location: '/home/runner/work/project-state/project-state/tooling/truth/forecast.test.mjs:12:1'",
  ].join('\n');
  assert.deepEqual(failedInLog(log), ['tooling/truth/forecast.test.mjs']);
});

// A fix that only renames inside a test file did not add its regression test; one adding a case or a file did.
test('regression: a fix adds a test file or a test case, not a changed line', () => {
  const patch = [
    'diff --git a/a/x.test.ts b/a/x.test.ts',
    '--- a/a/x.test.ts',
    '+++ b/a/x.test.ts',
    '@@ -1 +1 @@',
    '-const a = 1',
    '+const a = 2',
    'diff --git a/a/y.test.ts b/a/y.test.ts',
    '--- a/a/y.test.ts',
    '+++ b/a/y.test.ts',
    '@@ -9,0 +10,3 @@',
    "+  it('refuses a doubled post', () => {",
    'diff --git a/a/z.test.ts b/a/z.test.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/a/z.test.ts',
    '@@ -0,0 +1 @@',
    '+import x from "y";',
    'diff --git a/a/w.ts b/a/w.ts',
    '--- a/a/w.ts',
    '+++ b/a/w.ts',
    "+  it('not a test file', () => {",
  ].join('\n');
  assert.deepEqual(testsAdded(patch).sort(), ['a/y.test.ts', 'a/z.test.ts']);
});

test('newest catch per file wins', () => {
  const l = newest([
    { file: 'a.test.ts', at: '2026-10-01T00:00:00Z', kind: 'caught', pr: 1, run: 9 },
    { file: 'a.test.ts', at: '2026-11-01T00:00:00Z', kind: 'regression', pr: 2, issue: 3 },
  ]);
  assert.deepEqual(l, { 'a.test.ts': '2026-11-01T00:00:00Z regression #2 bug #3' });
});

// A step named inside a title is a journey test too: grid-rest.test.ts's describe('the grid bot public API
// (J-copy-bots-otc-19 #1, #4)') was freed by a regex that read only titles starting with the step (CI review, #14630).
test('free: never a listed test, a journey file, a journey-step test or a skipped path', () => {
  const files = ['a.test.ts', 'b.test.ts', 'c.pw.mjs', 'd.test.ts', 'e.ts', 'f.test.ts', 'g.test.ts'];
  const text = {
    'd.test.ts': "it('J-bank-03 #2 they see the balance', () => {})",
    'g.test.ts': "describe('the grid bot public API (J-copy-bots-otc-19 #1, #4)', () => {})",
  };
  assert.deepEqual(
    freed(files, { 'a.test.ts': {} }, (p) => text[p] ?? '', new Set(['f.test.ts'])),
    ['b.test.ts'],
  );
});

// Annotations as GitHub keeps them (check run 147480864174, #14722, 8 Dec): vitest's title names the case.
test("cases from annotations: the case after the file in vitest's title; a file failed with no case is whole", () => {
  const ann = [
    {
      path: 'packages/venue-adapter/src/latency-mount-vs-tracker.test.ts',
      title: 'src/latency-mount-vs-tracker.test.ts > connect.latency-grading mount vs tracker (D26-P1-X1) > backend done bar met on tip',
      message: 'AssertionError',
    },
    { path: 'packages/x/src/load.test.ts', title: '', message: 'Failed to load' },
    {
      path: '.github',
      title: 'Held',
      message: '@intafaced/venue-adapter › packages/venue-adapter/src/latency-mount-vs-tracker.test.ts › c: why',
    },
    { path: 'services/svc-pay/src/a.test.ts', title: 'src/a.test.ts > b', message: 'x' },
    { path: '.github', title: 'Excused: main fails it too', message: '@intafaced/svc-pay › services/svc-pay/src/a.test.ts › b: reason' },
  ];
  const c = casesInAnnotations(ann);
  assert.deepEqual([...c.keys()].sort(), ['packages/venue-adapter/src/latency-mount-vs-tracker.test.ts', 'packages/x/src/load.test.ts']);
  assert.deepEqual(
    [...c.get('packages/venue-adapter/src/latency-mount-vs-tracker.test.ts')],
    ['connect.latency-grading mount vs tracker (D26-P1-X1) > backend done bar met on tip'],
  );
  assert.equal(c.get('packages/x/src/load.test.ts'), null);
});

test('cases a fix adds: each plain title; a created file, or a title built at run time, is whole', () => {
  const patch = [
    'diff --git a/a/y.test.ts b/a/y.test.ts',
    '+++ b/a/y.test.ts',
    "+  it('refuses a doubled post', () => {",
    '+  test("keeps the \\"first\\" one", async () => {',
    "+  it.each([1, 2])('pays %s', (n) => {",
    'diff --git a/a/z.test.ts b/a/z.test.ts',
    'new file mode 100644',
    "+  it('anything', () => {",
    'diff --git a/a/t.test.ts b/a/t.test.ts',
    '+  it(`pays ${n}`, () => {',
  ].join('\n');
  const c = casesAdded(patch);
  assert.deepEqual([...c.get('a/y.test.ts')], ['refuses a doubled post', 'keeps the "first" one', 'pays %s']);
  assert.equal(c.get('a/z.test.ts'), null);
  assert.equal(c.get('a/t.test.ts'), null);
});

test("cases per file: the union of the window's catches; any catch naming none keeps the file whole", () => {
  assert.deepEqual(
    casesOf([
      { file: 'a.test.ts', cases: new Set(['x']) },
      { file: 'a.test.ts', cases: new Set(['y']) },
      { file: 'b.test.ts', cases: new Set(['x']) },
      { file: 'b.test.ts', cases: null },
      { file: 'c.test.ts', cases: null },
    ]),
    { 'a.test.ts': ['x', 'y'] },
  );
});

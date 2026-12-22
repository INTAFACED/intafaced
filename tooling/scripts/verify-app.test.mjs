import assert from 'node:assert/strict';

import test from 'node:test';

import { doctorChecks, harnessNotes, againCommand, reportTests, stopDecision, summaryMarkdown } from './verify-app.mjs';

const TABLE =
  '  SERVICE          PORT        PID     HEALTH\n  svc-edge         14500       1       ok\n  market-maker     -           2       ok (last log 0s ago)\n';
const healthy = {
  claim: { slot: 1, live: true, claim: { repo: '/w', state: '/s' } },
  status: { code: 0, text: TABLE },
  plan: { services: [{ name: 'edge', running: true, onCurrentBuild: true }], build: { backend: 'none', customer: false, head: 'abc' } },
  launch: { stack: '10@20', readiedAt: '2026-11-16T00:00:00Z' },
  stack: '10@20',
};
const failing = (input) =>
  doctorChecks(input)
    .filter((c) => !c.ok)
    .map((c) => c.name);

test('doctor: worth driving only when every check holds; each failure names its check and its fix', () => {
  assert.deepEqual(failing(healthy), []);
  assert.equal(doctorChecks(healthy).find((c) => c.name === 'build').detail, 'running the build of abc');
  const edited = { ...healthy, plan: { ...healthy.plan, build: { ...healthy.plan.build, edits: true } } };
  assert.match(doctorChecks(edited).find((c) => c.name === 'build').detail, /with this checkout's uncommitted edits$/);
  assert.match(doctorChecks(healthy)[0].detail, /slot 1, this checkout's, Customer at http:\/\/127\.0\.0\.1:4210/);
  const none = doctorChecks({ ...healthy, claim: null });
  assert.deepEqual(
    none.map((c) => [c.name, c.ok, c.fix]),
    [['stack', false, 'pnpm local:stack verify launch']],
  );
  assert.deepEqual(failing({ ...healthy, status: { code: 1, text: TABLE.replace('ok\n  market', 'DOWN (0)\n  market') } }), ['health']);
  assert.deepEqual(failing({ ...healthy, status: { code: 1, text: TABLE.replace('ok (last log', 'stale (last log') } }), ['market']);
  assert.deepEqual(failing({ ...healthy, plan: { ...healthy.plan, services: [{ name: 'edge', running: false }] } }), ['owned']);
  assert.deepEqual(failing({ ...healthy, plan: { ...healthy.plan, build: { backend: 'full', customer: true } } }), ['build']);
  assert.deepEqual(failing({ ...healthy, plan: { ...healthy.plan, services: [{ name: 'edge', running: true, onCurrentBuild: false }] } }), [
    'build',
  ]);
  assert.deepEqual(failing({ ...healthy, plan: null }), ['owned', 'build']);
  assert.deepEqual(failing({ ...healthy, stack: '11@30' }), ['readied']);
  assert.deepEqual(failing({ ...healthy, launch: null }), ['readied']);
});

test('stop: stops only the very stack verify launch started; a stack it found running, or a later one, is left', () => {
  const claim = { live: true };
  assert.equal(stopDecision({ claim: null, launch: null, stack: null }), 'none');
  assert.equal(stopDecision({ claim, launch: { startedByUs: true, stack: '1@2' }, stack: '1@2' }), 'stop');
  assert.equal(stopDecision({ claim, launch: { startedByUs: false, stack: '1@2' }, stack: '1@2' }), 'not-ours');
  assert.equal(stopDecision({ claim, launch: { startedByUs: true, stack: '1@2' }, stack: '3@4' }), 'not-ours');
  assert.equal(stopDecision({ claim, launch: { startedByUs: true }, stack: null }), 'not-ours');
  assert.equal(stopDecision({ claim, launch: null, stack: '1@2' }), 'not-ours');
});

test('evidence: each test with its verdict, first error line and screenshots; the summary names the command', () => {
  const report = {
    suites: [
      {
        file: 'J-x-01.pw.mjs',
        specs: [
          {
            title: 'J-x-01 #1 opens',
            line: 12,
            tests: [
              {
                status: 'expected',
                results: [
                  {
                    attachments: [
                      { name: 'screenshot', contentType: 'image/png', path: '/r/results/a/test-finished-2.png' },
                      { name: 'screenshot', contentType: 'image/png', path: '/r/results/a/test-finished-1.png' },
                    ],
                  },
                ],
              },
            ],
          },
          {
            title: 'J-x-01 #2 pays',
            tests: [
              {
                status: 'unexpected',
                results: [
                  {
                    error: { message: '\u001b[31mError: expect(locator).toBeVisible() failed\u001b[39m\n\nLocator: x' },
                    attachments: [{ name: 'trace', contentType: 'application/zip', path: '/r/results/b/trace.zip' }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    errors: [],
  };
  const tests = reportTests(report);
  assert.deepEqual(
    tests.map((t) => [t.title, t.line, t.status, t.error, t.shots, t.trace]),
    [
      ['J-x-01 #1 opens', 12, 'passed', null, ['/r/results/a/test-finished-1.png', '/r/results/a/test-finished-2.png'], null],
      ['J-x-01 #2 pays', null, 'failed', 'Error: expect(locator).toBeVisible() failed', [], '/r/results/b/trace.zip'],
    ],
  );
  assert.deepEqual(reportTests(null), []);
  const run = {
    dir: '/r',
    label: 'J-x-01-s1',
    verdict: 'FAIL',
    what: 'journey J-x-01, steps #1 #2',
    command: 'JOURNEY_FILES="J-x-01.pw.mjs" pnpm exec playwright test',
    head: 'abc',
    dirty: 2,
    branch: 'fix/1',
    slot: 0,
    customer: 'http://127.0.0.1:3210',
    startedAt: 's',
    endedAt: 'e',
    exit: 1,
    tests,
    files: ['report.json'],
  };
  const md = summaryMarkdown(run);
  assert.match(md, /^# J-x-01-s1: FAIL$/m);
  assert.match(
    md,
    /- Command \(runs it again, writing to a new temporary folder, \$OUT, never this one\): `JOURNEY_FILES="J-x-01\.pw\.mjs" pnpm exec playwright test`/,
  );
  assert.equal(
    againCommand(
      '/w x',
      { JOURNEY_FILES: 'J-a.pw.mjs J-b.pw.mjs', JOURNEY_REPORT: '/w x/.verify/runs/r1/report.json' },
      ['pnpm', 'exec', 'playwright', 'test', '--output', '/w x/.verify/runs/r1/results', '--grep', 'J-a #2 (\\D|$)'],
      '/w x/.verify/runs/r1',
    ),
    `cd '/w x' && OUT="$(mktemp -d)" && JOURNEY_FILES='J-a.pw.mjs J-b.pw.mjs' JOURNEY_REPORT="$OUT"/report.json pnpm exec playwright test --output "$OUT"/results --grep 'J-a #2 (\\D|$)'`,
  );
  assert.match(md, /## What the harness said\n\nNo WORLD RESTORE line in output\.log: /);
  assert.match(md, /- Code: abc, with uncommitted edits \(2 path\(s\) in git status\), branch fix\/1/);
  assert.match(
    summaryMarkdown({ ...run, dirty: 0, branch: 'HEAD', notes: ['WORLD RESTORE after J-a-01.pw.mjs: x: cancel-all answered 403'] }),
    /- Code: abc, clean \(git status empty\), detached HEAD[\s\S]*## What the harness said[\s\S]*- WORLD RESTORE after J-a-01\.pw\.mjs: x: cancel-all answered 403/,
  );
  assert.deepEqual(harnessNotes('Running 1 test\n\u001b[2mWORLD RESTORE after J-b.pw.mjs: gone\u001b[22m\n  ✓ 1 x\n'), [
    'WORLD RESTORE after J-b.pw.mjs: gone',
  ]);
  assert.match(
    md,
    /- PASS J-x-01 #1 opens \(`J-x-01\.pw\.mjs:12`\)\n {2}- 2 screenshots, one per browser page the test used: [^\n]*\n {2}- screenshot: results\/a\/test-finished-1\.png\n {2}- screenshot: results\/a\/test-finished-2\.png/,
  );
  assert.match(
    md,
    /- FAIL J-x-01 #2 pays \(`J-x-01\.pw\.mjs`\): Error: expect\(locator\)\.toBeVisible\(\) failed\n {2}- trace: results\/b\/trace\.zip/,
  );
});

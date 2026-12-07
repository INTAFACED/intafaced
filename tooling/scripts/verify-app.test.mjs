// pnpm local:stack verify (verify-app.mjs): the feature map, the drive plan, the doctor, the evidence and the stop rule.
// Run: node --test tooling/scripts/verify-app.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  KEEP_DAYS,
  appFacts,
  pruneRuns,
  doctorChecks,
  harnessNotes,
  featureMarkdown,
  journeyIndex,
  againCommand,
  reportTests,
  stopDecision,
  summaryMarkdown,
} from './verify-app.mjs';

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
  // A readying of another stack (stopped and started again since) is not this one's.
  assert.deepEqual(failing({ ...healthy, stack: '11@30' }), ['readied']);
  assert.deepEqual(failing({ ...healthy, launch: null }), ['readied']);
});

test('doctor: a TEST adapter the start left off is healthy, whatever LOCAL_STACK_USER_VENUE is; a wanted one that is DOWN fails', () => {
  // The stack's own rows (local-test-stack.mjs status): a venue the switch does not ask for reads "off (not started)".
  const venues = (a, b) =>
    `${TABLE}  test-venue (TEST)  14632       ${a}\n  test-venue-b (TEST)  14633       ${b}\n  test-wallet-provider (TEST)  14634  9  ok (TEST)\n`;
  const off = '-       off (not started)';
  const up = '7       ok (TEST)';
  const down = '7       DOWN (0)';
  const at = (text) => ({ ...healthy, status: { code: 0, text } });
  assert.deepEqual(failing(at(venues(off, off))), [], 'switch unset: both venues off');
  assert.deepEqual(failing(at(venues(up, off))), [], 'switch on: the second venue off');
  assert.deepEqual(failing(at(venues(up, up))), [], 'switch two');
  assert.deepEqual(failing(at(venues(down, off))), ['health'], 'switch on: the first venue down');
  assert.equal(doctorChecks(at(venues(up, down))).find((c) => c.name === 'health').detail, 'test-venue-b DOWN (0)');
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

test('run.json: a drive, whole or of steps, records nothing; only `pnpm local:stack journey` writes the first-push record (project-state #3021)', async () => {
  const local = await import('./journey-local.mjs');
  // The one writer of .jr/run.json is private to journeyLocal, so no other command can import it.
  assert.equal('recordRun' in local, false, 'journey-local.mjs must not export recordRun: only `journey` records a run');
  // A whole drive, a drive of steps and a look, each run to its end in a planted checkout: no .jr/run.json is written.
  const box = verifyCheckout();
  for (const argv of [
    ['drive', 'J-x-01'],
    ['drive', 'J-x-01', '#1'],
    ['look', '/'],
  ]) {
    const r = box.verify(argv);
    assert.equal(r.status, 0, `${argv.join(' ')}\n${r.output}`);
    assert.match(r.output, /verify: PASS\. Evidence: \.verify\/runs\//, `${argv.join(' ')} ran to its end\n${r.output}`);
    assert.equal(fs.existsSync(box.runJson), false, `${argv.join(' ')} wrote ${box.runJson}`);
  }
  assert.equal(fs.readdirSync(path.join(box.root, '.verify', 'runs')).length, 3, 'each kept its evidence');
  // Control: the one writer, journey-local's realIo().record, writes exactly the file watched above.
  assert.equal(box.node(`(await import('./tooling/scripts/journey-local.mjs')).realIo().record({ code: 0 });`).status, 0);
  assert.equal(fs.existsSync(box.runJson), true, 'the record lands where the drives were watched');
});

/**
 * A checkout of verify-app.mjs and the modules it runs (copied to run, never read as text) with one journey file, its
 * slot claimed live in a planted home, the stack's status and plan answered by a stand-in local-test-stack.mjs, its launch
 * record readied for that very stack, and Playwright (pnpm) a stand-in that reports every test passed.
 */
function verifyCheckout() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'verify-run-')));
  const home = path.join(root, 'home');
  const state = path.join(home, 'state');
  const put = (rel, text, mode) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
    if (mode) fs.chmodSync(path.join(root, rel), mode);
  };
  for (const rel of [
    'tooling/scripts/verify-app.mjs',
    'tooling/scripts/journey-local.mjs',
    'tooling/scripts/local-test-facts.mjs',
    'tooling/scripts/stack-slots.json',
    'tooling/scripts/journey-market-past.mjs',
    'apps/customer/tests/real-app/world-line.mjs',
  ]) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.copyFileSync(new URL(`../../${rel}`, import.meta.url), path.join(root, rel));
  }
  put(
    'apps/customer/tests/real-app/J-x-01.pw.mjs',
    "test('J-x-01 #1 opens the room', async ({ page }) => {\n  await page.goto('/x');\n});\n",
  );
  put(
    'tooling/scripts/local-test-stack.mjs',
    `if (process.argv[2] === 'status') process.stdout.write('  SERVICE  PORT  PID  HEALTH\\n  svc-x  4001  123  ok\\n');
if (process.argv[2] === 'plan') process.stdout.write(JSON.stringify({ services: [{ name: 'x', running: true, onCurrentBuild: true }], build: { backend: 'none', customer: false, head: 'abc' } }));
`,
  );
  const report = {
    suites: [
      { file: 'J-x-01.pw.mjs', specs: [{ title: 'J-x-01 #1 opens the room', line: 1, tests: [{ status: 'expected', results: [{}] }] }] },
    ],
  };
  put('bin/pnpm', `#!/bin/sh\nprintf '%s' '${JSON.stringify(report)}' > "$JOURNEY_REPORT"\n`, 0o755);
  put('home/.intafaced/slots/0.json', JSON.stringify({ repo: root, pid: process.pid, state }));
  put('home/state/data/postgres/postmaster.pid', '4242\n/x\n1700000000\n');
  put(
    '.verify/launch.json',
    JSON.stringify({
      checkout: root,
      slot: 0,
      stack: '4242@1700000000',
      startedByUs: true,
      readiedAt: '2026-11-22T00:00:00Z',
      history: false,
    }),
  );
  execFileSync('git', ['init', '-q'], { cwd: root });
  const env = { ...process.env, HOME: home, PATH: `${path.join(root, 'bin')}:${process.env.PATH}` };
  delete env.LOCAL_STACK_SLOT;
  delete env.LOCAL_STACK_STATE;
  const node = (code) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, env, encoding: 'utf8', timeout: 60_000 });
    return { status: r.status, output: `${r.stdout}${r.stderr}` };
  };
  return {
    root,
    runJson: path.join(root, '.jr', 'run.json'),
    node,
    verify: (argv) => node(`await (await import('./tooling/scripts/verify-app.mjs')).main(${JSON.stringify(argv)});`),
  };
}

test('feature file: a room’s states, the keys its screen and the shell bind, who it acts as, each step’s own needs, the TEST stand-ins (project-state #3041)', () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-map-'));
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true });
    fs.writeFileSync(path.join(src, rel), text);
  };
  put('app/rooms/room.ts', 'export type Room = { path: string };\n');
  put(
    'app/rooms/more.ts',
    "export const rooms = [\n  { path: '/academy/:id', title: 'A', area: 'more', screen: 'academy' },\n  { path: '/learn', alias: '/academy/:id' },\n  { path: '/old', area: 'more' },\n];\n",
  );
  put('app/Shell.tsx', "import { Search } from './Search';\n");
  put('app/Search.tsx', "export const Search = () => onKey((event) => event.key === '/');\n");
  put('screens/academy/index.tsx', "import { Panel } from './Panel';\nconst later = import('../other');\n");
  put(
    'screens/academy/Panel.tsx',
    "export const Panel = (e) => {\n  if (e.key === 'Escape') close();\n  if (row.key === 'volume') sort();\n};\n",
  );
  put('screens/other.tsx', "if (event.key === 'Enter') never();\n");
  const doc = path.join(src, 'LOCAL-TEST-STACK.md');
  fs.writeFileSync(
    doc,
    '## Every Customer door is reachable\n\n| Door | Not connected | Why |\n| --- | --- | --- |\n| Academy | Live classes, video | No LiveKit. |\n| P2P | Offer caps | Unset. |\n\n## Next\n',
  );
  const app = appFacts(src, doc);
  const file = `// World: none
import { test, expect } from './journey.mjs';
import { testPerson } from './stack.mjs';
import { staffSignIn } from './staff.mjs';
const J = 'J-r-01';
const who = testPerson('class');
await staffSignIn(page, browser, 'support');
test(\`\${J} #1 opens a class and its join button is disabled\`, async ({ page }) => {
  await page.goto(\`/academy/\${id}\`);
  await expect(page.getByRole('link')).toBeFocused();
});
test(\`\${J} #2 reads the candles\`, async ({ page }) => {
  await page.goto('/old');
  await page.goto('/nowhere');
});
`;
  const found = journeyIndex(['J-r-01.pw.mjs'], () => file).get('J-r-01');
  const j = { id: 'J-r-01', title: 'A class', persona: 'retail', tier: 'core', module: 'academy', order: 1, steps: [{ n: 1 }, { n: 2 }] };
  const md = featureMarkdown(j, found, app);
  assert.match(
    md,
    /- States its tests name: focus \(`J-r-01\.pw\.mjs:10`\), disabled \(`J-r-01\.pw\.mjs:8`\)\. Not named, so no drive shows them: hover, loading, empty, error or refusal, selected, open or expanded\./,
  );
  assert.match(
    md,
    /Open `\/academy\/…` in the app \(the journey's tests open it\)\. Keys its screen binds: Escape \(`screens\/academy\/Panel\.tsx:2`\)\.\n/,
  );
  assert.doesNotMatch(md, /volume|other\.tsx/, 'a sort key and a lazy import are no key a person presses');
  assert.match(md, /Open `\/old` [^\n]*Its room \(`\/old`\) has no screen/);
  assert.match(md, /Open `\/nowhere` [^\n]*No room row in `apps\/customer\/src\/app\/rooms\/` names it/);
  assert.match(md, /- On every page with the app's top bar: \/ \(`app\/Search\.tsx:1`\)\./);
  assert.match(md, /It acts as a TEST person it signs up itself, staff \(staffSignIn, staffFreeze\)\./);
  assert.match(md, /Step #2\.\*\*[^\n]* It needs past trades \(`pnpm local:stack verify launch J-r-01`\)\./);
  assert.match(md, /TEST stand-in: on this stack the Academy door's outside part \(Live classes, video\) is not connected/);
  assert.doesNotMatch(md, /P2P door/);
  assert.equal(appFacts(src, doc).rooms.length, 3);
  fs.rmSync(src, { recursive: true });
});

test('stop prunes: a run folder older than the CI window goes; a young one, one a running process writes, and any other folder stay (project-state #3041)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-runs-'));
  const now = Date.UTC(2026, 10, 19, 12);
  const day = 24 * 3600 * 1000;
  const make = (name, ageDays, pid) => {
    fs.mkdirSync(path.join(dir, name));
    fs.writeFileSync(path.join(dir, name, 'summary.md'), 'x');
    if (pid) fs.writeFileSync(path.join(dir, name, 'pid'), `${pid}\n`);
    const t = new Date(now - ageDays * day);
    fs.utimesSync(path.join(dir, name), t, t);
  };
  const old = '20261020T100000Z-J-x-01-s1';
  make(old, 30);
  make('20261103T100000Z-J-x-01', 16, 999999999); // a pid no process has
  make('20261110T100000Z-J-x-01-s2', 9); // younger than 14 days
  make('20261020T100000Z-look-home', 30, process.pid); // a run this very process writes
  make('20261020T110000Z-touched', 1); // started long ago, written to yesterday
  make('notes', 60); // not a run folder
  assert.equal(KEEP_DAYS, 14);
  assert.equal(pruneRuns(dir, now), 2);
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    '20261020T100000Z-look-home',
    '20261020T110000Z-touched',
    '20261110T100000Z-J-x-01-s2',
    'notes',
  ]);
  assert.equal(pruneRuns(path.join(dir, 'absent'), now), 0);
  fs.rmSync(dir, { recursive: true });
});

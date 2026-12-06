/**
 * stack-log-window.mjs: a flaky step early in a shard leaves its own minutes of service log in the job output, and a shard
 * with no failed attempt prints what it printed before (#13083). The planted case is shard 78 of run 47277051667 (main,
 * 4 Dec 2026): J-academy-17 #1 timed out from 06:07:46 to 06:13:07 and passed on its retry; the logs printed at 06:27, and
 * their last 2000 lines began long after the failure. Also planted: a step that failed in its beforeAll, which the report
 * times at 0 ms (#13780). Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
// Loaded in each test, not at the top: the step's own test below runs on the code before this fix too (bug-test-base.mjs),
// where this module does not exist yet, and must fail there by its assertion, not by a missing import.
const load = () => import('./stack-log-window.mjs');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The old step's tail length, the same number as stack-log-window.mjs TAIL_LINES. */
const OLD_TAIL = 2000;

// Shard 78's report, cut to its one flaky test (the artifact's report.json, read 4 Dec).
const FLAKY = {
  stats: { expected: 38, unexpected: 0, flaky: 1 },
  suites: [
    {
      title: 'J-academy-17.pw.mjs',
      specs: [
        {
          title: 'J-academy-17 #1',
          tests: [
            {
              results: [
                { status: 'timedOut', startTime: '2026-12-04T06:07:46.377Z', duration: 321020, retry: 0 },
                { status: 'passed', startTime: '2026-12-04T06:13:31.335Z', duration: 51000, retry: 1 },
              ],
            },
          ],
        },
      ],
      suites: [
        {
          title: 'inner',
          specs: [
            {
              title: 'J-academy-17 #2',
              tests: [{ results: [{ status: 'passed', startTime: '2026-12-04T06:14:31.335Z', duration: 1000, retry: 0 }] }],
            },
          ],
        },
      ],
    },
  ],
};
const GREEN = structuredClone(FLAKY);
GREEN.stats.flaky = 0;
GREEN.suites[0].specs[0].tests[0].results.shift();

const T0 = Date.parse('2026-12-04T06:06:00.000Z');
const T_END = Date.parse('2026-12-04T06:27:30.000Z');
/** A busy service log: one pino line every 100 ms from 06:06:00 to 06:27:30, a stack trace at 06:08:30. */
function busyLog() {
  const lines = [];
  for (let t = T0; t < T_END; t += 100) {
    lines.push(`{"level":30,"time":${t},"pid":4775,"msg":"request completed"}`);
    if (t === Date.parse('2026-12-04T06:08:30.000Z')) lines.push('Error: identity did not answer', '    at refresh (session.ts:12:3)');
  }
  return lines;
}

function withLogs(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'stack-log-window-'));
  try {
    for (const [name, lines] of Object.entries(files)) writeFileSync(join(dir, name), `${lines.join('\n')}\n`);
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the failed attempt of a flaky test is found, the passing retry and passing tests are not', async () => {
  const { failedAttempts } = await load();
  const a = failedAttempts(FLAKY);
  assert.equal(a.length, 1);
  assert.equal(a[0].title, 'J-academy-17 #1');
  assert.equal(a[0].status, 'timedOut');
  assert.equal(a[0].start, Date.parse('2026-12-04T06:07:46.377Z'));
  assert.equal(a[0].end, Date.parse('2026-12-04T06:07:46.377Z') + 321020);
  assert.deepEqual(failedAttempts(GREEN), []);
  assert.deepEqual(failedAttempts(null), []);
});

test('windows widen each attempt by a minute and merge where they meet', async () => {
  const { windows } = await load();
  const w = windows([
    { start: 100_000, end: 110_000 },
    { start: 150_000, end: 160_000 },
    { start: 900_000, end: 900_000 },
  ]);
  assert.deepEqual(w, [
    { from: 40_000, to: 220_000 },
    { from: 840_000, to: 960_000 },
  ]);
});

test("a line's time: a service's JSON time, a leading ISO stamp (coloured too), Postgres's, or none", async () => {
  const { lineTime } = await load();
  assert.equal(lineTime('{"level":30,"time":1796364444175,"msg":"ready"}'), 1796364444175);
  assert.equal(lineTime('2026-12-04T06:07:46.377Z  INFO svc_tax: ready'), Date.parse('2026-12-04T06:07:46.377Z'));
  assert.equal(lineTime('\x1b[2m2026-12-04T06:07:46.377Z\x1b[0m \x1b[32m INFO\x1b[0m ready'), Date.parse('2026-12-04T06:07:46.377Z'));
  assert.equal(lineTime('2026-12-04 06:06:58.753 UTC [3299] LOG:  starting PostgreSQL'), Date.parse('2026-12-04T06:06:58.753Z'));
  assert.equal(lineTime('[2026-12-04T06:06:58+08:00] up'), Date.parse('2026-12-04T06:06:58+08:00'));
  assert.equal(lineTime('    at refresh (session.ts:12:3)'), null);
});

test('planted: a step that failed early in a shard leaves its failing minute readable; the tail alone did not', async () => {
  const { TAIL_LINES, lineTime, render } = await load();
  const log = busyLog();
  const failing = Date.parse('2026-12-04T06:08:30.000Z');
  const failingLine = `{"level":30,"time":${failing},"pid":4775,"msg":"request completed"}`;
  // The step as it was: tail -2000 of this log starts minutes after the failure.
  assert.ok(!log.slice(-TAIL_LINES).includes(failingLine), 'the planted failure must be out of the old tail');
  assert.ok(lineTime(log.at(-TAIL_LINES)) > Date.parse('2026-12-04T06:13:07.397Z'));

  withLogs({ 'identity.log': log }, (dir) => {
    const out = render(FLAKY, dir);
    assert.ok(out.includes(failingLine), "the failing minute's lines are printed");
    // The untimed stack trace after it goes with it.
    const at = out.indexOf('Error: identity did not answer');
    assert.ok(at > 0 && out[at + 1] === '    at refresh (session.ts:12:3)');
    // The window runs from a minute before the attempt to a minute after it, and no further.
    const printed = out.map(lineTime).filter((t) => t !== null);
    const from = Date.parse('2026-12-04T06:06:46.377Z');
    const to = Date.parse('2026-12-04T06:14:07.397Z');
    const tailFrom = lineTime(log.at(-TAIL_LINES));
    assert.ok(printed.every((t) => (t >= from && t <= to) || t >= tailFrom));
    assert.ok(printed.includes(from + 23)); // 06:06:46.400, the first line in the window
    assert.ok(!printed.includes(from - 77)); // 06:06:46.300, the last line before it
    // Nothing is printed twice, and the tail ends the group as before.
    const body = out.slice(out.indexOf(`::group::${join(dir, 'identity.log')}`) + 1, out.indexOf('::endgroup::'));
    assert.deepEqual(body.slice(-TAIL_LINES), log.slice(-TAIL_LINES));
    const logLines = body.filter((l) => !l.startsWith('----- '));
    assert.equal(new Set(logLines).size, logLines.length);
    assert.match(out[0], /^Failed attempts in this shard/);
    assert.match(out[1], /2026-12-04T06:07:46\.377Z → 2026-12-04T06:13:07\.397Z {2}timedOut, try 1: J-academy-17 #1/);
  });
});

test('a shard with no failed attempt prints exactly what the step printed before: each log’s last 2000 lines', async () => {
  const { TAIL_LINES, render } = await load();
  const log = busyLog();
  const short = ['2026-12-04 06:06:58.753 UTC [3299] LOG:  starting PostgreSQL', 'no time here'];
  withLogs({ 'identity.log': log, 'postgres.log': short, 'notes.txt': ['not a log'] }, (dir) => {
    const before = [];
    for (const [name, lines] of [
      ['identity.log', log],
      ['postgres.log', short],
    ])
      before.push(`::group::${join(dir, name)}`, ...lines.slice(-TAIL_LINES), '::endgroup::');
    assert.deepEqual(render(GREEN, dir), before);
    // A shard whose report is missing or unreadable (Playwright's own error) prints the same tails.
    assert.deepEqual(render(null, dir), before);
  });
});

test('a log whose window is all inside the tail prints only its tail', async () => {
  const { selectLines, windows } = await load();
  const lines = [`{"time":${T0},"msg":"a"}`, `{"time":${T0 + 1000},"msg":"b"}`];
  const sel = selectLines(lines, windows([{ start: T0, end: T0 + 1000 }]));
  assert.deepEqual(sel.runs, []);
  assert.deepEqual(sel.tail, lines);
});

test('a window larger than its cap keeps its first and last half and counts what it left out', async () => {
  const { selectLines, windows } = await load();
  const lines = Array.from({ length: 30 }, (_, i) => `{"time":${T0 + i},"msg":"${i}"}`);
  const sel = selectLines(lines, windows([{ start: T0, end: T0 + 29 }], 0), { tail: 5, max: 10 });
  assert.equal(sel.runs.length, 1);
  assert.equal(sel.runs[0].omitted, 15);
  assert.deepEqual(sel.runs[0].lines, [...lines.slice(0, 5), '… 15 lines of this window left out …', ...lines.slice(20, 25)]);
  assert.deepEqual(sel.tail, lines.slice(25));
});

test('a missing logs folder prints only the attempts', async () => {
  const { render } = await load();
  const out = render(FLAKY, join(tmpdir(), 'stack-log-window-none-such'));
  assert.equal(out.length, 2);
});

// Run 47618550369 (hl-venue-daily, main, 6 Dec 2026), cut to the tests around the one that failed in its beforeAll:
// J-derivatives-01 #6 was reported at 06:49:04.637 for 0 ms, while the hook ran from 06:49:37 to 06:52:38 (#13780).
const HOOK_FAILED = {
  stats: { startTime: '2026-12-06T06:44:04.000Z', duration: 935_654 },
  suites: [
    {
      title: 'J-cex-spot-04-hl-venue.pw.mjs',
      specs: [
        {
          title: 'J-cex-spot-04 #3',
          tests: [{ results: [{ status: 'passed', startTime: '2026-12-06T06:48:59.300Z', duration: 5300, retry: 0, parallelIndex: 0 }] }],
        },
      ],
    },
    {
      title: 'J-derivatives-01-hl-orders-venue.pw.mjs',
      specs: [
        {
          title: 'J-derivatives-01 #6',
          tests: [{ results: [{ status: 'failed', startTime: '2026-12-06T06:49:04.637Z', duration: 0, retry: 0, parallelIndex: 0 }] }],
        },
        { title: 'J-derivatives-01 #8', tests: [{ results: [] }] },
      ],
    },
    {
      title: 'J-derivatives-01-hl-venue.pw.mjs',
      specs: [
        {
          title: 'J-derivatives-01 #4',
          tests: [{ results: [{ status: 'passed', startTime: '2026-12-06T06:53:50.000Z', duration: 5300, retry: 0, parallelIndex: 0 }] }],
        },
      ],
    },
  ],
};
/** The trade log of that shard: a line every 100 ms from 06:44 to 07:00, and the hook's refusal at 06:52:00. */
function hookLog() {
  const lines = [];
  const hookAt = Date.parse('2026-12-06T06:52:00.000Z');
  for (let t = Date.parse('2026-12-06T06:44:00.000Z'); t < Date.parse('2026-12-06T07:00:00.000Z'); t += 100) {
    lines.push(`{"level":30,"time":${t},"msg":"request completed"}`);
    if (t === hookAt) lines.push(`{"level":40,"time":${t},"msg":"venue session start refused"}`);
  }
  return lines;
}

test("planted: a step that failed in its beforeAll (timed at 0 ms) leaves the hook's minutes readable, not only its reported instant", async () => {
  const { failedAttempts, render, lineTime } = await load();
  const log = hookLog();
  const hookLine = `{"level":40,"time":${Date.parse('2026-12-06T06:52:00.000Z')},"msg":"venue session start refused"}`;
  assert.ok(!log.slice(-OLD_TAIL).includes(hookLine), 'the planted hook line must be out of the tail');
  withLogs({ 'trade.log': log }, (dir) => {
    const out = render(HOOK_FAILED, dir);
    assert.ok(out.includes(hookLine), "the hook's own minutes are printed");
    // It reaches the next test's start and a minute after it, and no further before the tail.
    const tailFrom = lineTime(log.at(-OLD_TAIL));
    const to = Date.parse('2026-12-06T06:54:50.000Z');
    assert.ok(
      out
        .map(lineTime)
        .filter((t) => t !== null)
        .every((t) => t <= to || t >= tailFrom),
    );
    assert.ok(
      out.some((l) =>
        l.includes('2026-12-06T06:49:04.637Z → 2026-12-06T06:49:04.637Z (timed at 0 ms: a hook ran on until 2026-12-06T06:53:50.000Z)'),
      ),
    );
  });
  // The last test of a shard failing in its hook runs on to the shard's end.
  const last = structuredClone(HOOK_FAILED);
  last.suites.pop();
  assert.equal(failedAttempts(last)[0].until, Date.parse('2026-12-06T06:59:39.654Z'));
  // Another worker slot's next test does not end it.
  const other = structuredClone(HOOK_FAILED);
  other.suites[2].specs[0].tests[0].results[0].parallelIndex = 1;
  assert.equal(failedAttempts(other)[0].until, Date.parse('2026-12-06T06:59:39.654Z'));
  // A timed attempt keeps its own end.
  assert.equal(failedAttempts(FLAKY)[0].until, failedAttempts(FLAKY)[0].end);
});

/** The "Stack logs on failure" step's own script, read from real-app-journeys.yml as CI runs it. */
function stepScript() {
  const yml = readFileSync(join(ROOT, '.github/workflows/real-app-journeys.yml'), 'utf8').split('\n');
  const at = yml.findIndex((l) => l.trim() === '- name: Stack logs on failure');
  assert.ok(at >= 0, 'real-app-journeys.yml has the "Stack logs on failure" step');
  const run = yml.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const indent = yml[run + 1].length - yml[run + 1].trimStart().length;
  const lines = [];
  for (let i = run + 1; i < yml.length; i++) {
    const l = yml[i];
    if (l.trim() && l.length - l.trimStart().length < indent) break;
    lines.push(l.slice(indent));
  }
  return lines.join('\n');
}

test('planted, the step as CI runs it: a flaky step early in the shard leaves its failing minute in the job output', () => {
  const log = busyLog();
  const failingLine = `{"level":30,"time":${Date.parse('2026-12-04T06:08:30.000Z')},"pid":4775,"msg":"request completed"}`;
  assert.ok(!log.slice(-OLD_TAIL).includes(failingLine), 'the planted failure must be out of the old tail');
  const state = mkdtempSync(join(tmpdir(), 'stack-log-window-step-'));
  try {
    const logs = join(state, 'logs');
    mkdirSync(logs);
    writeFileSync(join(logs, 'identity.log'), `${log.join('\n')}\n`);
    const report = join(state, 'report.json');
    writeFileSync(report, JSON.stringify(FLAKY));
    const r = spawnSync('bash', ['-e', '-c', stepScript()], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, JOB_STATUS: 'success', JOURNEY_REPORT: report, LOCAL_STACK_STATE: state },
    });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.split('\n');
    assert.ok(out.includes(failingLine), "the failing minute's service lines are in the step's output");
    assert.ok(out.includes('Error: identity did not answer'));
    assert.deepEqual(out.slice(-OLD_TAIL - 2, -2), log.slice(-OLD_TAIL), 'the tail still ends the group');
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

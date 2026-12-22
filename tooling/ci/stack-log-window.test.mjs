import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
const load = () => import('./stack-log-window.mjs');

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

test('planted: a step that failed early in a shard leaves its failing minute readable; the tail alone did not', async () => {
  const { TAIL_LINES, lineTime, render } = await load();
  const log = busyLog();
  const failing = Date.parse('2026-12-04T06:08:30.000Z');
  const failingLine = `{"level":30,"time":${failing},"pid":4775,"msg":"request completed"}`;
  assert.ok(!log.slice(-TAIL_LINES).includes(failingLine), 'the planted failure must be out of the old tail');
  assert.ok(lineTime(log.at(-TAIL_LINES)) > Date.parse('2026-12-04T06:13:07.397Z'));

  withLogs({ 'identity.log': log }, (dir) => {
    const out = render(FLAKY, dir);
    assert.ok(out.includes(failingLine), "the failing minute's lines are printed");
    const at = out.indexOf('Error: identity did not answer');
    assert.ok(at > 0 && out[at + 1] === '    at refresh (session.ts:12:3)');
    const printed = out.map(lineTime).filter((t) => t !== null);
    const from = Date.parse('2026-12-04T06:06:46.377Z');
    const to = Date.parse('2026-12-04T06:14:07.397Z');
    const tailFrom = lineTime(log.at(-TAIL_LINES));
    assert.ok(printed.every((t) => (t >= from && t <= to) || t >= tailFrom));
    assert.ok(printed.includes(from + 23));
    assert.ok(!printed.includes(from - 77));
    const body = out.slice(out.indexOf(`::group::${join(dir, 'identity.log')}`) + 1, out.indexOf('::endgroup::'));
    assert.deepEqual(body.slice(-TAIL_LINES), log.slice(-TAIL_LINES));
    const logLines = body.filter((l) => !l.startsWith('----- '));
    assert.equal(new Set(logLines).size, logLines.length);
    assert.match(out[0], /^Failed attempts in this shard/);
    assert.match(out[1], /2026-12-04T06:07:46\.377Z → 2026-12-04T06:13:07\.397Z {2}timedOut, try 1: J-academy-17 #1/);
  });
});


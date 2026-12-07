// test-seconds: reading vitest's Duration per package from a job log, and the median over runs of each package's
// summed pieces, the larger of the two Tests jobs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLog, secondsByDir } from './test-seconds.mjs';

const LOG = [
  '2026-12-07T10:58:49.1731255Z  RUN  v4.1.12 /home/runner/work/intafaced/intafaced/packages/safe-regex',
  '2026-12-07T10:58:49.1734918Z  Test Files  1 passed (1)',
  '2026-12-07T10:58:49.1738251Z    Duration  309ms (transform 37ms, setup 0ms, import 77ms, tests 24ms, environment 0ms)',
  '2026-12-07T10:58:51.3372487Z  \x1b[46m RUN \x1b[49m v4.1.12 /home/runner/work/intafaced/intafaced/services/svc-notify',
  '2026-12-07T11:02:28.3141120Z    Duration  213.05s (transform 12.53s, setup 0ms, import 103.41s, tests 78.49s, environment 30ms)',
  '2026-12-07T11:02:29.0000000Z    Duration  9.00s (a second Duration with no RUN before it is not counted)',
].join('\n');

test('parseLog: each RUN line pairs with the next Duration, in seconds, colour codes stripped', () => {
  assert.deepEqual(parseLog(LOG), [
    { dir: 'packages/safe-regex', seconds: 0.309 },
    { dir: 'services/svc-notify', seconds: 213.05 },
  ]);
});

test('secondsByDir: pieces summed per run, the median over runs, the larger of the two jobs', () => {
  const job = (run, kind, dir, seconds) => ({ run, kind, durations: [{ dir, seconds }] });
  const jobs = [
    job(1, 'tests', 'services/svc-pay', 100),
    job(1, 'tests', 'services/svc-pay', 50),
    job(2, 'tests', 'services/svc-pay', 160),
    job(3, 'tests', 'services/svc-pay', 400),
    job(1, 'ahead', 'services/svc-pay', 20),
    job(1, 'tests', 'packages/ui', 30),
    job(2, 'ahead', 'packages/ui', 41),
  ];
  assert.deepEqual(secondsByDir(jobs), { 'services/svc-pay': 160, 'packages/ui': 41 });
});

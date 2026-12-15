import test from 'node:test';
import assert from 'node:assert/strict';
import { fileMsByDir, parseFiles, pickFullShardRuns } from './test-seconds.mjs';

const FILE_LOG = [
  '2026-12-07T12:10:33.7699271Z  RUN  v4.1.12 /home/runner/work/intafaced/intafaced/services/svc-pay',
  '2026-12-07T12:10:33.7700673Z  ✓ src/a.test.ts (2 tests) 71ms',
  '2026-12-07T12:10:33.7708427Z  \x1b[32m✓\x1b[39m src/b.test.ts \x1b[2m(3 tests)\x1b[22m 2156ms',
  '2026-12-07T12:10:33.7709214Z      ✓ a single slow test inside b, not a file  2041ms',
  '2026-12-07T12:10:33.7710590Z  ↓ src/c.test.ts (4 tests | 4 skipped) 1.5s',
  '2026-12-07T12:10:33.7724668Z    Duration  8.36s (transform 300ms, setup 0ms, import 2.7s, tests 3.7s, environment 0ms)',
  '2026-12-07T12:10:34.0000000Z  ✓ src/stray.test.ts (1 test) 9ms',
].join('\n');

test('parseFiles: each file of a RUN … Duration block, its tests plus an equal share of the run overhead', () => {
  assert.deepEqual(parseFiles(FILE_LOG), [
    { dir: 'services/svc-pay', file: 'src/a.test.ts', ms: 1071 },
    { dir: 'services/svc-pay', file: 'src/b.test.ts', ms: 3156 },
    { dir: 'services/svc-pay', file: 'src/c.test.ts', ms: 2500 },
  ]);
});

test('fileMsByDir: the median over runs, the larger of the two jobs, only the dirs asked for', () => {
  const job = (run, kind, dir, file, ms) => ({ run, kind, files: [{ dir, file, ms }] });
  const jobs = [
    job(1, 'tests', 'services/svc-pay', 'b.test.ts', 100),
    job(2, 'tests', 'services/svc-pay', 'b.test.ts', 300),
    job(3, 'tests', 'services/svc-pay', 'b.test.ts', 900),
    job(1, 'ahead', 'services/svc-pay', 'b.test.ts', 50),
    job(1, 'tests', 'services/svc-pay', 'a.test.ts', 10),
    job(1, 'ahead', 'services/svc-pay', 'a.test.ts', 40),
    job(1, 'tests', 'packages/ui', 'x.test.ts', 5),
  ];
  assert.deepEqual(fileMsByDir(jobs, new Set(['services/svc-pay'])), {
    'services/svc-pay': { 'a.test.ts': 40, 'b.test.ts': 300 },
  });
});

// Catches: test-seconds.mjs --write picking 0-shard reused or partial main CI runs and writing empty shard weights; types, lint and existing parse-only tests miss run selection.
test('pickFullShardRuns: skips reused (0-shard) and partial main runs and stops at count full runs', () => {
  const byRun = {
    10: [{ id: 1, name: 'Affected tests' }],
    9: [{ id: 2, name: 'Tests (1/2)' }],
    8: [
      { id: 3, name: 'Tests (1/2)' },
      { id: 4, name: 'Tests (2/2)' },
      { id: 5, name: 'Tests a year ahead (1/2)' },
    ],
    7: [
      { id: 6, name: 'Tests (1/2)' },
      { id: 7, name: 'Tests (2/2)' },
    ],
    6: [
      { id: 8, name: 'Tests (1/2)' },
      { id: 9, name: 'Tests (2/2)' },
    ],
  };
  const seen = [];
  const picked = pickFullShardRuns([10, 9, 8, 7, 6], 2, (run) => {
    seen.push(run);
    return byRun[run];
  });
  assert.deepEqual(
    picked.map((p) => p.run),
    [8, 7],
  );
  assert.equal(picked[0].jobs.length, 3);
  assert.deepEqual(seen, [10, 9, 8, 7]);
});

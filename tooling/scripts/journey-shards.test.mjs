// Proves the journey shard split without a run. Run: node --test tooling/scripts/journey-shards.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  JOURNEY_DIR,
  MAX_SHARDS,
  TARGETED_MAX_SHARDS,
  UNTIMED_STEP_MS,
  estimateDurations,
  journeyFiles,
  custodyShares,
  planByCustody,
  planCovers,
  planShards,
  targetedShards,
} from './journey-shards.mjs';

test("with no timed file every step counts the same, a step's time on main", () => {
  assert.equal(UNTIMED_STEP_MS, 16_000);
  const steps = new Map([
    ['a', 3],
    ['b', 1],
  ]);
  assert.deepEqual(
    [...estimateDurations(['a', 'b'], new Map(), new Map(), steps)],
    [
      ['a', 3 * UNTIMED_STEP_MS],
      ['b', 1 * UNTIMED_STEP_MS],
    ],
  );
});

// #8032: run 43130806194 could not download the last reports (HTTP 403, the installation's rate limit), planned "about
// 0 min" on the 8-shard floor, and every shard hit its time limit. With no report the full suite still plans its size.
test('the planner as the workflow calls it with no report plans the full suite at its real size, not the floor', () => {
  const run = execFileSync(process.execPath, ['tooling/scripts/journey-shards.mjs', '--shards', 'auto'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const shards = JSON.parse(run);
  // Well past the 8-shard floor #8032 fell to: the untimed suite is far over 32 shards of 10 minutes, so it plans past
  // the old pull-request ceiling, within main's.
  assert.ok(shards.length > 32 && shards.length <= MAX_SHARDS, `${shards.length} shards`);
  assert.deepEqual(shards.flatMap((s) => s.split(' ')).sort(), journeyFiles(JOURNEY_DIR));
});

// #11077: a launch-desk file's stack runs custody as launch does, a frozen journey's on today's, so no shard mixes them.
test('plans each custody switch apart, so no shard mixes a launch-desk file with a frozen one', () => {
  const files = [
    'J-a-1.pw.mjs',
    'J-a-1-venue.pw.mjs',
    'J-a-2.pw.mjs',
    'J-b-1.pw.mjs',
    'J-b-2.pw.mjs',
    'J-b-3.pw.mjs',
    'J-b-4.pw.mjs',
    'J-b-5.pw.mjs',
  ];
  const durations = new Map(files.map((f) => [f, 60_000]));
  const custodyOf = (f) => (f.startsWith('J-a-') ? 'off' : 'on');
  const plan = planByCustody(files, durations, 4, new Set(), new Set(), custodyOf);
  assert.equal(plan.length, 4);
  assert.deepEqual(planCovers(plan, files, new Set(), custodyOf), []);
  assert.deepEqual(
    plan.map((bin) => custodyOf(bin.files[0])),
    ['off', 'on', 'on', 'on'],
  );
  // The same files planned without the switch mix them, and planCovers names it.
  const mixed = planShards(files, durations, 3);
  assert.ok(planCovers(mixed, files, new Set(), custodyOf).some((p) => /mixes custody off and on/.test(p)));
  // One shard can't keep two switches apart; the caller takes one more shard.
  assert.throws(() => planByCustody(files, durations, 1, new Set(), new Set(), custodyOf), /cannot keep 2 custody switches apart/);
  // Without a switch the plan is planShards' own.
  assert.deepEqual(planByCustody(files, durations, 3), planShards(files, durations, 3));
});

test('gives each custody group shards by its time, at least one, no more than its files, and one per fresh file', () => {
  const groups = [{ files: ['a1', 'a2'] }, { files: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'] }];
  const durations = new Map([...groups[0].files, ...groups[1].files].map((f) => [f, 60_000]));
  assert.deepEqual(custodyShares(groups, durations, 4), [1, 3]);
  assert.deepEqual(custodyShares(groups, durations, 20), [2, 6]);
  assert.deepEqual(custodyShares(groups, durations, 2), [1, 1]);
  assert.deepEqual(custodyShares(groups, durations, 4, new Set(['a1', 'a2'])), [2, 2]);
});

test("the planner's real plan never mixes custody in a shard (launch-custody.mjs)", () => {
  const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const out = execFileSync('node', ['tooling/scripts/journey-shards.mjs', '--shards', 'auto'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const shard of JSON.parse(out)) {
    const r = spawnSync('node', ['tooling/scripts/launch-custody.mjs', '--files', shard], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^(on|off)\n$/);
  }
});

test("a run by hand's shard cap is checked on the custody-separated plan CI runs", () => {
  const min = 60_000;
  const frozen = Array.from({ length: 40 }, (_, i) => `J-b-${i + 1}.pw.mjs`);
  const files = ['J-a-1.pw.mjs', ...frozen];
  const durations = new Map([['J-a-1.pw.mjs', min], ...frozen.map((f) => [f, 10 * min])]);
  const custodyOf = (f) => (f.startsWith('J-a-') ? 'off' : 'on');
  // Mixed, 10 shards hold 41 minutes at most, under the 45-minute limit; kept apart, the frozen files get 9 shards of 50.
  assert.equal(targetedShards(files, durations, 10 * min, 45 * min), TARGETED_MAX_SHARDS);
  assert.ok(targetedShards(files, durations, 10 * min, 45 * min, false, custodyOf) > TARGETED_MAX_SHARDS);
});

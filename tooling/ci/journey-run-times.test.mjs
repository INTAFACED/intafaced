// Proves the journey run read (project-state#4415). Run: node --test tooling/ci/journey-run-times.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { median, readAttempt, verdict } from './journey-run-times.mjs';

const at = (m) => new Date(Date.parse('2026-12-05T21:00:00Z') + m * 60_000).toISOString();
const job = (name, from, to, conclusion = 'success') => ({ name, started_at: at(from), completed_at: at(to), conclusion });

test('an attempt runs from its first job to its last; its spread is its slowest shard over its median one', () => {
  const row = readAttempt([
    job('What this run runs', 0, 1),
    job('Build the stack once', 1, 3),
    job('Journeys (shard 1 of 3)', 3, 13),
    job('Journeys (shard 2 of 3)', 3, 15),
    job('Journeys (shard 3 of 3)', 3, 19),
    job('Real-app journeys', 19, 21),
    { name: 'Let deferred runs go', started_at: at(0), completed_at: at(40), conclusion: 'skipped' },
  ]);
  assert.equal(row.minutes, 21, 'a skipped job does not stretch the run');
  assert.deepEqual(row.shards, [10, 12, 16]);
  assert.equal(row.spread, 16 / 12);
});

test('runs with no shard are left out of the bars; either bar fails on one run past it', () => {
  const ok = { minutes: 16, shards: [10, 12], spread: 1.2 };
  const none = { minutes: 2, shards: [], spread: null };
  assert.deepEqual(verdict([ok, none, null]), {
    attempts: 2,
    journeyRuns: 1,
    runMedian: 16,
    runBar: true,
    spreadOver: 0,
    worstSpread: 1.2,
    spreadBar: true,
  });
  const v = verdict([ok, { minutes: 26, shards: [10, 14], spread: 1.4 }, { minutes: 25, shards: [10], spread: 1 }]);
  assert.equal(v.runMedian, 25);
  assert.equal(v.runBar, false);
  assert.equal(v.spreadOver, 1);
  assert.equal(v.spreadBar, false);
  assert.equal(median([]), null);
});

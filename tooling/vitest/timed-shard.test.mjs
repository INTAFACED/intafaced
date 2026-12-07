// timed-shard: the pieces of a package run in parts (`vitest --shard`) are packed by measured file time, together run
// every file exactly once, and come out the same for the same files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pieceOf, readFileWeights } from './timed-shard.mjs';
import { SPLIT } from '../ci/test-shards.mjs';

const pieces = (keys, weights, m) => Array.from({ length: m }, (_, i) => pieceOf(keys, weights, i + 1, m));
const sum = (keys, weights) => keys.reduce((n, k) => n + weights[k], 0);

test('pieceOf: every file in exactly one piece, the same pieces for the same files in any order', () => {
  const keys = Array.from({ length: 37 }, (_, i) => `src/f${i}.test.ts`);
  const weights = Object.fromEntries(keys.map((k, i) => [k, (i * 7919) % 1000]));
  for (const m of [1, 2, 3, 6, 40]) {
    const ps = pieces(keys, weights, m);
    assert.deepEqual(ps.flat().sort(), [...keys].sort(), `${m} pieces run every file once`);
    assert.deepEqual(pieces([...keys].reverse(), weights, m), ps, `${m} pieces do not depend on the files' order`);
  }
});

test('pieceOf: balanced by time where a count split is not (the svc-pay shape: the slow files bunched)', () => {
  // 30 files: the first 10 slow (20 s), the rest fast (1 s). A count split in this order gives 200, 10 and 10 s.
  const keys = Array.from({ length: 30 }, (_, i) => `src/f${String(i).padStart(2, '0')}.test.ts`);
  const weights = Object.fromEntries(keys.map((k, i) => [k, i < 10 ? 20_000 : 1_000]));
  const times = pieces(keys, weights, 3).map((p) => sum(p, weights));
  assert.ok(Math.max(...times) - Math.min(...times) <= 20_000, `pieces within one file of each other: ${times}`);
  assert.ok(Math.max(...times) <= 80_000, `the slowest piece near a third of 220 s: ${times}`);
});

test('pieceOf: an unmeasured file weighs the median of the measured ones and still lands in one piece', () => {
  const weights = { 'a.test.ts': 100, 'b.test.ts': 200, 'c.test.ts': 300 };
  const keys = ['a.test.ts', 'b.test.ts', 'c.test.ts', 'new.test.ts'];
  const ps = pieces(keys, weights, 2);
  assert.deepEqual(ps.flat().sort(), keys);
  assert.deepEqual(ps, [
    ['c.test.ts', 'a.test.ts'],
    ['b.test.ts', 'new.test.ts'],
  ]);
  assert.deepEqual(pieces(['x', 'y', 'z'], {}, 2).flat().sort(), ['x', 'y', 'z'], 'nothing measured: one each, in turn');
});

test('test-file-seconds.json: measured files for every package run in pieces, each a number of ms', () => {
  const files = readFileWeights();
  const dirs = Object.keys(files);
  assert.ok(dirs.length >= Object.keys(SPLIT).length, `files measured for ${dirs.length} packages, ${Object.keys(SPLIT).length} split`);
  for (const [dir, byFile] of Object.entries(files)) {
    assert.ok(Object.keys(byFile).length > 0, `${dir} has measured files`);
    for (const [f, ms] of Object.entries(byFile)) assert.ok(Number.isInteger(ms) && ms >= 0, `${dir}/${f}: ${ms}`);
  }
});

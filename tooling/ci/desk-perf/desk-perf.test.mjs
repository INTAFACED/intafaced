import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { combineParts, median, percentile, verdict } from './desk-perf.mjs';
import { BUSY_PATHS, TRADES_PER_READ, busyAnswer, nudge, scale } from './busy-feed.mjs';

const book = {
  status: 200,
  json: {
    venueId: 'v',
    value: { symbol: 'BTC-PERP', bids: [{ price: '58791', amount: '0.0034' }], asks: [{ price: '1660.1', amount: '2' }] },
    test: true,
  },
};

test('nudge moves a decimal by units of its last place, never below one unit', () => {
  assert.equal(nudge('58791', 2), '58793');
  assert.equal(nudge('1660.1', -2), '1659.9');
  assert.equal(nudge('0.0001', -5), '0.0001');
  assert.equal(nudge('4.5342', 1), '4.5343');
  assert.equal(nudge('not a number', 1), 'not a number');
});

test('scale multiplies by (10 + tenths) / 10 in decimal', () => {
  assert.equal(scale('2', 0), '2');
  assert.equal(scale('2', 5), '3');
  assert.equal(scale('0.0034', 3), '0.00442');
});

test('each book read is a changed market, the same for the same read', () => {
  const one = busyAnswer('/api/v1/venue/book', book, 1);
  const two = busyAnswer('/api/v1/venue/book', book, 2);
  assert.notDeepEqual(one.json.value, two.json.value);
  assert.deepEqual(busyAnswer('/api/v1/venue/book', book, 2), two);
  assert.equal(two.json.test, true, 'still labelled TEST');
  assert.equal(typeof two.json.value.bids[0].price, 'string');
});

test('each trades read adds new prints at the top and keeps the length', () => {
  const trades = {
    status: 200,
    json: { value: Array.from({ length: 30 }, (_, i) => ({ tradeId: `t${i}`, price: '58847', amount: '0.001', takerSide: 'buy' })) },
  };
  const read = busyAnswer('/api/v1/venue/trades', trades, 3).json.value;
  assert.equal(read.length, 30);
  assert.deepEqual(
    read.slice(0, TRADES_PER_READ).map((t) => t.tradeId),
    ['busy-3-0', 'busy-3-1', 'busy-3-2', 'busy-3-3', 'busy-3-4'],
  );
  assert.equal(read[TRADES_PER_READ].tradeId, 't0');
});

test('best prices and marks move; a refusal and other reads pass through', () => {
  const best = { status: 200, json: { value: { bid: '58786', ask: null } } };
  assert.deepEqual(busyAnswer('/api/v1/venue/best-prices', best, 4).json.value, { bid: '58788', ask: null });
  const positions = { status: 200, json: { value: [{ symbol: 'BTC-PERP', markPrice: '58800.0' }] } };
  assert.equal(busyAnswer('/api/v1/venue/positions', positions, 4).json.value[0].markPrice, '58802.0');
  const refused = { status: 503, json: { error: 'x' } };
  assert.equal(busyAnswer('/api/v1/venue/book', refused, 1), refused);
  assert.equal(busyAnswer('/api/v1/venue/markets', book, 1), book);
  assert.ok(BUSY_PATHS.includes('/api/v1/venue/book'));
});

const base = { firstDataMs: 2000, longTaskMs: 100, frameP95Ms: 16.7 };
const at = (head) => verdict([base, base, base].map((b) => ({ base: b, head: { ...base, ...head } }))).failed;

test('the verdict: head above 1.5 times base fails, base taken no lower than its floor', () => {
  assert.equal(at({}), false, 'base against itself passes');
  assert.equal(at({ firstDataMs: 3001 }), true, 'first data over 1.5 times fails');
  assert.equal(at({ firstDataMs: 3000 }), false, 'first data at 1.5 times passes');
  assert.equal(at({ longTaskMs: 375 }), false, 'long tasks judged against their floor');
  assert.equal(at({ longTaskMs: 376 }), true, 'long tasks over 1.5 times the floor fail');
  assert.equal(at({ frameP95Ms: 50 }), false, 'a frame gap within 1.5 times two refreshes passes');
  assert.equal(at({ frameP95Ms: 51 }), true, 'a frame gap over it fails');
  assert.equal(at({ frameP95Ms: Number.NaN }), true, 'a number that could not be measured fails');
});

test('the verdict judges pairs: a slow moment slows both sides of its pair; a slow head in most pairs fails', () => {
  const slow = { ...base, firstDataMs: 4000 };
  const pairs = [
    { base, head: base },
    { base: slow, head: { ...slow, firstDataMs: 4400 } },
    { base, head: { ...base, firstDataMs: 2100 } },
  ];
  const slowHead = { base, head: { ...base, firstDataMs: 6000 } };
  assert.equal(verdict(pairs).failed, false, 'one slow pair, slow on both sides, passes');
  assert.equal(verdict([...pairs, slowHead, slowHead]).failed, false, 'two slow heads of five pass');
  assert.equal(verdict([...pairs.slice(0, 2), slowHead, slowHead, slowHead]).failed, true, 'three slow heads of five fail');
});

test('median and percentile', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(
    percentile(
      [...Array(100).keys()].map((x) => x + 1),
      95,
    ),
    95,
  );
});

// Catches: sharded desk-perf part merging silently dropping a missing/duplicate/inconsistent trial part or diverging from serial verdict/proof checks (types and lint cannot catch shard-aggregation logic bugs).
test('combineParts matches serial verdict, catches planted regression/proof failure, and fails closed on missing or inconsistent parts', () => {
  const slow = { ...base, firstDataMs: 4000 };
  const planted = { ...base, longTaskMs: 8000, frameP95Ms: 120 };
  const parts = [
    { part: '3', kind: 'pair', index: 2, base, head: { ...base, firstDataMs: 2100 } },
    { part: '1', kind: 'pair', index: 0, base, head: base },
    { part: '2', kind: 'pair', index: 1, base: slow, head: { ...slow, firstDataMs: 4400 } },
    { part: 'prove', kind: 'prove', planted },
  ];
  const ok = combineParts(parts, { trials: 3, prove: true });
  assert.equal(ok.skipped, false);
  assert.equal(ok.verdict.failed, false);
  assert.equal(ok.proof.failed, true);
  assert.deepEqual(ok.runs.before, [base, slow, base]);

  const regressed = combineParts(
    [
      { part: '1', base, head: { ...base, firstDataMs: 5000 } },
      { part: '2', base, head: { ...base, firstDataMs: 5000 } },
      { part: '3', base, head: base },
      { part: 'prove', planted },
    ],
    { trials: 3, prove: true },
  );
  assert.equal(regressed.verdict.failed, true);

  const missedPlant = combineParts(
    [
      { part: '1', base, head: base },
      { part: '2', base, head: base },
      { part: '3', base, head: base },
      { part: 'prove', planted: base },
    ],
    { trials: 3, prove: true },
  );
  assert.equal(missedPlant.proof.failed, false);

  const skipped = combineParts(
    [
      { part: '1', skipped: true, files: 12 },
      { part: '2', skipped: true, files: 12 },
      { part: 'prove', skipped: true, files: 12 },
    ],
    { trials: 2, prove: true },
  );
  assert.deepEqual(skipped, { skipped: true, files: 12 });

  assert.throws(() => combineParts(parts.slice(0, 3), { trials: 3, prove: true }), /missing trial part\(s\): prove/);
  assert.throws(() => combineParts([...parts, { part: '1', base, head: base }], { trials: 3, prove: true }), /duplicate part 1/);
  assert.throws(
    () =>
      combineParts(
        [
          { part: '1', skipped: true, files: 12 },
          { part: '2', base, head: base },
        ],
        { trials: 2, prove: false },
      ),
    /inconsistent skip/,
  );
});

// Catches: CLI --combine exiting 0 on a regressed desk or uncaught planted fault instead of returning exit 1 / 2 and writing desk-perf.json (unit tests on combineParts alone do not cover CLI flag parsing or exit codes).
test('CLI --combine writes desk-perf.json and exits 0 on pass, 1 on regression, 2 on missed planted fault', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-perf-combine-'));
  try {
    const out = join(dir, 'out');
    const write = (name, obj) => writeFileSync(join(dir, name), JSON.stringify(obj));
    const planted = { ...base, longTaskMs: 8000, frameP95Ms: 120 };
    write('desk-perf-part-1.json', { part: '1', base, head: base });
    write('desk-perf-part-2.json', { part: '2', base, head: base });
    write('desk-perf-part-prove.json', { part: 'prove', planted });
    execFileSync(process.execPath, ['tooling/ci/desk-perf/desk-perf.mjs', '--combine', dir, '--trials', '2', '--prove', '--out', out], {
      stdio: 'pipe',
    });
    const saved = JSON.parse(readFileSync(join(out, 'desk-perf.json'), 'utf8'));
    assert.equal(saved.verdict.failed, false);
    assert.equal(saved.proof.failed, true);

    write('desk-perf-part-prove.json', { part: 'prove', planted: base });
    assert.throws(
      () =>
        execFileSync(process.execPath, ['tooling/ci/desk-perf/desk-perf.mjs', '--combine', dir, '--trials', '2', '--prove'], {
          stdio: 'pipe',
        }),
      (e) => e.status === 2 && /did not catch its planted fault/.test(String(e.stderr)),
    );

    write('desk-perf-part-prove.json', { part: 'prove', planted });
    write('desk-perf-part-1.json', { part: '1', base, head: { ...base, firstDataMs: 6000 } });
    write('desk-perf-part-2.json', { part: '2', base, head: { ...base, firstDataMs: 6000 } });
    assert.throws(
      () =>
        execFileSync(process.execPath, ['tooling/ci/desk-perf/desk-perf.mjs', '--combine', dir, '--trials', '2', '--prove'], {
          stdio: 'pipe',
        }),
      (e) => e.status === 1 && /first data \(ms\)/.test(String(e.stderr)),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

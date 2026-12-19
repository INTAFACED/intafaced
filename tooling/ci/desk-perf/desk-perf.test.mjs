import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { median, percentile, runPairs, sameBuild, verdict } from './desk-perf.mjs';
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
  assert.equal(at({ longTaskMs: 150 }), false, 'long tasks judged against their floor');
  assert.equal(at({ longTaskMs: 151 }), true, 'long tasks over 1.5 times the floor fail');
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

// Catches: a regression that serializes base/head trials or overlaps pairs across rounds in runPairs, which types, lint, and verdict tests miss.
test('runPairs overlaps base and head within each pair and keeps pairs sequential', async () => {
  let active = 0;
  let maxActive = 0;
  const started = [];
  const waiting = new Map();
  const runs = await runPairs(3, async (side, i) => {
    started.push(`${side}:${i}`);
    active += 1;
    maxActive = Math.max(maxActive, active);
    let gate = waiting.get(i);
    if (!gate) {
      let release;
      const ready = new Promise((resolve) => {
        release = resolve;
      });
      gate = { ready, release };
      waiting.set(i, gate);
      await gate.ready;
    } else {
      gate.release();
      await Promise.resolve();
    }
    active -= 1;
    return { side, i };
  });
  assert.equal(maxActive, 2, 'base and head overlap inside a pair without overlapping across pairs');
  assert.deepEqual(started, ['before:0', 'after:0', 'after:1', 'before:1', 'before:2', 'after:2']);
  assert.deepEqual(
    runs.before.map((r) => r.i),
    [0, 1, 2],
  );
  assert.deepEqual(
    runs.after.map((r) => r.i),
    [0, 1, 2],
  );
});

// Catches: sameBuild falsely skipping a changed build (e.g. a 1-byte content edit under the same filename or an added asset)
// or failing to skip byte-identical Customer builds without launching Chromium.
test('sameBuild detects byte-identical builds and catches content or file-list changes', () => {
  const root = mkdtempSync(join(tmpdir(), 'desk-perf-same-'));
  const a = join(root, 'a');
  const b = join(root, 'b');
  try {
    mkdirSync(join(a, 'assets'), { recursive: true });
    mkdirSync(join(b, 'assets'), { recursive: true });
    writeFileSync(join(a, 'index.html'), '<html>same</html>');
    writeFileSync(join(b, 'index.html'), '<html>same</html>');
    writeFileSync(join(a, 'assets', 'app.js'), 'console.log(1);');
    writeFileSync(join(b, 'assets', 'app.js'), 'console.log(1);');
    assert.deepEqual(sameBuild(a, b), { same: true, count: 2 });

    writeFileSync(join(b, 'assets', 'app.js'), 'console.log(2);');
    assert.equal(sameBuild(a, b).same, false, 'same filename with different byte fails');

    writeFileSync(join(b, 'assets', 'app.js'), 'console.log(1);');
    writeFileSync(join(b, 'assets', 'extra.js'), 'export {};');
    assert.equal(sameBuild(a, b).same, false, 'extra file fails');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

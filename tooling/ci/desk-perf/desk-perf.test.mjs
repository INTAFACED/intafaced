// The perp desk measure (#12065) without a browser: the busy market changes every read the desk repaints, the same way
// for base and head, in decimal strings; and the verdict judges pairs of trials as desk-perf.mjs's own self-test says.
// Run: node --test tooling/ci/desk-perf/desk-perf.test.mjs (also by the tooling-tests gate).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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

test("the verdict's self-test passes", () => {
  const out = execFileSync(process.execPath, [fileURLToPath(new URL('./desk-perf.mjs', import.meta.url)), '--self-test'], {
    encoding: 'utf8',
  });
  assert.match(out, /self-test: ok/);
});

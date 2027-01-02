// What a hunt says it reached, and where the next one begins. `node --test tooling/bombadil/tested.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startsAfter } from './hunt.mjs';
import { came, reached, SITUATIONS, told } from './tested.mjs';
import { STARTS } from './world.mjs';

const BEGAN = 1_000_000;
/** A game as it is written down: one look a second, each with what the exchange held then. */
const game = (truths, { sent = [], yes = [], weather = [], actions = [] } = {}) =>
  told(
    truths.map((truth, i) => ({
      index: i,
      metadata: {
        action: actions[i] ?? null,
        violations: [],
        snapshots: [
          {
            value: {
              at: BEGAN + i * 1000,
              truth: { at: BEGAN + i * 1000, began: BEGAN, positions: [], orders: [], prices: { BTC: 60000 }, ...truth },
              positions: null,
              orders: null,
              review: null,
            },
          },
        ],
      },
    })),
    { sent, yes, weather },
  ).situations;
const long = { market: 'BTC-PERP', side: 'long', size: '0.02', mark: '60000', liq: null, mode: 'cross' };
const stop = { ref: '1', market: 'BTC-PERP', role: 'stop_loss', reduceOnly: true, left: '0.02', whole: '0.02', price: '58000' };
const waits = { ref: '2', market: 'BTC-PERP', role: null, reduceOnly: false, left: '0.3', whole: '0.3', price: '59000' };
const met = (...all) =>
  Object.entries(game(...all))
    .filter(([, n]) => n)
    .map(([name]) => name);

// Catches: a start that is there for a situation nobody counts, which would draw the night to it for ever.
test('every start says what it is there for, in words that are counted', () => {
  for (const [start, { reaches }] of Object.entries(STARTS)) {
    assert.ok(reaches.length, start);
    for (const name of reaches) assert.ok(name in SITUATIONS, `${start}: ${name}`);
  }
});
test('an empty game reaches nothing', () => assert.deepEqual(met([{}, {}]), []));
test('an order that fills bit by bit is told from one that waits whole', () => {
  const at = (left) => ({ positions: [long], orders: [stop, { ...waits, left }] });
  assert.ok(!met([at('0.3'), at('0.3')]).includes('an order is filled in part'));
  assert.ok(met([at('0.3'), at('0.2')]).includes('an order is filled in part'));
  assert.ok(!met([at('0.3'), at('0.2')]).includes('one order fills in several parts'));
  assert.ok(met([at('0.3'), at('0.2'), at('0.1')]).includes('one order fills in several parts'));
});
test('a stop that went off at its price is none that somebody took away', () => {
  const was = { positions: [long], orders: [stop] };
  assert.ok(met([was, { prices: { BTC: 57000 } }]).includes('a stop closes a trade'));
  assert.ok(!met([was, { prices: { BTC: 60000 } }]).includes('a stop closes a trade'));
});
test('a lost answer is told apart by what it answered', () => {
  const lost = (intent) => ({ at: BEGAN + 500, name: 'a', went: 'accepted, answer lost', intent });
  const names = met([{}, {}], { sent: [lost({ kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP' }] })] });
  assert.ok(names.includes('the answer to a cancel is lost') && !names.includes('the answer to an order is lost'));
});
test('the line says how many, on which device, and every name that never came up', () => {
  const [one, other] = Object.keys(SITUATIONS);
  const hunts = [
    { phone: false, situations: { [one]: 2 } },
    { phone: true, situations: { [one]: 1, [other]: 0 } },
  ];
  assert.match(
    reached(hunts),
    new RegExp(`^Reached 1 of ${Object.keys(SITUATIONS).length} situations \\(desk 1, phone 1\\)\\. Never: ${other}`),
  );
  assert.equal(came(hunts)[one], 3);
});
test('the night begins where the last one came least, and still goes everywhere', () => {
  const last = Object.fromEntries(Object.keys(SITUATIONS).map((name) => [name, 30]));
  for (const name of STARTS['a thin book'].reaches) last[name] = 0;
  const starts = startsAfter(last);
  assert.equal(starts[0], 'a thin book');
  assert.deepEqual(new Set(starts), new Set(Object.keys(STARTS)));
  assert.deepEqual(startsAfter(null), Object.keys(STARTS));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDec as d } from './money.mjs';
import { countAccount, differenceCents, observation } from './stop-outcome.mjs';

const H = 3600000;
const sold = {
  id: 'a',
  orderId: 's',
  coin: 'BTC',
  atMs: H / 2,
  feeCoin: 'USDC',
  side: 'sell',
  size: d('2'),
  price: d('10'),
  fee: d('0.01'),
  before: d('2'),
};
const stop = { id: 's', coin: 'BTC', side: 'sell', stop: true, size: d('2') };
function setup() {
  const market = {
    quarters: new Map([
      [0.75 * H, d('9')],
      [24.5 * H, d('8')],
      [24.75 * H, d('11')],
      [168.5 * H, d('13')],
      [192.5 * H, d('9')],
    ]),
    opens: new Map(),
    perHour: new Map(),
  };
  for (let t = H; t <= 192 * H; t += H) {
    market.opens.set(t, d('10'));
    market.perHour.set(t, d('0.001'));
  }
  return { market, base: { markets: new Map([['BTC', market]]), history: [stop], fills: [sold], from: 0, asOf: 200 * H } };
}
test('actual exit fees, alternative fee, rebates, credits and debits apply once before a single cent floor', () => {
  const price = d('10');
  const fills = [{ ...sold, fee: d('0.01000001') }];
  assert.equal(differenceCents({ side: 'long', fills, price, fee: 0n, funding: 0n }), -2n);
  assert.equal(differenceCents({ side: 'long', fills, price, fee: d('0.01'), funding: d('-0.01') }), 0n);
  assert.equal(differenceCents({ side: 'short', fills, price: d('11'), fee: d('0.01'), funding: d('0.01') }), 198n);
  assert.equal(differenceCents({ side: 'long', fills, price, fee: null, funding: 0n }), null);
});
test('split reductions count once, a later rebound can reverse the sign at a later checkpoint', () => {
  const { market, base } = setup();
  const partial = [
    { ...sold, size: d('1'), before: d('3') },
    { ...sold, id: 'b', size: d('1') },
  ];
  const counts = countAccount({ ...base, fills: partial });
  assert.equal(observation(market, partial, 24, base.asOf), 446n);
  assert.equal(counts.offered, 1);
  assert.equal(counts.at7, 1);
  assert.equal(counts.positive7, 0);
  assert.equal(counts.positive8, 1);
  assert.equal(counts.hourAhead, 1);
  assert.equal(counts.hourStill, 0);
  market.perHour.delete(H);
  assert.equal(countAccount(base).missing, 1);
  assert.equal(countAccount(base).offered, 0);
});
test('no guessed origin, missing quantity, reentry, forced exit, unknown fees or future price', () => {
  const { base, market } = setup();
  const added = { ...sold, orderId: 'b', side: 'buy', before: 0n, atMs: 2 * H };
  for (const change of [
    { history: [] },
    { history: [{ ...stop, stop: false }] },
    { fills: [{ ...sold, liquidates: true }] },
    { fills: [{ ...sold, feeCoin: 'ETH' }] },
    { fills: [sold, added] },
    { fills: [{ ...sold, size: d('1') }] },
    { asOf: 24 * H },
  ])
    assert.equal(countAccount({ ...base, ...change }).offered, 0);
  market.quarters.delete(24.5 * H);
  assert.equal(countAccount(base).missing, 1);
});

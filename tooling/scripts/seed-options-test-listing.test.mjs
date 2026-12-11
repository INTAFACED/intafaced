// The test stack's paper option contracts carry TEST figures worked out once, off line: this works each contract's delta
// and both sides' chance of profit out again from the inputs the seed names (the underlying at 60,000 for BTC and 2,000
// for ETH, the volatility, the days to expiry, no interest rate), so a figure edited by hand, or one whose inputs moved,
// fails here. Run: node --test tooling/scripts/seed-options-test-listing.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SeedRefusal } from './seed-futures-test-listing.mjs';
import { TEST_OPTION_LISTINGS, insertLiveOptionTestListing, testOptionExpiry, testOptionQuotes } from './seed-options-test-listing.mjs';

const UNDERLYING = { BTC: 60_000, ETH: 2_000 };

/** The error function (Abramowitz and Stegun 7.1.26, within 1.5e-7): enough for figures given to four places. */
function erf(x) {
  const sign = Math.sign(x);
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return sign * (1 - poly * Math.exp(-a * a));
}
const normal = (x) => 0.5 * (1 + erf(x / Math.SQRT2));

/** Black-Scholes with no rate: the delta, and the chance the price ends past `level` (above for a call, below for a put). */
function figuresOf({ baseAsset, strike, optionType, expiresInDays, quote }) {
  const spot = UNDERLYING[baseAsset];
  const k = Number(strike);
  const spread = Number(quote.iv) * Math.sqrt(expiresInDays / 365);
  const d1 = (Math.log(spot / k) + (spread * spread) / 2) / spread;
  const above = (level) => normal((Math.log(spot / level) - (spread * spread) / 2) / spread);
  const call = optionType === 'call';
  const buyEven = call ? k + Number(quote.ask) : k - Number(quote.ask);
  const sellEven = call ? k + Number(quote.bid) : k - Number(quote.bid);
  return {
    delta: call ? normal(d1) : normal(d1) - 1,
    buy: call ? above(buyEven) : 1 - above(buyEven),
    sell: call ? 1 - above(sellEven) : above(sellEven),
  };
}

test('each paper contract’s delta and chance of profit match the inputs the seed names, to four places', () => {
  assert.equal(TEST_OPTION_LISTINGS.length, 6);
  for (const listing of TEST_OPTION_LISTINGS) {
    const worked = figuresOf(listing);
    const { delta, chanceOfProfit } = listing.quote;
    for (const [name, held, want] of [
      ['delta', delta, worked.delta],
      ['buy', chanceOfProfit.buy, worked.buy],
      ['sell', chanceOfProfit.sell, worked.sell],
    ])
      assert.ok(Math.abs(Number(held) - want) <= 0.00005 + 1e-9, `${listing.symbol} ${name}: seed ${held}, worked out ${want.toFixed(4)}`);
  }
});

test('a call and a put on the same strike and expiry differ in delta by exactly one (put-call parity, no rate)', () => {
  for (const call of TEST_OPTION_LISTINGS.filter((l) => l.optionType === 'call')) {
    const put = TEST_OPTION_LISTINGS.find(
      (l) => l.optionType === 'put' && l.baseAsset === call.baseAsset && l.strike === call.strike && l.expiresInDays === call.expiresInDays,
    );
    assert.ok(put, `${call.symbol} has its put`);
    assert.equal(Math.round((Number(call.quote.delta) - Number(put.quote.delta)) * 10_000), 10_000);
  }
});

test('svc-trade is handed every contract’s delta with its figures', () => {
  const handed = JSON.parse(testOptionQuotes());
  for (const listing of TEST_OPTION_LISTINGS) assert.equal(handed[listing.symbol].delta, listing.quote.delta);
});

/** A stand-in for the postgres tag: records the query's text and values, answers with `rows`. */
function fakeSql(rows) {
  const calls = [];
  const sql = async (strings, ...values) => {
    calls.push({ text: strings.join('$'), values });
    return rows;
  };
  return { sql, calls };
}

test('the TEST live contract is listed live (paper false), TEST in its symbol and its name, with no quote', async () => {
  const { sql, calls } = fakeSql([{ id: 'm1', symbol: 'TESTBTC75000C/USDC' }]);
  assert.deepEqual(await insertLiveOptionTestListing(sql), { id: 'm1', symbol: 'TESTBTC75000C/USDC' });
  assert.equal(calls.length, 1, 'one insert, no quote written');
  const [{ text, values }] = calls;
  assert.match(text, /now\(\), false, '1'::numeric/, 'listed live, not paper');
  assert.match(text, /WHERE trade\.markets\.kind = 'options' AND trade\.markets\.paper = false AND trade\.markets\.display_name = \$/);
  assert.match(values[0], /^TEST/);
  assert.match(values[3], /^TEST live /);
});

test('planted: a row of that symbol that is not the TEST live contract is refused, never overwritten', async () => {
  const { sql } = fakeSql([]);
  await assert.rejects(
    insertLiveOptionTestListing(sql),
    (err) => err instanceof SeedRefusal && /not the TEST live option/.test(err.message),
  );
});

test('each contract expires on a month-end expiry the outside options market lists: the last Friday, 08:00 UTC, far enough out', () => {
  const now = new Date('2026-12-06T01:00:00Z');
  assert.equal(testOptionExpiry(30, now).toISOString(), '2027-01-29T08:00:00.000Z');
  assert.equal(testOptionExpiry(90, now).toISOString(), '2027-03-26T08:00:00.000Z');
  // Past the month's last Friday, the next month's.
  assert.equal(testOptionExpiry(0, new Date('2027-01-29T09:00:00Z')).toISOString(), '2027-02-26T08:00:00.000Z');
  for (const days of [0, 1, 30, 45, 90, 400]) {
    const at = testOptionExpiry(days, now);
    assert.equal(at.getUTCDay(), 5);
    assert.equal(at.getUTCHours(), 8);
    assert.ok(new Date(at.getTime() + 7 * 86_400_000).getUTCMonth() !== at.getUTCMonth(), 'the last Friday of its month');
    assert.ok(at.getTime() >= now.getTime() + days * 86_400_000);
  }
});

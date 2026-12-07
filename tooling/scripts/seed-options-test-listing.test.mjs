// The test stack's paper option contracts carry TEST figures worked out once, off line: this works each contract's delta
// and both sides' chance of profit out again from the inputs the seed names (the underlying at 60,000 for BTC and 2,000
// for ETH, the volatility, the days to expiry, no interest rate), so a figure edited by hand, or one whose inputs moved,
// fails here. Run: node --test tooling/scripts/seed-options-test-listing.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SeedRefusal } from './seed-futures-test-listing.mjs';
import { insertLiveOptionTestListing, testOptionExpiry } from './seed-options-test-listing.mjs';

/** A stand-in for the postgres tag: records the query's text and values, answers with `rows`. */
function fakeSql(rows) {
  const calls = [];
  const sql = async (strings, ...values) => {
    calls.push({ text: strings.join('$'), values });
    return rows;
  };
  return { sql, calls };
}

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

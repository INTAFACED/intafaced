import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptBack, spendingSays, tradingSays } from './says.mjs';

const page = (between, balance) => `Your bills are held Trading Only you can take it out${between} ${balance} Behind trades $994.66`;

// Catches: the day's "−$0.72" or "Can move now $9,004.62" read as the balance of the trading account (the page with an open trade, 1 Jan 2027).
test('reads the balance of trading, whatever stands between its name and the amount', () => {
  for (const between of ['', ', −$0.72 in 24h', '−$0.72 in 24h', '−$0.72 in 24h Can move now $9,004.62', ' Can move now $9,004.62'])
    assert.equal(tradingSays(page(between, '$9,999.28')), tradingSays('Trading Only you can take it out $9,999.28'), between);
  const named = 'Trading In your account at Hyperliquid. Only you can take it out, +$1.20 in 24h $9,999.28';
  assert.equal(tradingSays(named), tradingSays(page('', '$9,999.28')));
  assert.notEqual(tradingSays(named), null);
  assert.equal(tradingSays(page('−$0.72 in 24h', 'Not read')), null);
});

test('what is held ends where the places begin', () => {
  const head = 'Everything you have $500.00 Set aside for Rent $120.00';
  assert.equal(keptBack(`${head} Trading Only you can take it out $380.00 Kept back $7.00`), keptBack(head));
});

// Catches: the amount of a move read as a balance once the place has left the page (the well walk of 2 Jan 2027).
test('a move from Spending is no balance of it', () => {
  const moved = 'Recent transfers Moved to your wallet From Spending $975.25 13:37';
  assert.equal(spendingSays(moved), null);
  assert.equal(spendingSays(`Spending Spending $1,001.00 9.1% ${moved}`), 1_001_000_000n);
  assert.equal(spendingSays(`Spending Money you pay with Can leave now $12.50 ${moved}`), 12_500_000n);
});

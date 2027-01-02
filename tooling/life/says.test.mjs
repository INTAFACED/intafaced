import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptBack, tradingSays } from './says.mjs';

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

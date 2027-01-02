import { afterAll, beforeAll, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { SqlWalkAwayStore } from './walk-away-store.js';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTradeDatabase();
});
afterAll(() => db?.drop());

// Catches: an amount that loses a digit on its way through the table, a message that ends somebody else's walk away, and an order sent before it that does.
it('keeps how everything stood to the last digit, one for each account, until that very one is over', async () => {
  const store = new SqlWalkAwayStore(db.sql);
  const who = { userId: 'alice', venueId: 'hyperliquid', owner: '0x00000000000000000000000000000000000000a1', subAccount: null };
  const trades = [
    {
      symbol: 'BTC-PERP',
      side: 'long',
      size: parseAmount('0.000000000000000001'),
      atStops: parseAmount('-12.5'),
      last: parseAmount('48000.1'),
    },
  ] as const;
  const first = { ...who, leftAt: new Date('2027-01-02T10:00:00.000Z'), trades, worst: parseAmount('123456789.123456789123456789') };
  const other = { ...first, userId: 'bob' };
  await store.leave(first);
  await store.leave(other);
  expect(await store.away('hyperliquid')).toEqual(expect.arrayContaining([first, other]));
  const again = { ...first, leftAt: new Date('2027-01-02T11:00:00.000Z'), trades: [] };
  await store.leave(again);
  await store.over(who, new Date('2027-01-02T10:30:00.000Z'));
  expect(await store.away('hyperliquid')).toEqual(expect.arrayContaining([again, other]));
  await store.over(who, again.leftAt);
  expect(await store.away('hyperliquid')).toEqual([other]);
});

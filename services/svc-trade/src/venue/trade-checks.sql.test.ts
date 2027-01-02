import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { SqlTradeChecksStore } from './trade-checks.js';

describe('SqlTradeChecksStore on Postgres (trade.trade_checks)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  // Catches: one person reading another's list, a press that is kept twice after a lost answer, and a second request that rewrites what was ticked then.
  it('keeps one press once, as it was, and for its own person alone', async () => {
    const store = new SqlTradeChecksStore(db!.sql);
    const mine = { userId: 'one', account: 'a' };
    const sent = {
      id: '22222222-2222-4222-8222-222222222222',
      market: 'BTC-PERP',
      ticked: ['With the trend', 'a "quoted", {odd} line'],
      open: ['No big news'],
      at: '2027-01-02T10:00:00.000Z',
    };
    const { id: _, ...kept } = sent;
    const both = await Promise.all([store.keep(mine, sent), store.keep(mine, sent)]);
    expect(both).toEqual([kept, kept]);
    expect(await store.keep(mine, { ...sent, ticked: ['No big news'], open: [], at: '2027-01-02T10:05:00.000Z' })).toEqual(kept);
    expect(await store.list(mine)).toEqual([kept]);
    // The same number from somebody else is their own press.
    const other = { userId: 'two', account: 'a' };
    expect([await store.list(other), await store.list({ userId: 'one', account: 'b' })]).toEqual([[], []]);
    expect(await store.keep(other, { ...sent, open: [] })).toEqual({ ...kept, open: [] });
    expect(await store.list(mine)).toEqual([kept]);
  });
});

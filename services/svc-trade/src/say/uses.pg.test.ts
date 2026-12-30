import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { sqlSayUses } from './reader.js';

describe('sqlSayUses on Postgres (trade.say_uses)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  // Catches: many sentences at the same moment that all take the last one of the day, and one person using up another's.
  it('lets each person have as many as a day holds, also all at once', async () => {
    const uses = sqlSayUses(db!.sql),
      monday = new Date('2026-12-28T23:59:00Z'),
      took = await Promise.all(Array.from({ length: 9 }, () => uses.take('one', 4, monday)));
    expect(took.filter(Boolean)).toHaveLength(4);
    expect(await uses.take('two', 4, monday)).toBe(true);
    expect(await uses.take('one', 4, monday)).toBe(false);
    expect(await uses.take('one', 4, new Date('2026-12-29T00:01:00Z'))).toBe(true);
  });
});

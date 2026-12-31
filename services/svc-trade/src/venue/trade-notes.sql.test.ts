import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { createTradeDatabase } from '../trade-database.testkit.js';
import { SqlTradeNotesStore, type NoteAsked } from './trade-notes.js';

describe('SqlTradeNotesStore on Postgres (trade.trade_notes)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  // Catches: one person reading or replacing another's note, two devices writing at once and one text gone without a word, and a repeated request
  // refused although it was done. Types and schemas see none of it.
  it('keeps a note for its own person, and never replaces one that nobody saw', async () => {
    const store = new SqlTradeNotesStore(db!.sql);
    const mine = { userId: 'one', account: 'a' };
    const now = new Date('2026-12-31T10:00:00.000Z');
    const ask = (over: Partial<NoteAsked>): NoteAsked => ({
      trade: 'BTC-PERP:1',
      market: 'BTC-PERP',
      setup: 'Breakout',
      words: 'desk',
      was: null,
      ...over,
    });
    const both = await Promise.allSettled([store.write(mine, ask({}), now), store.write(mine, ask({ words: 'phone' }), now)]);
    expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    const [first] = await store.list(mine);
    // the same request again is the same note, whatever it says of what it saw
    expect(await store.write(mine, ask({ words: first!.words }), now)).toEqual(first);
    const next = await store.write(mine, ask({ words: 'later', was: first!.at }), now);
    expect(next!.at > first!.at).toBe(true);
    await expect(store.write(mine, ask({ words: 'lost', was: first!.at }), now)).rejects.toMatchObject({ code: 'trade.note_changed' });

    const other = { userId: 'two', account: 'a' };
    expect([await store.list(other), await store.list({ userId: 'one', account: 'b' })]).toEqual([[], []]);
    await store.write(other, ask({ words: 'theirs' }), now);
    expect(await store.write(mine, ask({ setup: null, words: '', was: next!.at }), now)).toBeNull();
    expect([await store.list(mine), (await store.list(other)).map((one) => one.words)]).toEqual([[], ['theirs']]);
  });
});

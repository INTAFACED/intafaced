import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { pad, type Hex } from 'viem';
import { MemoryHandedInStore, PostgresHandedInStore, type HandedIn } from './handed-in.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 4 }, {});
const [ALICE, BOB] = ['1', '2'].map((n) => `77777777-7777-4777-8777-${n.padStart(12, '0')}`) as [string, string];
const START = new Date('1999-11-01T00:00:00.000Z').getTime();
const DAY = 24 * 3_600_000;
const one = (n: number, over: Partial<HandedIn> = {}): HandedIn => ({
  chainId: 84532,
  hash: pad(`0x${n.toString(16)}`) as Hex,
  nonce: n,
  call: pad('0x77') as Hex,
  to: '0x3333333333333333333333333333333333333333',
  maxFeePerGas: 2n ** 200n + 1n,
  maxPriorityFeePerGas: 0n,
  at: new Date(START + n * 1_000),
  ...over,
});

describe('what a made wallet handed in (Postgres)', () => {
  const cleanup = async () => {
    await db.sql`DELETE FROM protocol.handed_in_transactions WHERE user_id IN (${ALICE}, ${BOB})`;
    await db.sql`DELETE FROM protocol.closed_sends WHERE user_id IN (${ALICE}, ${BOB})`;
  };
  beforeAll(async () => {
    await assertTestDatabase(db.sql, 'svc-protocol handed-in.pg.test');
    await applyMigrations(db.sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await db.close();
  });

  // Catches: another person's transactions in the answer, a time that starts again with every try, amounts that lose their last figures.
  it('is kept per person and network, newest first and exact, and says the same as the one in memory', async () => {
    for (const store of [new PostgresHandedInStore(db.sql), new MemoryHandedInStore()]) {
      expect(await store.note(ALICE, one(1), 0)).toBe('first');
      expect(await store.note(ALICE, one(1, { at: new Date(START + DAY) }), 0), 'the same again').toBe('again');
      expect(await store.note(BOB, one(1), 0)).toBe('first');
      expect(await store.note(ALICE, one(1, { chainId: 11155111 }), 0)).toBe('first');
      expect(await store.note(ALICE, one(2), 0)).toBe('first');
      expect(await store.last(ALICE, 84532)).toEqual([one(2), one(1)]);
      await store.forget(ALICE, 84532, one(2).hash);
      expect(await store.last(ALICE, 84532)).toEqual([one(1)]);
      expect(await store.last(BOB, 84532)).toEqual([one(1)]);
      for (let n = 3; n < 30; n += 1) await store.note(BOB, one(n), 0);
      expect((await store.last(BOB, 84532)).map(({ nonce }) => nonce)).toEqual(Array.from({ length: 20 }, (_, n) => 29 - n));
    }
  });

  // Catches: a short list that a page takes for all there ever was, while an older one was thrown away.
  it('isn’t kept for ever, but a list that ends early is all there ever was', async () => {
    const store = new PostgresHandedInStore(db.sql);
    const rows = async () =>
      (await db.sql`SELECT nonce FROM protocol.handed_in_transactions WHERE user_id = ${ALICE} AND chain_id = 84532 ORDER BY nonce`).map(
        ({ nonce }) => Number(nonce),
      );
    await cleanup();
    for (let n = 1; n <= 45; n += 1) await store.note(ALICE, one(n), 0);
    expect(await rows()).toHaveLength(45);
    const late = one(46, { at: new Date(START + 31 * DAY) });
    await store.note(ALICE, late, 0);
    expect(await rows()).toEqual(Array.from({ length: 41 }, (_, n) => n + 6));
    await store.forget(ALICE, 84532, late.hash);
    expect(await store.last(ALICE, 84532)).toHaveLength(20);

    await cleanup();
    await store.note(ALICE, one(1), 0);
    await store.note(ALICE, late, 0);
    expect((await store.last(ALICE, 84532)).map(({ nonce }) => nonce)).toEqual([46, 1]);
  });

  // Catches: one that goes in after its owner was told that it wasn't sent, and one that never goes again because of that.
  it('what was closed isn’t written for an earlier press, and is for a later one, as in memory', async () => {
    await cleanup();
    const at = new Date(START);
    const call = pad('0x77') as Hex;
    for (const store of [new PostgresHandedInStore(db.sql), new MemoryHandedInStore()]) {
      const start = await store.closed(ALICE);
      expect(start).toBe(0);
      await store.close(ALICE, { chainId: 84532, nonce: 1, call }, at);
      const after = await store.closed(ALICE);
      expect(after).toBeGreaterThan(start);
      expect(await store.closed(BOB)).toBe(0);
      expect(await store.note(ALICE, one(1), start)).toBe('closed');
      expect(await store.last(ALICE, 84532)).toEqual([]);
      expect(await store.note(BOB, one(1), 0)).toBe('first');
      expect(await store.note(ALICE, one(1, { chainId: 11155111 }), start)).toBe('first');
      expect(await store.note(ALICE, one(1, { call: pad('0x78') as Hex, hash: pad('0x99') as Hex }), start)).toBe('first');
      expect(await store.note(ALICE, one(1), after)).toBe('first');
      // It is there now, so there is nothing to close, and the very same one stays what it is.
      await store.close(ALICE, { chainId: 84532, nonce: 1, call }, at);
      await store.close(ALICE, { chainId: 84532, nonce: 1, call: null }, at);
      expect(await store.closed(ALICE)).toBe(after);
      expect(await store.note(ALICE, one(1), start)).toBe('again');
      await store.close(ALICE, { chainId: 84532, nonce: 2, call: null }, at);
      expect(await store.note(ALICE, one(2), after)).toBe('closed');
      expect(await store.note(ALICE, one(2), await store.closed(ALICE))).toBe('first');
    }
    // An old one is thrown away with the next, and what a page hears never goes back.
    const store = new PostgresHandedInStore(db.sql);
    const last = await store.closed(ALICE);
    await store.close(ALICE, { chainId: 84532, nonce: 3, call: null }, new Date(START + 31 * DAY));
    expect(await store.closed(ALICE)).toBeGreaterThan(last);
    expect(await db.sql`SELECT nonce::int FROM protocol.closed_sends WHERE user_id = ${ALICE}`).toHaveLength(1);
  });

  // Catches: both at the same moment, each without seeing the other.
  it('is either written or closed when both come at once', async () => {
    await cleanup();
    const store = new PostgresHandedInStore(db.sql);
    const call = pad('0x77') as Hex;
    for (let n = 1; n <= 40; n += 1) {
      const start = await store.closed(ALICE);
      const closes = () => store.close(ALICE, { chainId: 84532, nonce: n, call }, new Date(START));
      const [noted] = await Promise.all(
        n % 2 ? [store.note(ALICE, one(n), start), closes()] : [closes().then(() => null), store.note(ALICE, one(n), start)].reverse(),
      );
      const isClosed = (await store.closed(ALICE)) > start;
      expect([noted, isClosed]).toEqual(noted === 'first' ? ['first', false] : ['closed', true]);
    }
  });
});

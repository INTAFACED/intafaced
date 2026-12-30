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
  const cleanup = () => db.sql`DELETE FROM protocol.handed_in_transactions WHERE user_id IN (${ALICE}, ${BOB})`;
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
      expect(await store.note(ALICE, one(1))).toBe(true);
      expect(await store.note(ALICE, one(1, { at: new Date(START + DAY) })), 'the same again').toBe(false);
      expect(await store.note(BOB, one(1))).toBe(true);
      expect(await store.note(ALICE, one(1, { chainId: 11155111 }))).toBe(true);
      expect(await store.note(ALICE, one(2))).toBe(true);
      expect(await store.last(ALICE, 84532)).toEqual([one(2), one(1)]);
      await store.forget(ALICE, 84532, one(2).hash);
      expect(await store.last(ALICE, 84532)).toEqual([one(1)]);
      expect(await store.last(BOB, 84532)).toEqual([one(1)]);
      for (let n = 3; n < 30; n += 1) await store.note(BOB, one(n));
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
    for (let n = 1; n <= 45; n += 1) await store.note(ALICE, one(n));
    expect(await rows()).toHaveLength(45);
    const late = one(46, { at: new Date(START + 31 * DAY) });
    await store.note(ALICE, late);
    expect(await rows()).toEqual(Array.from({ length: 41 }, (_, n) => n + 6));
    await store.forget(ALICE, 84532, late.hash);
    expect(await store.last(ALICE, 84532)).toHaveLength(20);

    await cleanup();
    await store.note(ALICE, one(1));
    await store.note(ALICE, late);
    expect((await store.last(ALICE, 84532)).map(({ nonce }) => nonce)).toEqual([46, 1]);
  });
});

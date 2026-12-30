import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMigrations, assertTestDatabase, postgresAvailable } from '@intafaced/db';
import { createDb } from '@intafaced/db/drizzle';
import { PostgresPaidSignatureStore } from './paid-signatures.pg.js';
import { MemoryPaidSignatureStore, paidSignatureKey, perPersonPaidSignatureCeiling, type PaidSignatureStore } from './paid-signatures.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 8 }, {});
const sql: Sql = db.sql;
const PERSON = '66666666-6666-4666-8666-666666666666';
const personOf = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;
const MONTH = '1999-11';
const NEXT = '1999-12';
const AT = new Date('1999-11-30T23:59:00.000Z');
const take = (store: PostgresPaidSignatureStore, n: number, month = MONTH, ceiling = 3, userId = personOf(n)) =>
  store.take({ key: paidSignatureKey(userId, `k${n}`), userId, month, at: AT }, room(ceiling));
const room = (all: number, perPerson = perPersonPaidSignatureCeiling(all)) => ({ all, perPerson });

describe('paid signature store (Postgres)', () => {
  const cleanup = () => sql`DELETE FROM protocol.paid_signatures WHERE month IN (${MONTH}, ${NEXT})`;
  beforeAll(async () => {
    await assertTestDatabase(sql, 'svc-protocol paid-signatures.pg.test');
    await applyMigrations(sql, { schema: 'protocol', dir: drizzle, log: () => undefined });
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await db.close();
  });

  it('counts each key once a month, refuses past the shared ceiling, and starts the next month at zero', async () => {
    const store = new PostgresPaidSignatureStore(sql);
    expect(await take(store, 1)).toEqual({ counted: true, refused: false, count: 1, left: 0 });
    expect(await take(store, 1)).toEqual({ counted: false, refused: false, count: 1, left: 0 });
    await take(store, 2);
    await take(store, 3);
    expect(await take(store, 4)).toEqual({ counted: false, refused: true, refusedBy: 'ceiling', count: 3, left: 0 });
    expect(await store.count(MONTH)).toBe(3);
    expect(await take(store, 4, NEXT)).toEqual({ counted: true, refused: false, count: 1, left: 0 });
  });

  it('caps one person below the shared ceiling under concurrent prepares while leaving the rest for another person (#12384)', async () => {
    await cleanup();
    const store = new PostgresPaidSignatureStore(sql);
    const results = await Promise.all(Array.from({ length: 20 }, (_, n) => take(store, 200 + n, MONTH, 20, PERSON)));
    expect(results.filter((r) => r.counted)).toHaveLength(2);
    expect(results.filter((r) => r.refused && r.refusedBy === 'person')).toHaveLength(18);
    expect(await store.count(MONTH)).toBe(2);
    expect(await take(store, 999, MONTH, 20, personOf(999))).toEqual({ counted: true, refused: false, count: 3, left: 1 });
  });

  it('ways out are counted apart from everything else, for a person and for everybody, also when many come at once', async () => {
    await cleanup();
    const store = new PostgresPaidSignatureStore(sql);
    const exit = (n: number, userId = PERSON) =>
      store.take({ key: paidSignatureKey(userId, `exit:k${n}`), userId, month: MONTH, at: AT }, room(4, 3));
    await Promise.all([take(store, 1, MONTH, 20, PERSON), take(store, 2, MONTH, 20, PERSON)]);
    expect((await take(store, 3, MONTH, 20, PERSON)).refusedBy).toBe('person');
    const results = await Promise.all(Array.from({ length: 6 }, (_, n) => exit(n)));
    expect(results.filter((r) => r.counted).map((r) => r.left)).toEqual(expect.arrayContaining([2, 1, 0]));
    expect(results.filter((r) => r.counted)).toHaveLength(3);
    const used = (who: string, exits: boolean) => store.used({ userId: who, month: MONTH, sure: 1, exits });
    expect(await used(PERSON, false)).toEqual({ count: 5, all: 2, person: 2, sureUsed: 0 });
    expect(await used(PERSON, true)).toEqual({ count: 5, all: 3, person: 3, sureUsed: 0 });
    expect(await used(personOf(1), false)).toEqual({ count: 5, all: 2, person: 0, sureUsed: 1 });
    expect((await exit(9)).refusedBy).toBe('person');
    expect(await exit(1, personOf(1))).toMatchObject({ counted: true, count: 6, left: 0 });
    expect(await exit(2, personOf(1)), 'the four that are kept are all there are').toMatchObject({ refusedBy: 'ceiling', count: 6 });
    expect((await take(store, 9, MONTH, 20, personOf(9))).counted, 'and they took nothing from anybody').toBe(true);
  });

  it('knows whether one was counted, by how its key begins, and only for its own person', async () => {
    await cleanup();
    const both: PaidSignatureStore[] = [new PostgresPaidSignatureStore(sql), new MemoryPaidSignatureStore()];
    for (const store of both) {
      const has = (who: string, start: string) => store.has(who, [paidSignatureKey(who, start), paidSignatureKey(who, `exit:${start}`)]);
      for (const key of ['send:1:0xa:1', 'exit:send:1:0xb:1'])
        await store.take({ key: paidSignatureKey(PERSON, key), userId: PERSON, month: MONTH, at: AT }, room(20, 5));
      expect(await Promise.all(['send:1:0xa:', 'send:1:0xb:', 'send:1:0x', 'send:2:'].map((one) => has(PERSON, one)))).toEqual([
        true,
        true,
        true,
        false,
      ]);
      expect(await has(personOf(1), 'send:1:0xa:')).toBe(false);
    }
  });

  it('twenty prepares at once from distinct people never take more than the shared ceiling', async () => {
    await cleanup();
    const store = new PostgresPaidSignatureStore(sql);
    const results = await Promise.all(Array.from({ length: 20 }, (_, n) => take(store, 100 + n, MONTH, 5)));
    expect(results.filter((r) => r.counted)).toHaveLength(5);
    expect(results.filter((r) => r.refused)).toHaveLength(15);
    expect(await store.count(MONTH)).toBe(5);
  });

  // Catches: the database and the memory of the tests that say two different things about the same story.
  it('says the same as the one in memory, whatever comes: both kinds, the same again, many people', async () => {
    await cleanup();
    let seed = 20261231;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const both: PaidSignatureStore[] = [new PostgresPaidSignatureStore(sql), new MemoryPaidSignatureStore()];
    for (let step = 0; step < 300; step += 1) {
      const userId = personOf(300 + next(4));
      const exits = next(3) === 0;
      const key = paidSignatureKey(userId, `${exits ? 'exit:' : ''}r${next(12)}`);
      const what = next(4);
      const answers = [];
      for (const store of both)
        answers.push(
          what === 0
            ? [await store.used({ userId, month: MONTH, sure: 2, exits }), await store.count(MONTH), await store.has(userId, [key, 'no'])]
            : await store.take(
                { key, userId, month: MONTH, at: AT },
                exits ? { all: 9, perPerson: 4, people: 4, allSure: true } : { all: 18, perPerson: 7, people: 4 },
              ),
        );
      expect(answers[0], `step ${step}`).toEqual(answers[1]);
    }
    expect(await both[0]!.count(MONTH)).toBeGreaterThan(18);
    expect(await both[0]!.count(MONTH)).toBeLessThanOrEqual(27);
  });
});

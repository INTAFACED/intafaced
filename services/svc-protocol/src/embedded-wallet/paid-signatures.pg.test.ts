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
    expect(await take(store, 1)).toEqual({ counted: true, refused: false, count: 1 });
    expect(await take(store, 1)).toEqual({ counted: false, refused: false, count: 1 });
    await take(store, 2);
    await take(store, 3);
    expect(await take(store, 4)).toEqual({ counted: false, refused: true, refusedBy: 'ceiling', count: 3 });
    expect(await store.count(MONTH)).toBe(3);
    expect(await take(store, 4, NEXT)).toEqual({ counted: true, refused: false, count: 1 });
  });

  it('caps one person below the shared ceiling under concurrent prepares while leaving the rest for another person (#12384)', async () => {
    await cleanup();
    const store = new PostgresPaidSignatureStore(sql);
    const results = await Promise.all(Array.from({ length: 20 }, (_, n) => take(store, 200 + n, MONTH, 20, PERSON)));
    expect(results.filter((r) => r.counted)).toHaveLength(2);
    expect(results.filter((r) => r.refused && r.refusedBy === 'person')).toHaveLength(18);
    expect(await store.count(MONTH)).toBe(2);
    expect(await take(store, 999, MONTH, 20, personOf(999))).toEqual({ counted: true, refused: false, count: 3 });
  });

  it('ways out are counted apart from a person’s share, and nobody’s use closes them, also when many come at once', async () => {
    await cleanup();
    const store = new PostgresPaidSignatureStore(sql);
    const exit = (n: number, ceiling = 20) =>
      store.take({ key: paidSignatureKey(PERSON, `exit:k${n}`), userId: PERSON, month: MONTH, at: AT }, room(ceiling, 3));
    await Promise.all([take(store, 1, MONTH, 20, PERSON), take(store, 2, MONTH, 20, PERSON)]);
    expect((await take(store, 3, MONTH, 20, PERSON)).refusedBy).toBe('person');
    const results = await Promise.all(Array.from({ length: 6 }, (_, n) => exit(n)));
    expect(results.filter((r) => r.counted).map((r) => r.exits)).toEqual(expect.arrayContaining([1, 2, 3]));
    expect(results.filter((r) => r.counted)).toHaveLength(3);
    const used = (who: string) => store.used({ userId: who, month: MONTH, at: AT, sure: 1 });
    expect(await used(PERSON)).toEqual({ count: 5, all: 2, person: 2, open: 0, exits: 3, openExits: 0, sureUsed: 0 });
    expect(await used(personOf(1))).toEqual({ count: 5, all: 2, person: 0, open: 0, exits: 0, openExits: 0, sureUsed: 1 });
    expect((await take(store, 3, MONTH, 20, PERSON)).refusedBy).toBe('person');
    expect((await exit(9)).refusedBy).toBe('person');
    expect(
      await store.take({ key: paidSignatureKey(personOf(1), 'exit:k'), userId: personOf(1), month: MONTH, at: AT }, room(2, 3)),
      'also when all the rest is used up',
    ).toMatchObject({ counted: true, exits: 1 });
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
  it('says the same as the one in memory, whatever comes: places that lapse, places that count, ways out, many people', async () => {
    await cleanup();
    let seed = 20261231;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const both: PaidSignatureStore[] = [new PostgresPaidSignatureStore(sql), new MemoryPaidSignatureStore()];
    const start = new Date('1999-11-02T00:00:00.000Z').getTime();
    let at = start;
    for (let step = 0; step < 400; step += 1) {
      at += next(4) * 60_000 + (next(60) === 0 ? 26 * 3_600_000 : 0);
      const userId = personOf(300 + next(4));
      const key = paidSignatureKey(userId, `${next(4) === 0 ? 'exit:' : ''}r${next(12)}`);
      const now = new Date(at);
      const what = next(5);
      const answers = [];
      for (const store of both)
        answers.push(
          what === 0
            ? await store.made(userId, [key])
            : what === 1
              ? [await store.used({ userId, month: MONTH, at: now, sure: 2 }), await store.count(MONTH)]
              : await store.take(
                  { key, userId, month: MONTH, at: now, ...(what < 4 ? { heldUntil: new Date(at + 600_000) } : {}) },
                  { all: 18, perPerson: 7, people: 4 },
                ),
        );
      expect(answers[0], `step ${step}`).toEqual(answers[1]);
    }
    expect(await both[0]!.count(MONTH)).toBeGreaterThan(15);
  });
});

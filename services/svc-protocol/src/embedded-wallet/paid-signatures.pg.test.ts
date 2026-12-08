import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTestDatabase, createDb, postgresAvailable } from '@intafaced/db';
import { PostgresPaidSignatureStore } from './paid-signatures.pg.js';
import { paidSignatureKey } from './paid-signatures.js';

/** `protocol.paid_signatures` (20261129130000) on a real test database. Deletes only this file's rows. */
const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const migration = join(here, '..', '..', 'drizzle', '20261129130000_protocol_paid_signatures.sql');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 8 }, {});
const sql: Sql = db.sql;
const PERSON = '66666666-6666-4666-8666-666666666666';
const personOf = (n: number) => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;
const MONTH = '1999-11';
const NEXT = '1999-12';
const AT = new Date('1999-11-30T23:59:00.000Z');
const take = (store: PostgresPaidSignatureStore, n: number, month = MONTH, ceiling = 3, userId = personOf(n)) =>
  store.take({ key: paidSignatureKey(userId, `k${n}`), userId, month, at: AT }, ceiling);

describe('paid signature store (Postgres)', () => {
  const cleanup = () => sql`DELETE FROM protocol.paid_signatures WHERE month IN (${MONTH}, ${NEXT})`;
  beforeAll(async () => {
    await assertTestDatabase(sql, 'svc-protocol paid-signatures.pg.test');
    await sql`CREATE SCHEMA IF NOT EXISTS protocol`;
    await sql.unsafe(readFileSync(migration, 'utf8'));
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
    // Under a shared ceiling of 20, one person's share is 2 (10%), leaving 18 for everyone else.
    expect(results.filter((r) => r.counted)).toHaveLength(2);
    expect(results.filter((r) => r.refused && r.refusedBy === 'person')).toHaveLength(18);
    expect(await store.count(MONTH)).toBe(2);
    expect(await take(store, 999, MONTH, 20, personOf(999))).toEqual({ counted: true, refused: false, count: 3 });
  });

  it('twenty prepares at once from distinct people never take more than the shared ceiling', async () => {
    await cleanup();
    const store = new PostgresPaidSignatureStore(sql);
    const results = await Promise.all(Array.from({ length: 20 }, (_, n) => take(store, 100 + n, MONTH, 5)));
    expect(results.filter((r) => r.counted)).toHaveLength(5);
    expect(results.filter((r) => r.refused)).toHaveLength(15);
    expect(await store.count(MONTH)).toBe(5);
  });
});

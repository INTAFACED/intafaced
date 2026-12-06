import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTestDatabase, createDb, postgresAvailable } from '@intafaced/db';
import { PostgresRelaySendStore } from './relay-cap.pg.js';

/** `protocol.pq_relay_sends` (20261206120000) on a real test database. Deletes only this file's rows. */
const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const migration = join(here, '..', '..', 'drizzle', '20261206120000_protocol_pq_relay_sends.sql');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 8 }, {});
const sql: Sql = db.sql;
const DAY = '1999-11-30';
const NEXT = '1999-12-01';
const AT = new Date('1999-11-30T23:59:00.000Z');
const personOf = (n: number) => `88888888-8888-4888-8888-${String(n).padStart(12, '0')}`;
const take = (store: PostgresRelaySendStore, userId: string, call: string, day = DAY, cap = 3, perPerson = 2) =>
  store.take({ key: `pq-relay:${userId}:${call}`, userId, day, at: AT }, cap, perPerson);

describe('relayer send store (Postgres)', () => {
  const cleanup = () => sql`DELETE FROM protocol.pq_relay_sends WHERE day IN (${DAY}, ${NEXT})`;
  beforeAll(async () => {
    await assertTestDatabase(sql, 'svc-protocol relay-cap.pg.test');
    await sql`CREATE SCHEMA IF NOT EXISTS protocol`;
    await sql.unsafe(readFileSync(migration, 'utf8'));
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await db.close();
  });

  it('counts each call once a day, holds one person to their share and the day to its cap, and starts the next day at zero', async () => {
    await cleanup();
    const store = new PostgresRelaySendStore(sql);
    expect(await take(store, personOf(1), 'a')).toEqual({ count: 1 });
    expect(await take(store, personOf(1), 'a')).toEqual({ count: 1 });
    expect(await take(store, personOf(1), 'b')).toEqual({ count: 2 });
    expect(await take(store, personOf(1), 'c')).toEqual({ refusedBy: 'person', count: 2 });
    expect(await take(store, personOf(2), 'a')).toEqual({ count: 3 });
    expect(await take(store, personOf(3), 'a')).toEqual({ refusedBy: 'cap', count: 3 });
    expect(await take(store, personOf(3), 'a', NEXT)).toEqual({ count: 1 });
  });

  it('never lets two sends at once both take the day’s last place', async () => {
    await cleanup();
    const store = new PostgresRelaySendStore(sql);
    const results = await Promise.all(Array.from({ length: 8 }, (_, n) => take(store, personOf(10 + n), 'x', DAY, 3, 1)));
    expect(results.filter((r) => !r.refusedBy)).toHaveLength(3);
    const [row] = await sql`SELECT count(*)::int AS n FROM protocol.pq_relay_sends WHERE day = ${DAY}`;
    expect(row?.n).toBe(3);
  });
});

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTestDatabase, createDb, postgresAvailable } from '@intafaced/db';
import { PostgresTestGiftStore } from './gift.pg.js';
import type { TestGiftRow } from './gift.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced:intafaced@127.0.0.1:5432/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const migration = join(here, '..', '..', 'drizzle', '20261213090000_protocol_test_gifts.sql');
if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');
const db = createDb({ url: URL, schema: 'protocol', max: 8 }, {});
const sql: Sql = db.sql;
const PERSON = '66666666-6666-4666-8666-666666666666';
const row = (state: TestGiftRow['state'], at: string, retrying = false): TestGiftRow => ({
  userId: PERSON,
  address: '0x6666666666666666666666666666666666666666',
  state,
  retrying,
  at: new Date(at),
});

describe('TEST gift store (Postgres)', () => {
  const cleanup = () => sql`DELETE FROM protocol.test_gifts WHERE user_id = ${PERSON}`;
  beforeAll(async () => {
    await assertTestDatabase(sql, 'svc-protocol gift.pg.test');
    await sql`CREATE SCHEMA IF NOT EXISTS protocol`;
    await sql.unsafe(readFileSync(migration, 'utf8'));
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await db.close();
  });

  // Catches: a late report walking a person's track back, or a second row per person.
  it('keeps one row per person, moved only by a report as new as the one it holds', async () => {
    const store = new PostgresTestGiftStore(sql);
    expect(await store.find(PERSON)).toBeNull();
    expect(await store.report(row('queued', '2026-12-13T08:00:00.000Z'))).toEqual(row('queued', '2026-12-13T08:00:00.000Z'));
    expect(await store.report(row('accepted', '2026-12-13T08:03:00.000Z'))).toEqual(row('accepted', '2026-12-13T08:03:00.000Z'));
    expect(await store.report(row('sent', '2026-12-13T08:01:00.000Z'))).toEqual(row('accepted', '2026-12-13T08:03:00.000Z'));
    expect(await store.report(row('failed', '2026-12-13T08:09:00.000Z', true))).toEqual(row('failed', '2026-12-13T08:09:00.000Z', true));
    const [count] = await sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM protocol.test_gifts WHERE user_id = ${PERSON}`;
    expect(count?.n).toBe(1);
  });
});

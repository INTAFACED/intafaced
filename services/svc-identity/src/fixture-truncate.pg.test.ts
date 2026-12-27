import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postgresAvailable, resolveTestDatabaseUrl, type Queryable, type TestDatabase } from '@intafaced/db';
import { createTestDatabase } from './fixture-truncate.testkit.js';

const url = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
const drizzle = join(import.meta.dirname, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ANA = '11111111-1111-4111-8111-1111111111a1';
const BEN = '22222222-2222-4222-8222-2222222222b2';

// Catches: what one test wrote reaching the next one, a guard on the history that stays off after it, and one file's database seen by another.
describe.skipIf(!(await postgresAvailable(url)))('the database a sign-in test gets', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'identity', url, migrations });
  });
  afterAll(() => db?.drop());

  const user = (id: string, sql: Queryable = db.sql) =>
    sql`INSERT INTO users (id, handle, email, password_hash) VALUES (${id}, ${id.slice(0, 8)}, ${`${id.slice(0, 8)}@example.com`}, 'x')`;
  const freeze = (id: string) => db.sql`INSERT INTO staff_account_freezes (id, user_id) VALUES (gen_random_uuid(), ${id})`;
  const points = (id: string) => db.sql<Array<{ id: string }>>`
    INSERT INTO xp_events (user_id, source_module, action, xp_delta, idempotency_key) VALUES (${id}, 'test', 'test', 1, gen_random_uuid()::text)
    RETURNING id`;
  /** The tables that hold a row, each asked by itself. */
  const holding = async () => {
    const tables = await db.sql<Array<{ name: string }>>`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'identity' ORDER BY 1`;
    expect(tables.length).toBeGreaterThan(100);
    const asked = await Promise.all(
      tables.map(async ({ name }) => ((await db.sql`SELECT 1 FROM ${db.sql(name)} LIMIT 1`).length ? name : [])),
    );
    return asked.flat();
  };

  it('is as new after each emptying: no row, every count from 1, every guard on', async () => {
    expect(await holding()).toEqual([]);
    for (let round = 0; round < 2; round += 1) {
      await user(ANA);
      await freeze(ANA);
      expect((await points(ANA))[0]!.id).toBe('1');
      expect((await points(ANA))[0]!.id).toBe('2');
      expect(await holding()).toEqual(['staff_account_freezes', 'users', 'xp_events']);
      await expect(db.sql`DELETE FROM staff_account_freezes`).rejects.toThrow(/append-only/);
      await db.truncateAll();
      expect(await holding()).toEqual([]);
    }
  });

  it('is emptied of what is still being written, too', async () => {
    let wrote = () => {};
    let goOn = () => {};
    const written = new Promise<void>((resolve) => (wrote = resolve));
    const released = new Promise<void>((resolve) => (goOn = resolve));
    const writing = db.sql.begin(async (tx) => {
      await user(BEN, tx);
      wrote();
      await released;
    });
    await written;
    let emptied = false;
    const emptying = db.truncateAll().then(() => (emptied = true));
    await expect
      .poll(
        async () => (await db.sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).length,
      )
      .toBe(1);
    expect(emptied).toBe(false);
    goOn();
    await Promise.all([writing, emptying]);
    expect(await holding()).toEqual([]);
  });

  it("is this file's alone: a second one starts empty and knows nothing of the first", async () => {
    await user(ANA);
    const other = await createTestDatabase({ service: 'identity', url, migrations });
    try {
      expect(other.url).not.toBe(db.url);
      expect(await other.sql`SELECT 1 FROM users`).toHaveLength(0);
      await other.truncateAll();
      expect(await db.sql`SELECT 1 FROM users`).toHaveLength(1);
    } finally {
      await other.drop();
    }
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { applyMigrations } from './migrate.js';
import { createTestDatabase, postgresAvailable, type TestDatabase } from './testing.js';

const ADMIN = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const live = await postgresAvailable(ADMIN);
const START = '0009_start.sql';

describe.skipIf(!live)('applyMigrations', () => {
  let db: TestDatabase;
  let dir: string;
  const run = async (files: Record<string, string>, sql: postgres.Sql = db.sql) => {
    for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
    const lines: string[] = [];
    await applyMigrations(sql, { schema: 'kit', dir, log: (line) => lines.push(line) });
    return lines;
  };
  const recorded = async () => (await db.sql`SELECT name FROM kit.__migrations ORDER BY name`).map((r) => r.name);
  const tables = async () =>
    (await db.sql`SELECT tablename FROM pg_tables WHERE schemaname = 'kit' AND tablename <> '__migrations' ORDER BY 1`).map(
      (r) => r.tablename,
    );

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'kit', url: ADMIN });
  });
  afterAll(async () => db.drop());
  beforeEach(async () => {
    await db.sql.unsafe('DROP SCHEMA kit CASCADE; CREATE SCHEMA kit;');
    dir = mkdtempSync(join(tmpdir(), 'intafaced-migrate-'));
    return () => rmSync(dir, { recursive: true });
  });

  // Catches: two copies of a service starting together both run the starting schema and one dies or leaves half a database; only two real connections show it.
  it('makes a fresh database once when two runners start together', async () => {
    const second = postgres(db.url, { infer: true, max: 1, onnotice: () => undefined });
    try {
      const files = { [START]: 'SELECT pg_sleep(0.05); CREATE TABLE kit.a (n int);' };
      const lines = (await Promise.all([run(files), run(files, second)])).flat();
      expect(lines.filter((line) => line === `↑ ${START}`)).toHaveLength(1);
      expect(lines).toContain(`· ${START} (already applied)`);
      expect(await recorded()).toEqual([START]);
    } finally {
      await second.end({ timeout: 5 });
    }
  });

  // Catches: a live database that ran every older step gets the starting schema again and loses its rows; no type or schema sees what a database recorded.
  it('skips the starting schema where every older step ran, and applies what is newer', async () => {
    await db.sql.unsafe(`CREATE TABLE kit.a (n int); INSERT INTO kit.a VALUES (7);
      CREATE TABLE kit.__migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
      INSERT INTO kit.__migrations (name) VALUES ('0001_old.sql'), ('${START}');`);
    expect(await run({ [START]: 'CREATE TABLE kit.a (n int);', '0010_next.sql': 'CREATE TABLE kit.b (n int);' })).toEqual([
      `· ${START} (already applied)`,
      '↑ 0010_next.sql',
      '✓ migrations up to date',
    ]);
    expect(await db.sql`SELECT n FROM kit.a`).toMatchObject([{ n: 7 }]);
    expect(await tables()).toEqual(['a', 'b']);
  });

  // Catches: a database that ran only some older steps is built over instead of refused; no type or schema sees what a database recorded.
  it('refuses a database that stopped partway through the older steps, and changes nothing', async () => {
    await db.sql.unsafe(`CREATE TABLE kit.__migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
      INSERT INTO kit.__migrations (name) VALUES ('0001_old.sql'), ('0004_older.sql');`);
    await expect(run({ [START]: 'CREATE TABLE kit.a (n int);' })).rejects.toThrow(
      `kit.migrations_incomplete: this database stopped at 0004_older.sql, before the starting schema ${START}`,
    );
    expect(await tables()).toEqual([]);
    expect(await recorded()).toEqual(['0001_old.sql', '0004_older.sql']);
  });

  // Catches: a step that fails halfway stays half applied and is never finished; only a real transaction shows it.
  it('leaves nothing of a file that fails halfway, and keeps the ones before it', async () => {
    await expect(
      run({
        [START]: 'CREATE TABLE kit.a (n int);',
        '0010_bad.sql': "CREATE TABLE kit.b (n int); DO $$ BEGIN RAISE EXCEPTION 'halfway'; END $$;",
        '0011_after.sql': 'CREATE TABLE kit.c (n int);',
      }),
    ).rejects.toThrow('halfway');
    expect(await tables()).toEqual(['a']);
    expect(await recorded()).toEqual([START]);
  });
});

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';

const drizzle = join(import.meta.dirname, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

/** Named after what is in the migrations, so that a changed one never meets an older template. The sweep of old test databases removes it. */
const TEMPLATE = `itf_run_support_template_${createHash('sha256').update(migrations.join('\0')).digest('hex').slice(0, 16)}_test`;

const DEFAULT_URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';

/** External: PostgreSQL's code for a database that isn't there. */
const isMissing = (err: unknown): boolean => err instanceof Error && 'code' in err && err.code === '3D000';

/** Migrates one database and gives it the template's name only when it is whole, so that nobody copies half of one. */
export async function makeTemplate(url = DEFAULT_URL): Promise<void> {
  const admin = postgres(url, { infer: true, max: 1, onnotice: () => undefined });
  try {
    await admin`SELECT pg_advisory_lock(hashtext(${TEMPLATE}))`;
    if ((await admin`SELECT 1 FROM pg_database WHERE datname = ${TEMPLATE}`).length > 0) return;
    const made = await createTestDatabase({ service: 'support', url, migrations });
    try {
      await made.sql.end({ timeout: 5 });
      await admin.unsafe(`ALTER DATABASE "${made.database}" RENAME TO "${TEMPLATE}"`);
    } finally {
      await made.drop();
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

/** A database of its own with every migration of the service in it: a copy of the one that `support-template.testkit.ts` starts to make. `drop` begins and doesn't wait, because PostgreSQL writes everything to disk before it drops a database; the end of the run waits for what is left. */
export async function createSupportDatabase(url = DEFAULT_URL): Promise<TestDatabase> {
  for (let attempt = 1; ; attempt++) {
    try {
      const db = await createTestDatabase({ service: 'support', url, template: TEMPLATE });
      return { ...db, drop: async () => void db.drop() };
    } catch (err) {
      if (!isMissing(err) || attempt === 3) throw err;
      await makeTemplate(url);
    }
  }
}

/** Drops what this run's files began to drop and had not finished. */
export async function dropLeftDatabases(url = DEFAULT_URL): Promise<void> {
  const admin = postgres(url, { infer: true, max: 1, onnotice: () => undefined });
  try {
    const left = await admin<{ name: string }[]>`
      SELECT datname AS name FROM pg_database WHERE starts_with(datname, ${`itf_run_support_${process.pid}_`}) AND datname LIKE '%\\_test'
    `;
    for (const { name } of left) await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => undefined);
  } finally {
    await admin.end({ timeout: 5 });
  }
}

/** Empties these tables (all of them without a list). A table that never held a row has no pages and is left alone: emptying it changes nothing and costs time. */
export async function emptySupportTables(sql: postgres.Sql, only: readonly string[] | null = null): Promise<void> {
  const used = await sql<{ name: string }[]>`
    SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
    WHERE schemaname = 'support' AND (${only}::text[] IS NULL OR tablename = ANY(${only}::text[]))
      AND pg_relation_size(format('%I.%I', schemaname, tablename)::regclass) > 0
  `;
  if (used.length > 0) await sql.unsafe(`TRUNCATE ${used.map((t) => t.name).join(', ')} RESTART IDENTITY CASCADE`);
}

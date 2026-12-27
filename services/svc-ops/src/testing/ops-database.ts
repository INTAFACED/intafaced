import { randomBytes } from 'node:crypto';
import { createTestDatabase, resolveTestDatabaseUrl, type TestDatabase } from '@intafaced/db';
import postgres from 'postgres';
import { inject } from 'vitest';
import { migrateOutreach } from '../db/migrate.js';

const ADMIN_URL = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
const NO_SUCH_DATABASE = '3D000';

/** One for all files of a worker. It closes by itself soon after the last use. */
const admin = postgres(ADMIN_URL, { max: 3, idle_timeout: 1, onnotice: () => undefined });

/** A database of its own with the service's migrations in it, as a copy of the one that `global-setup.ts` migrated. */
export async function opsDatabase(): Promise<Pick<TestDatabase, 'url' | 'sql' | 'drop'>> {
  const template = inject('opsTemplate');
  if (!template) return migrated();
  // The name and the stamp are those of `createTestDatabase`, so its sweep also finds a copy that a killed run left behind.
  const database = `itf_run_ops_${process.pid}_${randomBytes(5).toString('hex')}_test`;
  try {
    // The files are copied as they are. The default writes every page to the log as well, which takes about twice as long.
    await admin.unsafe(`CREATE DATABASE "${database}" TEMPLATE "${template}" STRATEGY FILE_COPY`);
    await admin.unsafe(`COMMENT ON DATABASE "${database}" IS 'intafaced-test-run ${new Date().toISOString()}'`);
  } catch (error) {
    await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).catch(() => undefined);
    // A watch that stood for long: another run's sweep took the template.
    if ((error as { code?: string }).code === NO_SUCH_DATABASE) return migrated();
    throw error;
  }
  const url = new URL(ADMIN_URL);
  url.pathname = `/${database}`;
  const sql = postgres(url.href, {
    max: 8,
    connection: { search_path: 'ops,public', application_name: database },
    onnotice: () => undefined,
  });
  return {
    url: url.href,
    sql,
    drop: async () => {
      await sql.end({ timeout: 2 }).catch(() => undefined);
      await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).catch(() => undefined);
    },
  };
}

async function migrated(): Promise<TestDatabase> {
  const database = await createTestDatabase({ service: 'ops' });
  await migrateOutreach(database.sql);
  return database;
}

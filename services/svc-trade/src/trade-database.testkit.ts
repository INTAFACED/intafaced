import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { assertTestDatabase, createTestDatabase, resolveTestDatabaseUrl, type TestDatabase } from '@intafaced/db';

const drizzle = join(import.meta.dirname, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

/** Named after what is in the migrations, so that a changed one never meets an older template. The sweep of old test databases removes it. */
const TEMPLATE = `itf_run_trade_template_${createHash('sha256').update(migrations.join('\0')).digest('hex').slice(0, 16)}_test`;

/** External: PostgreSQL's code for a database that isn't there. */
const isMissing = (err: unknown): boolean => err instanceof Error && 'code' in err && err.code === '3D000';

/** Migrates one database and gives it the template's name only when it is whole, so that nobody copies half of one. */
async function makeTemplate(url: string): Promise<void> {
  const admin = postgres(url, { infer: true, max: 1, onnotice: () => undefined });
  try {
    await admin`SELECT pg_advisory_lock(hashtext(${TEMPLATE}))`;
    if ((await admin`SELECT 1 FROM pg_database WHERE datname = ${TEMPLATE}`).length > 0) return;
    const made = await createTestDatabase({ service: 'trade', url, migrations });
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

const SETUP = 'Start the test Postgres and export TEST_DATABASE_URL from .env.example for a reachable *_test database with CREATEDB.';

/** Whole database copies need the test admin, not the runtime URL or the per-service role. Never guess a database from an open port. */
export async function tradeAdminUrl(): Promise<string> {
  const url = resolveTestDatabaseUrl(undefined, '').trim();
  let sql: postgres.Sql | undefined;
  try {
    const target = new URL(url);
    if (
      !['postgres:', 'postgresql:'].includes(target.protocol) ||
      !target.hostname ||
      !/^\/[^/]+_test$/.test(target.pathname) ||
      ['database', 'dbname', 'host', 'port'].some((key) => target.searchParams.has(key))
    )
      throw new Error(SETUP);
    sql = postgres(url, { max: 1, connect_timeout: 3, onnotice: () => undefined });
    await assertTestDatabase(sql, 'trade fixtures');
    const [role] = await sql`SELECT rolcreatedb OR rolsuper AS allowed FROM pg_roles WHERE rolname = current_user`;
    if (!role?.allowed) throw new Error(SETUP);
    return url;
  } catch {
    // URL parsing and connection errors can contain the whole input. Keep these out of test output.
    throw new Error(SETUP);
  } finally {
    await sql?.end({ timeout: 1 });
  }
}

/** A database of its own with every migration of the service in it. They run once, in the first file that asks; every other one gets a copy. */
export async function createTradeDatabase(): Promise<TestDatabase> {
  const url = await tradeAdminUrl();
  for (let attempt = 1; ; attempt++) {
    try {
      return await createTestDatabase({ service: 'trade', url, template: TEMPLATE });
    } catch (err) {
      if (!isMissing(err) || attempt === 3) throw err;
      await makeTemplate(url);
    }
  }
}

import postgres from 'postgres';
import { assertTestDatabase, resolveTestDatabaseUrl } from '@intafaced/db';

// The crash test bundles this helper into a child process without a migrations folder.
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

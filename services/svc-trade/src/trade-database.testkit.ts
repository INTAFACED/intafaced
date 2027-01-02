import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { tradeAdminUrl } from './trade-admin.testkit.js';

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

const ideasOf = new WeakMap<postgres.Sql, postgres.Sql>();
/** The same database with the login an idea trades with (`quant/live-run/ideas-login.ts`): what a test does by it is refused wherever a server would refuse it. */
export function ideasLogin(sql: postgres.Sql): postgres.Sql {
  const { host, port, database } = sql.options;
  const ideas =
    ideasOf.get(sql) ??
    postgres({
      infer: true,
      host: host[0] ?? '127.0.0.1',
      port: port[0] ?? 5432,
      database: database ?? '',
      username: 'svc_trade_ideas',
      password: 'svc_trade_ideas',
      max: 4,
      idle_timeout: 2,
      connection: { search_path: 'trade,public' },
      onnotice: () => undefined,
    });
  ideasOf.set(sql, ideas);
  return ideas;
}

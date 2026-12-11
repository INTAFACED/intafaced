import { threadId } from 'node:worker_threads';
import postgres from 'postgres';
import { describeError, recordInfraProbe, redactUrl } from './infra-journal.js';

export * from './infra-journal.js';

export type TestMigration = string | ((schema: string) => string);

export interface TestDbOptions {
  service: string;
  url?: string;
  migrations?: readonly TestMigration[];
}

export interface TestDb {
  readonly url: string;
  readonly schema: string;
  readonly sql: postgres.Sql;
  truncateAll(): Promise<void>;
  drop(): Promise<void>;
}

let counter = 0;

const SAFE_IDENT = /^[a-z][a-z0-9_]*$/i;

const DEFAULT_ADMIN_URL = 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';

const STALE_AFTER_MS = 15 * 60 * 1000;

const STAMP = 'intafaced-test-run';

const stampFor = () => `${STAMP} ${new Date().toISOString()}`;

function stampAgeMs(comment: string | null): number | null {
  if (!comment || !comment.startsWith(`${STAMP} `)) return null;
  const at = Date.parse(comment.slice(STAMP.length + 1));
  if (Number.isNaN(at)) return null;
  return Date.now() - at;
}

export async function createTestDb(options: TestDbOptions): Promise<TestDb> {
  const url = options.url ?? process.env.TEST_DATABASE_URL ?? DEFAULT_ADMIN_URL;

  const schema = `test_${options.service}_${process.pid}_${threadId}_${++counter}`;
  if (!SAFE_IDENT.test(schema) || schema.length > 63) {
    throw new Error(`Refusing to create test schema with unsafe name: ${schema}`);
  }

  const admin = postgres(url, { max: 1, onnotice: () => undefined });
  let client: postgres.Sql | undefined;
  let schemaCreated = false;

  try {
    await assertTestDatabase(admin, `createTestDb(${options.service})`);

    await sweepStaleTestSchemas(admin);

    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.unsafe(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    await admin.unsafe(`COMMENT ON SCHEMA "${schema}" IS '${stampFor()}'`);

    client = postgres(url, {
      max: 4,
      connection: { search_path: `${schema},public`, application_name: schema },
      onnotice: () => undefined,
    });
    const sql = client;

    for (const migration of options.migrations ?? []) {
      const body = typeof migration === 'function' ? migration(schema) : migration;
      await sql.unsafe(body);
    }

    return {
      url,
      schema,
      sql,
      truncateAll: async () => {
        const tables = await sql<Array<{ tablename: string }>>`
          SELECT tablename FROM pg_tables WHERE schemaname = ${schema}
        `;
        if (tables.length === 0) return;
        const list = tables.map((t) => `"${schema}"."${t.tablename}"`).join(', ');
        await sql.unsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
      },
      drop: async () => {
        await sql.end({ timeout: 5 });
        await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await admin.end({ timeout: 5 });
      },
    };
  } catch (err) {
    await client?.end({ timeout: 5 }).catch(() => undefined);
    if (schemaCreated) {
      await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    }
    await admin.end({ timeout: 5 }).catch(() => undefined);
    throw err;
  }
}

/**
 * PER-RUN DATABASE — isolation for services whose SQL is schema-qualified
 *
 * `createTestDb` above isolates by SCHEMA. That only works when the service's
 * SQL is search_path-relative, because the generated schema has a name nobody
 * can predict (`test_ledger_4711_1`). svc-pay, svc-trade and svc-bank write
 * `pay.merchants`, `trade.markets`, `bank.spaces` — fully qualified, on purpose
 * (§2: a service physically cannot reach outside its own schema). Their SQL
 * cannot run inside a schema called anything else, which is exactly why
 * `bank-service.test.ts` documented schema isolation as unavailable to it and
 * stayed on the shared `bank` schema instead.
 *
 * The unstated assumption in that reasoning is that the isolation boundary has
 * to be the schema. It does not. Give the run its own DATABASE and create the
 * service's REAL schema name inside it: `trade.markets` resolves, every
 * migration applies verbatim, and no production statement changes by a
 * character. Two worktrees running the same suite now truncate different
 * `trade.orders` tables in different databases.
 *
 * Why this and not "make the production SQL schema-agnostic": stripping the
 * qualification makes every production query depend on the connection having
 * `search_path` set correctly. That trades a test-harness problem for a
 * production one, in three services that move money, two of which are owned by
 * a human on a claimed mountain. The cost here is instead ~130 ms of
 * `CREATE DATABASE` per suite file, paid once.
 *
 * The `assertTestDatabase` guard from #211 is not weakened. It runs twice: once
 * on the ADMIN connection, which must itself be a `*_test` database before we
 * are willing to issue `CREATE DATABASE` from it, and once on the per-run
 * database. Both ask the server for `current_database()`, so a lying URL is
 * still caught.
 */

export interface TestDatabaseOptions {
  service: string;
  url?: string;
  migrations?: readonly string[];
  extensions?: readonly string[];
  searchPath?: string;
}

export interface TestDatabase {
  readonly url: string;
  readonly database: string;
  readonly schema: string;
  readonly sql: postgres.Sql;
  truncateAll(): Promise<void>;
  drop(): Promise<void>;
}

const RUN_DB_PREFIX = 'itf_run_';

const DROP_WAIT_MS = 2_000;

const DRAIN_WAIT_S = 2;

const SWEEP_BUDGET_MS = 2_000;

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

export async function createTestDatabase(options: TestDatabaseOptions): Promise<TestDatabase> {
  const adminUrl = options.url ?? process.env.TEST_DATABASE_URL ?? DEFAULT_ADMIN_URL;
  const schema = options.service;

  if (!SAFE_IDENT.test(schema)) {
    throw new Error(`Refusing to create test schema with unsafe name: ${schema}`);
  }

  const database = `${RUN_DB_PREFIX}${schema}_${process.pid}_${++counter}_${Math.random().toString(36).slice(2, 8)}_test`;
  if (!SAFE_IDENT.test(database) || database.length > 63) {
    throw new Error(`Refusing to create test database with unsafe name: ${database}`);
  }

  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  let databaseCreated = false;
  let client: postgres.Sql | undefined;

  try {
    await assertTestDatabase(admin, `createTestDatabase(${schema})`);

    await sweepStaleTestDatabases(admin);

    try {
      await admin.unsafe(`CREATE DATABASE "${database}"`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/permission denied to create database/i.test(msg)) throw err;
      throw new Error(
        `createTestDatabase(${schema}) cannot create a database: ${msg}\n\n` +
          `This suite isolates itself with a per-run database, which needs the CREATEDB\n` +
          `role attribute. tooling/infra/postgres-init/02-intafaced-test-db.sh grants it,\n` +
          `but postgres-init scripts run ONLY when the data volume is first created — so an\n` +
          `existing local Postgres will not have it.\n\n` +
          `Fix, either one:\n` +
          `  docker compose exec postgres psql -U intafaced -c "ALTER ROLE intafaced_ops WITH CREATEDB"\n` +
          `  docker compose down -v && docker compose up -d    (destroys local dev data)`,
      );
    }
    databaseCreated = true;
    await admin.unsafe(`COMMENT ON DATABASE "${database}" IS '${stampFor()}'`);

    const url = withDatabase(adminUrl, database);
    client = postgres(url, {
      max: 8,
      connection: { search_path: options.searchPath ?? `${schema},public`, application_name: database },
      onnotice: () => undefined,
    });
    const sql = client;

    await assertTestDatabase(sql, `createTestDatabase(${schema}) → ${database}`);

    for (const ext of options.extensions ?? ['pgcrypto', 'citext']) {
      if (!SAFE_IDENT.test(ext)) throw new Error(`Unsafe extension name: ${ext}`);
      await sql.unsafe(`CREATE EXTENSION IF NOT EXISTS "${ext}"`);
    }

    await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);

    for (const migration of options.migrations ?? []) {
      await sql.unsafe(migration);
    }

    return {
      url,
      database,
      schema,
      sql,
      truncateAll: async () => {
        const tables = await sql<Array<{ tablename: string }>>`
        SELECT tablename FROM pg_tables WHERE schemaname = ${schema}
      `;
        if (tables.length === 0) return;
        const list = tables.map((t) => `"${schema}"."${t.tablename}"`).join(', ');
        await sql.unsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
      },
      drop: async () => {
        await sql.end({ timeout: DRAIN_WAIT_S }).catch(() => undefined);

        const dropped = admin
          .unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
          .catch(() => undefined)
          .then(() => admin.end({ timeout: 0 }).catch(() => undefined));

        await Promise.race([
          dropped,
          new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, DROP_WAIT_MS);
            timer.unref?.();
          }),
        ]);
      },
    };
  } catch (err) {
    await client?.end({ timeout: DRAIN_WAIT_S }).catch(() => undefined);
    if (databaseCreated) {
      await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`).catch(() => undefined);
    }
    await admin.end({ timeout: 5 }).catch(() => undefined);
    throw err;
  }
}

export async function sweepStaleTestSchemas(admin: postgres.Sql, staleAfterMs = STALE_AFTER_MS): Promise<string[]> {
  const dropped: string[] = [];
  try {
    const rows = await admin<Array<{ nspname: string; comment: string | null }>>`
      SELECT n.nspname, obj_description(n.oid, 'pg_namespace') AS comment
        FROM pg_namespace n
       WHERE n.nspname LIKE 'test\\_%'
    `;
    for (const row of rows) {
      const age = stampAgeMs(row.comment);
      if (age === null || age < staleAfterMs) continue;
      const busy = await admin<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = ${row.nspname}
      `;
      if ((busy[0]?.n ?? 0) > 0) continue;
      if (!SAFE_IDENT.test(row.nspname)) continue;
      await admin.unsafe(`DROP SCHEMA IF EXISTS "${row.nspname}" CASCADE`);
      dropped.push(row.nspname);
    }
  } catch {
  }
  return dropped;
}

export async function sweepStaleTestDatabases(admin: postgres.Sql, staleAfterMs = STALE_AFTER_MS): Promise<string[]> {
  const dropped: string[] = [];
  try {
    const rows = await admin<Array<{ datname: string; comment: string | null; backends: number }>>`
      SELECT d.datname,
             shobj_description(d.oid, 'pg_database') AS comment,
             (SELECT count(*)::int FROM pg_stat_activity a WHERE a.datid = d.oid) AS backends
        FROM pg_database d
       WHERE d.datname LIKE ${`${RUN_DB_PREFIX}%\\_test`}
    `;
    const deadline = Date.now() + SWEEP_BUDGET_MS;
    for (const row of rows) {
      if (Date.now() >= deadline) break;
      const age = stampAgeMs(row.comment);
      if (age === null || age < staleAfterMs) continue;
      if (row.backends > 0) continue;
      if (!SAFE_IDENT.test(row.datname) || !row.datname.endsWith('_test')) continue;
      await admin.unsafe(`DROP DATABASE IF EXISTS "${row.datname}" WITH (FORCE)`);
      dropped.push(row.datname);
    }
  } catch {
  }
  return dropped;
}

/**
 * Rewrite a service migration that hardcodes `"service"` / `service.` into the
 * unique test schema name. Used so createTestDb isolation works when production
 * SQL is schema-qualified on purpose.
 */
export function rewriteSchemaSql(sql: string, fromSchema: string, toSchema: string): string {
  if (!SAFE_IDENT.test(fromSchema) || !SAFE_IDENT.test(toSchema)) {
    throw new Error(`Unsafe schema rewrite: ${fromSchema} → ${toSchema}`);
  }
  return sql.replaceAll(`"${fromSchema}"`, `"${toSchema}"`).replace(new RegExp(`\\b${fromSchema}\\.`, 'g'), `${toSchema}.`);
}

export function postgresRequired(): boolean {
  return process.env.CI === 'true' || process.env.CI === '1' || process.env.REQUIRE_POSTGRES === '1';
}

export function resolveTestDatabaseUrl(serviceEnvKey: string | undefined, localDefault: string): string {
  if (serviceEnvKey) {
    const specific = process.env[serviceEnvKey];
    if (specific && specific.trim() !== '') return specific;
  }
  const shared = process.env.TEST_DATABASE_URL;
  if (shared && shared.trim() !== '') return shared;
  return localDefault;
}

export async function assertTestDatabase(sql: postgres.Sql, context: string): Promise<void> {
  const rows = await sql<Array<{ db: string; usr: string }>>`
    SELECT current_database() AS db, current_user AS usr
  `;
  const db = rows[0]?.db ?? '<unknown>';
  const usr = rows[0]?.usr ?? '<unknown>';

  if (db.endsWith('_test')) return;

  throw new Error(
    `REFUSING TO RUN ${context} against database "${db}" (as "${usr}").\n\n` +
      `This suite applies migrations and/or truncates tables. It may only run\n` +
      `against a dedicated test database — one whose name ends in "_test".\n` +
      `"${db}" is not one, and on a developer machine it is almost certainly the\n` +
      `SHARED database the local docker fleet and every other git worktree use.\n\n` +
      `Fix: set the suite's TEST_DATABASE_URL_* variable to a *_test database.\n` +
      `  cp .env.example .env   (it ships correct values for every service)\n` +
      `Compose creates and bootstraps intafaced_test via\n` +
      `tooling/infra/postgres-init/02-intafaced-test-db.sh — if it is missing,\n` +
      `run: docker compose down -v && docker compose up -d`,
  );
}

export async function postgresAvailable(url?: string): Promise<boolean> {
  const target = url ?? process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const sql = postgres(target, { max: 1, connect_timeout: 3, onnotice: () => undefined });
  try {
    await sql`SELECT 1`;
    recordInfraProbe({ dependency: 'postgres', outcome: 'ran', target });
    return true;
  } catch (err) {
    const msg = redactUrl(describeError(err));
    if (postgresRequired()) {
      recordInfraProbe({ dependency: 'postgres', outcome: 'required-failed', target, reason: msg });
      throw new Error(
        `Postgres required in CI (residual #9) but unreachable at ${redactUrl(target)}: ${msg}. ` +
          `Bootstrap service roles and set TEST_DATABASE_URL_* (see .github/workflows/ci.yml).`,
      );
    }
    recordInfraProbe({ dependency: 'postgres', outcome: 'skipped', target, reason: msg });
    return false;
  } finally {
    await sql.end({ timeout: 1 }).catch(() => undefined);
  }
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const HEX_RUN = /(?<![0-9a-f])[0-9a-f]{32,}(?![0-9a-f])/gi;
const CLOCK_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g;

export function storedText(...values: unknown[]): string {
  return values
    .map((value) => (typeof value === 'string' ? value : JSON.stringify(value)))
    .join('\n')
    .replace(UUID, '<uuid>')
    .replace(HEX_RUN, '<hash>')
    .replace(CLOCK_TIME, '<time>');
}

const MADE_BY_DATABASE =
  /\b(now|clock_timestamp|statement_timestamp|transaction_timestamp|gen_random_uuid|uuid_generate_v\d)\(|\bcurrent_(timestamp|date|time)\b/i;

export async function storedRows(sql: postgres.Sql, schema: string): Promise<string[]> {
  if (!SAFE_IDENT.test(schema)) throw new Error(`Refusing to read rows of unsafe schema name: ${schema}`);
  return sql.begin(async (tx) => {
    await tx.unsafe(`SET LOCAL TIME ZONE 'UTC'`);
    const columns = await tx<Array<{ table_name: string; column_name: string; column_default: string | null }>>`
      SELECT table_name, column_name, column_default FROM information_schema.columns
      WHERE table_schema = ${schema} ORDER BY table_name, ordinal_position
    `;
    const tables = new Map<string, string[]>();
    for (const c of columns) {
      let made = tables.get(c.table_name);
      if (made === undefined) tables.set(c.table_name, (made = []));
      if (c.column_default !== null && MADE_BY_DATABASE.test(c.column_default)) made.push(c.column_name);
    }
    const lines: string[] = [];
    for (const [table, made] of tables) {
      if (!SAFE_IDENT.test(table)) throw new Error(`Refusing to read rows of unsafe table name: ${schema}.${table}`);
      const mask = made.map((c) => {
        if (!SAFE_IDENT.test(c)) throw new Error(`Refusing to read rows with unsafe column name: ${table}.${c}`);
        return ` || jsonb_build_object('${c}', CASE WHEN t."${c}" IS NULL THEN NULL ELSE '<database>' END)`;
      });
      const rows = await tx.unsafe<Array<{ row: string }>>(
        `SELECT (to_jsonb(t)${mask.join('')})::text AS row FROM "${schema}"."${table}" t`,
      );
      for (const { row } of rows) lines.push(`${table} ${row}`);
    }
    return lines.sort();
  });
}

export function rowsChange(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  const left = new Map<string, number>();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  const added: string[] = [];
  for (const line of after) {
    const n = left.get(line) ?? 0;
    if (n > 0) left.set(line, n - 1);
    else added.push(line);
  }
  const removed = [...left].flatMap(([line, n]) => Array<string>(n).fill(line));
  return { added, removed: removed.sort() };
}

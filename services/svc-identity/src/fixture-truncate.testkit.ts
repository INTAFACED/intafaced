import { appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import {
  createTestDatabase as createRunDatabase,
  resolveTestDatabaseUrl,
  type TestDatabase,
  type TestDatabaseOptions,
  type TestDb,
  type TestDbOptions,
} from '@intafaced/db';

const FIXTURE_TRUNCATE_ATTEMPTS = 4;

function postgresCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

async function retryFixtureTruncate(run: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await run();
      return;
    } catch (err) {
      if (postgresCode(err) !== '40P01' || attempt >= FIXTURE_TRUNCATE_ATTEMPTS) throw err;
    }
  }
}

/**
 * Leaves the schema as `TRUNCATE every table RESTART IDENTITY CASCADE` does, and waits for the same locks. TRUNCATE makes new files for each of the
 * 145 tables and their indexes, 293 ms before every test; a test writes to a handful of them. One statement deletes them all, so that no foreign
 * key sees half of it, and what forbids a delete in the product stands aside for as long.
 */
const EMPTY = (schema: string) => `
  DO $$
  DECLARE
    one regclass;
    holds boolean;
    held text[] := '{}';
  BEGIN
    FOR one IN SELECT oid FROM pg_class WHERE relnamespace = '"${schema}"'::regnamespace AND relkind IN ('r', 'p') ORDER BY relname LOOP
      EXECUTE format('LOCK TABLE %s IN ACCESS EXCLUSIVE MODE', one);
      EXECUTE format('SELECT EXISTS (SELECT FROM %s)', one) INTO holds;
      IF holds THEN held := held || one::text; END IF;
    END LOOP;
    IF held <> '{}' THEN
      EXECUTE (SELECT string_agg(format('ALTER TABLE %s DISABLE TRIGGER USER', t), ';') FROM unnest(held) t);
      EXECUTE (SELECT 'WITH ' || string_agg(format('d%s AS (DELETE FROM %s)', i, t), ',') || ' SELECT' FROM unnest(held) WITH ORDINALITY u (t, i));
      EXECUTE (SELECT string_agg(format('ALTER TABLE %s ENABLE TRIGGER USER', t), ';') FROM unnest(held) t);
    END IF;
    FOR one IN
      SELECT s.oid FROM pg_class s JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = s.oid AND d.deptype IN ('a', 'i')
      WHERE s.relnamespace = '"${schema}"'::regnamespace AND s.relkind = 'S' AND pg_sequence_last_value(s.oid) IS NOT NULL
    LOOP
      EXECUTE format('ALTER SEQUENCE %s RESTART', one);
    END LOOP;
  END $$`;

const LOCAL_URL = 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';

/** External: PostgreSQL's code for a database that isn't there. */
const isMissing = (err: unknown): boolean => postgresCode(err) === '3D000';

/** Migrates one database and gives it the template's name only when it is whole, so that nobody copies half of one. */
async function makeTemplate(template: string, url: string, migrations: readonly string[]): Promise<void> {
  const admin = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await admin`SELECT pg_advisory_lock(hashtext(${template}))`;
    if ((await admin`SELECT 1 FROM pg_database WHERE datname = ${template}`).length > 0) return;
    const made = await createRunDatabase({ service: 'identity', url, migrations });
    try {
      await made.sql.end({ timeout: 5 });
      await admin.unsafe(`ALTER DATABASE "${made.database}" RENAME TO "${template}"`);
    } finally {
      await made.drop();
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

/**
 * A database of its own with the given migrations in it. They run once, in the first file that asks; every other one gets a copy. The template
 * is named after what is in it and who may copy it, so that a changed migration never meets an older one. The sweep of old test databases
 * removes it.
 */
export async function createTestDatabase(options: TestDatabaseOptions): Promise<TestDatabase> {
  const { migrations = [], ...rest } = options;
  const url = options.url ?? resolveTestDatabaseUrl(undefined, LOCAL_URL);
  const key = createHash('sha256')
    .update([new URL(url).username, ...migrations].join('\0'))
    .digest('hex')
    .slice(0, 16);
  const template = `itf_run_identity_template_${key}_test`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const db = await timed('copy', () => createRunDatabase({ ...rest, url, template }));
      const drop = db.drop.bind(db);
      db.drop = () => timed('drop', drop);
      return Object.assign(db, { truncateAll: () => timed('truncateAll', () => retryFixtureTruncate(async () => void (await db.sql.unsafe(EMPTY(db.schema))))) });
    } catch (err) {
      if (!isMissing(err) || attempt === 3) throw err;
      await makeTemplate(template, url, migrations);
    }
  }
}

/** The same, for a test that writes its migrations for a schema it is given: in a database of its own that can be the service's real one. */
export async function createTestDb({ url, migrations = [] }: TestDbOptions): Promise<TestDb> {
  return createTestDatabase({ service: 'identity', url, migrations: migrations.map((m) => (typeof m === 'function' ? m('identity') : m)) });
}

async function timed<T>(name: string, run: () => Promise<T>): Promise<T> {
  const t = performance.now();
  try {
    return await run();
  } finally {
    appendFileSync(process.env.LAB_OUT!, `${name}\t${performance.now() - t}\n`);
  }
}

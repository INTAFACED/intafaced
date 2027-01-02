import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { overSafeLine } from './line.js';

const SCHEMA_RE = /^[a-z_][a-z0-9_]*$/;

export interface ApplyMigrationsOptions {
  readonly schema: string;
  readonly dir: string;
  readonly table?: string;
  readonly recordedAs?: (file: string) => string;
  readonly log?: (line: string) => void;
}

const print = (line: string): void => void process.stdout.write(`${line}\n`);

export async function applyMigrations(
  sql: postgres.Sql,
  { schema, dir, table = `${schema}.__migrations`, recordedAs = (file) => file, log = print }: ApplyMigrationsOptions,
): Promise<void> {
  if (!SCHEMA_RE.test(schema)) throw new Error(`invalid migration schema name: ${schema}`);
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const recorded = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${table}))`;
    // External: PostgreSQL checks the database's CREATE right even for CREATE SCHEMA IF NOT EXISTS, and a service's role has none.
    if ((await tx`SELECT 1 FROM pg_namespace WHERE nspname = ${schema}`).length === 0) await tx.unsafe(`CREATE SCHEMA ${schema}`);
    await tx.unsafe(`CREATE TABLE IF NOT EXISTS ${table} (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    return (await tx.unsafe(`SELECT name FROM ${table} ORDER BY name`)).map((r) => String(r.name));
  });
  const start = files[0];
  if (start !== undefined && recorded.length > 0 && !recorded.includes(recordedAs(start))) {
    throw new Error(
      `${schema}.migrations_incomplete: this database stopped at ${recorded.at(-1)}, before the starting schema ${start}. ` +
        `Nothing was changed. Make the database new, or first run the last release that still had the older steps.`,
    );
  }
  for (const file of files) {
    const applied = await sql.begin(async (tx) => {
      const claimed = await tx.unsafe(`INSERT INTO ${table} (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING name`, [
        recordedAs(file),
      ]);
      if (claimed.length === 0) return false;
      log(`↑ ${file}`);
      await tx.unsafe(readFileSync(join(dir, file), 'utf8'));
      return true;
    });
    if (!applied) log(`· ${file} (already applied)`);
  }
  log('✓ migrations up to date');
}

export interface MigrateServiceOptions {
  readonly schema: string;
  readonly scriptUrl: string;
  readonly defaultUrl?: string;
}

export async function migrateService({ schema, scriptUrl, defaultUrl }: MigrateServiceOptions): Promise<void> {
  const url = (process.env.DATABASE_URL ?? defaultUrl)?.trim();
  if (!url) throw new Error(`${schema}.database_url_unset: DATABASE_URL is unset`);
  const sql = postgres(url, { infer: true, max: 1, onnotice: () => undefined });
  if (!['dev', 'test'].includes(process.env.APP_ENV || 'dev')) overSafeLine(sql);
  try {
    await applyMigrations(sql, { schema, dir: fileURLToPath(new URL('../drizzle', scriptUrl)) });
  } finally {
    await sql.end({ timeout: 5 });
  }
}

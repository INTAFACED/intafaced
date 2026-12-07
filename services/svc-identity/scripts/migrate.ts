import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql, type TransactionSql } from 'postgres';
import { z } from 'zod';

/**
 * Migration runner for the `identity` schema.
 *
 * Runs as the schema's OWNER, which holds no database-level CREATE, so a
 * migration that strays outside `identity` fails here rather than in prod (§2).
 *
 * Schema-scoped `pg_advisory_xact_lock` serializes tracking-table bootstrap
 * and every per-file up/down decision across concurrent processes. Each file's
 * DDL and tracking row write (including first-run bootstrap) commit or roll
 * back together in one transaction.
 */
const here = dirname(fileURLToPath(import.meta.url));
const defaultMigrationsDir = join(here, '..', 'drizzle');
const LOCK_KEY = 'identity.__migrations';

const NameRow = z.object({ name: z.string() });
const RegclassRow = z.object({ reg: z.string().nullable() });

async function acquireLock(tx: TransactionSql): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${LOCK_KEY}, 0))`;
}

async function ensureTrackingTable(tx: TransactionSql): Promise<void> {
  await tx`
    CREATE TABLE IF NOT EXISTS identity.__migrations (
      name       text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `;
}

export async function runMigrations(sql: Sql, options: { migrationsDir?: string; down?: boolean } = {}): Promise<void> {
  const migrationsDir = options.migrationsDir ?? defaultMigrationsDir;
  const down = options.down ?? false;

  if (down) {
    const candidates = await sql.begin(async (tx) => {
      await acquireLock(tx);
      const table = RegclassRow.array().parse(await tx`SELECT to_regclass('identity.__migrations')::text AS reg`);
      if (!table[0]?.reg) return [];
      const rows = NameRow.array().parse(await tx`SELECT name FROM identity.__migrations ORDER BY name DESC`);
      return rows.map((r) => r.name);
    });

    for (const up of candidates) {
      const downFile = up.replace(/\.sql$/, '.down.sql');
      const body = readFileSync(join(migrationsDir, downFile), 'utf8');
      const reversed = await sql.begin(async (tx) => {
        await acquireLock(tx);
        const existing = NameRow.array().parse(await tx`SELECT name FROM identity.__migrations WHERE name = ${up}`);
        if (existing.length === 0) return false;
        await tx.unsafe(body);
        await tx`DELETE FROM identity.__migrations WHERE name = ${up}`;
        return true;
      });
      console.log(reversed ? `↓ ${downFile}` : `· ${downFile} (already reversed)`);
    }
    console.log('✓ reversed');
    return;
  }

  const all = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
  const ups = all.filter((f) => !f.endsWith('.down.sql')).sort();

  if (ups.length === 0) {
    await sql.begin(async (tx) => {
      await acquireLock(tx);
      await ensureTrackingTable(tx);
    });
    console.log('✓ migrations up to date');
    return;
  }

  for (const file of ups) {
    const body = readFileSync(join(migrationsDir, file), 'utf8');
    const applied = await sql.begin(async (tx) => {
      await acquireLock(tx);
      await ensureTrackingTable(tx);
      const existing = NameRow.array().parse(await tx`SELECT name FROM identity.__migrations WHERE name = ${file}`);
      if (existing.length > 0) return false;
      await tx.unsafe(body);
      await tx`INSERT INTO identity.__migrations (name) VALUES (${file})`;
      return true;
    });
    console.log(applied ? `↑ ${file}` : `· ${file} (already applied)`);
  }

  console.log('✓ migrations up to date');
}

function parseMigrationsDir(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--dir' && argv[i + 1]) return resolve(argv[i + 1]!);
    if (arg.startsWith('--dir=')) return resolve(arg.slice('--dir='.length));
  }
  return defaultMigrationsDir;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const down = process.argv.includes('--down');
  const migrationsDir = parseMigrationsDir(process.argv.slice(2));
  const url = process.env.DATABASE_URL ?? 'postgres://svc_identity:svc_identity@localhost:5433/intafaced';
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await runMigrations(sql, { migrationsDir, down });
  } finally {
    await sql.end({ timeout: 0 });
  }
}

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config } from 'drizzle-kit';
import postgres from 'postgres';

export function drizzleConfig(options: { schema: string; schemaPath?: string; out?: string; url?: string }): Config {
  const url = options.url ?? process.env.DATABASE_URL ?? `postgres://svc_${options.schema}:svc_${options.schema}@localhost:5432/intafaced`;

  return {
    dialect: 'postgresql',
    schema: options.schemaPath ?? './src/db/schema.ts',
    out: options.out ?? './drizzle',
    schemaFilter: [options.schema],
    dbCredentials: { url },
    strict: true,
    verbose: true,
  };
}

export const MIGRATION_CONVENTION = {
  upSuffix: '.sql',
  downSuffix: '.down.sql',
  journal: 'meta/_journal.json',
} as const;

export interface RunSqlMigrationsOptions {
  readonly schema: string;
  readonly scriptUrl: string;
  readonly defaultUrl?: string;
  readonly missingUrlMessage?: string;
  readonly mode?: 'simple' | 'tx' | 'single-tx' | 'claim';
  readonly txUp?: boolean;
  readonly downAppliedOnly?: boolean;
  readonly orderDownDesc?: boolean;
  readonly ensureSchema?: boolean;
  readonly advisoryLock?: string;
  readonly endTimeout?: number;
}

const SCHEMA_RE = /^[a-z_][a-z0-9_]*$/;

export interface ApplyMigrationsOptions {
  readonly schema: string;
  readonly dir: string;
  readonly log?: (line: string) => void;
}

const print = (line: string): void => void process.stdout.write(`${line}\n`);

export async function applyMigrations(sql: postgres.Sql, { schema, dir, log = print }: ApplyMigrationsOptions): Promise<void> {
  if (!SCHEMA_RE.test(schema)) throw new Error(`invalid migration schema name: ${schema}`);
  const table = `${schema}.__migrations`;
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
  if (start !== undefined && recorded.length > 0 && !recorded.includes(start)) {
    throw new Error(
      `${schema}.migrations_incomplete: this database stopped at ${recorded.at(-1)}, before the starting schema ${start}. ` +
        `Nothing was changed. Make the database new, or first run the last release that still had the older steps.`,
    );
  }
  for (const file of files) {
    const applied = await sql.begin(async (tx) => {
      const claimed = await tx.unsafe(`INSERT INTO ${table} (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING name`, [file]);
      if (claimed.length === 0) return false;
      log(`↑ ${file}`);
      await tx.unsafe(readFileSync(join(dir, file), 'utf8'));
      return true;
    });
    if (!applied) log(`· ${file} (already applied)`);
  }
  log('✓ migrations up to date');
}

export async function runSqlMigrations(options: RunSqlMigrationsOptions): Promise<void> {
  const { schema, scriptUrl, mode = 'simple', endTimeout = 5 } = options;
  if (!SCHEMA_RE.test(schema)) throw new Error(`invalid migration schema name: ${schema}`);
  const migrationsDir = join(dirname(fileURLToPath(scriptUrl)), '..', 'drizzle');
  const down = process.argv.includes('--down');
  const log = (msg: string) => process.stdout.write(`${msg}\n`);
  const url = options.defaultUrl ? (process.env.DATABASE_URL ?? options.defaultUrl) : process.env.DATABASE_URL?.trim();
  if (!url) {
    process.stderr.write(`${options.missingUrlMessage ?? `${schema}.database_url_unset — DATABASE_URL is unset`}\n`);
    process.exit(1);
  }
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  const table = `${schema}.__migrations`;
  const createTableSql = `CREATE TABLE IF NOT EXISTS ${table} (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const listUps = () =>
    readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
      .sort();

  const runCore = async (db: postgres.Sql) => {
    if (options.ensureSchema) {
      const existing = await db`SELECT 1 FROM pg_namespace WHERE nspname = ${schema}`;
      if (existing.length === 0) await db.unsafe(`CREATE SCHEMA ${schema}`);
    }
    await db.unsafe(createTableSql);
    const ups = listUps();
    const appliedSet = async () => new Set((await db.unsafe(`SELECT name FROM ${table}`)).map((r) => String(r.name)));

    if (down) {
      let targets: string[];
      if (options.orderDownDesc) {
        targets = (await db.unsafe(`SELECT name FROM ${table} ORDER BY name DESC`)).map((r) => String(r.name));
      } else {
        const applied = options.downAppliedOnly ? await appliedSet() : null;
        targets = [...ups].reverse().filter((u) => !applied || applied.has(u));
      }
      for (const up of targets) {
        const downFile = up.replace(/\.sql$/, '.down.sql');
        log(`↓ ${downFile}`);
        const body = readFileSync(join(migrationsDir, downFile), 'utf8');
        if (mode === 'tx') {
          await db.begin(async (tx) => {
            await tx.unsafe(body);
            await tx.unsafe(`DELETE FROM ${table} WHERE name = $1`, [up]);
          });
        } else {
          await db.unsafe(body);
          await db.unsafe(`DELETE FROM ${table} WHERE name = $1`, [up]);
        }
      }
      log('✓ reversed');
      return;
    }

    const applied = await appliedSet();
    for (const file of ups) {
      if (applied.has(file)) {
        log(`· ${file} (already applied)`);
        continue;
      }
      log(`↑ ${file}`);
      const body = readFileSync(join(migrationsDir, file), 'utf8');
      if (mode === 'tx' && options.txUp) {
        await db.begin(async (tx) => {
          await tx.unsafe(body);
          await tx.unsafe(`INSERT INTO ${table} (name) VALUES ($1)`, [file]);
        });
      } else {
        await db.unsafe(body);
        await db.unsafe(`INSERT INTO ${table} (name) VALUES ($1)`, [file]);
      }
    }
    log('✓ migrations up to date');
  };

  try {
    if (mode === 'single-tx') {
      await sql.begin(async (tx) => {
        if (options.advisoryLock) await tx`SELECT pg_advisory_xact_lock(hashtext(${options.advisoryLock}))`;
        await tx.unsafe(createTableSql);
        const ups = listUps();
        const applied = new Set((await tx.unsafe(`SELECT name FROM ${table}`)).map((r) => String(r.name)));
        if (down) {
          for (const up of [...ups].reverse()) {
            if (!applied.has(up)) continue;
            const downFile = up.replace(/\.sql$/, '.down.sql');
            log(`↓ ${downFile}`);
            await tx.unsafe(readFileSync(join(migrationsDir, downFile), 'utf8'));
            await tx.unsafe(`DELETE FROM ${table} WHERE name = $1`, [up]);
          }
          log('✓ reversed');
          return;
        }
        for (const file of ups) {
          if (applied.has(file)) {
            log(`· ${file} (already applied)`);
            continue;
          }
          log(`↑ ${file}`);
          await tx.unsafe(readFileSync(join(migrationsDir, file), 'utf8'));
          await tx.unsafe(`INSERT INTO ${table} (name) VALUES ($1)`, [file]);
        }
        log('✓ migrations up to date');
      });
    } else if (mode === 'claim') {
      const lock = options.advisoryLock;
      if (lock) {
        await sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtext(${lock}))`;
          await tx.unsafe(createTableSql);
        });
      } else {
        await sql.unsafe(createTableSql);
      }
      const ups = listUps();
      if (down) {
        for (const up of [...ups].reverse()) {
          const downFile = up.replace(/\.sql$/, '.down.sql');
          const body = readFileSync(join(migrationsDir, downFile), 'utf8');
          const reversed = await sql.begin(async (tx) => {
            const claimed = await tx.unsafe(`DELETE FROM ${table} WHERE name = $1 RETURNING name`, [up]);
            if (claimed.length === 0) return false;
            await tx.unsafe(body);
            return true;
          });
          log(reversed ? `↓ ${downFile}` : `· ${downFile} (already reversed)`);
        }
        log('✓ reversed');
      } else {
        for (const file of ups) {
          const body = readFileSync(join(migrationsDir, file), 'utf8');
          const applied = await sql.begin(async (tx) => {
            const claimed = await tx.unsafe(`INSERT INTO ${table} (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING name`, [file]);
            if (claimed.length === 0) return false;
            await tx.unsafe(body);
            return true;
          });
          log(applied ? `↑ ${file}` : `· ${file} (already applied)`);
        }
        log('✓ migrations up to date');
      }
    } else {
      await runCore(sql);
    }
  } finally {
    await sql.end({ timeout: endTimeout });
  }
}

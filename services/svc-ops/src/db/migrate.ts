import { fileURLToPath } from 'node:url';
import { applyMigrations } from '@intafaced/db';
import postgres, { type Sql } from 'postgres';

export async function migrateOutreach(sql: Sql): Promise<void> {
  await applyMigrations(sql, {
    schema: 'ops',
    dir: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    table: 'ops.crm_migrations',
    recordedAs: (file) => file.replace(/\.sql$/, ''),
    log: () => undefined,
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.DATABASE_URL) throw new Error('ops.crm.storage_unconfigured');
  const sql = postgres(process.env.DATABASE_URL, { infer: true, max: 1, onnotice: () => undefined });
  try {
    await migrateOutreach(sql);
  } finally {
    await sql.end();
  }
}

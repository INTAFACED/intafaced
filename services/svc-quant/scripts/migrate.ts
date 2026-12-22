import { fileURLToPath } from 'node:url';
import { applyMigrations } from '@intafaced/db';
import postgres from 'postgres';

const url = process.env.DATABASE_URL?.trim();
if (!url) throw new Error('quant.database_url_unset: DATABASE_URL is unset');
const sql = postgres(url, { max: 1, onnotice: () => undefined });
try {
  await applyMigrations(sql, { schema: 'quant', dir: fileURLToPath(new URL('../drizzle', import.meta.url)) });
} finally {
  await sql.end({ timeout: 5 });
}

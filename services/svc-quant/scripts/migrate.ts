import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'quant',
  scriptUrl: import.meta.url,
  missingUrlMessage: 'quant.database_url_unset — DATABASE_URL is unset',
  ensureSchema: true,
});

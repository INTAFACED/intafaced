import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'trade',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_trade:svc_trade@localhost:5433/intafaced',
});

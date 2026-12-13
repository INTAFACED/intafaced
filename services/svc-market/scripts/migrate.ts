import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'market',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_market:svc_market@localhost:5433/intafaced',
  mode: 'tx',
  orderDownDesc: true,
});

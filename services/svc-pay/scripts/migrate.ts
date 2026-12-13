import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'pay',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_pay:svc_pay@localhost:5433/intafaced',
  mode: 'single-tx',
  advisoryLock: 'pay.schema_migrations',
});

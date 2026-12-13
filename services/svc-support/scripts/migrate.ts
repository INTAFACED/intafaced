import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'support',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_support:svc_support@localhost:5433/intafaced',
  mode: 'claim',
  advisoryLock: 'support.__migrations.bootstrap',
});

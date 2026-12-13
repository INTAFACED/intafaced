import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'notify',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_notify:svc_notify@localhost:5433/intafaced',
  mode: 'claim',
});

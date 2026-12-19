import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'token',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_token:svc_token@localhost:5433/intafaced',
});

import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'blueprint',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_blueprint:svc_blueprint@localhost:5433/intafaced',
});

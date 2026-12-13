import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'protocol',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_protocol:svc_protocol@localhost:5433/intafaced',
});

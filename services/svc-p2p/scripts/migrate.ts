import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'p2p',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_p2p:svc_p2p@localhost:5433/intafaced',
  mode: 'tx',
  endTimeout: 0,
});

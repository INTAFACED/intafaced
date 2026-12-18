import { runSqlMigrations } from '@intafaced/db';

await runSqlMigrations({
  schema: 'campaigns',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_campaigns:svc_campaigns@localhost:5433/intafaced',
  mode: 'tx',
  txUp: true,
  downAppliedOnly: true,
});

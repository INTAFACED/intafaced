import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'mining_pool',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_mining_pool:svc_mining_pool@localhost:5433/intafaced',
});

import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'market',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_market:svc_market@localhost:5433/intafaced',
});

import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'campaigns',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_campaigns:svc_campaigns@localhost:5433/intafaced',
});

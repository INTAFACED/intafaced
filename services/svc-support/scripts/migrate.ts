import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'support',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_support:svc_support@localhost:5433/intafaced',
});

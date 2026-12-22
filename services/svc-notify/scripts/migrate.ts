import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'notify',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_notify:svc_notify@localhost:5433/intafaced',
});

import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'pay',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_pay:svc_pay@localhost:5433/intafaced',
});

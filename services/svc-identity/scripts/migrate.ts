import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'identity',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_identity:svc_identity@localhost:5433/intafaced',
});

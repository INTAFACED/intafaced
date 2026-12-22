import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'token',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_token:svc_token@localhost:5433/intafaced',
});

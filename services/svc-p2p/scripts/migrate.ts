import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'p2p',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_p2p:svc_p2p@localhost:5433/intafaced',
});

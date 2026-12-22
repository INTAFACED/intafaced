import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'protocol',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_protocol:svc_protocol@localhost:5433/intafaced',
});

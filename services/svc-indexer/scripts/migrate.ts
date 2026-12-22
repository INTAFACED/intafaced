import { migrateService } from '@intafaced/db';

await migrateService({
  schema: 'indexer',
  scriptUrl: import.meta.url,
  defaultUrl: 'postgres://svc_indexer:svc_indexer@localhost:5433/intafaced',
});

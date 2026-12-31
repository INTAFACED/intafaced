import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'get_paid', scriptUrl: import.meta.url });

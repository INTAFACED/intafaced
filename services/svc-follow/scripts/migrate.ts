import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'follow', scriptUrl: import.meta.url });

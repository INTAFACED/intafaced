import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'savings', scriptUrl: import.meta.url });

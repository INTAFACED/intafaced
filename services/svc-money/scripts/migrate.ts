import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'money', scriptUrl: import.meta.url });

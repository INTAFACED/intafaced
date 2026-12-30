import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'personal_pay', scriptUrl: import.meta.url });

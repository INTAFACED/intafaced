import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'partner_desk', scriptUrl: import.meta.url });

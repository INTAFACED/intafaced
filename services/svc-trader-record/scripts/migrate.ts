import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'trader_record', scriptUrl: import.meta.url });

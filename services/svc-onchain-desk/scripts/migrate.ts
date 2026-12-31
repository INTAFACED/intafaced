import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'onchain_desk', scriptUrl: import.meta.url });

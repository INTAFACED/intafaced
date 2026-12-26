import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'payout_desk', scriptUrl: import.meta.url });

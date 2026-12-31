import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'strategy_lab', scriptUrl: import.meta.url });

import { migrateService } from '@intafaced/db';

await migrateService({ schema: 'quant', scriptUrl: import.meta.url });

/**
 * What the customer app's `features/pay/portal/catalog/api.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { storeSchema } from './merchant-stores.js';

export const storeCreated = z.object({ store: storeSchema, replayed: z.boolean() }).strict();

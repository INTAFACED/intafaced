/**
 * What the customer app's `features/account/sub-account-delete.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const deleteResult = z.object({ deleted: z.literal(true), changed: z.boolean() });

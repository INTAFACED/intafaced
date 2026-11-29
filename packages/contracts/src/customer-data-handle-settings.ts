/**
 * What the customer app's `data/handle-settings.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const handleSettingsSchema = z.object({
  handle: z.string().min(1),
  discoverable: z.boolean(),
  changesUsed: z.number().int().nonnegative(),
  changeCap: z.number().int().positive().nullable(),
  changesLeft: z.number().int().nonnegative().nullable(),
});

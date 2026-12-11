/**
 * What the customer app's `features/notifications/screen/use-notifications.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const marketRow = z
  .object({ id: z.string(), base: z.string(), quote: z.string(), spot: z.boolean().optional(), paper: z.boolean().optional() })
  .passthrough();

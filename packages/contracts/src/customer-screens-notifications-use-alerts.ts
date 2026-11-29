/**
 * What the customer app's `screens/notifications/use-alerts.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const marketRow = z
  .object({
    id: z.string().min(1).max(64),
    base: z.string(),
    quote: z.string(),
    spot: z.boolean().optional(),
    paper: z.boolean().optional(),
  })
  .passthrough();

/**
 * What the customer app's `features/notifications/screen/use-alerts.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const marketRow = z
  .object({
    id: z.string().min(1).max(64),
    base: z.string(),
    quote: z.string(),
    symbol: z.string().optional(),
    spot: z.boolean().optional(),
    paper: z.boolean().optional(),
    /** Whether the market takes an order now; with `lifecycle` and `listing`, what decides that an alert may watch it. */
    orderable: z.boolean().optional(),
    lifecycle: z.object({ state: z.string() }).passthrough().nullish(),
    listing: z.string().nullish().catch(null),
    precision: z.object({ price: z.string() }).passthrough().nullish().catch(null),
  })
  .passthrough();

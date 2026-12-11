/**
 * What the customer app's `features/trade/screen/markets/listing-status.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { upcomingMaintenanceSchema } from './customer-shared-market-maintenance.js';

export const listingStatusSchema = z
  .object({
    symbol: z.string(),
    sessionOpen: z.boolean().nullish(),
    nextSessionChange: z.object({ open: z.boolean(), timestamp: z.number() }).passthrough().nullish(),
    degrade: z.object({ separateFromSpot: z.boolean().nullish() }).passthrough().nullish(),
    upcomingMaintenance: upcomingMaintenanceSchema,
  })
  .passthrough();

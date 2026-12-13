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

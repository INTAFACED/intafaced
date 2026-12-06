/**
 * What the customer app's `shared/market-maintenance.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const upcomingMaintenanceSchema = z
  .object({ status: z.string(), startsAt: z.string().nullish(), endsAt: z.string().nullish(), title: z.string().nullish() })
  .passthrough()
  .nullish();

import { z } from 'zod';

export const upcomingMaintenanceSchema = z
  .object({ status: z.string(), startsAt: z.string().nullish(), endsAt: z.string().nullish(), title: z.string().nullish() })
  .passthrough()
  .nullish();

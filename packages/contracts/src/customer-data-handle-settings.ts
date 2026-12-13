import { z } from 'zod';

export const handleSettingsSchema = z.object({
  handle: z.string().min(1),
  discoverable: z.boolean(),
  changesUsed: z.number().int().nonnegative(),
  changeCap: z.number().int().positive().nullable(),
  changesLeft: z.number().int().nonnegative().nullable(),
});

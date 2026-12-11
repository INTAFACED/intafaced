import { z } from 'zod';

export const badge = z.object({
  userId: z.string().guid(),
  isAmbassador: z.boolean(),
  status: z.enum(['active', 'frozen']).nullable(),
});

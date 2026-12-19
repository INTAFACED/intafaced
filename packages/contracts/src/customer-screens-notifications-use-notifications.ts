import { z } from 'zod';

export const marketRow = z
  .object({ id: z.string(), base: z.string(), quote: z.string(), spot: z.boolean().optional(), paper: z.boolean().optional() })
  .passthrough();

import { z } from 'zod';

export const markerSchema = z.object({
  kind: z.string(),
  id: z.string(),
  symbol: z.string(),
  operation: z.string().optional(),
  startedAt: z.number(),
});

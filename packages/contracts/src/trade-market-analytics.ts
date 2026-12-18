import { z } from 'zod';

export const marketAnalyticsSchema = z.object({
  symbol: z.string(),
  window: z.enum(['5m', '1h', '24h']),
  from: z.string(),
  to: z.string(),
  trades: z.number(),
  buyTrades: z.number(),
  sellTrades: z.number(),
  buyVolume: z.string(),
  sellVolume: z.string(),
  aggressorDifferential: z.string(),
  high: z.string().nullable(),
  low: z.string().nullable(),
  complete: z.boolean(),
  coveredFrom: z.string().nullable(),
});

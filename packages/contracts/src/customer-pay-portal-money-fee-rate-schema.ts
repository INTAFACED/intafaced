import { z } from 'zod';

export const signed = z.string().regex(/^-?\d+(\.\d{1,18})?$/);
export const effectiveRateSchema = z.object({
  assetCode: z.string().min(1).max(16),
  fees: signed,
  gross: signed,
  rate: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/)
    .nullable(),
  rateStatus: z.enum(['exact', 'rounded', 'no_volume', 'refused']),
});

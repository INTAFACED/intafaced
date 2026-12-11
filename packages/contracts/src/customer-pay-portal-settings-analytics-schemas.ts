import { z } from 'zod';
import { effectiveRateSchema } from './customer-pay-portal-money-fee-rate-schema.js';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const freshness = z.object({ asOf: z.string().nullable(), lagSeconds: z.number().int().min(0).nullable() });
export const volumePointSchema = z.object({ period: day, assetCode: z.string(), count: z.number().int().min(0), volume: decimalSchema });
export const volumeSchema = z.object({
  bucket: z.enum(['day', 'week']),
  from: day,
  to: day,
  freshness,
  items: z.array(volumePointSchema),
  nextCursor: z.string().nullable(),
});
export const feePointSchema = z.object({
  period: day,
  assetCode: z.string(),
  gross: decimalSchema,
  fees: decimalSchema,
  net: decimalSchema,
  refunded: decimalSchema,
});
export const feesSchema = z.object({
  bucket: z.enum(['day', 'week']),
  from: day,
  to: day,
  freshness,
  items: z.array(feePointSchema),
  nextCursor: z.string().nullable(),
  effectiveRate: z.unknown().nullable().optional(),
  effectiveRateReason: z.string().optional(),
  rates: z.array(effectiveRateSchema).optional(),
  conversionCost: z.unknown().nullable().optional(),
});

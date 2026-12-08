/**
 * What the customer app's `features/pay/portal/settings/analytics/schemas.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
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
  // Null until the service aggregates the pricing rules it stored with each fee. The browser never works one out.
  effectiveRate: z.unknown().nullable().optional(),
  effectiveRateReason: z.string().optional(),
  // The rate per asset over the whole window, worked out by the service (fees ÷ gross). Absent on an older service.
  rates: z.array(effectiveRateSchema).optional(),
  conversionCost: z.unknown().nullable().optional(),
});

/**
 * What the customer app's `features/pay/portal/money/fee-rate-schema.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const signed = z.string().regex(/^-?\d+(\.\d{1,18})?$/);
export const effectiveRateSchema = z.object({
  assetCode: z.string().min(1).max(16),
  fees: signed,
  gross: signed,
  /** A fraction ("0.015" is 1.5%), at most 6 decimal places; null unless the status is exact or rounded. */
  rate: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/)
    .nullable(),
  /** exact lost nothing, rounded did, no_volume is a zero gross (not a rate of 0), refused is a negative input. */
  rateStatus: z.enum(['exact', 'rounded', 'no_volume', 'refused']),
});

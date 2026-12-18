import { z } from 'zod';
import { unsignedAmountSchema } from './wire-amount.js';

export const feeTokenTermsSchema = z.object({
  asset: z.string().min(1),
  perUnit: z.record(z.string(), unsignedAmountSchema),
});
export const publishedFeeTokenSchema = z.object({ feeToken: feeTokenTermsSchema.nullable().optional() });

export const marketLifecycleSchema = z
  .object({ state: z.string(), effectiveAt: z.string().nullish(), evidenceRefs: z.array(z.string()).nullish() })
  .passthrough();
export const marketHaltSchema = z
  .object({
    halted: z.boolean(),
    venueHalted: z.boolean(),
    haltedSince: z.unknown().optional(),
    venueHaltedSince: z.unknown().optional(),
  })
  .passthrough();
export const tradeTapeTimesSchema = z.array(z.object({ timestamp: z.number() }).passthrough());

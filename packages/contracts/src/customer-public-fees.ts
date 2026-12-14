import { z } from 'zod';

export const bpsSchema = z.number().int().min(0).max(9999);
export const publicFeeRowSchema = z.object({
  tierId: z.string().min(1),
  zeroFee: z.boolean(),
  makerBps: bpsSchema,
  takerBps: bpsSchema,
  makerRebateBps: bpsSchema.nullable(),
  minFee: z.string().nullable().optional(),
  refusal: z.string().optional(),
});
export const publicFeeScheduleSchema = z.object({
  version: z.string().min(1),
  groups: z.array(
    z.object({
      pairGroup: z.string().min(1),
      isDefault: z.boolean(),
      symbols: z.array(z.string()),
      rows: z.array(publicFeeRowSchema),
    }),
  ),
  tiers: z.array(z.string().min(1)).min(1),
  ownBook: z.boolean().optional(),
});

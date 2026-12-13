import { z } from 'zod';
import { unsignedAmountSchema } from './wire-amount.js';

export const tokenAccessSchema = z.object({ staked: unsignedAmountSchema, feeDiscountBps: z.number().int().min(0).max(9999) });

export const feeDiscountLadderSchema = z.object({
  schedule: z
    .object({ tiers: z.array(z.object({ minStake: unsignedAmountSchema, discountBps: z.number().int().min(0).max(9999) })) })
    .nullable(),
});

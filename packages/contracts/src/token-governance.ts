import { z } from 'zod';

export const tokenAmountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be an unsigned decimal string (max 18dp)');

export const tokenStakeTierSchema = z.enum(['flex', 'm3', 'm12']);

export const tokenStakeViewSchema = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  amount: tokenAmountSchema,
  tier: tokenStakeTierSchema,
  startedAt: z.string(),
  unlocksAt: z.string().nullable(),
  status: z.enum(['pending', 'active', 'unstaking', 'closed']),
});

export const tokenAccessViewSchema = z.object({
  staked: z.string(),
  tier: z.string(),
  feeDiscountBps: z.number().int(),
});

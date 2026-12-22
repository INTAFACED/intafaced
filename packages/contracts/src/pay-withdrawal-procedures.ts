import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { defineProcedure } from './procedure.js';

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const payWithdrawalTierLimitsOutputSchema = z.object({
  enforced: z.boolean(),
  limits: z.array(
    z.object({
      tier: z.string().min(1).max(32),
      assetId: assetIdSchema.min(1).max(16),
      perTx: amount,
      rolling24h: amount,
    }),
  ),
});
export type PayWithdrawalTierLimits = z.infer<typeof payWithdrawalTierLimitsOutputSchema>;

export const PAY_WITHDRAWAL_TIER_LIMITS = defineProcedure({
  service: 'svc-pay',
  module: 'pay',
  transport: 'trpc',
  name: 'pay.withdrawal.tierLimits',
  kind: 'query',
  path: 'withdrawal.tierLimits',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: {},
  input: z.object({}).strict().optional(),
  output: payWithdrawalTierLimitsOutputSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { tier: 'full' } },
  ],
});

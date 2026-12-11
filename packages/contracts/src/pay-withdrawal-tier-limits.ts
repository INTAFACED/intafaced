import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

const payTierLimitAmountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const payWithdrawalTierLimitsOutputSchema = z.object({
  enforced: z.boolean(),
  limits: z.array(
    z.object({
      tier: z.string().min(1).max(32),
      assetId: assetIdSchema.min(1).max(16),
      perTx: payTierLimitAmountSchema,
      rolling24h: payTierLimitAmountSchema,
    }),
  ),
});
export type PayWithdrawalTierLimits = z.infer<typeof payWithdrawalTierLimitsOutputSchema>;

import { z } from 'zod';
import { decimalSchema as money } from '../../shared/money';

const partnerHoldSchema = z.object({
  id: z.string(),
  assetId: z.string(),
  amount: money,
  paidBy: z.enum(['card', 'bank_pull']),
  releaseAt: z.string(),
});
export const partnerHoldsSchema = z.discriminatedUnion('held', [
  z.object({ held: z.literal(false) }),
  z.object({
    held: z.literal(true),
    label: z.string(),
    reported: z.boolean(),
    asOf: z.string().nullable(),
    balances: z.array(
      z.object({
        assetId: z.string(),
        balance: money.nullable(),
        balanceAsOf: z.string().nullable(),
        heldBack: money.nullable(),
        withdrawable: money.nullable(),
      }),
    ),
    holds: z.array(partnerHoldSchema),
    released: z.array(partnerHoldSchema.extend({ releasedAt: z.string() })),
  }),
]);
export type PartnerHolds = z.infer<typeof partnerHoldsSchema>;


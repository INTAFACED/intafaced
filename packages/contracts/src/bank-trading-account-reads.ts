import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

/** `in` goes on from the wallet to the trading account; `out` is a withdrawal that ends in the wallet. */
export const ownMoveDirectionSchema = z.enum(['in', 'out']);

export const ownMoveViewSchema = z.object({
  id: z.string(),
  direction: ownMoveDirectionSchema,
  assetId: assetIdSchema,
  amount: z.string(),
  wallet: z.string(),
  status: z.enum(['opening', 'sent']),
  partner: z.string(),
  partnerRef: z.string().nullable(),
  partnerFee: z.string().nullable(),
  deliveryTx: z.string().nullable(),
  depositTx: z.string().nullable(),
  depositConfirmed: z.boolean(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
  depositAt: z.string().nullable(),
});
export type OwnMoveView = z.infer<typeof ownMoveViewSchema>;

export const ownMoveMessageSchema = z.object({ message: z.string() });

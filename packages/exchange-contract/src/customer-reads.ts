import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema } from '@intafaced/contracts/wire-amount';
import { orderSchema as contractOrderSchema } from './schemas.js';

const positive = decimalSchema.refine((value) => /[1-9]/.test(value), { error: 'Expected a positive exact decimal string' });

export const orderSchema = contractOrderSchema.extend({
  amount: positive,
  filled: decimalSchema,
  remaining: decimalSchema,
  price: positive.nullable(),
  cost: decimalSchema.nullable(),
  recoveryRequired: z.boolean(),
  recoveryReason: z.string().nullable(),
  reconciliationKey: z.string().nullable(),
});
export type Order = z.infer<typeof orderSchema>;

export const ledgerEntrySchema = z.object({
  id: z.string().regex(/^\d{1,19}$/),
  referenceId: z.string().min(1),
  timestamp: z.number().int(),
  datetime: z.string().datetime({ offset: true }),
  currency: z.string().min(1),
  direction: z.enum(['in', 'out']),
  amount: decimalSchema,
  type: z.string(),
  module: z.string(),
  orderId: z.string().nullable(),
});
export const ledgerPageSchema = z.object({ entries: z.array(ledgerEntrySchema), nextCursor: z.string().nullable() });
export type LedgerPage = z.infer<typeof ledgerPageSchema>;
export const exitLegFeeSchema = z.object({
  price: positive,
  feeRole: z.enum(['maker', 'taker']),
  feeBps: z.number().int().nonnegative(),
  estimatedFee: decimalSchema,
  feeAsset: z.string(),
});
export const previewSchema = z.object({
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  type: z.enum(['market', 'limit', 'stop_limit', 'stop']),
  amount: positive,
  price: positive.nullable(),
  stopPrice: positive.nullable().optional(),
  timeInForce: z.enum(['GTC', 'IOC', 'FOK', 'PO', 'GTD']),
  holdAsset: z.string().nullable(),
  holdAmount: decimalSchema.nullable(),
  protectionPrice: positive.nullable(),
  estimatedFee: decimalSchema.nullable(),
  feeAsset: z.string().nullable(),
  feeBps: z.number().int().nonnegative().nullable(),
  feeRole: z.enum(['maker', 'taker']).nullable(),
  makerRebateBps: z.number().int().nonnegative().nullable().optional(),
  orderable: z.boolean(),
  refusals: z.array(
    z.object({ code: z.string(), field: z.string(), message: z.string(), data: z.record(z.string(), z.string()).optional() }),
  ),
  exitFees: z
    .object({
      side: z.enum(['buy', 'sell']),
      takeProfit: exitLegFeeSchema,
      stopLoss: exitLegFeeSchema,
    })
    .nullable()
    .optional(),
});
export type Preview = z.infer<typeof previewSchema>;

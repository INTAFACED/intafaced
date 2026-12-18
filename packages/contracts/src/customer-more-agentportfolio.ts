import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

export const iso = z.string().datetime({ offset: true });
export const proposalSchema = z.object({
  proposalId: z.string(),
  status: z.enum(['proposed', 'approved', 'rejected']),
  asset: z.string(),
  subAccount: z.string(),
  targets: z.array(z.object({ asset: z.string(), percent: decimalSchema })),
  holdings: z.array(z.object({ asset: z.string(), total: decimalSchema, price: decimalSchema, value: decimalSchema })),
  totalValue: decimalSchema,
  orders: z.array(
    z.object({
      orderId: z.string(),
      symbol: z.string(),
      base: z.string(),
      side: z.enum(['buy', 'sell']),
      size: decimalSchema,
      price: decimalSchema,
      notional: decimalSchema,
    }),
  ),
  createdAt: iso,
  test: z.boolean().optional(),
});
export const listSchema = z.object({ rebalances: z.array(proposalSchema) });
export const orderStateSchema = z.object({ orderId: z.string(), state: z.enum(['accepted', 'refused', 'unknown', 'unsent']) });
export const ordersSchema = z.object({ orders: z.array(orderStateSchema) });
export const approvedSchema = z.object({ proposal: proposalSchema, orders: z.array(orderStateSchema) });

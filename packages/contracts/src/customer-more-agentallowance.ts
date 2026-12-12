import { z } from 'zod';
import { preparedAnswerSchema, venueOrderSchema } from './trade-venue-door.js';
import { signedAmountSchema, unsignedAmountSchema as decimalSchema } from './wire-amount.js';

export const iso = z.string().datetime({ offset: true });
export const nextSchema = z.object({
  actionKey: z.string(),
  step: z.enum(['approve_agent', 'revoke_agent']),
  prepared: preparedAnswerSchema.shape.prepared,
  signed: z.boolean(),
});
export const allowanceSchema = z.object({
  allowanceId: z.string(),
  status: z.enum(['signing', 'active', 'ended', 'revoked', 'abandoned']),
  subAccount: z.string(),
  asset: z.string(),
  amount: decimalSchema,
  left: decimalSchema,
  period: z.enum(['day', 'week', 'month']),
  endsAt: iso,
  agentAddress: z.string(),
  permissionOnVenue: z.boolean(),
  agentKeyHeld: z.boolean(),
  next: nextSchema.nullable(),
  test: z.boolean(),
});
export const allowancesSchema = z.object({ allowances: z.array(allowanceSchema) });
export const previewSchema = z.object({
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  type: z.enum(['market', 'limit']),
  size: decimalSchema,
  price: decimalSchema,
  notional: decimalSchema,
  asset: z.string(),
  fee: z.object({ asset: z.string(), amount: decimalSchema }).nullable(),
  left: decimalSchema,
  test: z.boolean(),
});
export const orderSchema = z.object({
  orderId: z.string(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  size: decimalSchema,
  price: decimalSchema,
  signedBy: z.string(),
  subAccount: z.string(),
  state: z.enum(['accepted', 'refused', 'unknown', 'unsent']),
  order: venueOrderSchema.nullable(),
  placedAt: iso,
});
export const ordersSchema = z.object({ orders: z.array(orderSchema) });

export const pnlFillSchema = z.object({
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  amount: decimalSchema,
  price: decimalSchema,
  realised: signedAmountSchema,
  filledAt: iso,
});
/** One agent's realised profit and loss from the venue's fills of its own orders (svc-trade `GET .../pnl`). */
export const pnlSchema = z.object({
  asset: z.string().nullable(),
  days: z.array(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), realised: signedAmountSchema })),
  today: signedAmountSchema,
  week: signedAmountSchema,
  total: signedAmountSchema,
  fills: z.number().int().nonnegative(),
  best: pnlFillSchema.nullable(),
  worst: pnlFillSchema.nullable(),
  asOf: iso,
  test: z.boolean(),
});
export type AgentPnl = z.infer<typeof pnlSchema>;

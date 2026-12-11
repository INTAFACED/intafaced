/**
 * What the customer app's `features/more/AgentAllowance.tsx` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { preparedAnswerSchema, venueOrderSchema } from './trade-venue-door.js';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

/**
 * An own agent's Allowance page (AG-spend-03, RC-agents-06; J-agents-08 #3 to #7). The person gives the agent an
 * allowance on the one sub-account they gave it access to, and their wallet signs the venue's agent permission for it;
 * they ask the agent for an order in their own words, see the venue's preview, and approve it; they revoke it, and the
 * wallet signs the venue's revoke. Every decision shown is a service's own (svc-trade's allowance and the venue's record,
 * svc-agents' draft and rules); the page never works one out, and nothing is sent until the person approves.
 */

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
});
export const ordersSchema = z.object({ orders: z.array(orderSchema) });

/**
 * What the customer app's `features/more/AgentPortfolio.tsx` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

/**
 * An own agent's Portfolio page (RC-agents-03, AG-approvals-01, AG-spend-03; J-agents-18 #1 #2). The person sets target
 * weights and asks the Portfolio planner for a rebalance of the sub-account the agent trades under its allowance; the
 * proposal lists what the venue reports the sub-account holds and each order, and sends nothing. They approve one, and
 * svc-trade places its orders through the agent permission within the allowance, each once; or reject one, and nothing
 * changes. Every figure is svc-trade's or the venue's own; the page works none out.
 */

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

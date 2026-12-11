/**
 * What the customer app's `features/quant/LiveRun.tsx` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { venueOrderSchema, venueBalanceSchema, venuePositionSchema, venueFillSchema } from './trade-venue-door.js';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

/**
 * A live strategy run (J-algo-dev-07): its state, its safeguards (restarts, the strategy state kept or dropped, why it
 * ended), Stop and Liquidate with what each does, a manual order under the run's next sequence number, the sub-account
 * as the venue reports it, the run's own orders and its log. Every decision shown is svc-trade's or the venue's; the page
 * works none out. A press carries its number, so a press after a lost reply is the same press.
 */

export const iso = z.string();
export const runSchema = z.object({
  runId: z.string(),
  strategyId: z.string(),
  strategyVersion: z.number(),
  strategyName: z.string(),
  subAccount: z.string(),
  asset: z.string(),
  cap: decimalSchema,
  plan: z.array(z.object({ side: z.enum(['buy', 'sell']), symbol: z.string(), qty: z.string() })),
  state: z.enum(['signing', 'running', 'unknown', 'stopped', 'flat', 'ended', 'abandoned']),
  endReason: z.enum(['user_stop', 'liquidated', 'attempts_exhausted', 'account_frozen']).nullable(),
  permission: z.enum(['signing', 'active', 'revoked']),
  liveControl: z.boolean(),
  nextSeq: z.number(),
  stopSeq: z.number().nullable(),
  health: z.object({
    restarts: z.number(),
    restartAttempts: z.number(),
    statePolicy: z.enum(['keep', 'drop']),
    strategyTicks: z.number(),
    heartbeatAt: iso.nullable(),
    heartbeatMs: z.number().nullable(),
  }),
  createdAt: iso,
  startedAt: iso.nullable(),
  test: z.boolean(),
  /** The risk desk's halt standing on the strategy (J-algo-dev-11): no new order; Liquidate still passes. */
  halt: z
    .object({ reason: z.string(), scope: z.enum(['one', 'all']), haltedAt: iso })
    .nullable()
    .optional(),
});
export const orderSchema = z.object({
  seq: z.number(),
  actionKey: z.string(),
  kind: z.enum(['strategy', 'manual', 'liquidate']),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  type: z.enum(['market', 'limit']),
  size: decimalSchema,
  price: decimalSchema,
  reduceOnly: z.boolean(),
  state: z.enum(['admitted', 'accepted', 'refused', 'unknown']),
  order: venueOrderSchema.nullable().optional(),
});
export const detailSchema = runSchema.extend({
  orders: z.array(orderSchema),
  venue: z
    .object({
      asOf: iso,
      balances: z.array(venueBalanceSchema),
      positions: z.array(venuePositionSchema),
      openOrders: z.array(venueOrderSchema),
      fills: z.array(venueFillSchema),
    })
    .nullable(),
  venueError: z.string().nullable(),
  log: z.array(z.object({ n: z.number(), at: iso, kind: z.string(), detail: z.string() })),
});
/** The list `/quant/live` reads (live-runs/LiveRunsRoom.tsx). */
export const listSchema = z.object({ runs: z.array(runSchema) });
export const manualSchema = z.object({ run: runSchema, order: orderSchema });
export const liquidateSchema = z.object({ run: runSchema, orders: z.array(orderSchema) });

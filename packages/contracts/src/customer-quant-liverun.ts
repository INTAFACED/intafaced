import { z } from 'zod';
import { venueOrderSchema, venueBalanceSchema, venuePositionSchema, venueFillSchema } from './trade-venue-door.js';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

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
export const listSchema = z.object({ runs: z.array(runSchema) });
export const manualSchema = z.object({ run: runSchema, order: orderSchema });
export const liquidateSchema = z.object({ run: runSchema, orders: z.array(orderSchema) });

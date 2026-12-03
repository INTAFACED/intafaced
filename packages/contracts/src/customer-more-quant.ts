/**
 * What the customer app's `features/more/Quant.tsx` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { signedAmountSchema as signedDecimalSchema, unsignedAmountSchema as decimalSchema } from './wire-amount.js';

export const stamp = z.object({
  environment: z.enum(['paper', 'backtest', 'shadow']),
  kind: z.enum(['paper', 'simulated']),
  claimLabel: z.enum(['Paper — not live performance', 'Historical simulation — not a forecast', 'Shadow — not live performance']),
  live: z.literal(false),
  simulated: z.literal(true),
});
export const runSchema = stamp.extend({
  ok: z.literal(true),
  language: z.enum(['javascript', 'typescript', 'python']),
  logs: z.array(z.string()),
  cash: signedDecimalSchema,
  pnl: signedDecimalSchema,
  fills: z.array(
    z.object({ side: z.enum(['buy', 'sell']), symbol: z.string(), qty: decimalSchema, price: decimalSchema, venue: z.literal('internal') }),
  ),
  positions: z.array(z.object({ symbol: z.string(), qty: signedDecimalSchema })),
  events: z.array(
    z.object({
      seq: z.number().int(),
      order: z.string(),
      kind: z.enum(['new', 'accepted', 'filled', 'rejected', 'cancel_pending', 'cancelled']),
      type: z.enum(['market', 'limit']),
      side: z.enum(['buy', 'sell']),
      symbol: z.string(),
      qty: z.string(),
      tif: z.enum(['gtc', 'ioc']),
      market: z.string(),
      limit: z.string().optional(),
      price: z.string().optional(),
      reason: z.string().optional(),
      notional: z.string().optional(),
      fee: z.string().optional(),
      cash: z.string().optional(),
      position: z.string().optional(),
      reserved: z.string().optional(),
    }),
  ),
  legs: z.array(
    z.object({
      leg: z.enum(['close', 'open']),
      side: z.enum(['buy', 'sell']),
      symbol: z.string(),
      qty: z.string(),
      checked: z.literal(true),
      outcome: z.enum(['filled', 'refused']),
      order: z.string(),
      reason: z.string().nullable(),
    }),
  ),
  ticks: z.object({ label: z.literal('TEST'), path: z.record(z.string(), z.array(z.string())) }),
  venue: z.literal('internal'),
  venueVault: z.enum(['unset', 'set']),
  limits: z
    .object({
      wallClockMs: z.number().int().nullable(),
      memoryBytes: z.number().int().nullable(),
      outputBytes: z.number().int().nullable(),
      maxOps: z.number().int().nullable(),
      maxSource: z.number().int().nullable(),
    })
    .nullable()
    .optional(),
});

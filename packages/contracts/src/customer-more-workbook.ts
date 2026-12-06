/**
 * What the customer app's `features/more/Workbook.tsx` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema, signedAmountSchema as signedDecimalSchema } from './wire-amount.js';

export const marketSchema = z.object({
  id: z.string().min(1),
  symbol: z.string().min(1),
  paper: z.boolean(),
  quote: z.string().optional(),
});
export const seal = {
  simulated: z.literal(true),
  venue: z.literal('paper'),
  realLedger: z.literal(false),
  withdrawable: z.literal(false),
  realMoney: z.literal(false),
  disclaimer: z.string().min(1),
};
export const refusal = z.object({
  ok: z.literal(false),
  reason: z.enum(['not_paper', 'no_market', 'unknown_step', 'bad_fill']),
  message: z.string(),
});
export const drill = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    ...seal,
    marketId: z.string(),
    symbol: z.string(),
    steps: z.array(z.object({ id: z.string(), instruction: z.string() })),
  }),
  refusal,
]);
export const valuation = z.object({
  ...seal,
  fillCount: z.number().int(),
  boughtSize: decimalSchema,
  soldSize: decimalSchema,
  openSize: signedDecimalSchema,
  averageBuyPrice: decimalSchema.nullable(),
  averageSellPrice: decimalSchema.nullable(),
  realisedPnl: signedDecimalSchema,
  unrealisedPnl: signedDecimalSchema.nullable(),
  totalPnl: signedDecimalSchema.nullable(),
  markUnavailable: z.boolean(),
});
export const result = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    ...seal,
    result: z.object({
      workbookSlug: z.string(),
      marketId: z.string(),
      symbol: z.string(),
      status: z.enum(['active', 'complete', 'refused']),
      stepCount: z.number().int(),
      completedCount: z.number().int(),
      remainingStepIds: z.array(z.string()),
      ratio: z.string(),
      complete: z.boolean(),
      valuation,
    }),
  }),
  refusal,
]);

import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const paperMarketFlagIn = z
  .object({
    marketId: z.string().min(1),
    paper: z.boolean(),
    symbol: z.string().min(1),
  })
  .strict();

export const SIMULATED_VENUE = 'paper' as const;

export const simulatedSealOut = {
  simulated: z.literal(true),
  venue: z.literal(SIMULATED_VENUE),
  realLedger: z.literal(false),
  withdrawable: z.literal(false),
  realMoney: z.literal(false),
  disclaimer: z.string().min(1),
};

export const paperDrillOut = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    ...simulatedSealOut,
    marketId: z.string(),
    symbol: z.string(),
    steps: z.array(z.object({ id: z.string(), instruction: z.string() })),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(['not_paper', 'no_market', 'unknown_step', 'bad_fill']),
    message: z.string(),
  }),
]);

/**
 * Paper drill gate for a workbook (TRK-academy.paper-trading Stage 2+3).
 *
 * Read-only on purpose: the drill loop is a pure state machine and academy
 * holds no run state, so this answers one question — may this catalog item
 * be drilled against this market, and with which steps. A market that is
 * not flagged `paper: true` by trade refuses here rather than anywhere a
 * user could mistake it for live. Stage-3 ops kill-switch
 * (`ACADEMY_PAPER_TRADING_ENABLED=false`) refuses before the market check —
 * live trade is unaffected. No fills, prices or balances cross this
 * boundary; money truth stays on trade.
 */
export const ACADEMY_PAPER_DRILL = defineProcedure({
  ...base,
  name: 'academy.paperDrill',
  kind: 'query',
  path: 'paperDrill',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {
    'academy.curriculum_not_found': 'NOT_FOUND',
    'academy.paper_flag_mismatch': 'FORBIDDEN',
    'academy.paper_flag_unverified': 'PRECONDITION_FAILED',
    'academy.paper_market_unlisted': 'FORBIDDEN',
    'academy.paper_trading_disabled': 'FORBIDDEN',
    'academy.slug_reserved': 'BAD_REQUEST',
  },
  input: z
    .object({
      slug: z.string().min(1),
      market: paperMarketFlagIn.nullable().default(null),
    })
    .strict(),
  output: paperDrillOut,
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

const paperFillIn = z
  .object({
    fillId: z.string().min(1).max(128),
    marketId: z.string().min(1),
    side: z.enum(['buy', 'sell']),
    price: z.string().min(1),
    size: z.string().min(1),
  })
  .strict();

const paperValuationOut = z.object({
  ...simulatedSealOut,
  fillCount: z.number().int(),
  boughtSize: z.string(),
  soldSize: z.string(),
  openSize: z.string(),
  averageBuyPrice: z.string().nullable(),
  averageSellPrice: z.string().nullable(),
  realisedPnl: z.string(),
  unrealisedPnl: z.string().nullable(),
  totalPnl: z.string().nullable(),
  markUnavailable: z.boolean(),
});

export const paperDrillResultOut = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    ...simulatedSealOut,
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
      valuation: paperValuationOut,
    }),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(['not_paper', 'no_market', 'unknown_step', 'bad_fill']),
    message: z.string(),
  }),
]);

export const ACADEMY_PAPER_DRILL_RESULT = defineProcedure({
  ...base,
  name: 'academy.paperDrillResult',
  kind: 'query',
  path: 'paperDrillResult',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  refusals: {
    'academy.curriculum_not_found': 'NOT_FOUND',
    'academy.paper_flag_mismatch': 'FORBIDDEN',
    'academy.paper_flag_unverified': 'PRECONDITION_FAILED',
    'academy.paper_market_unlisted': 'FORBIDDEN',
    'academy.paper_trading_disabled': 'FORBIDDEN',
  },
  input: z
    .object({
      slug: z.string().min(1),
      market: paperMarketFlagIn.nullable().default(null),
      completedStepIds: z.array(z.string().min(1)).max(64).default([]),
      fills: z.array(paperFillIn).max(256).default([]),
      markPrice: z.string().min(1).nullable().default(null),
    })
    .strict(),
  output: paperDrillResultOut,
  samples: [
    { verdict: 'accept', input: { slug: 'placeholder' } },
    {
      verdict: 'refuse',
      input: {
        slug: 'placeholder',
        fills: [{ fillId: 'f', marketId: 'm', side: 'buy', price: '1', size: '1', recordedAt: '2026-01-01T00:00:00.000Z' }],
      },
    },
  ],
});

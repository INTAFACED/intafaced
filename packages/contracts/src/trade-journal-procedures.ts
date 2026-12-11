import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';
import { COACH_REFUSAL_CODES } from './agents-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);

export const TRADE_JOURNAL_MAX_TRADES = 100;
export const TRADE_JOURNAL_MAX_DAYS = 90;

export const DISCIPLINED_EXITS = ['stop', 'target', 'unresolved', 'no_plan'] as const;
export const R_MISSING = ['no_stop_when_opened', 'stop_at_entry', 'no_result'] as const;

export const RULES_VERDICTS = [
  'kept',
  'no_stop',
  'widened_unreached',
  'capped',
  'stopped',
  'left_out',
  'cooled_down',
  'incomplete',
] as const;
export type RulesVerdict = (typeof RULES_VERDICTS)[number];

export const journalFillSchema = z.object({
  fillId: z.string().min(1),
  filledAt: z.string(),
  side: z.enum(['buy', 'sell']),
  price: decimal,
  amount: decimal,
  venueFee: decimal,
  builderFee: decimal,
  feeAsset: z.string().min(1),
  opening: z.boolean(),
  split: z.boolean(),
});

const excursionSchema = z.object({
  price: decimal,
  perUnit: decimal,
  usd: decimal,
  pct: decimal,
});

export const journalTradeFiguresSchema = z.object({
  tradeId: z.string().min(1),
  symbol: z.string().min(1),
  side: z.enum(['long', 'short']),
  openedAt: z.string(),
  closedAt: z.string(),
  entryPrice: decimal,
  exitPrice: decimal,
  size: decimal,
  fills: z.array(journalFillSchema).min(2),
  feeAsset: z.string().min(1),
  realisedPnl: decimal.nullable(),
  venueFees: decimal,
  builderFees: decimal,
  funding: decimal.nullable(),
  fundingPayments: z.number().int().min(0).nullable(),
  netPnl: decimal.nullable(),
  plannedStop: decimal.nullable(),
  plannedTarget: decimal.nullable(),
  risk: decimal.nullable(),
  rMultiple: decimal.nullable(),
  rMissing: z.enum(R_MISSING).nullable(),
  excursion: z.object({
    interval: z.literal('1m'),
    complete: z.boolean(),
    mae: excursionSchema.nullable(),
    mfe: excursionSchema.nullable(),
  }),
  disciplined: z.object({
    exit: z.enum(DISCIPLINED_EXITS),
    exitPrice: decimal.nullable(),
    netPnl: decimal.nullable(),
  }),
  rules: z.object({
    verdict: z.enum(RULES_VERDICTS),
    netPnl: decimal.nullable(),
    oneR: decimal.nullable(),
    widenedStop: decimal.nullable(),
    dailyLoss: z.object({ limit: decimal, loss: decimal, asset: z.string(), warnedAt: z.string() }).nullable(),
    /** The cool-down after a loss the trade was opened inside, as warned when it was placed (J-portfolio-19 #6). */
    coolDown: z.object({ minutes: z.number().int().min(1), lossAt: z.string(), warnedAt: z.string() }).nullish(),
  }),
  fillIds: z.array(z.string()),
});
export type JournalTradeFigures = z.infer<typeof journalTradeFiguresSchema>;

export const journalTradeSchema = journalTradeFiguresSchema.extend({
  storedAt: z.string(),
  source: z.enum(['venue', 'record']),
});
export type JournalTrade = z.infer<typeof journalTradeSchema>;

export const tradeJournalSchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  owner: z.string(),
  subAccount: z.string().nullable(),
  since: z.string(),
  asOf: z.string(),
  trades: z.array(journalTradeSchema),
  totals: z.object({
    count: z.number().int(),
    netPnl: decimal,
    netUnknown: z.number().int(),
    disciplinedCount: z.number().int(),
    actualNetPnlOfDisciplined: decimal,
    disciplinedNetPnl: decimal,
    rulesNetPnl: decimal,
  }),
});
export type TradeJournal = z.infer<typeof tradeJournalSchema>;

const refuse = (map: Record<string, 'BAD_REQUEST' | 'FORBIDDEN' | 'NOT_FOUND' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

const OWNER = '0x1111111111111111111111111111111111111111';

export const TRADE_JOURNAL_CLOSED_TRADES = defineProcedure({
  ...base,
  name: 'trade.journal.closedTrades',
  kind: 'query',
  path: 'journal.closedTrades',
  access: READ,
  refusals: refuse({
    'trade.journal_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.journal_request_invalid': 'BAD_REQUEST',
    'trade.venue_sub_account_not_own': 'FORBIDDEN',
    'trade.journal_wallet_not_own': 'FORBIDDEN',
  }),
  input: z.object({
    owner: z.string().max(64),
    subAccount: z.string().max(128).nullable().optional(),
    since: z.string().datetime(),
    limit: z.number().int().min(1).max(TRADE_JOURNAL_MAX_TRADES),
  }),
  output: tradeJournalSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, since: '2026-11-01T00:00:00.000Z', limit: 50 } },
    { verdict: 'refuse', input: { owner: OWNER, since: 'yesterday', limit: 50 } },
    { verdict: 'refuse', input: { owner: OWNER, since: '2026-11-01T00:00:00.000Z', limit: 0 } },
    { verdict: 'refuse', input: {} },
  ],
});

export const JOURNAL_COACH_WINDOW_MINUTES = 20;

export const journalCoachPatternSchema = z.object({
  windowMinutes: z.number().int().min(1),
  trades: z.array(
    z.object({
      tradeId: z.string().min(1),
      symbol: z.string().min(1),
      openedAt: z.string(),
      lossTradeId: z.string().min(1),
      lossClosedAt: z.string(),
      rMultiple: decimal.nullable(),
      netPnl: decimal.nullable(),
    }),
  ),
  totalR: decimal.nullable(),
  rCounted: z.number().int().min(0),
  feeAsset: z.string().nullable(),
  coolDown: z.object({ minutes: z.number().int().min(1), mode: z.enum(['advisory', 'blocking']) }).nullable(),
});
export type JournalCoachPattern = z.infer<typeof journalCoachPatternSchema>;

/** In place of a trade call (J-portfolio-19 #8): the person's own stop, size and daily loss figures, as read now. */
export const journalCoachChecklistSchema = z.object({
  lastTrade: z
    .object({
      tradeId: z.string().min(1),
      symbol: z.string().min(1),
      side: z.enum(['long', 'short']),
      size: decimal,
      plannedStop: decimal.nullable(),
      oneR: decimal.nullable(),
      closedAt: z.string(),
    })
    .nullable(),
  feeAsset: z.string().nullable(),
  dailyLoss: z
    .object({
      mode: z.enum(['advisory', 'blocking']),
      limit: decimal,
      asset: z.string().nullable(),
      loss: decimal.nullable(),
      reached: z.boolean(),
    })
    .nullable(),
  coolDown: z.object({ minutes: z.number().int().min(1), mode: z.enum(['advisory', 'blocking']) }).nullable(),
});
export type JournalCoachChecklist = z.infer<typeof journalCoachChecklistSchema>;

export const TRADE_JOURNAL_COACH = defineProcedure({
  ...base,
  name: 'trade.journal.coach',
  kind: 'mutation',
  path: 'journal.coach',
  access: { caller: 'scope', scope: 'trade:read', person: true, check: 'journalCoachClear' },
  refusals: refuse({
    'trade.journal_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.journal_request_invalid': 'BAD_REQUEST',
    'trade.journal_coach_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.venue_sub_account_not_own': 'FORBIDDEN',
    'trade.journal_wallet_not_own': 'FORBIDDEN',
    'agents.execute_scope_unset': 'FORBIDDEN',
  }),
  input: z.object({
    owner: z.string().max(64),
    subAccount: z.string().max(128).nullable().optional(),
    since: z.string().datetime(),
    question: z.string().trim().min(1).max(2000),
    requestId: z.string().regex(/^[A-Za-z0-9:_-]{8,160}$/),
  }),
  output: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('answered'),
      pattern: journalCoachPatternSchema,
      answer: z.string(),
      engine: z.enum(['sandbox', 'live', 'unknown']),
      sessionId: z.string(),
      assetId: assetIdSchema,
      charge: z.discriminatedUnion('state', [
        z.object({ state: z.literal('settled'), billedAmount: z.string() }),
        z.object({ state: z.literal('unpaid'), code: z.string() }),
      ]),
      replayed: z.boolean(),
    }),
    z.object({ status: z.literal('refused'), code: z.enum(COACH_REFUSAL_CODES), checklist: journalCoachChecklistSchema.nullable() }),
  ]),
  samples: [
    {
      verdict: 'accept',
      input: {
        owner: OWNER,
        since: '2026-11-01T00:00:00.000Z',
        question: 'Why do I keep losing after a loss?',
        requestId: 'journal-coach:0001',
      },
    },
    { verdict: 'refuse', input: { owner: OWNER, since: '2026-11-01T00:00:00.000Z', question: ' ', requestId: 'journal-coach:0001' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const REPLAY_BARS_BEFORE_ENTRY = 10;

export const replayBarSchema = z.object({
  openAt: z.string(),
  openPrice: decimal,
  highPrice: decimal,
  lowPrice: decimal,
  closePrice: decimal,
  baseVolume: decimal,
});
export type ReplayBar = z.infer<typeof replayBarSchema>;

export const replayStopSchema = z.object({ price: decimal, placedAt: z.string() });
export type ReplayStop = z.infer<typeof replayStopSchema>;

export const tradeReplaySchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  trade: journalTradeSchema,
  tickSize: decimal.nullable(),
  stops: z.array(replayStopSchema),
  interval: z.string().min(1),
  bars: z.discriminatedUnion('source', [
    z.object({
      source: z.literal('venue'),
      asOf: z.string(),
      candles: z.array(replayBarSchema).min(1),
      entryIndex: z.number().int().min(0),
      startIndex: z.number().int().min(0),
    }),
    z.object({
      source: z.literal('record'),
      storedAt: z.string(),
      candles: z.array(replayBarSchema).min(1),
      entryIndex: z.number().int().min(0),
      startIndex: z.number().int().min(0),
    }),
    z.object({ source: z.literal('none') }),
  ]),
});
export type TradeReplay = z.infer<typeof tradeReplaySchema>;

export const TRADE_JOURNAL_REPLAY = defineProcedure({
  ...base,
  name: 'trade.journal.replay',
  kind: 'query',
  path: 'journal.replay',
  access: READ,
  refusals: refuse({
    'trade.journal_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.journal_request_invalid': 'BAD_REQUEST',
    'trade.journal_trade_unknown': 'NOT_FOUND',
    'trade.venue_sub_account_not_own': 'FORBIDDEN',
    'trade.journal_wallet_not_own': 'FORBIDDEN',
  }),
  input: z.object({
    owner: z.string().max(64),
    subAccount: z.string().max(128).nullable().optional(),
    since: z.string().datetime(),
    tradeId: z.string().min(1).max(128),
  }),
  output: tradeReplaySchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, since: '2026-11-01T00:00:00.000Z', tradeId: 'fill-1' } },
    { verdict: 'refuse', input: { owner: OWNER, since: '2026-11-01T00:00:00.000Z', tradeId: '' } },
    { verdict: 'refuse', input: { owner: OWNER, since: 'yesterday', tradeId: 'fill-1' } },
  ],
});

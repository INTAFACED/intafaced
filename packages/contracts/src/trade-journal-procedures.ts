import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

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

/**
 * The trades of a person's own journal opened after a losing close (J-portfolio-19 #7), read by the Coach in svc-agents:
 * each trade whose last close before it opened lost money, with the minutes between that losing close and its opening.
 * Worked from the journal's own trades; nothing is guessed and no window of minutes is set by us.
 */
export const journalAfterLossTradeSchema = z.object({
  tradeId: z.string().min(1),
  symbol: z.string().min(1),
  openedAt: z.string(),
  netPnl: decimal.nullable(),
  rMultiple: decimal.nullable(),
  loss: z.object({ tradeId: z.string().min(1), closedAt: z.string(), netPnl: decimal }),
  minutesAfter: z.number().int().min(0),
});
export type JournalAfterLossTrade = z.infer<typeof journalAfterLossTradeSchema>;

export const journalAfterLossSchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  asOf: z.string(),
  since: z.string(),
  read: z.number().int().min(0),
  losingCloses: z.number().int().min(0),
  feeAsset: z.string().nullable(),
  trades: z.array(journalAfterLossTradeSchema),
  netPnl: decimal,
  netUnknown: z.number().int().min(0),
  r: decimal,
  rCount: z.number().int().min(0),
});
export type JournalAfterLoss = z.infer<typeof journalAfterLossSchema>;

export const TRADE_JOURNAL_AFTER_LOSS = defineProcedure({
  ...base,
  name: 'trade.journal.afterLoss',
  kind: 'mutation',
  path: 'journal.afterLoss',
  access: { caller: 'service', callers: ['svc-agents'] },
  refusals: refuse({
    'trade.journal_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.journal_request_invalid': 'BAD_REQUEST',
    'trade.journal_wallet_not_own': 'FORBIDDEN',
  }),
  input: z.object({ userId: z.string().min(1).max(128), owner: z.string().min(1).max(64) }),
  output: journalAfterLossSchema,
  samples: [
    { verdict: 'accept', input: { userId: 'user-1', owner: OWNER } },
    { verdict: 'refuse', input: { userId: 'user-1' } },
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

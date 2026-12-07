import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

/**
 * THE PERPS TRADE JOURNAL (J-portfolio-18): every closed perpetual trade on the person's own venue account, recorded
 * with no entry by hand (svc-trade src/venue/trade-journal.ts). Nothing is sent to the venue and the ledger posts
 * nothing; each closed trade worked from the venue's fills, funding, order history and candles is kept in the journal's
 * own record (`trade.user_venue_journal_trades`), so a trade stays whole after the venue stops returning its history.
 *
 * - A trade runs from flat to flat on one market: entry is the size-weighted average price of the fills that opened or
 *   added, exit of those that reduced or closed; `size` is the largest size held. A fill that flips the position closes
 *   one trade and opens the next, its amount and fees split between them by size; the venue's realised result on it
 *   belongs to the part that closed.
 * - Net result: the venue's realised result, less the venue's fee and our builder fee, plus or minus the funding the
 *   venue booked on the position while it was open, each part as the venue reports it. A closing fill the venue reports
 *   no realised result for leaves `realisedPnl` and `netPnl` null, never 0.
 * - The planned stop and target are the stop-loss and take-profit trigger orders the trade opened with: attached to its
 *   entry order (the order of its first fill, filled in one piece or several), else placed before another order's first
 *   fill. None: `null`, never guessed.
 * - 1R = |entry − stop| × the largest size; R = net result ÷ 1R, to four places. No stop: `rMissing: 'no_stop_when_opened'`;
 *   a stop at the entry (1R = 0): `'stop_at_entry'`.
 * - MAE and MFE: the worst and best price the venue's 1-minute candles reached over the trade's time, in price, dollars
 *   (per unit × the largest size) and percent of the entry. Candles missing (a fill's minute has no candle, or one that
 *   does not hold the fill's price): `excursion.complete` false and both null.
 * - Disciplined: the result had the trade left at its planned stop or target, whichever price the venue's candles reached
 *   first from entry (both in one candle: the stop), with the trade's own fees. `unresolved` while neither has been
 *   reached; `no_plan` with neither set.
 * - Keeping my rules (J-portfolio-19): the trade's result had the person kept the rules they set before it, changing only
 *   a trade that broke one, never guessing a better entry or exit. A trade opened while their daily loss limit set to
 *   warn stood reached (the warning svc-trade gave on that opening order) counts 0 (`left_out`). A trade whose stop was
 *   moved further from the entry than the stop it opened with, and whose price then reached that first stop, counts as
 *   stopped there: minus 1R less the trade's own fees, 1R being |entry − first stop| × size (`capped` when that is no
 *   worse than what it made, `stopped` when it made more: a widened stop that won is never credited). A widened stop
 *   whose first stop was never reached, a trade opened with no stop, and one that kept its stop and limit count what
 *   they made. A trade with no net result, or with a widened stop and its candles missing, is `incomplete`: null,
 *   never guessed.
 */

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
/**
 * The trade jurisdiction as the venue's REST door runs it, the trading checks' clear counting (svc-trade
 * `venue/venue-trade-clear.ts`): the journal reads the person's own venue account, which that door lets them trade (#14304).
 */
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);

/** The most closed trades one read returns, newest closed first. */
export const TRADE_JOURNAL_MAX_TRADES = 100;
/** How far back one read may start: the venue keeps a bounded fill history, and candles are read per trade. */
export const TRADE_JOURNAL_MAX_DAYS = 90;

export const DISCIPLINED_EXITS = ['stop', 'target', 'unresolved', 'no_plan'] as const;
export const R_MISSING = ['no_stop_when_opened', 'stop_at_entry', 'no_result'] as const;

/** How a trade counts on the "keeping my rules" line (the record's comment defines each). */
export const RULES_VERDICTS = ['kept', 'no_stop', 'widened_unreached', 'capped', 'stopped', 'left_out', 'incomplete'] as const;
export type RulesVerdict = (typeof RULES_VERDICTS)[number];

/** One fill, or the part of a flipping fill, inside one trade, as the venue reports it. */
export const journalFillSchema = z.object({
  fillId: z.string().min(1),
  filledAt: z.string(),
  side: z.enum(['buy', 'sell']),
  price: decimal,
  amount: decimal,
  venueFee: decimal,
  builderFee: decimal,
  feeAsset: z.string().min(1),
  /** True when it opened or added to the position; false when it reduced or closed it. */
  opening: z.boolean(),
  /** The part of a flipping fill: the fill's amount, fees and realised result are split by size. */
  split: z.boolean(),
});

const excursionSchema = z.object({
  price: decimal,
  /** How far from the entry, per unit (never below zero). */
  perUnit: decimal,
  /** Per unit × the largest size. */
  usd: decimal,
  /** Per unit ÷ the entry × 100, to two places. */
  pct: decimal,
});

/** A closed trade's figures, as the journal's record keeps them. */
export const journalTradeFiguresSchema = z.object({
  /** The first opening fill's venue id: stable for the trade. */
  tradeId: z.string().min(1),
  symbol: z.string().min(1),
  side: z.enum(['long', 'short']),
  openedAt: z.string(),
  closedAt: z.string(),
  entryPrice: decimal,
  exitPrice: decimal,
  /** The largest size held, in base units. */
  size: decimal,
  fills: z.array(journalFillSchema).min(2),
  feeAsset: z.string().min(1),
  /** The venue's realised result on the closing fills; null when it reported none on one of them. */
  realisedPnl: decimal.nullable(),
  venueFees: decimal,
  builderFees: decimal,
  /**
   * The funding the venue booked on the position while it was open (paid: below zero), and in how many payments; both
   * null when the venue offers no funding history, so the funding is not known.
   */
  funding: decimal.nullable(),
  fundingPayments: z.number().int().min(0).nullable(),
  /** realisedPnl − venueFees − builderFees + funding; null with realisedPnl or funding. */
  netPnl: decimal.nullable(),
  plannedStop: decimal.nullable(),
  plannedTarget: decimal.nullable(),
  /** 1R in dollars: |entry − stop| × size. */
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
    /** The planned level it would have left at; `null` when `unresolved` or `no_plan`. */
    exitPrice: decimal.nullable(),
    netPnl: decimal.nullable(),
  }),
  /** The trade on the "keeping my rules" line (J-portfolio-19). */
  rules: z.object({
    verdict: z.enum(RULES_VERDICTS),
    /** What it counts on the rules line; null with `incomplete`. */
    netPnl: decimal.nullable(),
    /** 1R: |entry − the stop it opened with| × size; `null` with no stop. */
    oneR: decimal.nullable(),
    /** The furthest stop it was moved to past its first; `null` when never widened. */
    widenedStop: decimal.nullable(),
    /** The warning given on its opening order when the daily loss limit stood reached; `null` otherwise. */
    dailyLoss: z.object({ limit: decimal, loss: decimal, asset: z.string(), warnedAt: z.string() }).nullable(),
  }),
  fillIds: z.array(z.string()),
});
export type JournalTradeFigures = z.infer<typeof journalTradeFiguresSchema>;

export const journalTradeSchema = journalTradeFiguresSchema.extend({
  /** When the journal first stored this trade (or last completed it). */
  storedAt: z.string(),
  /** `venue`: the venue still returns the trade's fills; `record`: shown from the journal's own record alone. */
  source: z.enum(['venue', 'record']),
});
export type JournalTrade = z.infer<typeof journalTradeSchema>;

export const tradeJournalSchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  owner: z.string(),
  subAccount: z.string().nullable(),
  since: z.string(),
  /** The venue's own time for its fills read. */
  asOf: z.string(),
  /** Newest closed first, at most `TRADE_JOURNAL_MAX_TRADES`. */
  trades: z.array(journalTradeSchema),
  /**
   * Every closed trade's net result over the trades that have one (`netUnknown` counts the rest), and the disciplined one
   * over the trades that have one (named by `disciplinedCount`).
   */
  totals: z.object({
    count: z.number().int(),
    netPnl: decimal,
    netUnknown: z.number().int(),
    disciplinedCount: z.number().int(),
    actualNetPnlOfDisciplined: decimal,
    disciplinedNetPnl: decimal,
    /** The closed trades on the "keeping my rules" line whose rules result is known. */
    rulesNetPnl: decimal,
  }),
});
export type TradeJournal = z.infer<typeof tradeJournalSchema>;

const refuse = (map: Record<string, 'BAD_REQUEST' | 'FORBIDDEN' | 'NOT_FOUND' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

const OWNER = '0x1111111111111111111111111111111111111111';

/** `journal.closedTrades`: the closed perpetual trades of one of the person's venue accounts since `since`. */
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
    // A wallet the caller's own signature never proved theirs: nothing is read or kept.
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
 * THE REPLAY OF ONE JOURNAL TRADE (J-charts-desk-20): the closed trade as the journal reads it, the stop it opened with
 * and each later one with the time it was placed, and its market's bars. While the venue still returns the bar the entry
 * falls in, the bars are the venue's (`venue`), at the finest interval whose bars from 10 bars before the entry bar up to
 * now fit in one read. Once it no longer does, they are the 1-minute bars the journal kept with the trade (`record`,
 * named with the time they were stored), and when none were kept, `bars` says so (`none`): a chart is never made up.
 * `startIndex` is where the replay starts (10 bars before `entryIndex`, the bar the entry falls in, or the first bar when
 * fewer were kept). Read only, as the journal is.
 */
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
  /** The market's price step as the venue lists it; `null` when the market is no longer listed. */
  tickSize: decimal.nullable(),
  /** Where the trade's stop stood: the stop it opened with, then each later one, from the time it was placed. */
  stops: z.array(replayStopSchema),
  interval: z.string().min(1),
  bars: z.discriminatedUnion('source', [
    z.object({
      source: z.literal('venue'),
      /** The venue's own time for its candles read. */
      asOf: z.string(),
      candles: z.array(replayBarSchema).min(1),
      entryIndex: z.number().int().min(0),
      startIndex: z.number().int().min(0),
    }),
    z.object({
      source: z.literal('record'),
      /** When the journal stored these bars. */
      storedAt: z.string(),
      candles: z.array(replayBarSchema).min(1),
      entryIndex: z.number().int().min(0),
      startIndex: z.number().int().min(0),
    }),
    z.object({ source: z.literal('none') }),
  ]),
});
export type TradeReplay = z.infer<typeof tradeReplaySchema>;

/** `journal.replay`: one closed trade of the person's journal, with its stops over time and its market's bars. */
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
    // A wallet the caller's own signature never proved theirs: nothing is read or kept, as for the journal.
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

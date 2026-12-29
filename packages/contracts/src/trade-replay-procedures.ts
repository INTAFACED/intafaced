import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';
import { decimal, signedDecimal } from './trade-call-schemas.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;
const owner = z.string().max(64);
const amount = z.string();

export const REPLAY_ADDRESS_FAILURES = [
  'not_an_address',
  'nothing_there',
  'no_window',
  'too_old',
  'no_answer',
  'unreadable',
  'too_many_waiting',
  'too_often',
] as const;

export const replayCandleSchema = z.object({
  openMs: z.number().int(),
  openPrice: amount,
  highPrice: amount,
  lowPrice: amount,
  closePrice: amount,
  baseVolume: amount,
});

export const replayMarketCandlesSchema = z.object({
  symbol: z.string(),
  candles: z.array(replayCandleSchema),
});

export const replayMarketInfoSchema = z.object({
  symbol: z.string(),
  coin: z.string(),
  szDecimals: z.number().int(),
  maxLeverage: z.number().int(),
  onlyIsolated: z.boolean(),
  tickSize: amount,
  lotSize: amount,
  markPrice: amount,
  bid: amount,
  ask: amount,
  makerFeeBps: amount.optional(),
  takerFeeBps: amount.optional(),
  platformFeeBps: amount.optional(),
});

export const replayPositionSchema = z.object({
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: amount,
  entryPrice: amount,
  markPrice: amount,
  margin: amount,
  leverage: z.number().int(),
  marginMode: z.enum(['cross', 'isolated']),
  unrealisedPnl: amount,
  /** Null alone means unknown. */
  liquidationPrice: amount.nullable(),
  /** The engine ruled it out: no price takes this position. */
  noLiquidation: z.literal(true).optional(),
});

export const replayOrderSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  kind: z.enum(['limit', 'stop', 'target']),
  price: amount,
  triggerPrice: amount.nullable(),
  size: amount,
  reduceOnly: z.boolean(),
  platformFeeBps: amount.optional(),
});

export const replayScenarioSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string(),
  source: z.enum(['recorded', 'address', 'borrowed', 'practice']),
  startMs: z.number().int(),
  endMs: z.number().int(),
  markets: z.array(z.string()),
  startEquity: amount,
});

export const replayTradeScopeSchema = z
  .strictObject({
    symbol: z.string().min(1).max(40),
    openedAt: z.number().int().min(0),
    closedAt: z.number().int().min(0),
  })
  .refine((t) => t.closedAt >= t.openedAt, { message: 'closedAt must be on or after openedAt' });

export const replayScenarioPublicSchema = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string(),
  source: z.enum(['recorded', 'address', 'borrowed', 'practice']),
  address: z.string().nullable(),
  tradeScoped: z.boolean().optional(),
  partialSearch: z.boolean().optional(),
  startMs: z.number().int(),
  endMs: z.number().int(),
  primaryMarket: z.string(),
  markets: z.array(replayMarketInfoSchema),
  leadCandles: z.array(replayMarketCandlesSchema),
  startEquity: amount,
  startCash: amount,
  free: amount,
  marginUsed: amount,
  openProfit: amount,
  makerFeeBps: amount,
  takerFeeBps: amount,
  positions: z.array(replayPositionSchema),
  orders: z.array(replayOrderSchema),
  ordersWhole: z.boolean().optional(),
  gaps: z.array(z.string()),
});

const exitActionSchema = z.enum(['keep', 'none', 'set', 'entry']);
const targetActionSchema = z.enum(['keep', 'none', 'set']);

export const replayDecisionSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('protect'),
      symbol: z.string().min(1).max(40),
      stopAction: exitActionSchema,
      stopPrice: decimal.nullable(),
      targetAction: targetActionSchema,
      targetPrice: decimal.nullable(),
    }),
    z.strictObject({
      kind: z.literal('close'),
      symbol: z.string().min(1).max(40),
      share: decimal,
      orderType: z.enum(['market', 'limit']),
      price: decimal.nullable(),
      stopAction: exitActionSchema.optional(),
      stopPrice: decimal.nullable().optional(),
      targetAction: targetActionSchema.optional(),
      targetPrice: decimal.nullable().optional(),
    }),
    z.strictObject({
      kind: z.literal('open'),
      symbol: z.string().min(1).max(40),
      side: z.enum(['long', 'short']),
      size: decimal,
      orderType: z.enum(['market', 'limit']),
      price: decimal.nullable(),
      leverage: z.number().int().min(1).max(100).nullable(),
      stopPrice: decimal.nullable(),
      targetPrice: decimal.nullable(),
      reduceOnly: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal('flip'),
      symbol: z.string().min(1).max(40),
    }),
    z.strictObject({
      kind: z.literal('close_all'),
    }),
    z.strictObject({
      kind: z.literal('leverage'),
      symbol: z.string().min(1).max(40),
      leverage: z.number().int().min(1).max(100),
      marginMode: z.enum(['cross', 'isolated']),
    }),
    z.strictObject({
      kind: z.literal('margin'),
      symbol: z.string().min(1).max(40),
      direction: z.enum(['add', 'remove']),
      amount: decimal,
    }),
    z.strictObject({
      kind: z.literal('cancel'),
      orderIds: z.union([z.literal('all'), z.array(z.string().min(1).max(120)).max(50)]),
      symbol: z.string().min(1).max(40).nullable(),
    }),
  ])
  .nullable();

export const replayEventSchema = z.object({
  atMs: z.number().int(),
  symbol: z.string(),
  what: z.enum(['decision', 'fill', 'stop', 'target', 'liquidation', 'funding', 'refused']),
  side: z.enum(['buy', 'sell']).nullable(),
  size: amount.nullable(),
  price: amount.nullable(),
  fee: amount.nullable(),
  realisedPnl: amount.nullable(),
  words: z.string(),
});

export const replayFrameSchema = z.object({
  atMs: z.number().int(),
  equity: amount,
  openProfit: amount,
  cash: amount,
  positions: z.array(replayPositionSchema),
  events: z.array(replayEventSchema),
});

export const replayBreakdownSchema = z.object({
  pricePnl: signedDecimal,
  liquidationPnl: signedDecimal,
  feesTotal: signedDecimal,
  fundingTotal: signedDecimal,
});

export const replayFutureOutcomeSchema = z.object({
  label: z.string(),
  refused: z.string().nullable(),
  startEquity: amount,
  endEquity: amount,
  change: amount,
  breakdown: replayBreakdownSchema,
  endPositions: z.array(replayPositionSchema),
  events: z.array(replayEventSchema),
  frames: z.array(replayFrameSchema),
});

export const replayReceiptLineSchema = z.object({
  key: z.string(),
  label: z.string(),
  detail: z.string(),
  amount,
  cents: amount,
});

export const replayStepMarksSchema = z.object({
  atMs: z.number().int(),
  marks: z.array(z.object({ symbol: z.string(), markPrice: amount })),
});

export const replayRunResultSchema = z.object({
  scenarioId: z.string(),
  startMs: z.number().int(),
  endMs: z.number().int(),
  startEquity: amount,
  revealedCandles: z.array(replayMarketCandlesSchema),
  stepMarks: z.array(replayStepMarksSchema),
  baseline: replayFutureOutcomeSchema,
  changed: replayFutureOutcomeSchema,
  difference: amount,
  differenceCents: amount,
  receipt: z.array(replayReceiptLineSchema),
  priceByMarket: z.array(z.object({ symbol: z.string(), pricePnlA: amount, pricePnlB: amount })).optional(),
  traderChangeBeforeFunding: amount.optional(),
  identical: z.boolean(),
  actualEvents: z.array(replayEventSchema),
  gaps: z.array(z.string()),
});

export const replayAddressResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), scenario: replayScenarioPublicSchema }),
  z.object({ ok: z.literal(false), failure: z.enum(REPLAY_ADDRESS_FAILURES), words: z.string() }),
]);

export const replayLookupStateSchema = z.object({
  id: z.string(),
  state: z.enum(['waiting', 'reading', 'done', 'failed', 'cancelled']),
  ahead: z.number().int().min(0),
  phase: z.string(),
  outcome: replayAddressResultSchema.nullable(),
});

const refusals: Refusals = Object.freeze({
  'trade.replay_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.replay_request_invalid': 'BAD_REQUEST',
  'trade.replay_not_found': 'NOT_FOUND',
});

const VISITOR = '11111111-1111-4111-8111-111111111111';
const OWNER = '0x1111111111111111111111111111111111111111';
const PUBLIC = '0x2222222222222222222222222222222222222222';

/** Lists built-in recorded ten-minute replay scenarios. */
export const REPLAY_SCENARIOS = defineProcedure({
  ...base,
  name: 'trade.replay.scenarios',
  kind: 'query',
  path: 'replay.scenarios',
  access: { caller: 'public' },
  refusals,
  input: z.object({}),
  output: z.object({ scenarios: z.array(replayScenarioSummarySchema) }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: null },
  ],
});

/** Loads one replay scenario at T0 with leading candles only — the ten-minute ending stays hidden until `replay.run`. */
export const REPLAY_SCENARIO = defineProcedure({
  ...base,
  name: 'trade.replay.scenario',
  kind: 'mutation',
  path: 'replay.scenario',
  access: { caller: 'public' },
  refusals,
  input: z.strictObject({ visitor: z.string().guid(), scenarioId: z.string().min(1).max(80) }),
  output: z.object({ scenario: replayScenarioPublicSchema }),
  samples: [
    { verdict: 'accept', input: { visitor: VISITOR, scenarioId: 'btc-selloff-dec24' } },
    { verdict: 'refuse', input: { scenarioId: 'btc-selloff-dec24' } },
    { verdict: 'refuse', input: { visitor: 'not-a-uuid', scenarioId: 'btc-selloff-dec24' } },
  ],
});

/** Builds an isolated ten-minute replay from a public Hyperliquid address or borrowed book. The address travels in the body only. */
export const REPLAY_FROM_ADDRESS = defineProcedure({
  ...base,
  name: 'trade.replay.fromAddress',
  kind: 'mutation',
  path: 'replay.fromAddress',
  access: { caller: 'public' },
  refusals,
  input: z.union([
    z.strictObject({ visitor: z.string().guid(), address: z.string().max(200) }),
    z.strictObject({ visitor: z.string().guid(), book: z.string().max(40) }),
  ]),
  output: replayAddressResultSchema,
  samples: [
    { verdict: 'accept', input: { visitor: VISITOR, address: PUBLIC } },
    { verdict: 'accept', input: { visitor: VISITOR, book: '1766570000000-1' } },
    { verdict: 'refuse', input: { visitor: VISITOR } },
    { verdict: 'refuse', input: { address: PUBLIC } },
  ],
});

/** Non-blocking start, poll, or cancel for a public Hyperliquid address or borrowed-book replay lookup. */
export const REPLAY_LOOKUP = defineProcedure({
  ...base,
  name: 'trade.replay.lookup',
  kind: 'mutation',
  path: 'replay.lookup',
  access: { caller: 'public' },
  refusals,
  input: z.strictObject({
    visitor: z.string().guid(),
    address: z.string().max(200).optional(),
    book: z.string().max(40).optional(),
    cancel: z.boolean().optional(),
  }),
  output: z.object({ lookup: replayLookupStateSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { visitor: VISITOR } },
    { verdict: 'accept', input: { visitor: VISITOR, address: PUBLIC } },
    { verdict: 'accept', input: { visitor: VISITOR, book: '1766570000000-1' } },
    { verdict: 'accept', input: { visitor: VISITOR, cancel: true } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { visitor: 'not-a-uuid' } },
  ],
});

/** Non-blocking start, poll, or cancel for the signed-in person's own play account (or the public address a copied account came from). */
export const REPLAY_OWN = defineProcedure({
  ...base,
  name: 'trade.replay.own',
  kind: 'mutation',
  path: 'replay.own',
  access: READ,
  refusals,
  input: z.strictObject({
    visitor: z.string().guid(),
    owner,
    start: z.boolean().optional(),
    cancel: z.boolean().optional(),
    trade: replayTradeScopeSchema.optional(),
  }),
  output: z.object({ lookup: replayLookupStateSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { visitor: VISITOR, owner: OWNER, start: true } },
    {
      verdict: 'accept',
      input: {
        visitor: VISITOR,
        owner: OWNER,
        start: true,
        trade: { symbol: 'ETH-PERP', openedAt: 1_766_599_200_000, closedAt: 1_766_599_800_000 },
      },
    },
    { verdict: 'accept', input: { visitor: VISITOR, owner: OWNER } },
    { verdict: 'accept', input: { visitor: VISITOR, owner: OWNER, cancel: true } },
    { verdict: 'refuse', input: { visitor: VISITOR } },
    { verdict: 'refuse', input: { owner: OWNER } },
    {
      verdict: 'refuse',
      input: {
        visitor: VISITOR,
        owner: OWNER,
        start: true,
        trade: { symbol: 'ETH-PERP', openedAt: 1_766_599_800_000, closedAt: 1_766_599_200_000 },
      },
    },
  ],
});

/** Runs both ten-minute futures on isolated in-memory practice engines over the exact same market tape and returns the cent-exact receipt. */
export const REPLAY_RUN = defineProcedure({
  ...base,
  name: 'trade.replay.run',
  kind: 'mutation',
  path: 'replay.run',
  access: { caller: 'public' },
  refusals,
  input: z.strictObject({
    visitor: z.string().guid(),
    scenarioId: z.string().min(1).max(80),
    decisionB: replayDecisionSchema,
    decisionA: replayDecisionSchema.optional(),
  }),
  output: replayRunResultSchema,
  samples: [
    { verdict: 'accept', input: { visitor: VISITOR, scenarioId: 'btc-selloff-dec24', decisionB: null } },
    {
      verdict: 'accept',
      input: {
        visitor: VISITOR,
        scenarioId: 'btc-selloff-dec24',
        decisionB: {
          kind: 'protect',
          symbol: 'BTC-PERP',
          stopAction: 'set',
          stopPrice: '49050',
          targetAction: 'keep',
          targetPrice: null,
        },
        decisionA: null,
      },
    },
    { verdict: 'refuse', input: { scenarioId: 'btc-selloff-dec24', decisionB: null } },
    { verdict: 'refuse', input: { visitor: VISITOR, scenarioId: 'btc-selloff-dec24' } },
  ],
});

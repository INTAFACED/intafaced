import { z } from 'zod';
import { scheduleKeySchema } from '@intafaced/contracts/instruments';
import { orderSideSchema, timeInForceSchema } from '@intafaced/contracts/order-enums';

export const decimal = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'amounts are decimal strings with at most 18 decimal places');

export function positiveDecimal(value: string): boolean {
  if (value.startsWith('-')) return false;
  for (const char of value) {
    if (char >= '1' && char <= '9') return true;
  }
  return false;
}

function nonNegativeDecimal(value: string): boolean {
  return !value.startsWith('-');
}

const positiveDecimalString = decimal.refine(positiveDecimal, 'must be a positive decimal string');
const nonNegativeDecimalString = decimal.refine(nonNegativeDecimal, 'must be a non-negative decimal string');

export const timestampMs = z.number().int().nonnegative();
export const isoDatetime = z.string().datetime({ offset: true });

export const marketTypeSchema = z.enum(['spot', 'swap', 'future', 'option']);

export const marketScheduleKeySchema = scheduleKeySchema;
export type MarketScheduleKey = z.infer<typeof marketScheduleKeySchema>;

export const marketSessionBoundarySchema = z.object({
  day: z.number().int().min(0).max(6),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

export const marketHoursSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('continuous') }),
  z.object({
    kind: z.literal('sessions'),
    timezone: z.string().min(3),
    windows: z
      .array(
        z.object({
          open: marketSessionBoundarySchema,
          close: marketSessionBoundarySchema,
        }),
      )
      .min(1),
    holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  }),
]);
export type MarketHours = z.infer<typeof marketHoursSchema>;

const pairRuleValueSchema = z.string().min(1);
export const pairRulesSchema = z.object({
  tick: z.string(),
  lot: z.string(),
  minQty: z.string(),
  minNotional: z.string(),
  maxQty: pairRuleValueSchema,
  protection: z.object({
    collar: pairRuleValueSchema,
    fatFinger: pairRuleValueSchema,
    slippageCapBps: pairRuleValueSchema,
    openOrdersPerMarket: pairRuleValueSchema,
  }),
  riskVersion: z.string(),
});
export type PairRules = z.infer<typeof pairRulesSchema>;

export const pairHaltSchema = z.object({
  circuitBreaker: pairRuleValueSchema,
  refusesAllOrders: z.boolean(),
  refusalCode: z.literal('trade.circuit_breaker_reference_unset').nullable(),
  riskVersion: z.string(),
});
export type PairHalt = z.infer<typeof pairHaltSchema>;

export const marketSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  base: z.string(),
  quote: z.string(),
  settle: z.string().nullable(),
  baseId: z.string(),
  quoteId: z.string(),
  type: marketTypeSchema,
  spot: z.boolean(),
  swap: z.boolean(),
  future: z.boolean(),
  option: z.boolean(),
  contract: z.boolean(),
  linear: z.boolean().nullable(),
  inverse: z.boolean().nullable(),
  active: z.boolean(),
  paper: z.boolean(),
  schedule: marketScheduleKeySchema,
  sessionOpen: z.boolean(),
  nextSessionChange: z
    .object({
      open: z.boolean(),
      timestamp: timestampMs,
      datetime: isoDatetime,
    })
    .nullable(),
  hours: marketHoursSchema,
  taker: decimal.nullable(),
  maker: decimal.nullable(),
  contractSize: positiveDecimalString.nullable(),
  expiry: timestampMs.nullable(),
  expiryDatetime: isoDatetime.nullable(),
  strike: decimal.nullable(),
  optionType: z.enum(['call', 'put']).nullable(),
  precisionMode: z.literal('TICK_SIZE'),
  precision: z.object({
    amount: positiveDecimalString,
    price: positiveDecimalString,
  }),
  limits: z.object({
    amount: z.object({ min: nonNegativeDecimalString.nullable(), max: nonNegativeDecimalString.nullable() }),
    price: z.object({ min: nonNegativeDecimalString.nullable(), max: nonNegativeDecimalString.nullable() }),
    cost: z.object({ min: decimal.nullable(), max: decimal.nullable() }),
    leverage: z.object({ min: decimal.nullable(), max: decimal.nullable() }),
  }),
  pairRules: pairRulesSchema.nullable().optional(),
  pairHalt: pairHaltSchema.nullable().optional(),
});
export type Market = z.infer<typeof marketSchema>;

export const tickerSchema = z.object({
  symbol: z.string(),
  timestamp: timestampMs,
  datetime: isoDatetime,
  high: decimal.nullable(),
  low: decimal.nullable(),
  bid: decimal.nullable(),
  bidVolume: decimal.nullable(),
  ask: decimal.nullable(),
  askVolume: decimal.nullable(),
  vwap: decimal.nullable(),
  open: decimal.nullable(),
  close: decimal.nullable(),
  last: decimal.nullable(),
  previousClose: decimal.nullable(),
  change: decimal.nullable(),
  percentage: decimal.nullable(),
  average: decimal.nullable(),
  baseVolume: decimal.nullable(),
  quoteVolume: decimal.nullable(),
});
export type Ticker = z.infer<typeof tickerSchema>;

export const orderBookLevelSchema = z.tuple([decimal, decimal]);

export const orderBookSchema = z.object({
  symbol: z.string(),
  bids: z.array(orderBookLevelSchema),
  asks: z.array(orderBookLevelSchema),
  timestamp: timestampMs,
  datetime: isoDatetime,
  nonce: z.number().int().nonnegative(),
});
export type OrderBook = z.infer<typeof orderBookSchema>;

export const ohlcvSchema = z.tuple([timestampMs, decimal, decimal, decimal, decimal, decimal]);
export type OHLCV = z.infer<typeof ohlcvSchema>;

export const TIMEFRAMES = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '3d', '1w', '1M'] as const;
export const timeframeSchema = z.enum(TIMEFRAMES);
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TIMEFRAME_MS: Readonly<Record<Timeframe, number>> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '3d': 259_200_000,
  '1w': 604_800_000,
  '1M': 2_592_000_000,
};

export const tradeSchema = z.object({
  id: z.string(),
  order: z.string().nullable(),
  timestamp: timestampMs,
  datetime: isoDatetime,
  symbol: z.string(),
  type: z.string().nullable(),
  side: z.enum(['buy', 'sell']),
  takerOrMaker: z.enum(['taker', 'maker']).nullable(),
  price: decimal,
  amount: decimal,
  cost: decimal,
  fee: z.object({ cost: decimal, currency: z.string(), rate: decimal.nullable() }).nullable(),
  rebate: z.object({ cost: decimal, currency: z.string(), rate: decimal }).optional(),
  feeFallback: z.string().optional(),
  serverTime: timestampMs.optional(),
});
export type Trade = z.infer<typeof tradeSchema>;

export const orderTypeSchema = z.enum(['market', 'limit', 'stop', 'stop_limit', 'take_profit']);
export { orderSideSchema, timeInForceSchema };
export const orderStatusSchema = z.enum(['open', 'closed', 'canceled', 'expired', 'rejected']);

export const orderExitSchema = z.object({
  kind: z.enum(['oco', 'bracket_exit']),
  takeProfit: decimal,
  stopLoss: decimal,
  stopLossLimit: decimal.nullable(),
});
export type OrderExit = z.infer<typeof orderExitSchema>;

export const orderLinkSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('entry'), closePrice: decimal, closeOrderId: z.string().nullable() }),
  z.object({ role: z.literal('close'), entryOrderId: z.string() }),
]);
export type OrderLink = z.infer<typeof orderLinkSchema>;

export const orderSchema = z.object({
  id: z.string(),
  clientOrderId: z.string().nullable(),
  timestamp: timestampMs,
  datetime: isoDatetime,
  lastTradeTimestamp: timestampMs.nullable(),
  symbol: z.string(),
  type: orderTypeSchema,
  side: orderSideSchema,
  timeInForce: timeInForceSchema.nullable(),
  postOnly: z.boolean(),
  reduceOnly: z.boolean(),
  price: decimal.nullable(),
  stopPrice: decimal.nullable(),
  average: decimal.nullable(),
  amount: decimal,
  filled: decimal,
  remaining: decimal,
  cost: decimal.nullable(),
  status: orderStatusSchema,
  rejectCode: z.string().nullable().optional(),
  serverTime: timestampMs.optional(),
  fee: z.object({ cost: decimal, currency: z.string() }).nullable(),
  trades: z.array(tradeSchema),
  exit: orderExitSchema.nullable().optional(),
  linked: orderLinkSchema.optional(),
  tag: z.string().nullable().optional(),
  hold: z.object({ asset: z.string(), amount: decimal }).nullable().optional(),
  feeDiscount: decimal.optional(),
  triggered: z
    .object({ at: isoDatetime, by: z.enum(['last', 'mark', 'index']), referencePrice: decimal })
    .nullable()
    .optional(),
});
export type Order = z.infer<typeof orderSchema>;

export const createOrderRequestSchema = z
  .object({
    symbol: z.string(),
    type: orderTypeSchema,
    side: orderSideSchema,
    amount: decimal.refine(positiveDecimal, 'amount must be a positive decimal string'),
    price: decimal.refine(positiveDecimal, 'price must be a positive decimal string').optional(),
    stopPrice: decimal.refine(positiveDecimal, 'stopPrice must be a positive decimal string').optional(),
    timeInForce: timeInForceSchema.optional(),
    postOnly: z.boolean().optional(),
    reduceOnly: z.boolean().optional(),
    clientOrderId: z.string().min(1).max(64),
    subAccountId: z.string().guid().optional(),
    expireAt: isoDatetime.optional(),
    stpMode: z.enum(['cancel_maker', 'cancel_taker', 'cancel_both']).optional(),
    tag: z.string().min(1).max(16).optional(),
    feeCurrency: z.string().min(1).max(32).optional(),
    requestDeadline: isoDatetime.optional(),
    triggerBy: z.enum(['last', 'mark', 'index']).optional(),
  })
  .superRefine((order, ctx) => {
    const needsPrice = order.type === 'limit' || order.type === 'stop_limit';
    if (needsPrice && order.price === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['price'], message: `a ${order.type} order requires a price` });
    }
    if (order.type === 'market' && order.price !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['price'], message: 'a market order must not carry a price' });
    }
    const needsStop = order.type === 'stop' || order.type === 'stop_limit' || order.type === 'take_profit';
    if (needsStop && order.stopPrice === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stopPrice'], message: `a ${order.type} order requires a stopPrice` });
    }
    if (order.type === 'market' && order.postOnly === true && order.timeInForce === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['postOnly'],
        message: 'postOnly cannot be set on a market order when timeInForce is omitted',
      });
    }
    if (order.postOnly && order.timeInForce && order.timeInForce !== 'GTC' && order.timeInForce !== 'PO') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['postOnly'],
        message: 'postOnly cannot be combined with an immediate time-in-force',
      });
    }
    if ((order.timeInForce === 'GTD' || order.timeInForce === 'GTT') && !order.expireAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expireAt'],
        message: 'GTD/GTT requires expireAt; the engine does not invent one',
      });
    }
  });
export type CreateOrderRequest = z.infer<typeof createOrderRequestSchema>;

export const balanceEntrySchema = z.object({
  free: decimal,
  used: decimal,
  total: decimal,
});

export const balancesSchema = z.object({
  timestamp: timestampMs,
  datetime: isoDatetime,
  serverTime: timestampMs.optional(),
  balances: z.record(z.string(), balanceEntrySchema),
});
export type Balances = z.infer<typeof balancesSchema>;

export const positionSchema = z.object({
  id: z.string().nullable(),
  symbol: z.string(),
  timestamp: timestampMs,
  datetime: isoDatetime,
  openedAt: isoDatetime.optional(),
  clientOpenId: z.string().nullable().optional(),
  side: z.enum(['long', 'short']),
  status: z.enum(['open', 'closing', 'closed', 'liquidated']).nullable().optional(),
  closingReason: z.string().nullable().optional(),
  contracts: decimal,
  contractSize: decimal.nullable(),
  entryPrice: decimal,
  markPrice: decimal.nullable(),
  notional: decimal,
  leverage: decimal.nullable(),
  leverageReason: z.enum(['leverage_not_recorded']).nullable().optional(),
  collateral: decimal.nullable(),
  initialMargin: decimal.nullable(),
  maintenanceMargin: decimal.nullable(),
  unrealizedPnl: decimal.nullable(),
  realizedPnl: decimal.nullable(),
  liquidationPrice: decimal.nullable(),
  marginMode: z.enum(['cross', 'isolated']).nullable(),
  percentage: decimal.nullable(),
  closedAt: isoDatetime.nullable().optional(),
  updatedAt: isoDatetime.nullable().optional(),
  fees: decimal.nullable().optional(),
  replayed: z.boolean().optional(),
  fieldReasons: z.record(z.string(), z.string()).optional(),
});
export type Position = z.infer<typeof positionSchema>;

export const fundingRateSchema = z.object({
  symbol: z.string(),
  markPrice: decimal.nullable(),
  indexPrice: decimal.nullable(),
  fundingRate: decimal,
  fundingTimestamp: timestampMs,
  fundingDatetime: isoDatetime,
  nextFundingTimestamp: timestampMs.nullable(),
});
export type FundingRate = z.infer<typeof fundingRateSchema>;

export const tradingFeeSchema = z.object({
  symbol: z.string(),
  maker: decimal,
  taker: decimal,
  percentage: z.boolean(),
  makerBps: z.number().int().nonnegative().optional(),
  takerBps: z.number().int().nonnegative().optional(),
  version: z.string().optional(),
});
export type TradingFee = z.infer<typeof tradingFeeSchema>;

export const EXCHANGE_ERROR_CODES = [
  'BadRequest',
  'BadSymbol',
  'InsufficientFunds',
  'InvalidOrder',
  'OrderNotFound',
  'OrderImmediatelyFillable',
  'OrderNotFillable',
  'DuplicateOrderId',
  'AuthenticationError',
  'PermissionDenied',
  'AccountSuspended',
  'RateLimitExceeded',
  'ExchangeNotAvailable',
  'OnMaintenance',
  /**
   * External: The venue understood the call and will never serve it in its current shape:
   * a funding rate on a spot market, leverage on a venue with no derivatives.
   * CCXT's own `NotSupported`, and deliberately distinct from every retryable
   * code above — a bot that sees this must stop calling, not back off. Answering
   * 404 instead would say "wrong URL" about a route we mount on purpose.
   */
  'NotSupported',
  'ExchangeError',
] as const;

export type ExchangeErrorCode = (typeof EXCHANGE_ERROR_CODES)[number];

export const exchangeErrorSchema = z.object({
  code: z.enum(EXCHANGE_ERROR_CODES),
  message: z.string(),
  intafacedCode: z.string().optional(),
  retryAfter: z.number().int().positive().optional(),
});
export type ExchangeError = z.infer<typeof exchangeErrorSchema>;

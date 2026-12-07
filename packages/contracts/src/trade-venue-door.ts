/**
 * svc-trade's user-venue door (`/api/v1/venue/*`) as the customer app reads it: the customer's own account on a
 * user-signed venue (B1). Browser-safe (zod only). The venue is the record of balances, locks, fills, positions and
 * withdrawals: every figure here is the venue's, with the venue's as-of time, and every amount is an exact decimal
 * string. A figure the venue does not publish is `known: false`. These follow `services/svc-trade/src/venue/user-venue-rest.ts`
 * and `packages/venue-contracts/src/user-venue.ts` field for field.
 */
import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema, signedAmountSchema as signedDecimalSchema } from './wire-amount.js';
import { marketAnalyticsSchema } from './trade-market-analytics.js';

/** A market's upcoming maintenance window on a venue market read (J-cex-spot-14 #5). */
export const venueUpcomingMaintenanceSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('none') }),
  z.object({ status: z.literal('unavailable') }),
  z.object({
    status: z.enum(['scheduled', 'in_progress']),
    noticeId: z.string(),
    title: z.string(),
    startsAt: z.string().nullable(),
    endsAt: z.string().nullable(),
  }),
]);
export type VenueUpcomingMaintenance = z.infer<typeof venueUpcomingMaintenanceSchema>;

export const isoTime = z.string().datetime({ offset: true });
export const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

/** A figure the venue may not publish. */
export const maybeKnown = <T extends z.ZodTypeAny>(value: T) =>
  z.union([z.object({ known: z.literal(true), value }), z.object({ known: z.literal(false) })]);
export type MaybeKnown<T> = { known: true; value: T } | { known: false };

/**
 * A position's liquidation price: the venue's figure; `none` when the venue gives none because the account's money covers
 * the position at this size, so no fall in price liquidates it shown in words, never as 0; else not known.
 */
export const liquidationPriceSchema = z.union([
  z.object({ known: z.literal(true), value: decimalSchema }),
  z.object({ known: z.literal(false), none: z.literal(true).optional() }),
]);
export type LiquidationPrice = z.infer<typeof liquidationPriceSchema>;

export const asOf = <T extends z.ZodTypeAny>(value: T) => z.object({ venueId: z.string(), value, asOf: isoTime });
export type AsOf<T> = { venueId: string; value: T; asOf: string };

export const refusalSchema = z.object({ venueId: z.string(), code: z.string(), detail: z.string() });
export type VenueRefusal = z.infer<typeof refusalSchema>;

/** `/venue/status`: `{ enabled: false }` when the door is off; else whether the venue answers, and who it is. */
export const venueStatusSchema = z.union([
  z.object({ enabled: z.literal(false) }),
  z.object({ enabled: z.literal(true), available: z.literal(false), refusal: z.object({ code: z.string(), detail: z.string() }) }),
  z.object({
    enabled: z.literal(true),
    available: z.literal(true),
    venue: z.object({ id: z.string(), displayName: z.string(), proofLevel: z.enum(['simulator', 'partner-sandbox', 'live']) }),
    test: z.boolean(),
    label: z.literal('TEST').optional(),
    chainId: z.number().int().positive().nullable(),
    /** Where the person's own wallet sends a token to fund the venue account (B2); null or absent when the venue names none. */
    deposit: z
      .object({
        chainId: z.number().int().positive(),
        token: address,
        tokenDecimals: z.number().int().min(0).max(18),
        address,
        asset: z.string().min(1),
      })
      .nullable()
      .optional(),
    builder: z.object({ address, feeBps: decimalSchema }).nullable(),
    // The venue's public read endpoint (an https origin, by address with no key) and the perp DEXs it is read on,
    // where the desk reads the person's own fills, balances and positions from their own browser. Null or absent: every
    // read goes through the door (a simulator, a recording played back, an older door).
    walletReads: z
      .object({
        baseUrl: z.string().regex(/^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/),
        perpDexs: z.array(z.string().regex(/^[a-z0-9]{1,15}$/)),
      })
      .nullable()
      .optional(),
    // J-derivatives-30 #1: our builder address alone, published even while the fee is blank (null: blank too).
    builderAddress: address.nullable().optional(),
    // J-derivatives-03 #9: the most orders the venue takes in one signed action; above 1, a reverse is signed once.
    ordersPerAction: z.number().int().positive().optional(),
    // J-cex-spot-05: whether the venue lowers an order in place, and how many it cancels in one signed action (0: one each).
    amendsInPlace: z.boolean().optional(),
    replacesCarryBuilderFee: z.boolean().optional(),
    // J-derivatives-32: whether a resting stop or target moves in place; where none does, a move places it anew, then cancels the old.
    movesTriggersInPlace: z.boolean().optional(),
    // Whether the venue opens sub-accounts and moves coins into them; where it doesn't, the room offers neither.
    subAccountActions: z.boolean().optional(),
    cancelsPerAction: z.number().int().min(0).optional(),
    // Who signs the venue's orders, cancels and changes: the owner's wallet, or a trading session's key the wallet approved
    // once (a venue whose orders name a chain no wallet signs on). Absent from an older door: the owner's wallet.
    tradesSignedBy: z.enum(['owner_wallet', 'session_key']).optional(),
    // INTAFACED/intafaced#13178: the chain the venue pays a withdrawal on (null: it declares none); absent from an older door.
    withdrawalChainId: z.number().int().positive().nullable().optional(),
    // J-cex-spot-07: the venue's own scheduled cancel with the owner's published timeouts (null: blank); null where the
    // venue offers none.
    scheduledCancel: z
      .object({
        minLeadMs: z.number().int().min(0),
        timeoutsSec: z.array(z.number().int().positive()).nullable(),
        firesPerDay: z.number().int().positive().optional(),
      })
      .nullable()
      .optional(),
    // The owner's close tolerance in bps (svc-trade TRADE_CLOSE_SLIPPAGE_BPS): how far a reduce-only close crosses from
    // the mark. Null is blank, and svc-trade refuses every such close `trade.close_slippage_unset`; absent from an older door.
    closeSlippageBps: z.number().int().positive().nullable().optional(),
    // J-derivatives-28: true when more than one venue is configured; the ticket then routes over them.
    routes: z.boolean().optional(),
    // Every configured venue with its health and the position modes it offers (J-derivatives-28, J-derivatives-05 #1 #3).
    // Absent from an older door: the primary venue alone.
    venues: z
      .array(
        z.object({
          venueId: z.string().nullable(),
          displayName: z.string().nullable(),
          test: z.boolean(),
          health: z.object({ state: z.string() }).passthrough(),
          positionModes: z.array(z.enum(['one_way', 'hedge'])).optional(),
          // J-derivatives-05 #7: true when the venue moves an open position between the main account and a sub-account.
          positionMoves: z.boolean().optional(),
          // True when the venue opens sub-accounts and moves margin between them and the main account.
          subAccountActions: z.boolean().optional(),
          // INTAFACED/intafaced#13178: the chain this venue pays a withdrawal on (null: it declares none).
          withdrawalChainId: z.number().int().positive().nullable().optional(),
        }),
      )
      .optional(),
  }),
]);
export type VenueStatus = z.infer<typeof venueStatusSchema>;
export type VenueUp = Extract<VenueStatus, { available: true }>;

export const timeInForce = z.enum(['GTC', 'IOC', 'ALO']);
export const marginMode = z.enum(['cross', 'isolated']);
export type VenueTimeInForce = z.infer<typeof timeInForce>;
export type VenueMarginMode = z.infer<typeof marginMode>;

export const venuePriceBandSchema = z.object({
  widthBps: decimalSchema,
  usualWidthBps: decimalSchema,
  bandReference: decimalSchema,
  bandLow: decimalSchema,
  bandHigh: decimalSchema,
  widened: z.boolean(),
  reason: z.string().nullable(),
});
export type VenuePriceBand = z.infer<typeof venuePriceBandSchema>;

export const venueMarketSchema = z.object({
  symbol: z.string(),
  kind: z.enum(['spot', 'perpetual']),
  baseAsset: z.string(),
  quoteAsset: z.string(),
  marginBalance: z.string().nullable().optional(),
  orderTypes: z.array(z.string()),
  timeInForce: z.array(timeInForce),
  marginModes: z.array(marginMode),
  maxLeverageBps: z.number().int().positive().nullable(),
  tickSize: decimalSchema,
  priceSignificantFigures: z.number().int().positive().nullable().optional(),
  lotSize: decimalSchema,
  // The venue's published smallest order value (quote), price band (bps around the middle of its book) and open-order
  // cap per account, each null where the venue publishes none (J-cex-spot-04). Absent from an older door: not published.
  minOrderNotional: decimalSchema.nullable().optional(),
  priceBandBps: decimalSchema.nullable().optional(),
  // The venue's current price band with its usual width, bounds and widened state (J-derivatives-02 #5 #8).
  priceBand: maybeKnown(venuePriceBandSchema).optional(),
  maxOpenOrders: z.number().int().positive().nullable().optional(),
  // The venue's largest order, null where it reports none.
  maxOrderQty: decimalSchema.nullable().optional(),
  maxOrderNotional: decimalSchema.nullable().optional(),
  makerFeeBps: maybeKnown(signedDecimalSchema),
  takerFeeBps: maybeKnown(signedDecimalSchema),
  // The venue's own published words for the market, each "not published" where the venue gives none (J-derivatives-21).
  listedBy: maybeKnown(z.object({ kind: z.enum(['venue', 'hip3', 'ostium']), name: z.string() })),
  oracleRule: maybeKnown(z.string()),
  markRule: maybeKnown(z.string()),
  tradingHours: maybeKnown(z.string()),
  feed: maybeKnown(z.object({ state: z.enum(['live', 'stale']), lastOracleUpdateAt: isoTime, staleRule: maybeKnown(z.string()) })),
  // A stock perpetual's home market and the venue's off-hours mode, or a spot market's closed session (J-derivatives-27, J-cex-spot-14 #6).
  session: maybeKnown(
    z.object({
      state: z.enum(['open', 'off_hours', 'closed']),
      homeMarket: z.string(),
      offHoursMode: maybeKnown(z.string()),
      offHoursBand: maybeKnown(z.string()),
      offHoursMaxLeverageBps: z.number().int().positive().nullable(),
      reopensAt: isoTime.nullable(),
      offHoursRule: maybeKnown(z.string()),
    }),
  ),
  // The margin account a market's deployer keeps for it, apart from the main account, and its open interest with the
  // deployer's cap (J-derivatives-27 #7 #8). Absent from an older door: read as not published.
  marginAccount: maybeKnown(z.object({ name: z.string(), collateralAsset: z.string(), marginMode })).optional(),
  openInterest: maybeKnown(z.object({ size: decimalSchema, capSize: decimalSchema.nullable() })).optional(),
  // The latest deployer's halt or split that settled the market's positions, as the venue reports it (J-derivatives-27 #9 #10).
  lastEvent: maybeKnown(
    z.object({
      kind: z.enum(['deployer_halt', 'split']),
      eventAt: isoTime,
      settlementPrice: decimalSchema,
      reopenedAt: isoTime.nullable(),
      splitRatio: z.string().nullable(),
    }),
  ).optional(),
  // The contract strip's figures, each the venue's own or "not published" (J-derivatives-01 #4).
  contractSize: maybeKnown(decimalSchema),
  mark: maybeKnown(decimalSchema),
  funding: maybeKnown(
    z.object({
      rate: signedDecimalSchema,
      intervalSeconds: z.number().int().positive(),
      nextFundingAt: isoTime,
      // What the venue built the rate from, as it publishes them (J-derivatives-08 #1); absent from an older door: not published.
      inputs: maybeKnown(
        z.object({
          premium: signedDecimalSchema,
          interestRate: signedDecimalSchema,
          rateCap: decimalSchema,
          markPrice: decimalSchema,
          indexPrice: decimalSchema,
          rule: maybeKnown(z.string()),
        }),
      ).optional(),
    }),
  ),
  // The prices the venue judges its trigger orders on, and its published index (J-derivatives-03). Absent: none.
  triggerSources: z.array(z.enum(['mark', 'last'])).optional(),
  index: maybeKnown(decimalSchema).optional(),
  // The venue's own self-trade rule (J-cex-spot-03 #8); absent from an older door: read as not published.
  selfTrade: maybeKnown(z.enum(['cancel_resting', 'cancel_new', 'cancel_both'])).optional(),
  // The venue's published margin tiers, and what it takes as margin with each haircut (J-derivatives-02 #2 #3). Absent
  // from an older door: read as not published.
  marginTiers: maybeKnown(
    z.array(
      z.object({
        fromNotional: decimalSchema,
        maxLeverageBps: z.number().int().positive(),
        maintenanceRate: decimalSchema,
        maintenanceDeduction: decimalSchema.optional(),
      }),
    ),
  ).optional(),
  // A perpetual's one published maintenance rate, where the venue publishes no tiers (J-algo-dev-02 #5). Absent: not published.
  maintenanceMarginRate: maybeKnown(decimalSchema).optional(),
  collateral: maybeKnown(z.array(z.object({ asset: z.string(), haircut: maybeKnown(decimalSchema) }))).optional(),
  // The venue's own trading state for the market, null where it reports none, and our listing's routing beside it
  // (J-charts-desk-15 #6: the chart refuses order entry naming either; J-cex-spot-14 #3: limit_only). Absent from an older door: not reported.
  status: z.enum(['trading', 'limit_only', 'halted', 'cancel_only', 'delisted']).nullable().optional(),
  listing: z.object({ routing: z.enum(['show', 'close_only', 'stop']), delisted: z.boolean().optional() }).optional(),
  // J-cex-spot-14 #5 #7: opening window, higher-risk zone + cap, and upcoming platform maintenance window.
  openingWindowEndsAt: isoTime.nullable().optional(),
  zone: z.enum(['higher_risk']).nullable().optional(),
  zoneOrderCap: decimalSchema.nullable().optional(),
  assetClass: z.enum(['crypto', 'equity']).nullable().optional(),
  upcomingMaintenance: venueUpcomingMaintenanceSchema.optional(),
});
export type VenueMarket = z.infer<typeof venueMarketSchema>;
/** One of the venue's published margin tiers (J-derivatives-02 #2). */
export type VenueMarginTier = Extract<NonNullable<VenueMarket['marginTiers']>, { known: true }>['value'][number];
/** One asset the venue takes as margin, with its haircut (J-derivatives-02 #3). */
export type VenueCollateral = Extract<NonNullable<VenueMarket['collateral']>, { known: true }>['value'][number];
export type VenueSelfTradeMode = 'cancel_resting' | 'cancel_new' | 'cancel_both';
/** A perpetual's funding as the venue publishes it (J-derivatives-01 #4). */
export type VenueFunding = Extract<VenueMarket['funding'], { known: true }>['value'];
/** A deployer's halt or a split that settled a market's positions, as the venue reports it (J-derivatives-27 #9 #10). */
export type VenueMarketEvent = Extract<NonNullable<VenueMarket['lastEvent']>, { known: true }>['value'];
/** One owner's balance in a market deployer's own margin account, as the venue reports it (J-derivatives-27 #7). */
export const venueMarketMarginSchema = z.object({
  symbol: z.string(),
  name: z.string(),
  collateralAsset: z.string(),
  marginMode,
  free: decimalSchema,
  locked: decimalSchema,
  total: decimalSchema,
});
export type VenueMarketMargin = z.infer<typeof venueMarketMarginSchema>;
/** The venue's scheduled cancel on one account (J-cex-spot-07): its time, or null, and its last firing. */
export const venueScheduledCancelSchema = z.object({
  cancelsAt: isoTime.nullable(),
  lastFired: z.object({ firedAt: isoTime, canceled: z.number().int().min(0) }).nullable(),
});
export type VenueScheduledCancel = z.infer<typeof venueScheduledCancelSchema>;

/** One statement job on the venue's own records (J-cex-spot-07 #5; svc-trade venue-statements.ts). */
export const venueStatementJobSchema = z.object({
  id: z.string(),
  requestKey: z.string(),
  venueId: z.string(),
  owner: z.string(),
  from: isoTime,
  to: isoTime,
  status: z.enum(['pending', 'finished', 'failed']),
  rows: z
    .object({
      orders: z.number().int(),
      trades: z.number().int(),
      movements: z.number().int(),
      /** Liquidation parts the file lists (J-derivatives-26 #7); null for a job built before they were listed. */
      liquidations: z.number().int().nullable(),
    })
    .nullable(),
  sha256: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: isoTime,
  finishedAt: isoTime.nullable(),
});
export type VenueStatementJob = z.infer<typeof venueStatementJobSchema>;

/**
 * One funding payment on one of the owner's positions, as the venue booked it when it closed a period (J-derivatives-08
 * #3 #4 #5): positive `amount` received, negative paid, in `asset`.
 */
export const venueFundingPaymentSchema = z.object({
  paymentId: z.string(),
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalSchema,
  /** Null where the venue names no mark with the payment (Hyperliquid's `userFunding`). */
  markPrice: decimalSchema.nullable(),
  rate: signedDecimalSchema,
  amount: signedDecimalSchema,
  asset: z.string(),
  periodAt: isoTime,
});
export type VenueFundingPayment = z.infer<typeof venueFundingPaymentSchema>;

/** One of the owner's settlements in a deployer's halt or a split, as the venue records it (J-derivatives-27 #9 #10). */
export const venueSettlementSchema = z.object({
  symbol: z.string(),
  kind: z.enum(['deployer_halt', 'split']),
  side: z.enum(['long', 'short']).nullable(),
  size: decimalSchema,
  price: decimalSchema,
  realisedPnl: signedDecimalSchema,
  cancelledOrders: z.array(z.string().nullable()),
  settledAt: isoTime,
});
export type VenueSettlement = z.infer<typeof venueSettlementSchema>;
/** A stock perpetual's home-market session as the venue publishes it (J-derivatives-27). */
export type VenueSession = Extract<VenueMarket['session'], { known: true }>['value'];

export const venueBestPricesSchema = z.object({ symbol: z.string(), bid: decimalSchema.nullable(), ask: decimalSchema.nullable() });
export type VenueBestPrices = z.infer<typeof venueBestPricesSchema>;
/** The venue's best prices with the owner's market price protection (TRADE_MARKET_SLIPPAGE_CAP_BPS) svc-trade adds: blank is not known. */
export const venueBestPricesReadSchema = asOf(venueBestPricesSchema).extend({
  slippageCapBps: maybeKnown(decimalSchema),
  // The owner's spread limit for a spot market order (J-cex-spot-03 #2); absent from an older door: read as not set.
  spreadLimitBps: maybeKnown(decimalSchema).optional(),
});

// ── The venue's own market data on a market we list (J-cex-spot-01 #5: the spot desk's ticker, book, chart and tape) ──
export const venueLevelSchema = z.object({ price: decimalSchema, amount: decimalSchema });
export const venueBookReadSchema = asOf(
  z.object({
    symbol: z.string(),
    bids: z.array(venueLevelSchema),
    asks: z.array(venueLevelSchema),
    sequence: z.number().int().min(0).optional(),
  }),
).extend({
  test: z.boolean(),
});
export type VenueBookRead = z.infer<typeof venueBookReadSchema>;
export const venuePrintSchema = z.object({
  tradeId: z.string(),
  symbol: z.string(),
  price: decimalSchema,
  amount: decimalSchema,
  takerSide: z.enum(['buy', 'sell']).nullable(),
  tradedAt: isoTime,
});
export type VenuePrint = z.infer<typeof venuePrintSchema>;
export const venueTradesReadSchema = asOf(z.array(venuePrintSchema)).extend({ test: z.boolean() });
export const venueCandleSchema = z.object({
  openAt: isoTime,
  openPrice: decimalSchema,
  highPrice: decimalSchema,
  lowPrice: decimalSchema,
  closePrice: decimalSchema,
  baseVolume: decimalSchema,
});
export type VenueCandle = z.infer<typeof venueCandleSchema>;
export const venueCandlesReadSchema = asOf(z.array(venueCandleSchema)).extend({ test: z.boolean() });

// ── Public venue chart reads (J-charts-desk-01): signed in or signed out, listed markets and their venue candles ──
export const venueChartMarketSchema = z.object({
  symbol: z.string(),
  kind: z.enum(['spot', 'perpetual']),
  baseAsset: z.string(),
  quoteAsset: z.string(),
  tickSize: decimalSchema,
  lotSize: decimalSchema,
  minOrderNotional: decimalSchema.nullable().optional(),
  status: z.enum(['trading', 'limit_only', 'halted', 'cancel_only', 'delisted']).nullable().optional(),
  listing: z.object({ routing: z.enum(['show', 'close_only', 'stop']), delisted: z.boolean().optional() }).optional(),
});
export type VenueChartMarket = z.infer<typeof venueChartMarketSchema>;
export const venueChartMarketsReadSchema = asOf(z.array(venueChartMarketSchema)).extend({
  venueName: z.string(),
  test: z.boolean(),
  intervals: z.array(z.string()),
});
export type VenueChartMarketsRead = z.infer<typeof venueChartMarketsReadSchema>;
export const venueChartCandlesReadSchema = venueCandlesReadSchema.extend({
  depth: z.number().int().positive(),
});
export type VenueChartCandlesRead = z.infer<typeof venueChartCandlesReadSchema>;

/**
 * `/venue/price-history`: a perpetual's mark or index as the venue published it since a time, oldest first, public like
 * the chart (J-charts-desk-01 #6 charts the mark from it). `series: null` with the venue's `reason` when it publishes none.
 */
export const venuePriceSampleSchema = z.object({ sampledAt: isoTime, price: decimalSchema });
export const venuePriceHistoryReadSchema = z.object({
  venueId: z.string(),
  asOf: isoTime,
  symbol: z.string(),
  kind: z.enum(['mark', 'index']),
  series: z.array(venuePriceSampleSchema).nullable(),
  reason: z.string().nullable(),
  test: z.boolean(),
});
export type VenuePriceHistoryRead = z.infer<typeof venuePriceHistoryReadSchema>;

export const venueBalanceSchema = z.object({
  asset: z.string(),
  free: decimalSchema,
  locked: decimalSchema,
  total: decimalSchema,
  /** What holds `locked`, as the venue splits it (J-portfolio-01 #4); absent when the venue reports no split. */
  // J-cex-spot-21 #8: delegated and unstaking are named apart where the account holds any.
  lockedBy: z
    .object({
      inOrders: decimalSchema,
      margin: decimalSchema,
      staked: decimalSchema,
      delegated: decimalSchema.optional(),
      unstaking: decimalSchema.optional(),
    })
    .optional(),
});
export type VenueBalance = z.infer<typeof venueBalanceSchema>;

export const venueOrderOriginSchema = z.enum(['user', 'stop', 'take_profit', 'liquidation', 'adl']);
export type VenueOrderOrigin = z.infer<typeof venueOrderOriginSchema>;

export const venueOrderSchema = z.object({
  venueOrderId: z.string().nullable(),
  venueClientOrderId: z.string().nullable(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  type: z.string(),
  timeInForce,
  price: decimalSchema,
  amount: decimalSchema,
  filled: decimalSchema,
  remaining: decimalSchema,
  averagePrice: decimalSchema.nullable(),
  status: z.string(),
  locked: decimalSchema,
  lockedAsset: z.string(),
  reduceOnly: z.boolean(),
  /** A trigger order's trigger, as the venue reports it (J-cex-spot-06 #6); absent on an ordinary order. */
  trigger: z
    .object({
      price: decimalSchema,
      source: z.string(),
      role: z.string(),
      state: z.enum(['waiting', 'triggered', 'failed']),
      triggeredAt: isoTime.nullable(),
      failure: z.string().nullable(),
    })
    .nullable()
    .optional(),
  /** Why the venue cancelled it, where it says (`position_closed`, `linked`, `scheduled_cancel`, `self_trade`). */
  cancelReason: z.string().nullable().optional(),
  /** Where the order came from (`user`, `stop`, `take_profit`, `liquidation`, `adl`), as the venue reports it (J-derivatives-04 #2). */
  origin: venueOrderOriginSchema.optional(),
  /** The venue's own id for what placed it (e.g. a liquidation part id), when not the person directly. */
  originRef: z.string().nullable().optional(),
  /** The trader's label on this order, when set (J-derivatives-04 #2). */
  label: z.string().nullable().optional(),
});
export type VenueOrder = z.infer<typeof venueOrderSchema>;

/** One page of the venue's own order history (`GET /venue/orders/history`, J-cex-spot-06 #1, J-derivatives-04 #1 #2), newest placed first. */
export const venueHistoryPageSchema = z.object({
  venueId: z.string().optional(),
  venueName: z.string().optional(),
  orders: z.array(z.object({ order: venueOrderSchema, placedAt: isoTime })),
  next: z.string().nullable(),
  asOf: isoTime,
});
export type VenueHistoryPage = z.infer<typeof venueHistoryPageSchema>;
export type VenueHistoryQuery = {
  side?: string;
  status?: string;
  symbol?: string;
  origin?: string;
  label?: string;
  from?: string;
  to?: string;
  limit?: string;
  before?: string;
};

/** Our own record of one venue order (`GET /venue/orders/record`): the amendments the venue accepted, our builder fee, origin and label. */
export const venueOrderRecordSchema = z.object({
  venueName: z.string().optional(),
  placedAt: isoTime.nullable(),
  origin: venueOrderOriginSchema.optional(),
  originRef: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  amendments: z.array(z.object({ actionKey: z.string(), amount: decimalSchema, price: decimalSchema, recordedAt: isoTime })),
  builderFee: z
    .object({ chargedBps: decimalSchema, publishedBps: decimalSchema.nullable(), discountBps: z.number().int().nullable() })
    .nullable(),
});
export type VenueOrderRecord = z.infer<typeof venueOrderRecordSchema>;

/**
 * One order the person's door kept, read back from the venue (`GET /venue/orders`): `origin` is `agent:<keyId>` when their
 * own assistant placed it with its agent key (J-agents-21 #7), and `order` is the venue's record once it accepted it.
 */
export const venueKeptOrderSchema = z.object({
  actionKey: z.string(),
  venueClientOrderId: z.string().nullable(),
  origin: z.string().nullable(),
  state: z.enum(['accepted', 'unknown', 'refused', 'not_sent']),
  order: venueOrderSchema.nullable(),
  asOf: isoTime.nullable(),
});
export type VenueKeptOrder = z.infer<typeof venueKeptOrderSchema>;
export const venueOrderPageSchema = z.object({ orders: z.array(venueKeptOrderSchema), nextCursor: z.string().nullable() });

/** The person's agent accounts (J-agents-21): the wallet that owns each and its venue sub-account. */
export const agentAccountRowSchema = z.object({
  accountId: z.string(),
  status: z.string(),
  owner: z.string(),
  subAccount: z.string().nullable(),
});
export type AgentAccountRow = z.infer<typeof agentAccountRowSchema>;

export const venueFillSchema = z.object({
  fillId: z.string(),
  venueClientOrderId: z.string().nullable(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  price: decimalSchema,
  amount: decimalSchema,
  role: z.enum(['maker', 'taker']),
  venueFee: signedDecimalSchema,
  builderFee: decimalSchema,
  feeAsset: z.string(),
  realisedPnl: signedDecimalSchema.nullable(),
  filledAt: isoTime,
});
export type VenueFill = z.infer<typeof venueFillSchema>;

/** One credit into the account from outside it, as the venue reports it (J-portfolio-06 #3). */
export const venueArrivalSchema = z.object({
  arrivalId: z.string(),
  kind: z.enum(['deposit', 'transfer_in']),
  asset: z.string(),
  amount: decimalSchema,
  arrivedAt: isoTime,
});
export type VenueArrival = z.infer<typeof venueArrivalSchema>;

export const venuePositionSchema = z.object({
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalSchema,
  entryPrice: decimalSchema,
  markPrice: decimalSchema,
  unrealisedPnl: signedDecimalSchema,
  marginMode,
  margin: decimalSchema,
  leverageBps: z.number().int().positive(),
  liquidationPrice: liquidationPriceSchema,
  // The margin the venue requires to keep the position open (J-derivatives-05 #2); absent from an older door: not published.
  maintenanceMargin: maybeKnown(decimalSchema).optional(),
});
export type VenuePosition = z.infer<typeof venuePositionSchema>;

/** What a leverage change would do to the open position's margin, by the venue's own rule (J-derivatives-05 #4). */
export const venueLeverageChangeSchema = z.object({
  symbol: z.string(),
  leverageBps: z.number().int().positive(),
  marginMode,
  maxLeverageBps: z.number().int().positive().nullable(),
  positionSize: decimalSchema,
  marginNow: decimalSchema,
  marginAfter: decimalSchema,
  difference: signedDecimalSchema,
});
export type VenueLeverageChange = z.infer<typeof venueLeverageChangeSchema>;

/** An open isolated position's margin and the venue's own limit for removing it (J-derivatives-06 #2 #3). */
export const venueIsolatedMarginSchema = z.object({
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalSchema,
  margin: decimalSchema,
  minimumMargin: decimalSchema,
  removable: decimalSchema,
  free: decimalSchema,
  asset: z.string(),
  liquidationPrice: liquidationPriceSchema,
  rule: z.string(),
});
export type VenueIsolatedMargin = z.infer<typeof venueIsolatedMarginSchema>;

/** The account's margin as the venue reports it (J-derivatives-06 #1). */
export const venueAccountSummarySchema = z.object({
  asset: z.string(),
  equity: signedDecimalSchema,
  free: decimalSchema,
  usedMargin: decimalSchema,
  maintenanceMargin: decimalSchema,
  marginRatio: maybeKnown(decimalSchema),
  /** The most a withdrawal of `asset` may ask for now, as the venue reports it (J-derivatives-25 #10); absent: it reports none. */
  withdrawable: decimalSchema.optional(),
  /** What the account's cross positions can lose before the venue liquidates them; absent: the venue reports none. */
  crossAvailable: maybeKnown(signedDecimalSchema).optional(),
  /** The account's cross margin as the venue judges it (J-derivatives-26): null with no cross position open. */
  cross: z
    .object({
      state: z.enum(['healthy', 'margin_call']),
      equity: signedDecimalSchema,
      maintenanceMargin: decimalSchema,
      marginRatio: maybeKnown(decimalSchema),
      liquidationEquity: decimalSchema,
      rule: z.string(),
    })
    .nullable()
    .optional(),
  /** The account's margin mode as the venue reports it (J-derivatives-25 #5); absent: it reports none. */
  marginMode: z.enum(['isolated', 'cross']).optional(),
  /** The venue's cross maintenance tiers (J-derivatives-25 #5 #6); known false: not published; absent: it reports none. */
  crossTiers: maybeKnown(
    z.array(z.object({ fromNotional: decimalSchema, maxLeverageBps: z.number().int().positive(), maintenanceRate: decimalSchema })),
  ).optional(),
  /** What the venue counts as the account's cross collateral, each with its haircut and credit value (J-derivatives-25 #7). */
  collateral: maybeKnown(
    z.array(
      z.object({ asset: z.string(), amount: decimalSchema, value: decimalSchema, haircut: decimalSchema, creditValue: decimalSchema }),
    ),
  ).optional(),
  /** The account's buying power as the venue reports it (J-derivatives-25 #7); absent: it reports none. */
  buyingPower: decimalSchema.optional(),
});
export type VenueAccountSummary = z.infer<typeof venueAccountSummarySchema>;

/** The ranges a venue account's value and P&L are read over. */
export const venueHistoryRangeSchema = z.enum(['day', 'week', 'month', 'all']);
export type VenueHistoryRange = z.infer<typeof venueHistoryRangeSchema>;

/** One point of a venue account's series: its time and the venue's own figure then, in the history's asset. */
export const venueHistoryPointSchema = z.object({ at: isoTime, value: signedDecimalSchema });

/**
 * The account's value and its P&L over one range, oldest point first, each series the venue's own or not published
 * (`known: false`, never a zero): the perp desk's account chip and day P&L.
 */
export const venueAccountHistorySchema = z.object({
  range: venueHistoryRangeSchema,
  asset: z.string(),
  accountValue: maybeKnown(z.array(venueHistoryPointSchema)),
  pnl: maybeKnown(z.array(venueHistoryPointSchema)),
});
export type VenueAccountHistory = z.infer<typeof venueAccountHistorySchema>;

/**
 * The account's mode as the venue reports it (J-derivatives-29): `null` where it does not report it; in standard mode
 * its spot and perps balances apart; the day's action count against the mode's limit (`dailyLimit` null: none).
 */
export const venueAccountModeSchema = z.object({
  mode: z.enum(['standard', 'unified', 'portfolio_margin']).nullable(),
  spot: z.array(venueBalanceSchema).nullable(),
  perps: z.array(venueBalanceSchema).nullable(),
  actions: z.object({ usedToday: z.number().int().nonnegative(), dailyLimit: z.number().int().positive().nullable() }).nullable(),
  /** The venue's portfolio-margin rule and this account against it, its own figures (J-derivatives-25 #13 #14); absent: none. */
  portfolioMargin: z
    .object({
      rule: z.string(),
      minAccountValue: decimalSchema.nullable(),
      asset: z.string(),
      accountValue: decimalSchema.nullable(),
      blocking: z.array(z.string()),
      eligible: z.boolean(),
    })
    .nullable()
    .optional(),
});
export type VenueAccountModeRead = z.infer<typeof venueAccountModeSchema>;
export type VenueAccountMode = NonNullable<VenueAccountModeRead['mode']>;

/** The position mode the account holds one perpetual in, as the venue reports it (J-derivatives-05 #3). */
export const venuePositionModeSchema = z.enum(['one_way', 'hedge']);
export type VenuePositionMode = z.infer<typeof venuePositionModeSchema>;

/**
 * One vault the venue lists (J-derivatives-31 #1): its lock-up in seconds, the leader's profit share in basis points, what
 * it holds and its past return over `days` (basis points, negative a loss); each `null` where the venue does not publish it.
 */
export const venueVaultSchema = z.object({
  address: z.string(),
  name: z.string(),
  kind: z.enum(['protocol', 'user']),
  leader: z.string().nullable(),
  asset: z.string(),
  lockUpSeconds: z.number().int().nonnegative().nullable(),
  profitShareBps: z.number().int().nonnegative().max(10_000).nullable(),
  vaultValue: decimalSchema.nullable(),
  pastReturn: z.object({ bps: z.number().int(), days: z.number().int().positive() }).nullable(),
});
export type VenueVault = z.infer<typeof venueVaultSchema>;

/**
 * The account's vault positions with their lock-up ends, its account value as the venue counts it (vault balances
 * included; `null` where it publishes none), and its vault transfers, newest first (J-derivatives-31 #2 #3 #5).
 */
export const venueVaultHoldingsSchema = z.object({
  positions: z.array(z.object({ vault: z.string(), name: z.string(), asset: z.string(), equity: decimalSchema, lockUpEndsAt: isoTime })),
  accountValue: z.object({ asset: z.string(), amount: decimalSchema }).nullable(),
  transfers: z.array(
    z.object({
      vault: z.string(),
      direction: z.enum(['deposit', 'withdraw']),
      amount: decimalSchema,
      creditedAmount: decimalSchema,
      leaderShare: decimalSchema.nullable(),
      transferredAt: isoTime,
      nonce: z.string(),
    }),
  ),
});
export type VenueVaultHoldings = z.infer<typeof venueVaultHoldingsSchema>;

/**
 * The venue's staking terms (J-cex-spot-21 #1): its validators with their commission (basis points), stake and status, its
 * yearly reward rate (basis points), discount tiers, delegation lock-up, unstaking queue and pending limit; each `null`
 * where the venue does not publish it.
 */
export const venueStakingSchema = z.object({
  asset: z.string(),
  validators: z.array(
    z.object({
      address: z.string(),
      name: z.string(),
      commissionBps: z.number().int().nonnegative().max(10_000).nullable(),
      totalStake: decimalSchema.nullable(),
      status: z.enum(['active', 'jailed', 'inactive']),
    }),
  ),
  rewardRateBps: z.number().int().nonnegative().nullable(),
  discountTiers: z
    .array(z.object({ name: z.string(), fromStaked: decimalSchema, discountBps: z.number().int().nonnegative().max(10_000) }))
    .nullable(),
  delegationLockUpSeconds: z.number().int().nonnegative().nullable(),
  unstakingQueueSeconds: z.number().int().nonnegative().nullable(),
  maxPendingWithdrawals: z.number().int().positive().nullable(),
});
export type VenueStaking = z.infer<typeof venueStakingSchema>;

/** The account's staking (J-cex-spot-21 #2 #3 #6 #7 #8): balance, delegations, queued and arrived withdrawals, rewards. */
export const venueStakingAccountSchema = z.object({
  asset: z.string(),
  staked: decimalSchema,
  delegations: z.array(z.object({ validator: z.string(), name: z.string(), amount: decimalSchema, lockUpEndsAt: isoTime })),
  pending: z.array(z.object({ amount: decimalSchema, requestedAt: isoTime, arrivesAt: isoTime, nonce: z.string() })),
  arrived: z.array(z.object({ amount: decimalSchema, requestedAt: isoTime, arrivedAt: isoTime, nonce: z.string() })),
  rewards: z.object({
    total: decimalSchema,
    recent: z.array(z.object({ validator: z.string(), amount: decimalSchema, rewardedAt: isoTime })),
  }),
});
export type VenueStakingAccount = z.infer<typeof venueStakingAccountSchema>;

/** One part of a liquidation the venue carried out, with its own id, size, price and fee. */
export const venueLiquidationPartSchema = z.object({
  partId: z.string(),
  size: decimalSchema,
  price: decimalSchema,
  fee: decimalSchema,
  feeAsset: z.string(),
  liquidatedAt: isoTime,
});
/** One liquidation of one position, every part listed (J-derivatives-07 #2). */
export const venueLiquidationSchema = z.object({
  liquidationId: z.string(),
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  state: z.enum(['in_progress', 'done']),
  parts: z.array(venueLiquidationPartSchema),
  startedAt: isoTime,
});
export type VenueLiquidation = z.infer<typeof venueLiquidationSchema>;
/** A position's liquidation state on one market and the venue's price and fee rules (J-derivatives-07 #1 #3). */
export const venueLiquidationStatusSchema = z.object({
  symbol: z.string(),
  state: z.enum(['none', 'in_progress', 'done']),
  liquidationId: z.string().nullable(),
  priceRule: z.string(),
  feeRule: z.string().nullable(),
});
export type VenueLiquidationStatus = z.infer<typeof venueLiquidationStatusSchema>;
/** The venue's insurance fund, or not published (J-derivatives-07 #4). */
export const venueInsuranceFundSchema = asOf(
  maybeKnown(z.object({ name: z.string(), asset: z.string(), balance: decimalSchema, whereToRead: z.string(), rule: z.string() })),
).extend({ venueName: z.string() });
export type VenueInsuranceFund = z.infer<typeof venueInsuranceFundSchema>;
/** The venue's auto-deleveraging rules and this person's acknowledged version (J-derivatives-07 #5). */
export const venueAdlDisclosureSchema = z.object({
  venueId: z.string(),
  venueName: z.string(),
  asOf: isoTime,
  rules: z.object({ version: z.string(), text: z.string() }).nullable(),
  acknowledged: z.boolean(),
  acknowledgedVersion: z.string().nullable(),
  acknowledgedAt: isoTime.nullable(),
});
export type VenueAdlDisclosure = z.infer<typeof venueAdlDisclosureSchema>;
/** One auto-deleveraging of the person's position, with the venue's notice (J-derivatives-07 #6). */
export const venueDeleverageSchema = z.object({
  adlId: z.string(),
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalSchema,
  price: decimalSchema,
  realisedPnl: signedDecimalSchema,
  notice: z.string(),
  deleveragedAt: isoTime,
});
export type VenueDeleverage = z.infer<typeof venueDeleverageSchema>;
/** One public liquidation or auto-deleveraging alert: no account in it (J-derivatives-07 #7). */
export const venueLiquidationAlertSchema = z.object({
  kind: z.enum(['liquidation', 'deleverage']),
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalSchema,
  price: decimalSchema,
  alertedAt: isoTime,
});
export type VenueLiquidationAlert = z.infer<typeof venueLiquidationAlertSchema>;

export const venueWithdrawalSchema = z.object({
  nonce: z.string(),
  asset: z.string(),
  amount: decimalSchema,
  destination: z.string(),
  status: z.enum(['pending', 'done', 'failed']),
  fee: maybeKnown(decimalSchema),
  /** The network fee taken from what arrives (the contract's `UserVenueWithdrawal.networkFee`); "not known", never 0. */
  networkFee: maybeKnown(decimalSchema),
});
export type VenueWithdrawal = z.infer<typeof venueWithdrawalSchema>;

export const venueLeverageSchema = z.object({ symbol: z.string(), leverageBps: z.number().int().positive(), marginMode });
export type VenueLeverage = z.infer<typeof venueLeverageSchema>;

export const assetAmount = z.object({ asset: z.string(), amount: signedDecimalSchema });
/** The venue's maker and taker rates in bps (J-cex-spot-10); a maker rate below zero is the venue's rebate. */
export const feeRatesSchema = z.object({ makerFeeBps: maybeKnown(signedDecimalSchema), takerFeeBps: maybeKnown(signedDecimalSchema) });
export type VenueFeeRates = z.infer<typeof feeRatesSchema>;
export const feeTiersSchema = z.object({
  tiers: z.array(z.object({ name: z.string(), fromVolume: decimalSchema, spot: feeRatesSchema, perpetual: feeRatesSchema })).nullable(),
  volumeAsset: z.string(),
  volumeDays: z.number().int().positive(),
});
export type VenueFeeTiers = z.infer<typeof feeTiersSchema>;
/** `GET /venue/fees` (J-cex-spot-10 #2): the venue's tiers, each listed market's rates and builder-fee cap, and ours. */
export const venuePublicFeesSchema = asOf(
  z.object({
    venue: z.object({ id: z.string(), displayName: z.string() }),
    schedule: feeTiersSchema,
    markets: z.array(
      z.object({
        symbol: z.string(),
        kind: z.enum(['spot', 'perpetual']),
        makerFeeBps: maybeKnown(signedDecimalSchema),
        takerFeeBps: maybeKnown(signedDecimalSchema),
        builderFeeCapBps: maybeKnown(decimalSchema),
        builderFeeBps: maybeKnown(decimalSchema),
      }),
    ),
    /**
     * What a USDC withdrawal to the trader's wallet costs, as the venue publishes it; `null`: it publishes none.
     * Absent: a service from before the field, so the page lists nothing rather than "not published".
     */
    withdrawal: z
      .object({
        asset: z.string(),
        fee: maybeKnown(decimalSchema),
        networkFee: maybeKnown(decimalSchema),
        arrivalSeconds: z.number().int().nonnegative().nullable(),
      })
      .nullable()
      .optional(),
    test: z.boolean(),
  }),
);
export type VenuePublicFees = z.infer<typeof venuePublicFeesSchema>;
/**
 * `GET /venue/market-states` (J-cex-spot-14 #1 #2), signed in or not: each market we show, with the venue's own trading
 * state (`null`: the venue reports none) and session as it reports them, and our listing beside them. `asOf` is the
 * venue read's time.
 */
export const venueMarketStateSchema = z.object({
  symbol: z.string(),
  kind: z.enum(['spot', 'perpetual']),
  baseAsset: z.string(),
  quoteAsset: z.string(),
  tickSize: decimalSchema,
  lotSize: decimalSchema,
  status: venueMarketSchema.shape.status.unwrap(),
  session: venueMarketSchema.shape.session,
  listing: z.object({
    opensAt: isoTime,
    delistsAt: isoTime.nullable(),
    routing: z.enum(['show', 'close_only', 'stop']),
    open: z.boolean(),
    delisted: z.boolean(),
  }),
  openingWindowEndsAt: isoTime.nullable().optional(),
  zone: z.enum(['higher_risk']).nullable().optional(),
  zoneOrderCap: decimalSchema.nullable().optional(),
  assetClass: z.enum(['crypto', 'equity']).nullable().optional(),
  upcomingMaintenance: venueUpcomingMaintenanceSchema.optional(),
  /**
   * A perpetual's facts as the venue publishes them, each absent (or null) until a read carries it; the markets list then
   * shows "—", never a made-up figure. `maxLeverage` is a multiple ("40"), `funding1h` the hourly funding rate as a ratio
   * ("0.000012"), `openInterest` the open contracts' value in the quote asset.
   */
  maxLeverage: decimalSchema.nullable().optional(),
  funding1h: signedDecimalSchema.nullable().optional(),
  openInterest: decimalSchema.nullable().optional(),
});
export type VenueMarketState = z.infer<typeof venueMarketStateSchema>;
export const venueMarketStatesSchema = asOf(
  z.object({
    venue: z.object({ id: z.string(), displayName: z.string() }),
    markets: z.array(venueMarketStateSchema),
    test: z.boolean(),
    label: z.literal('TEST').optional(),
  }),
);
export type VenueMarketStates = z.infer<typeof venueMarketStatesSchema>;

/** Public venue market analytics (J-cex-spot-14 #9): computed on read from the venue's public trade tape. */
export const venueAnalyticsReadSchema = marketAnalyticsSchema.extend({
  venueId: z.string(),
  asOf: isoTime,
  test: z.boolean(),
});
export type VenueAnalyticsRead = z.infer<typeof venueAnalyticsReadSchema>;

/**
 * Public venue ticker row (J-cex-spot-14 #8): a spot market's last print and best prices from the venue's own tape and
 * book, and its day's high, low and volumes as the venue publishes them (never summed from a tape), with
 * `open` 24 hours ago and the last print's move since as `change` and the ratio `changePct`; a perpetual's from the venue's own published prices (`mark`, its
 * oracle `index`, the same `open`, and the mark's move since), with no last print. A figure the venue does not publish is null.
 */
export const venueTickerRowSchema = z.object({
  symbol: z.string(),
  last: decimalSchema.nullable(),
  high: decimalSchema.nullable(),
  low: decimalSchema.nullable(),
  baseVolume: decimalSchema.nullable(),
  quoteVolume: decimalSchema.nullable(),
  bid: decimalSchema.nullable(),
  ask: decimalSchema.nullable(),
  spread: decimalSchema.nullable(),
  mark: decimalSchema.nullable().optional(),
  index: decimalSchema.nullable().optional(),
  open: decimalSchema.nullable().optional(),
  change: signedDecimalSchema.nullable().optional(),
  changePct: signedDecimalSchema.nullable().optional(),
});
export type VenueTickerRow = z.infer<typeof venueTickerRowSchema>;
export const venueTickersReadSchema = asOf(z.record(z.string(), venueTickerRowSchema)).extend({ test: z.boolean() });
export type VenueTickersRead = z.infer<typeof venueTickersReadSchema>;

/** Public venue spread row (J-cex-spot-14 #8): exact best ask minus best bid (or null when a side is empty). */
export const venueSpreadRowSchema = z.object({
  symbol: z.string(),
  bid: decimalSchema.nullable(),
  ask: decimalSchema.nullable(),
  spread: decimalSchema.nullable(),
});
export type VenueSpreadRow = z.infer<typeof venueSpreadRowSchema>;
export const venueSpreadsReadSchema = asOf(z.array(venueSpreadRowSchema)).extend({ test: z.boolean() });
export type VenueSpreadsRead = z.infer<typeof venueSpreadsReadSchema>;
/** One fee the venue publishes beside its trading fees (J-derivatives-12 #2), in bps of what it is charged on. */
export const venueOtherFeeSchema = z.object({
  kind: z.enum(['settlement', 'liquidation', 'other']),
  name: z.string(),
  symbol: z.string().nullable(),
  feeBps: decimalSchema,
  rule: z.string(),
});
export type VenueOtherFee = z.infer<typeof venueOtherFeeSchema>;
/** `GET /venue/fee-tier` (J-cex-spot-10 #6): the account's tier, counted volume and rates as the venue reports them. */
export const venueFeeTierSchema = asOf(
  z.object({
    schedule: feeTiersSchema,
    // J-derivatives-12 #2: the venue's settlement and other fees; absent or null where it publishes none.
    otherFees: z.array(venueOtherFeeSchema).nullable().optional(),
    account: z
      .object({
        tierName: z.string().nullable(),
        volume: maybeKnown(decimalSchema),
        spot: feeRatesSchema,
        perpetual: feeRatesSchema,
        tierUpdatedAt: isoTime.nullable(),
        // J-cex-spot-21 #4: the venue's staking discount on its own fee, with each market's venue rates before and after.
        stakingDiscount: z
          .object({
            asset: z.string(),
            countedStake: decimalSchema,
            tierName: z.string().nullable(),
            discountBps: z.number().int().nonnegative().max(10_000),
            markets: z.array(
              z.object({ symbol: z.string(), kind: z.enum(['spot', 'perpetual']), before: feeRatesSchema, after: feeRatesSchema }),
            ),
          })
          .nullable()
          .optional(),
      })
      .nullable(),
  }),
).and(z.object({ test: z.boolean() }));
export type VenueFeeTier = z.infer<typeof venueFeeTierSchema>;
export const venuePreviewSchema = z.object({
  symbol: z.string(),
  kind: z.enum(['spot', 'perpetual']),
  lock: assetAmount,
  role: z.enum(['maker', 'taker']),
  venueFee: maybeKnown(assetAmount),
  builderFee: maybeKnown(assetAmount),
  // Our builder fee rate in bps in force for this order's market and side (the schedule version in force, before any
  // per-order discount, so one wallet approval covers both discounted and normal orders); null when it carries none
  // (a spot buy). Absent from an older door.
  builderFeeBps: decimalSchema.nullable().optional(),
  // The venue's rates for this account on this market, from the preview itself (J-cex-spot-10 #1).
  rates: feeRatesSchema.optional(),
  // What lowered our builder fee on this order (J-campaigns-09 #2): a fee-saver coupon or the rank, the larger of the two.
  feeDiscount: z
    .union([
      z.object({ source: z.literal('coupon'), bps: z.number().int(), code: z.string(), voucherId: z.string() }),
      z.object({ source: z.literal('rank'), bps: z.number().int() }),
    ])
    .nullable()
    .optional(),
  // What fills now against the venue's book, and at what average price (the venue's word; not a quote).
  fill: maybeKnown(z.object({ amount: decimalSchema, averagePrice: decimalSchema.nullable() })).optional(),
  perpetual: z
    .object({
      leverageBps: z.number().int().positive(),
      marginMode,
      initialMargin: maybeKnown(decimalSchema),
      liquidationPrice: liquidationPriceSchema,
      riskTier: z
        .object({
          current: z.number().int().positive().nullable(),
          projected: z.number().int().positive(),
          maxLeverageBps: z.number().int().positive(),
          maintenanceRate: decimalSchema,
          confirmRequired: z.boolean(),
        })
        .nullable()
        .optional(),
    })
    .nullable(),
});
export type VenuePreview = z.infer<typeof venuePreviewSchema>;

export const health = z.object({ state: z.enum(['up', 'down']), since: isoTime, reason: z.string().nullable(), checkedAt: isoTime });
export type VenueHealth = z.infer<typeof health>;
export const level = z.object({ price: decimalSchema, amount: decimalSchema });
export const marketVenueSchema = z.object({
  venueId: z.string().nullable(),
  displayName: z.string().nullable(),
  test: z.boolean(),
  health,
  listed: z.boolean().nullable(),
  market: z
    .object({
      kind: z.enum(['spot', 'perpetual']),
      baseAsset: z.string(),
      quoteAsset: z.string(),
      makerFeeBps: maybeKnown(decimalSchema),
      takerFeeBps: maybeKnown(decimalSchema),
      lotSize: decimalSchema,
      tickSize: decimalSchema,
    })
    .nullable(),
  book: z
    .object({ venueId: z.string(), asOf: isoTime, value: z.object({ symbol: z.string(), bids: z.array(level), asks: z.array(level) }) })
    .nullable(),
  builderFee: z
    .union([
      z.object({ published: z.literal(false) }),
      z.object({ published: z.literal(true), carries: z.literal(false) }),
      z.object({ published: z.literal(true), carries: z.literal(true), feeBps: decimalSchema }),
    ])
    .nullable(),
  account: z.enum(['signable', 'connect', 'unknown']),
});
export type MarketVenue = z.infer<typeof marketVenueSchema>;
export const marketVenuesSchema = z.object({ symbol: z.string(), venues: z.array(marketVenueSchema), at: isoTime });

export const cost = z.object({
  venueId: z.string(),
  fillsNow: decimalSchema.nullable(),
  averagePrice: decimalSchema.nullable(),
  fillsWhole: z.boolean(),
  notional: decimalSchema,
  knownFees: decimalSchema,
  total: signedDecimalSchema,
  unknownFees: z.array(z.enum(['venue_fee', 'builder_fee'])),
});
export type RouteCost = z.infer<typeof cost>;
export const shownBest = level.nullable();
export const routePreviewSchema = z.object({
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  amount: decimalSchema,
  quoteAsset: z.string().nullable(),
  chosen: z
    .object({
      venueId: z.string(),
      displayName: z.string(),
      test: z.boolean(),
      shownBest,
      preview: z.object({ venueId: z.string(), asOf: isoTime, value: venuePreviewSchema }),
      cost,
    })
    .nullable(),
  others: z.array(cost.extend({ displayName: z.string(), shownBest })),
  excluded: z.array(z.object({ venueId: z.string().nullable(), displayName: z.string().nullable(), code: z.string(), detail: z.string() })),
  reason: z.enum(['only_venue', 'fills_whole', 'lowest_cost', 'fills_most', 'tie_by_id', 'no_signable_venue_up']),
  at: isoTime,
});
export type RoutePreview = z.infer<typeof routePreviewSchema>;

/** The venue's own answer for one order of orders signed together (J-derivatives-03 #9). */
export const legOutcome = z.union([
  z.object({
    definite: z.literal(true),
    accepted: z.literal(true),
    venueRef: z.string().nullable(),
    order: venueOrderSchema.nullable(),
    asOf: isoTime,
  }),
  z.object({ definite: z.literal(true), accepted: z.literal(false), refusal: refusalSchema, asOf: isoTime }),
]);
export type VenueLegOutcome = z.infer<typeof legOutcome>;

export const orderOutcome = z.union([
  z.object({
    definite: z.literal(true),
    accepted: z.literal(true),
    venueRef: z.string().nullable(),
    order: venueOrderSchema.nullable(),
    /** Orders signed together: each order's own answer, in the order sent. */
    legs: z.array(legOutcome).optional(),
    asOf: isoTime,
  }),
  z.object({ definite: z.literal(true), accepted: z.literal(false), refusal: refusalSchema, asOf: isoTime }),
  z.object({ definite: z.literal(false), reason: z.enum(['timeout', 'connection_lost', 'venue_error_after_send', 'already_submitted']) }),
]);
export type VenueOutcome = z.infer<typeof orderOutcome>;

/** The wallet's payload, passed through as the door sent it (the venue rebuilds and checks it at submit). */
export const typedDataSchema = z.object({
  domain: z.record(z.string(), z.unknown()),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  message: z.record(z.string(), z.unknown()),
});

export const preparedAnswerSchema = z.object({
  actionKey: z.string(),
  prepared: z.object({
    venueId: z.string(),
    signer: z.object({ role: z.enum(['owner', 'agent']), address: z.string() }),
    nonce: z.string(),
    venueClientOrderId: z.string().nullable(),
    typedData: typedDataSchema,
    digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  }),
  reused: z.boolean(),
  signed: z.boolean(),
  lastOutcome: orderOutcome.nullable(),
});
export type PreparedAnswer = z.infer<typeof preparedAnswerSchema>;

export const submitAnswerSchema = z.object({
  actionKey: z.string(),
  outcome: orderOutcome,
  readBack: z
    .union([
      z.object({ venueClientOrderId: z.string() }),
      z.object({ venueClientOrderIds: z.array(z.string()) }),
      z.object({ nonce: z.string() }),
    ])
    .nullable(),
});
export type SubmitAnswer = z.infer<typeof submitAnswerSchema>;
export const PROTECTION_KINDS = ['take_profit', 'stop_loss', 'stop_market', 'stop_limit', 'trailing_stop'] as const;
export type ProtectionKind = (typeof PROTECTION_KINDS)[number];
export const PROTECTION_SOURCES = ['mark', 'last', 'index'] as const;
export type ProtectionSource = (typeof PROTECTION_SOURCES)[number];

export const protectionViewSchema = z.object({
  id: z.string(),
  kind: z.enum(PROTECTION_KINDS),
  role: z.enum(['take_profit', 'stop_loss']),
  restsOn: z.enum(['venue', 'engine']),
  label: z.string(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  quantity: decimalSchema,
  triggerSource: z.enum(PROTECTION_SOURCES),
  triggerPrice: decimalSchema.nullable(),
  limitPrice: decimalSchema.nullable(),
  trailingDistance: decimalSchema.nullable(),
  currentTrigger: decimalSchema.nullable(),
  status: z.enum(['armed', 'triggered', 'filled', 'failed', 'cancelled']),
  failure: z.string().nullable(),
  cancelReason: z.string().nullable(),
  venueOrderId: z.string().nullable(),
  venueClientOrderId: z.string().nullable(),
  parentClientOrderId: z.string().nullable(),
  agentPermission: z.object({ agentAddress: z.string() }).nullable(),
  clientOrderId: z.string(),
  actionKey: z.string().nullable(),
  /**
   * When our record of it was stored (the order signed for the venue, or the engine's stop armed); `null` where no record
   * says. The desk reads it to tell a stop the open position had from one an earlier position had.
   */
  placedAt: isoTime.nullable(),
});
export type ProtectionView = z.infer<typeof protectionViewSchema>;

export const protectionCreatedSchema = z.union([
  z.object({ restsOn: z.literal('venue'), actionKey: z.string(), prepared: preparedAnswerSchema.shape.prepared, reused: z.boolean() }),
  z.object({ restsOn: z.literal('engine'), protection: protectionViewSchema }),
  z.object({ restsOn: z.literal('entry'), id: z.string() }),
]);
export type ProtectionCreated = z.infer<typeof protectionCreatedSchema>;

export const protectionAgentSchema = z.object({
  agentAddress: z.string(),
  agentName: z.string(),
  approved: z.boolean(),
  validUntil: z.string().nullable(),
  renewBefore: z.string().nullable().optional(),
  needsRenewal: z.boolean().optional(),
  activeUses: z.number().int().nonnegative().optional(),
  revokePending: z.boolean().optional(),
});
export type ProtectionAgent = z.infer<typeof protectionAgentSchema>;

export const agentRevokeAnswerSchema = z.object({
  revoked: z.literal(true),
  agentAddress: z.string().nullable(),
  revoke: preparedAnswerSchema.nullable(),
});
export type AgentRevokeAnswer = z.infer<typeof agentRevokeAnswerSchema>;

/**
 * `POST /api/v1/venue/protections/breakeven` (svc-trade src/venue/protections.ts `breakeven`): the fee-adjusted
 * breakeven of the open perp position on `symbol`, and the actions to sign and send through `/api/v1/venue/submit`, in
 * order, that leave exactly one reduce-only stop resting there. `next: 'call_again'`: send these, then call again for
 * the new stop.
 */
export const breakevenAnswerSchema = z.object({
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  quantity: decimalSchema,
  entryPrice: decimalSchema,
  openingFees: signedDecimalSchema,
  closeFeeBps: decimalSchema,
  exactPrice: decimalSchema,
  triggerPrice: decimalSchema,
  steps: z.array(
    z.object({
      does: z.enum(['place_stop', 'cancel_stop']),
      actionKey: z.string(),
      prepared: preparedAnswerSchema.shape.prepared,
      reused: z.boolean(),
    }),
  ),
  replaces: z.array(z.string()),
  next: z.enum(['call_again', 'done']),
});
export type BreakevenAnswer = z.infer<typeof breakevenAnswerSchema>;

/** One press of "move my stop to breakeven": a fresh `clientOrderId` per press; `signer` as on a protection. */
export interface BreakevenRequest {
  owner: string;
  symbol: string;
  clientOrderId: string;
  signer?: { role: 'owner' | 'agent'; address: string };
}

/**
 * `POST /api/v1/venue/protections/move` (svc-trade src/venue/protections.ts `move`, J-derivatives-32): the next action
 * that moves a resting stop or take profit to `triggerPrice`, to sign and send through `/api/v1/venue/submit`; while
 * `next` is `call_again`, the same request is made again once it is taken.
 */
export const triggerMoveAnswerSchema = z.object({
  symbol: z.string(),
  venueClientOrderId: z.string(),
  role: z.enum(['take_profit', 'stop_loss']),
  from: decimalSchema,
  triggerPrice: decimalSchema,
  price: decimalSchema,
  actionKey: z.string(),
  prepared: preparedAnswerSchema.shape.prepared,
  reused: z.boolean(),
  // The move in place; or, on a venue that moves none in place, the new order placed, then (on the next call) the old
  // one cancelled.
  does: z.enum(['move', 'place', 'cancel']),
  next: z.enum(['call_again', 'done']),
});
export type TriggerMoveAnswer = z.infer<typeof triggerMoveAnswerSchema>;

/** One drag of a stop or target line: the resting order by the venue's client id, and the trigger it moves to. */
export interface TriggerMoveRequest {
  owner: string;
  symbol: string;
  venueClientOrderId: string;
  triggerPrice: string;
  signer?: { role: 'owner' | 'agent'; address: string };
}

/** One protection to arm: only the price fields its kind takes are sent. Amounts are decimal strings. */
export interface ProtectionRequest {
  owner: string;
  symbol: string;
  kind: ProtectionKind;
  side: 'buy' | 'sell';
  quantity: string;
  triggerPrice?: string;
  limitPrice?: string;
  trailingDistance?: string;
  triggerSource: ProtectionSource;
  clientOrderId: string;
  /** The entry order's own client order key, for a take profit or stop loss attached to it. */
  attachTo?: string;
  /**
   * A stop move: the venue's client id of the resting stop or take profit of the same role this one replaces. The new one
   * is placed while the old one still rests, and the old one is cancelled once the venue took it, so a move never leaves
   * the position unprotected; the one-whole-close rule judges the new one without the one it replaces.
   */
  replaces?: string;
  /**
   * Who signs a trigger order that rests on the venue: the owner's wallet when absent, or the trading session's key on a
   * venue whose trades only a session key signs (status `tradesSignedBy: session_key`).
   */
  signer?: { role: 'owner' | 'agent'; address: string };
}

export const SPOT_CONDITIONAL_KINDS = ['stop_limit', 'stop_market', 'oco', 'bracket', 'oto'] as const;
export type SpotConditionalKind = (typeof SPOT_CONDITIONAL_KINDS)[number];
/**
 * Every kind our engine keeps: the conditional kinds, and a good-till-date order (J-cex-spot-03 #7), which the desk's
 * own ticket places (the person's limit on the venue, cancelled by our engine at its expiry).
 */
export const SPOT_ORDER_KINDS = [...SPOT_CONDITIONAL_KINDS, 'gtd'] as const;
export type SpotOrderKind = (typeof SPOT_ORDER_KINDS)[number];
export const SPOT_LEG_ROLES = ['stop', 'take_profit', 'stop_loss', 'entry', 'close'] as const;
export type SpotLegRole = (typeof SPOT_LEG_ROLES)[number];

export const spotLegSchema = z.object({
  role: z.enum(SPOT_LEG_ROLES),
  side: z.enum(['buy', 'sell']),
  type: z.enum(['limit', 'market']),
  price: decimalSchema.nullable(),
  triggerPrice: decimalSchema.nullable(),
  quantity: decimalSchema,
  restsOn: z.enum(['venue', 'engine']),
  signedBy: z.enum(['wallet', 'agent']),
  status: z.enum(['waiting', 'armed', 'triggered', 'open', 'partially_filled', 'filled', 'cancelled', 'failed']),
  orderKey: z.string().nullable(),
  venueClientOrderId: z.string().nullable(),
  filled: decimalSchema.nullable(),
  locked: decimalSchema.nullable(),
  lockedAsset: z.string().nullable(),
  linkedTo: z.enum(SPOT_LEG_ROLES).nullable(),
});
export type SpotLegView = z.infer<typeof spotLegSchema>;

export const spotConditionalSchema = z.object({
  id: z.string(),
  clientOrderId: z.string(),
  kind: z.enum(SPOT_ORDER_KINDS),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  quantity: decimalSchema,
  status: z.enum(['entry', 'placing', 'open', 'armed', 'firing', 'cancelling', 'fired', 'filled', 'failed', 'cancelled', 'expired']),
  restsOn: z.literal('engine'),
  label: z.string(),
  agentPermission: z.object({ agentAddress: z.string() }),
  triggerSource: z.literal('last'),
  triggerPrice: decimalSchema.nullable(),
  limitPrice: decimalSchema.nullable(),
  takeProfitPrice: decimalSchema.nullable(),
  entryPrice: decimalSchema.nullable(),
  entryTif: z.enum(['GTC', 'IOC']).nullable(),
  closePrice: decimalSchema.nullable(),
  exitQuantity: decimalSchema.nullable(),
  /** A good-till-date order's expiry (ISO), when our engine cancels it on the venue; null for every other kind. */
  expireAt: z.string().nullable(),
  referencePrice: decimalSchema.nullable(),
  failure: z.string().nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.string(),
  legs: z.array(spotLegSchema),
});
export type SpotConditionalView = z.infer<typeof spotConditionalSchema>;

export const spotConditionalCreatedSchema = z.union([
  z.object({ restsOn: z.literal('venue'), actionKey: z.string(), prepared: preparedAnswerSchema.shape.prepared, reused: z.boolean() }),
  z.object({
    restsOn: z.literal('engine'),
    conditional: spotConditionalSchema,
    reused: z.boolean(),
    entry: preparedAnswerSchema.nullable(),
  }),
]);
export type SpotConditionalCreated = z.infer<typeof spotConditionalCreatedSchema>;

export const spotFeeLegSchema = z.object({
  role: z.enum(SPOT_LEG_ROLES),
  side: z.enum(['buy', 'sell']),
  liquidity: z.enum(['maker', 'taker']),
  price: decimalSchema,
  quantity: decimalSchema,
  venueFeeBps: decimalSchema.nullable(),
  builderFeeBps: decimalSchema.nullable(),
  feeAsset: z.string(),
  estimatedFee: decimalSchema.nullable(),
});
export type SpotFeeLeg = z.infer<typeof spotFeeLegSchema>;
/** J-derivatives-01 #2: one perpetual open or blocked for this account, with every reason (svc-trade venue-gated-list.ts). */
export const venueGatedContractSchema = z.object({
  symbol: z.string(),
  open: z.boolean(),
  code: z.string().nullable(),
  message: z.string().nullable(),
  blockers: z.array(z.object({ code: z.string(), message: z.string() })),
});
export type VenueGatedContract = z.infer<typeof venueGatedContractSchema>;

/** J-derivatives-12 #5: the perpetuals this account is eligible for, or none with the reason (svc-trade venue-eligibility.ts). */
export const venueEligibleSchema = z.object({
  level: z.enum(['basic', 'full', 'institutional']).nullable(),
  reason: z.object({ code: z.string(), message: z.string() }).nullable(),
  instruments: z.array(z.object({ symbol: z.string(), settleAsset: z.string(), maxLeverageBps: z.number().int().positive().nullable() })),
});
export type VenueEligible = z.infer<typeof venueEligibleSchema>;

/** J-derivatives-12 #4: our builder fee on one fill of the person's own orders, and the ledger transaction it posted. */
export const venueBuilderFeeRowSchema = z.object({
  fillId: z.string(),
  amount: decimalSchema,
  asset: z.string(),
  filledAt: isoTime,
  status: z.enum(['posted', 'refused', 'not_our_order']),
  refusalCode: z.string().nullable(),
  ledgerTxId: z.string().nullable(),
});
export type VenueBuilderFeeRow = z.infer<typeof venueBuilderFeeRowSchema>;

/** `GET /venue/agent-accounts` (J-agents-21). */
export const agentAccountsReadSchema = z.object({ accounts: z.array(agentAccountRowSchema) });
/** One of the owner's own sub-accounts, as the venue lists them on the main account (J-agents-08 #2). */
export const venueSubAccountSchema = z.object({ subAccount: z.string(), name: z.string() });
/** A statement job's file (J-cex-spot-07 #5). */
export const venueStatementFileSchema = z.object({ filename: z.string(), sha256: z.string(), csv: z.string() });
/** `GET /venue/protections` (J-derivatives-03). */
export const protectionListSchema = z.object({ protections: z.array(protectionViewSchema) });
/** `GET /venue/spot-orders` (J-cex-spot-08). */
export const spotConditionalListSchema = z.object({ orders: z.array(spotConditionalSchema) });
/** `POST /venue/spot-orders/review` (J-cex-spot-08). */
export const spotFeeReviewSchema = z.object({ legs: z.array(spotFeeLegSchema) });

/**
 * `/venue/convert/*`: Convert on the person's own venue account (J-cex-spot-11). These follow
 * `services/svc-trade/src/venue/venue-convert.ts` presentPairs, presentConvertQuote and presentConversion field for field.
 */
const convertAssetAmount = z.object({ asset: z.string(), amount: decimalSchema });

/** A cash convert's first leg as the partner records it (J-cex-spot-11 #11): svc-bank `convertCash.leg`, passed on. */
export const venueConvertCashLegSchema = z.object({
  legKey: z.string(),
  cash: z.string(),
  coin: z.string(),
  paid: decimalSchema,
  delivered: decimalSchema,
  rate: decimalSchema,
  venue: z.object({ venueId: z.string(), owner: z.string() }),
  state: z.enum(['sending', 'delivered']),
  moveId: z.string(),
  movedAt: isoTime,
  deliveredAt: isoTime.nullable(),
  label: z.string(),
  test: z.boolean(),
});

/** `/venue/convert/accept`: the quote's one venue order for the wallet, after a cash convert's partner leg (#11). */
export const venueConvertAcceptSchema = preparedAnswerSchema.extend({ cashLeg: venueConvertCashLegSchema.optional() });

export const venueConvertPairsSchema = z.object({
  venueId: z.string(),
  test: z.boolean(),
  paused: z.boolean(),
  assets: z.array(z.string()),
  restricted: z.array(z.string()),
  /** Cash currencies the partner converts through a coin for this person now (#11); `cashReason` says why none is. */
  cash: z
    .array(
      z.object({
        asset: z.string(),
        via: z.string(),
        rate: decimalSchema,
        available: decimalSchema.nullable(),
        label: z.string(),
        test: z.boolean(),
      }),
    )
    .default([]),
  cashReason: z.string().nullable().default(null),
  pairs: z.array(
    z.object({
      symbol: z.string(),
      base: z.string(),
      quote: z.string(),
      maxPerConvert: convertAssetAmount.nullable(),
      minOrderNotional: decimalSchema.nullable(),
      lotSize: decimalSchema,
      tickSize: decimalSchema,
    }),
  ),
});

/** `/venue/convert/route`: the one direct market a pair converts through. */
export const venueConvertRouteSchema = z.union([
  z.object({ kind: z.literal('direct'), symbol: z.string(), side: z.enum(['buy', 'sell']) }),
  /** Two linked legs (#11): the partner's cash for `via`, then `via` for the coin on `symbol`. */
  z.object({
    kind: z.literal('linked'),
    symbol: z.string(),
    side: z.enum(['buy', 'sell']),
    cash: z.object({ asset: z.string(), via: z.string(), label: z.string(), test: z.boolean() }),
  }),
]);

/** `/venue/convert/quote`: holds nothing and locks nothing (`held: false`). */
export const venueConvertQuoteSchema = z.object({
  quoteId: z.string(),
  venueId: z.string(),
  test: z.boolean(),
  owner: z.string(),
  market: z.string(),
  side: z.enum(['buy', 'sell']),
  from: z.string(),
  to: z.string(),
  spend: decimalSchema,
  size: decimalSchema,
  maxCost: decimalSchema,
  bestPrice: z.object({ price: decimalSchema, asOf: isoTime }),
  limitPrice: decimalSchema,
  slippageBps: z.number().int(),
  builderFee: z.union([
    z.object({ kind: z.literal('none'), reason: z.literal('buy') }),
    z.object({ kind: z.literal('quote_asset'), bps: decimalSchema, amount: maybeKnown(decimalSchema) }),
  ]),
  venueFee: z.union([
    z.object({ known: z.literal(true), asset: z.string(), amount: decimalSchema }),
    z.object({ known: z.literal(false) }),
  ]),
  fill: z.union([
    z.object({ known: z.literal(true), amount: decimalSchema, averagePrice: decimalSchema.nullable() }),
    z.object({ known: z.literal(false) }),
  ]),
  held: z.literal(false),
  freshUntil: isoTime,
  createdAt: isoTime,
  /** A cash convert's first leg (#11): the partner's cash for `coin`, which the venue order then spends. */
  cashLeg: z
    .object({ cash: z.string(), coin: z.string(), rate: decimalSchema, coinSpend: decimalSchema, label: z.string(), test: z.boolean() })
    .nullable()
    .default(null),
});

/** One conversion, its paid and received amounts read from the venue's own fills. */
export const venueConversionSchema = z.object({
  actionKey: z.string(),
  kind: z.enum(['instant', 'limit']),
  quoteId: z.string().nullable(),
  market: z.string(),
  side: z.enum(['buy', 'sell']),
  from: z.string(),
  to: z.string(),
  venueClientOrderId: z.string().nullable(),
  limitPrice: decimalSchema,
  state: z.enum(['filled', 'partially_filled', 'resting', 'not_filled', 'rejected', 'unknown']),
  paid: convertAssetAmount,
  received: convertAssetAmount,
  venueFee: convertAssetAmount.nullable(),
  builderFee: convertAssetAmount.nullable(),
  fills: z.number().int(),
  filledAt: isoTime.nullable(),
  acceptedAt: isoTime,
  /** A cash convert (#11) is one record of two linked legs: the partner's, then the venue order (null until signed). */
  legs: z
    .object({
      cash: z.union([venueConvertCashLegSchema, z.object({ unread: z.literal(true) })]),
      venue: z.object({ state: z.string(), paid: convertAssetAmount, received: convertAssetAmount }).nullable(),
    })
    .optional(),
});

export const venueConvertHistorySchema = z.object({ conversions: z.array(venueConversionSchema), asOf: isoTime.nullable() });

// These follow `services/svc-trade/src/venue/agent-account.ts`, `agent-orders.ts` and `agent-order-calls.ts`.

/** The person's own caps on the assistant's orders on one agent account (#16); null is not set. */
export const venueAgentLimitsSchema = z.object({
  maxOrderNotional: decimalSchema.nullable(),
  /** A whole number of times, as a string (`"2"` is 2x). */
  maxLeverage: z.string().nullable(),
  maxDailyLoss: decimalSchema.nullable(),
});

/** A connected key's end date as identity holds it (#19): null is none; not known when identity could not be asked. */
export const venueAgentKeyExpirySchema = z.union([
  z.object({ known: z.literal(true), expiresAt: isoTime.nullable() }),
  z.object({ known: z.literal(false) }),
]);

/** One call made with the assistant's key (#11): the tool it used or the route it called, and how it was answered. */
export const venueAgentActivityRowSchema = z.object({
  at: isoTime,
  tool: z.string(),
  outcome: z.enum(['accepted', 'refused', 'failed']),
  /** The status the edge answered the call with. */
  status: z.number().int(),
  /** The refusal code svc-trade answered, when svc-trade answered the call and refused it. */
  code: z.string().nullable(),
  /** The assistant's id for the order the call named, and the venue's, when the call named an order. */
  order: z.object({ clientOrderId: z.string(), venueOrderId: z.string().nullable() }).nullable(),
  requestId: z.string(),
});
export type VenueAgentActivityRow = z.infer<typeof venueAgentActivityRowSchema>;

/** `/venue/agent-accounts/connections/:keyId/activity`: newest first. */
export const venueAgentActivitySchema = z.object({
  keyId: z.string(),
  accountId: z.string(),
  asOf: isoTime,
  rows: z.array(venueAgentActivityRowSchema),
});
export type VenueAgentActivity = z.infer<typeof venueAgentActivitySchema>;

/** `/venue/agent-accounts/connections/:keyId/revoke` (#12): the assistant revoked, and the venue's revoke for the wallet. */
export const venueAgentRevokeSchema = z.object({
  keyId: z.string(),
  accountId: z.string(),
  endedAt: isoTime,
  /** The assistant's orders resting when it was revoked, each cancelled once on the venue, as the venue answered. */
  cancels: z.array(
    z.object({
      orderKey: z.string(),
      venueClientOrderId: z.string().nullable(),
      symbol: z.string(),
      state: z.enum(['cancelled', 'refused', 'unknown']),
    }),
  ),
  /** True once our copy of the account's venue agent key is dropped. */
  agentKeyDropped: z.boolean(),
  /** The venue agent behind the key, and whether the venue still lists it on the agent account. */
  agent: z.object({ address: z.string(), onVenue: z.boolean() }),
  /** The venue's revoke of that agent, for the person's wallet to sign, until the venue no longer lists it. */
  next: z
    .object({
      actionKey: z.string(),
      step: z.string(),
      signed: z.boolean(),
      prepared: z.object({ typedData: typedDataSchema, digest: z.string() }),
    })
    .nullable(),
});
export type VenueAgentRevoke = z.infer<typeof venueAgentRevokeSchema>;

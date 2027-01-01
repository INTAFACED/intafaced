import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema, signedAmountSchema as signedDecimalSchema } from './wire-amount.js';
import { marketAnalyticsSchema } from './trade-market-analytics.js';
import { accountRead, venueWithdrawalNetworkSchema } from './protocol-venue-account.js';
import { tradingSessionReplacedSchema } from './protocol-trading-session.js';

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

export const maybeKnown = <T extends z.ZodTypeAny>(value: T) =>
  z.union([z.object({ known: z.literal(true), value }), z.object({ known: z.literal(false) })]);
export type MaybeKnown<T> = { known: true; value: T } | { known: false };

export const liquidationPriceSchema = z.union([
  z.object({ known: z.literal(true), value: decimalSchema }),
  z.object({ known: z.literal(false), none: z.literal(true).optional() }),
]);
export type LiquidationPrice = z.infer<typeof liquidationPriceSchema>;

export const asOf = <T extends z.ZodTypeAny>(value: T) => z.object({ venueId: z.string(), account: accountRead, value, asOf: isoTime });
export type AsOf<T> = { venueId: string; account?: string | undefined; value: T; asOf: string };

export const refusalSchema = z.object({ venueId: z.string(), code: z.string(), detail: z.string() });
export type VenueRefusal = z.infer<typeof refusalSchema>;

export const venueSubAccountAssetSchema = z.string().min(1).brand<'venueSubAccountAsset'>();

export const venueStatusSchema = z.union([
  z.object({ enabled: z.literal(false) }),
  z.object({ enabled: z.literal(true), available: z.literal(false), refusal: z.object({ code: z.string(), detail: z.string() }) }),
  z.object({
    enabled: z.literal(true),
    available: z.literal(true),
    venue: z.object({
      id: z.string(),
      displayName: z.string(),
      proofLevel: z.enum(['simulator', 'partner-sandbox', 'live']),
      practice: z.literal(true).optional(),
    }),
    test: z.boolean(),
    label: z.literal('TEST').optional(),
    chainId: z.number().int().positive().nullable(),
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
    /** Money that goes in over Circle. Never a plain transfer: what is sent to `address` that way is lost. What arrives is the amount less the fee. */
    circleDeposit: z
      .object({
        chainId: z.number().int().positive(),
        network: z.string().nullable(),
        token: address,
        tokenDecimals: z.number().int().min(0).max(18),
        address,
        asset: z.string().min(1),
        minimum: decimalSchema,
        arrivalSeconds: z.number().int().positive().nullable(),
        circle: z.object({
          fee: decimalSchema,
          domain: z.number().int().min(0),
          forwarder: address,
          tokenName: z.string().min(1),
          tokenVersion: z.string().min(1),
        }),
      })
      .nullable()
      .optional(),
    /**
     * Our fee, in hundredths of a percent: on a trade, on a coin that is sold (null: not set, so none is sold), on an order that can only wait,
     * and the most of them, which somebody agrees to once.
     */
    builder: z
      .object({
        address,
        feeBps: decimalSchema,
        saleFeeBps: decimalSchema.nullable().optional(),
        waitingFeeBps: decimalSchema.optional(),
        mostFeeBps: decimalSchema.optional(),
      })
      .nullable(),
    walletReads: z
      .object({
        baseUrl: z.string().regex(/^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/),
        perpDexs: z.array(z.string().regex(/^[a-z0-9]{1,15}$/)),
      })
      .nullable()
      .optional(),
    builderAddress: address.nullable().optional(),
    /** Our referral at the exchange. Absent or null: nobody is asked whether we brought them. */
    referralCode: z.string().nullable().optional(),
    ordersPerAction: z.number().int().positive().optional(),
    reversesTogether: z.boolean().optional(),
    amendsInPlace: z.boolean().optional(),
    replacesCarryBuilderFee: z.boolean().optional(),
    movesTriggersInPlace: z.boolean().optional(),
    trailsStops: z.boolean().optional(),
    /** Such a stop goes out alone, once the trade is open: a plain one leaves with the entry, and it takes that one's place. */
    trailsStopsAlone: z.boolean().optional(),
    replacedOrdersPostOnly: z.boolean().optional(),
    cancelsPerAction: z.number().int().min(0).optional(),
    exitsWithEntry: z.boolean().optional(),
    severalTargets: z.boolean().optional(),
    /** Each target needs an entry of its own, which brings its own stop. */
    targetsByPart: z.boolean().optional(),
    /** Our service works a large order off over time there. */
    spreads: z.boolean().optional(),
    /** Each piece brings a stop of its own, which the exchange holds. */
    spreadStopsByPiece: z.boolean().optional(),
    entersOnTrigger: z.boolean().optional(),
    /** Our service keeps the stop and the target of such an entry, and sets them as it fills. */
    exitsOnTriggerEntry: z.boolean().optional(),
    tradesSignedBy: z.enum(['owner_wallet', 'session_key']).optional(),
    ownerSignsCloses: z.boolean().optional(),
    withdrawalChainId: z.number().int().positive().nullable().optional(),
    withdrawalNetworks: z.array(venueWithdrawalNetworkSchema).optional(),
    scheduledCancel: z
      .object({
        minLeadMs: z.number().int().min(0),
        timeoutsSec: z.array(z.number().int().positive()).nullable(),
        firesPerDay: z.number().int().positive().optional(),
      })
      .nullable()
      .optional(),
    closeSlippageBps: z.number().int().positive().nullable().optional(),
    routes: z.boolean().optional(),
    venues: z
      .array(
        z.object({
          venueId: z.string().nullable(),
          displayName: z.string().nullable(),
          test: z.boolean(),
          health: z.object({ state: z.string() }).passthrough(),
          positionModes: z.array(z.enum(['one_way', 'hedge'])).optional(),
          positionMoves: z.boolean().optional(),
          marginAsset: venueSubAccountAssetSchema.optional(),
          subAccountAssets: z.array(venueSubAccountAssetSchema).nullable().optional(),
          withdrawalChainId: z.number().int().positive().nullable().optional(),
        }),
      )
      .optional(),
  }),
]);
export type VenueStatus = z.infer<typeof venueStatusSchema>;
export type VenueUp = Extract<VenueStatus, { available: true }>;
export type VenueSubAccountAsset = z.infer<typeof venueSubAccountAssetSchema>;

const inlineSchema1 = z.array(venueSubAccountAssetSchema);

export function subAccountAssets(status: VenueUp, held: readonly string[]): VenueSubAccountAsset[] {
  const taken = status.venues?.find((v) => v.venueId === status.venue.id)?.subAccountAssets ?? null;
  return taken ? taken.filter((asset) => held.includes(asset)) : inlineSchema1.parse(held);
}

/**
 * External: The names session keys are approved under, one per sign-in at a time: a new session in a sign-in replaces
 * only that sign-in's own last key. The first is the name every session key had before, so a key approved then is
 * still read as one. Each is at most the 15 characters Hyperliquid takes in a name with an expiry.
 */
export const SESSION_KEY_NAME = 'trading-session';
export const SESSION_KEY_NAMES: readonly string[] = [SESSION_KEY_NAME, 'trade-session2', 'trade-session3'];

export const isSessionKeyName = (name: string): boolean => SESSION_KEY_NAMES.includes(name.replace(/ valid_until \d+$/, ''));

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

const feeTermsSchema = maybeKnown(z.object({ feeTimes: decimalSchema, rebateTimes: decimalSchema }));

const fundingSchema = z.object({
  rate: signedDecimalSchema,
  intervalSeconds: z.number().int().positive(),
  nextFundingAt: isoTime,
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
});
/** `unread`: nobody could read the rate, which is not the venue answering without one. */
const fundingReadSchema = z.union([
  z.object({ known: z.literal(true), value: fundingSchema }),
  z.object({ known: z.literal(false), unread: z.literal(true).optional() }),
]);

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
  minOrderNotional: decimalSchema.nullable().optional(),
  priceBandBps: decimalSchema.nullable().optional(),
  priceBand: maybeKnown(venuePriceBandSchema).optional(),
  maxOpenOrders: z.number().int().positive().nullable().optional(),
  maxOrderQty: decimalSchema.nullable().optional(),
  maxOrderNotional: decimalSchema.nullable().optional(),
  makerFeeBps: maybeKnown(signedDecimalSchema),
  takerFeeBps: maybeKnown(signedDecimalSchema),
  feeTerms: feeTermsSchema.optional(),
  listedBy: maybeKnown(z.object({ kind: z.enum(['venue', 'hip3', 'ostium']), name: z.string() })),
  oracleRule: maybeKnown(z.string()),
  markRule: maybeKnown(z.string()),
  tradingHours: maybeKnown(z.string()),
  feed: maybeKnown(z.object({ state: z.enum(['live', 'stale']), lastOracleUpdateAt: isoTime, staleRule: maybeKnown(z.string()) })),
  session: maybeKnown(
    z.object({
      state: z.enum(['open', 'off_hours', 'closed']),
      homeMarket: z.string(),
      offHoursMode: maybeKnown(z.string()),
      offHoursBand: maybeKnown(z.string()),
      offHoursMaxLeverageBps: z.number().int().positive().nullable(),
      reopensAt: isoTime.nullable(),
      offHoursRule: maybeKnown(z.string()),
      schedule: z
        .object({
          publishedBy: z.string(),
          covers: z.enum(['stocks', 'indices', 'commodities', 'currencies']),
          lastCloseAt: isoTime.optional(),
        })
        .optional(),
      longClose: z
        .object({
          closesAt: isoTime,
          reopensAt: isoTime.nullable(),
          bandBps: z.number().int().positive(),
          bandMoves: z.number().int().nonnegative(),
        })
        .nullable()
        .optional(),
    }),
  ),
  marginAccount: maybeKnown(z.object({ name: z.string(), collateralAsset: z.string(), marginMode })).optional(),
  openInterest: maybeKnown(
    z.object({ size: decimalSchema, capSize: decimalSchema.nullable(), capNotional: maybeKnown(decimalSchema).optional() }),
  ).optional(),
  lastEvent: maybeKnown(
    z.object({
      kind: z.enum(['deployer_halt', 'split']),
      eventAt: isoTime,
      settlementPrice: decimalSchema,
      reopenedAt: isoTime.nullable(),
      splitRatio: z.string().nullable(),
    }),
  ).optional(),
  contractSize: maybeKnown(decimalSchema),
  mark: maybeKnown(decimalSchema),
  funding: fundingReadSchema,
  triggerSources: z.array(z.enum(['mark', 'last'])).optional(),
  index: maybeKnown(decimalSchema).optional(),
  selfTrade: maybeKnown(z.enum(['cancel_resting', 'cancel_new', 'cancel_both'])).optional(),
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
  maintenanceMarginRate: maybeKnown(decimalSchema).optional(),
  collateral: maybeKnown(z.array(z.object({ asset: z.string(), haircut: maybeKnown(decimalSchema) }))).optional(),
  status: z.enum(['trading', 'limit_only', 'halted', 'cancel_only', 'delisted']).nullable().optional(),
  listing: z.object({ routing: z.enum(['show', 'close_only', 'stop']), delisted: z.boolean().optional() }).optional(),
  openingWindowEndsAt: isoTime.nullable().optional(),
  zone: z.enum(['higher_risk']).nullable().optional(),
  zoneOrderCap: decimalSchema.nullable().optional(),
  assetClass: z.enum(['crypto', 'equity']).nullable().optional(),
  upcomingMaintenance: venueUpcomingMaintenanceSchema.optional(),
});
export type VenueMarket = z.infer<typeof venueMarketSchema>;
export type VenueMarginTier = Extract<NonNullable<VenueMarket['marginTiers']>, { known: true }>['value'][number];
export type VenueCollateral = Extract<NonNullable<VenueMarket['collateral']>, { known: true }>['value'][number];
export type VenueSelfTradeMode = 'cancel_resting' | 'cancel_new' | 'cancel_both';
export type VenueFunding = Extract<VenueMarket['funding'], { known: true }>['value'];
export type VenueMarketEvent = Extract<NonNullable<VenueMarket['lastEvent']>, { known: true }>['value'];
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
export const venueScheduledCancelSchema = z.object({
  cancelsAt: isoTime.nullable(),
  lastFired: z.object({ firedAt: isoTime, canceled: z.number().int().min(0) }).nullable(),
});
export type VenueScheduledCancel = z.infer<typeof venueScheduledCancelSchema>;

export const venueFundingPaymentSchema = z.object({
  paymentId: z.string(),
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalSchema,
  /** External: Null where the venue names no mark with the payment (Hyperliquid's `userFunding`). */
  markPrice: decimalSchema.nullable(),
  rate: signedDecimalSchema,
  amount: signedDecimalSchema,
  asset: z.string(),
  periodAt: isoTime,
  /** Number of hourly funding settlements summed into this UTC-day row (`>= 2`). Absent on single-hour rows. */
  samples: z.number().int().min(1).optional(),
});
export type VenueFundingPayment = z.infer<typeof venueFundingPaymentSchema>;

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
export type VenueSession = Extract<VenueMarket['session'], { known: true }>['value'];

export const venueBestPricesSchema = z.object({ symbol: z.string(), bid: decimalSchema.nullable(), ask: decimalSchema.nullable() });
export type VenueBestPrices = z.infer<typeof venueBestPricesSchema>;
export const venueBestPricesReadSchema = asOf(venueBestPricesSchema).extend({
  slippageCapBps: maybeKnown(decimalSchema),
  spreadLimitBps: maybeKnown(decimalSchema).optional(),
});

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
export const venueCandlesReadSchema = asOf(z.array(venueCandleSchema)).extend({
  test: z.boolean(),
  /** The saved window is complete only through asOf. Keep asking for the rest. */
  catchingUp: z.literal(true).optional(),
});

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
  feed: z
    .object({ state: z.enum(['live', 'stale']), lastUpdateAt: isoTime })
    .nullable()
    .optional(),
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

const unsignedBalance = z.object({
  asset: z.string(),
  free: decimalSchema,
  locked: decimalSchema,
  total: decimalSchema,
  /** What of `total` is borrowed and has to go back. Not there: this venue doesn't say whether anything is. */
  owed: decimalSchema.optional(),
  lockedBy: z
    .object({
      inOrders: decimalSchema,
      margin: decimalSchema,
      staked: decimalSchema,
      delegated: decimalSchema.optional(),
      unstaking: decimalSchema.optional(),
    })
    .optional(),
  marginFor: z
    .object({
      amount: decimalSchema,
      positions: z.array(z.object({ symbol: z.string(), side: z.enum(['long', 'short']), margin: decimalSchema })),
    })
    .optional(),
});

// A copied position's open profit can be greater than the dollars in the account. Practice
// books the difference as negative margin, with no free dollars and no other holds.
const bookedDebt = unsignedBalance
  .extend({
    asset: z.literal('USDC'),
    free: z.literal('0'),
    total: signedDecimalSchema.refine((amount) => !decimalSchema.safeParse(amount).success),
    locked: signedDecimalSchema,
    lockedBy: z.strictObject({ inOrders: z.literal('0'), margin: signedDecimalSchema, staked: z.literal('0') }),
    marginFor: z.never().optional(),
  })
  .refine(({ total, locked, lockedBy }) => locked === total && lockedBy.margin === total);

/** What a person borrowed on coins they keep, and what more they could. */
export const venueLoanSchema = z.object({
  asset: z.string(),
  owed: decimalSchema,
  charged: decimalSchema,
  changes: z.number().int().nonnegative(),
  yearly: decimalSchema.nullable(),
  most: decimalSchema,
  least: decimalSchema,
  coins: z.array(
    z.object({
      asset: z.string(),
      free: decimalSchema,
      pledged: decimalSchema,
      price: decimalSchema.nullable(),
      room: decimalSchema.nullable(),
      soldBelow: decimalSchema,
      sellsAt: decimalSchema,
    }),
  ),
  sells: z.object({ fall: decimalSchema.nullable(), price: decimalSchema.nullable() }).nullable(),
});
export type VenueLoan = z.infer<typeof venueLoanSchema>;
export const venueLoanReadSchema = asOf(venueLoanSchema);

/** Every coin of an account that lends or borrowed at the exchange, all of one moment. Null: it never did, or its balances count both already. */
export const venueLendingSchema = z
  .array(
    z.object({
      asset: z.string().min(1),
      total: signedDecimalSchema,
      lentOut: decimalSchema,
      owed: decimalSchema,
      interest: signedDecimalSchema,
    }),
  )
  .nullable();
export type VenueLending = z.infer<typeof venueLendingSchema>;

export const venueBalanceSchema = unsignedBalance.or(bookedDebt);
export type VenueBalance = z.infer<typeof venueBalanceSchema>;

export const venueOrderOriginSchema = z.enum(['user', 'stop', 'take_profit', 'liquidation', 'adl']);
export type VenueOrderOrigin = z.infer<typeof venueOrderOriginSchema>;

/** How a stop follows the price: `retracement` behind the best one since it began, as a price or as a percent ("2" is 2%). */
export const venueTrailSchema = z.object({
  by: z.enum(['price', 'percent']),
  retracement: decimalSchema,
  watermark: decimalSchema.nullable().optional(),
});
export type VenueTrail = z.infer<typeof venueTrailSchema>;

export const venueOrderSchema = z.object({
  venueOrderId: z.string().nullable(),
  venueClientOrderId: z.string().nullable(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  type: z.string(),
  timeInForce,
  price: decimalSchema,
  amount: decimalSchema,
  sentAmount: decimalSchema.optional(),
  filled: decimalSchema,
  fillUnverified: z.literal(true).optional(),
  remaining: decimalSchema,
  averagePrice: decimalSchema.nullable(),
  status: z.string(),
  locked: decimalSchema,
  lockedAsset: z.string(),
  reduceOnly: z.boolean(),
  trigger: z
    .object({
      price: decimalSchema,
      source: z.string(),
      role: z.string(),
      /** The exchange moves this stop after the price. `price` is where it stands now. */
      trail: venueTrailSchema.nullable().optional(),
      state: z.enum(['waiting', 'triggered', 'failed']),
      triggeredAt: isoTime.nullable(),
      failure: z.string().nullable(),
    })
    .nullable()
    .optional(),
  waitsForEntry: z.boolean().optional(),
  parentClientOrderId: z.string().nullable().optional(),
  cancelReason: z.string().nullable().optional(),
  origin: venueOrderOriginSchema.optional(),
  originRef: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
});
export type VenueOrder = z.infer<typeof venueOrderSchema>;

/** An order the venue itself carries out in small pieces over a set time. `startsAt`: it waits for that price, and its time hasn't begun. */
export const venueOrderOverTimeSchema = z.object({
  venueOrderId: z.string(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  amount: decimalSchema,
  filled: decimalSchema.nullable(),
  reduceOnly: z.boolean(),
  startedAt: isoTime.nullable(),
  endsAt: isoTime.nullable(),
  startsAt: z.object({ price: decimalSchema, above: z.boolean() }).nullable(),
});
export type VenueOrderOverTime = z.infer<typeof venueOrderOverTimeSchema>;

export const venueHistoryPageSchema = z.object({
  venueId: z.string().optional(),
  account: accountRead,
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
  settlementAdjustment: signedDecimalSchema.optional(),
  filledAt: isoTime,
  positionBefore: signedDecimalSchema.optional(),
  /**
   * What its order was, when the read asked for it (`origins=true`). Absent: the venue no longer lists that order, so it isn't known.
   * That the venue closed it by force stands on the fill itself.
   */
  origin: venueOrderOriginSchema.optional(),
});
export type VenueFill = z.infer<typeof venueFillSchema>;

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
  /** What it is worth, where the venue says so itself. It belongs to this `markPrice`, which is rounded, and to no other price. */
  value: decimalSchema.optional(),
  unrealisedPnl: signedDecimalSchema,
  marginMode,
  /** What was put in. Below zero on an isolated position whose winnings were taken out while it stayed open. */
  margin: signedDecimalSchema,
  leverageBps: z.number().int().positive(),
  liquidationPrice: liquidationPriceSchema,
  maintenanceMargin: maybeKnown(decimalSchema).optional(),
});
export type VenuePosition = z.infer<typeof venuePositionSchema>;

export const venueLeverageChangeSchema = z.object({
  symbol: z.string(),
  leverageBps: z.number().int().positive(),
  marginMode,
  maxLeverageBps: z.number().int().positive().nullable(),
  positionSize: decimalSchema,
  marginNow: signedDecimalSchema,
  marginAfter: signedDecimalSchema,
  difference: signedDecimalSchema,
});
export type VenueLeverageChange = z.infer<typeof venueLeverageChangeSchema>;

export const venueIsolatedMarginSchema = z.object({
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalSchema,
  /** What was put in. Below zero on an isolated position whose winnings were taken out while it stayed open. */
  margin: signedDecimalSchema,
  minimumMargin: decimalSchema,
  removable: decimalSchema,
  free: decimalSchema,
  asset: z.string(),
  liquidationPrice: liquidationPriceSchema,
  rule: z.string(),
});
export type VenueIsolatedMargin = z.infer<typeof venueIsolatedMarginSchema>;

const venueMarginTiersSchema = z.array(
  z.object({
    fromNotional: decimalSchema,
    maxLeverageBps: z.number().int().positive(),
    maintenanceRate: decimalSchema,
    /** With several steps nothing can be worked out without it. */
    maintenanceDeduction: decimalSchema.optional(),
  }),
);
export const venueRiskLimitsSchema = z.object({ symbol: z.string(), tiers: venueMarginTiersSchema.nullable() });

export const venueAccountSummarySchema = z.object({
  hasPlacedOrder: z.boolean().optional(),
  asset: z.string().brand<'venueWithdrawalAsset'>(),
  equity: signedDecimalSchema,
  /** Null: the exchange says too little to know what a new order may use. */
  free: decimalSchema.nullable(),
  /** For an order with margin of its own. Not there: `free` holds for it too. */
  freeIsolated: decimalSchema.nullable().optional(),
  /** For an order in another list of markets. Not there: `free` holds in every list. A list that is missing isn't known. */
  freeOn: z.array(z.object({ dex: z.string().min(1), free: decimalSchema.nullable() })).optional(),
  /** Markets where a new order may use this much less than those say, or more where it is below zero. Null: it isn't known there. `side`: only on that side. */
  heldAt: z
    .array(z.object({ symbol: z.string().min(1), heldMore: signedDecimalSchema.nullable(), side: z.enum(['buy', 'sell']).optional() }))
    .optional(),
  usedMargin: decimalSchema,
  maintenanceMargin: decimalSchema,
  marginRatio: maybeKnown(decimalSchema),
  withdrawable: decimalSchema.optional(),
  /** Why less may leave than lies free, the largest part first. Not there: nothing is kept back, or this venue doesn't say. */
  heldBack: z
    .array(
      z.object({
        /** `unread`: something about it couldn't be read, so nobody can say how much may leave. */
        what: z.enum(['trade', 'order', 'unread']),
        symbol: z.string().nullable(),
        /** The most it may need. Null: it holds back everything, or nobody can tell. */
        upTo: decimalSchema.nullable(),
        words: z.string(),
      }),
    )
    .optional(),
  crossAvailable: maybeKnown(signedDecimalSchema).optional(),
  whole: maybeKnown(signedDecimalSchema).optional(),
  dexEquity: maybeKnown(
    z
      .array(
        z.object({
          dex: z.string().min(1),
          asset: z.string().min(1),
          equity: signedDecimalSchema,
          /** Not there: a service from before this field answered, so it isn't known. */
          usedMargin: decimalSchema.optional(),
        }),
      )
      .refine((rows) => new Set(rows.map((row) => row.dex)).size === rows.length),
  ).optional(),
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
  marginMode: z.enum(['isolated', 'cross']).optional(),
  crossTiers: maybeKnown(venueMarginTiersSchema).optional(),
  collateral: maybeKnown(
    z.array(
      z.object({ asset: z.string(), amount: decimalSchema, value: decimalSchema, haircut: decimalSchema, creditValue: decimalSchema }),
    ),
  ).optional(),
  buyingPower: decimalSchema.optional(),
});
export type VenueAccountSummary = z.infer<typeof venueAccountSummarySchema>;
export type VenueWithdrawalAsset = VenueAccountSummary['asset'];

export const venueHistoryRangeSchema = z.enum(['day', 'week', 'month', 'all']);
export type VenueHistoryRange = z.infer<typeof venueHistoryRangeSchema>;

export const venueHistoryPointSchema = z.object({ at: isoTime, value: signedDecimalSchema });

export const venueAccountHistorySchema = z.object({
  range: venueHistoryRangeSchema,
  asset: z.string(),
  accountValue: maybeKnown(z.array(venueHistoryPointSchema)),
  pnl: maybeKnown(z.array(venueHistoryPointSchema)),
  whole: maybeKnown(z.array(venueHistoryPointSchema)).optional(),
});
export type VenueAccountHistory = z.infer<typeof venueAccountHistorySchema>;

export const venueAccountModeSchema = z.object({
  mode: z.enum(['standard', 'unified', 'portfolio_margin']).nullable(),
  spot: z.array(venueBalanceSchema).nullable(),
  perps: z.array(venueBalanceSchema).nullable(),
  actions: z.object({ usedToday: z.number().int().nonnegative(), dailyLimit: z.number().int().positive().nullable() }).nullable(),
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

export const venuePositionModeSchema = z.enum(['one_way', 'hedge']);
export type VenuePositionMode = z.infer<typeof venuePositionModeSchema>;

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

export const venueLiquidationPartSchema = z.object({
  partId: z.string(),
  size: decimalSchema,
  price: decimalSchema,
  fee: decimalSchema,
  feeAsset: z.string(),
  liquidatedAt: isoTime,
});
export const venueLiquidationSchema = z.object({
  liquidationId: z.string(),
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  state: z.enum(['in_progress', 'done']),
  parts: z.array(venueLiquidationPartSchema),
  startedAt: isoTime,
});
export type VenueLiquidation = z.infer<typeof venueLiquidationSchema>;
export const venueLiquidationStatusSchema = z.object({
  symbol: z.string(),
  state: z.enum(['none', 'in_progress', 'done']),
  liquidationId: z.string().nullable(),
  priceRule: z.string(),
  feeRule: z.string().nullable(),
});
export type VenueLiquidationStatus = z.infer<typeof venueLiquidationStatusSchema>;
export const venueInsuranceFundSchema = asOf(
  maybeKnown(z.object({ name: z.string(), asset: z.string(), balance: decimalSchema, whereToRead: z.string(), rule: z.string() })),
).extend({ venueName: z.string() });
export type VenueInsuranceFund = z.infer<typeof venueInsuranceFundSchema>;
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
  networkFee: maybeKnown(decimalSchema),
});
export type VenueWithdrawal = z.infer<typeof venueWithdrawalSchema>;

export const venueLeverageSchema = z.object({ symbol: z.string(), leverageBps: z.number().int().positive(), marginMode });
export type VenueLeverage = z.infer<typeof venueLeverageSchema>;

const venueSideRoomSchema = z.object({ margin: decimalSchema, size: decimalSchema });
export const venueOpeningRoomSchema = z.object({
  symbol: z.string(),
  leverageBps: z.number().int().positive(),
  markPrice: decimalSchema,
  buy: venueSideRoomSchema,
  sell: venueSideRoomSchema,
});
export type VenueOpeningRoom = z.infer<typeof venueOpeningRoomSchema>;

export const assetAmount = z.object({ asset: z.string(), amount: signedDecimalSchema });
export const feeRatesSchema = z.object({ makerFeeBps: maybeKnown(signedDecimalSchema), takerFeeBps: maybeKnown(signedDecimalSchema) });
export type VenueFeeRates = z.infer<typeof feeRatesSchema>;
export const feeTiersSchema = z.object({
  tiers: z.array(z.object({ name: z.string(), fromVolume: decimalSchema, spot: feeRatesSchema, perpetual: feeRatesSchema })).nullable(),
  volumeAsset: z.string(),
  volumeDays: z.number().int().positive(),
});
export type VenueFeeTiers = z.infer<typeof feeTiersSchema>;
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
export const venueMarketStateSchema = z.object({
  symbol: z.string(),
  kind: z.enum(['spot', 'perpetual']),
  baseAsset: z.string(),
  quoteAsset: z.string(),
  tickSize: decimalSchema,
  priceSignificantFigures: venueMarketSchema.shape.priceSignificantFigures,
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
  feeTerms: feeTermsSchema.optional(),
  upcomingMaintenance: venueUpcomingMaintenanceSchema.optional(),
  /** Its live prices are away: when the last one came. It takes only cancels until the next one, and isn't closed. */
  pricesOf: isoTime.optional(),
  maxLeverage: decimalSchema.nullable().optional(),
  /** Of a perpetual: how a position in it may hold its margin. */
  marginModes: z.array(marginMode).optional(),
  funding1h: signedDecimalSchema.nullable().optional(),
  /** What the exchange says about its next funding, the same for everybody. Null: it isn't known. */
  funding: fundingSchema.omit({ inputs: true }).nullable().optional(),
  openInterest: decimalSchema.nullable().optional(),
});
export type VenueMarketState = z.infer<typeof venueMarketStateSchema>;
export const venueMarketStatesSchema = asOf(
  z.object({
    venue: z.object({ id: z.string(), displayName: z.string(), practice: z.literal(true).optional() }),
    markets: z.array(venueMarketStateSchema),
    /** How far from the price an order sent through us may fill, in basis points: a market order, and a close or a stop. Null: the owner set none. */
    limits: z
      .object({
        marketSlippageBps: z.number().int().positive().nullable(),
        closeSlippageBps: z.number().int().positive().nullable(),
      })
      .optional(),
    test: z.boolean(),
    label: z.literal('TEST').optional(),
  }),
);
export type VenueMarketStates = z.infer<typeof venueMarketStatesSchema>;

/** What a perpetual's funding was, hour by hour, the same for everybody. */
export const venueFundingHistorySchema = asOf(
  z.array(
    z.object({
      fundingAt: isoTime,
      rate: signedDecimalSchema,
      premium: signedDecimalSchema.nullable(),
      annualisedRate: signedDecimalSchema.nullable(),
    }),
  ),
).extend({ symbol: z.string(), intervalSeconds: z.number().int().positive().nullable(), test: z.boolean() });
export type VenueFundingHistory = z.infer<typeof venueFundingHistorySchema>;

export const venueAnalyticsReadSchema = marketAnalyticsSchema.extend({
  venueId: z.string(),
  asOf: isoTime,
  test: z.boolean(),
});
export type VenueAnalyticsRead = z.infer<typeof venueAnalyticsReadSchema>;

export const venueTickerRowSchema = z.object({
  symbol: z.string(),
  last: decimalSchema.nullable(),
  /** When `last` was traded, by the venue's own tape. */
  lastAt: isoTime.nullable().optional(),
  high: decimalSchema.nullable(),
  low: decimalSchema.nullable(),
  baseVolume: decimalSchema.nullable(),
  quoteVolume: decimalSchema.nullable(),
  bid: decimalSchema.nullable(),
  ask: decimalSchema.nullable(),
  spread: decimalSchema.nullable(),
  mark: decimalSchema.nullable().optional(),
  index: decimalSchema.nullable().optional(),
  /** Its live prices are away: when `mark` came, the last one. Left out while they come in. */
  pricesOf: isoTime.optional(),
  open: decimalSchema.nullable().optional(),
  change: signedDecimalSchema.nullable().optional(),
  changePct: signedDecimalSchema.nullable().optional(),
  /**
   * A US stock's last New York close, and this market's own price at that moment. `price` is null while that price isn't read.
   * Left out where a market has no such close: its change is over 24 hours, as `change` says.
   */
  sinceClose: z.object({ at: isoTime, price: decimalSchema.nullable() }).optional(),
});
export type VenueTickerRow = z.infer<typeof venueTickerRowSchema>;
export const venueTickersReadSchema = asOf(z.record(z.string(), venueTickerRowSchema)).extend({ test: z.boolean() });
export type VenueTickersRead = z.infer<typeof venueTickersReadSchema>;

export const venueSpreadRowSchema = z.object({
  symbol: z.string(),
  bid: decimalSchema.nullable(),
  ask: decimalSchema.nullable(),
  spread: decimalSchema.nullable(),
});
export type VenueSpreadRow = z.infer<typeof venueSpreadRowSchema>;
export const venueSpreadsReadSchema = asOf(z.array(venueSpreadRowSchema)).extend({ test: z.boolean() });
export type VenueSpreadsRead = z.infer<typeof venueSpreadsReadSchema>;
export const venueOtherFeeSchema = z.object({
  kind: z.enum(['settlement', 'liquidation', 'other']),
  name: z.string(),
  symbol: z.string().nullable(),
  feeBps: decimalSchema,
  rule: z.string(),
});
export type VenueOtherFee = z.infer<typeof venueOtherFeeSchema>;
/** Who brought an account to the exchange, and, in shares of the exchange's own fees, what naming somebody takes off them and pays that one. */
export const venueReferralSchema = z.object({
  referredBy: z.object({ address, code: z.string() }).nullable(),
  takesOff: decimalSchema,
  pays: decimalSchema,
});
export const venueFeeTierSchema = asOf(
  z.object({
    schedule: feeTiersSchema,
    otherFees: z.array(venueOtherFeeSchema).nullable().optional(),
    account: z
      .object({
        tierName: z.string().nullable(),
        volume: maybeKnown(decimalSchema),
        spot: feeRatesSchema,
        perpetual: feeRatesSchema,
        tierUpdatedAt: isoTime.nullable(),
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
  builderFeeBps: decimalSchema.nullable().optional(),
  rates: feeRatesSchema.optional(),
  feeDiscount: z
    .union([
      z.object({ source: z.literal('coupon'), bps: z.number().int(), code: z.string(), voucherId: z.string() }),
      z.object({ source: z.literal('rank'), bps: z.number().int() }),
    ])
    .nullable()
    .optional(),
  fill: maybeKnown(z.object({ amount: decimalSchema, averagePrice: decimalSchema.nullable() })).optional(),
  atTrigger: z.object({ holds: maybeKnown(decimalSchema) }).optional(),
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
    legs: z.array(legOutcome).optional(),
    asOf: isoTime,
  }),
  z.object({ definite: z.literal(true), accepted: z.literal(false), refusal: refusalSchema, asOf: isoTime }),
  z.object({ definite: z.literal(false), reason: z.enum(['timeout', 'connection_lost', 'venue_error_after_send', 'already_submitted']) }),
]);
export type VenueOutcome = z.infer<typeof orderOutcome>;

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
    expiresAtMs: z.number().int().optional(),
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
export const PROTECTION_KINDS = ['take_profit', 'take_profit_limit', 'stop_loss', 'stop_market', 'stop_limit', 'trailing_stop'] as const;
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
  trailingPercent: decimalSchema.nullable().optional(),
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
  otherUses: z.number().int().nonnegative().optional(),
  waitingExits: z.number().int().nonnegative().optional(),
  revokePending: z.boolean().optional(),
  /** Every place at the exchange is taken, so allowing this ends trading in `replaces`. Null there: nobody trades with the one that goes. */
  makesRoom: z.object({ replaces: tradingSessionReplacedSchema.nullable() }).nullable().optional(),
  /** Every place is taken, and by nothing that can make room. */
  placesFull: z.boolean().optional(),
});
export type ProtectionAgent = z.infer<typeof protectionAgentSchema>;

export const agentRevokeAnswerSchema = z.object({
  revoked: z.literal(true),
  agentAddress: z.string().nullable(),
  revoke: preparedAnswerSchema.nullable(),
});
export type AgentRevokeAnswer = z.infer<typeof agentRevokeAnswerSchema>;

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

export interface BreakevenRequest {
  owner: string;
  symbol: string;
  clientOrderId: string;
  signer?: { role: 'owner' | 'agent'; address: string };
}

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
  does: z.enum(['move', 'place', 'cancel']),
  next: z.enum(['call_again', 'done']),
});
export type TriggerMoveAnswer = z.infer<typeof triggerMoveAnswerSchema>;

export interface TriggerMoveRequest {
  owner: string;
  symbol: string;
  venueClientOrderId: string;
  triggerPrice: string;
  signer?: { role: 'owner' | 'agent'; address: string };
}

export interface ProtectionRequest {
  owner: string;
  symbol: string;
  kind: ProtectionKind;
  side: 'buy' | 'sell';
  quantity: string;
  triggerPrice?: string;
  limitPrice?: string;
  /** A trailing stop names one of the two: a distance in the market's price, or a percent ("2" is 2%). */
  trailingDistance?: string;
  trailingPercent?: string;
  triggerSource: ProtectionSource;
  clientOrderId: string;
  attachTo?: string;
  /** The venue's client ids of the resting ones it takes the place of. Each is cancelled once this one rests. */
  replaces?: string | readonly string[];
  signer?: { role: 'owner' | 'agent'; address: string };
}

export const SPOT_CONDITIONAL_KINDS = ['stop_limit', 'stop_market', 'oco', 'bracket', 'oto'] as const;
export type SpotConditionalKind = (typeof SPOT_CONDITIONAL_KINDS)[number];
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
export const venueGatedContractSchema = z.object({
  symbol: z.string(),
  open: z.boolean(),
  code: z.string().nullable(),
  message: z.string().nullable(),
  blockers: z.array(z.object({ code: z.string(), message: z.string() })),
});
export type VenueGatedContract = z.infer<typeof venueGatedContractSchema>;

export const venueEligibleSchema = z.object({
  level: z.enum(['basic', 'full', 'institutional']).nullable(),
  reason: z.object({ code: z.string(), message: z.string() }).nullable(),
  instruments: z.array(z.object({ symbol: z.string(), settleAsset: z.string(), maxLeverageBps: z.number().int().positive().nullable() })),
});
export type VenueEligible = z.infer<typeof venueEligibleSchema>;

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

export const agentAccountsReadSchema = z.object({ accounts: z.array(agentAccountRowSchema) });
export const venueSubAccountSchema = z.object({ subAccount: z.string(), name: z.string() });
export const protectionListSchema = z.object({ protections: z.array(protectionViewSchema) });
export const spotConditionalListSchema = z.object({ orders: z.array(spotConditionalSchema) });
export const spotFeeReviewSchema = z.object({ legs: z.array(spotFeeLegSchema) });

const convertAssetAmount = z.object({ asset: z.string(), amount: decimalSchema });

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

export const venueConvertAcceptSchema = preparedAnswerSchema.extend({ cashLeg: venueConvertCashLegSchema.optional() });

export const venueConvertPairsSchema = z.object({
  venueId: z.string(),
  test: z.boolean(),
  paused: z.boolean(),
  assets: z.array(z.string()),
  restricted: z.array(z.string()),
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

export const venueConvertRouteSchema = z.union([
  z.object({ kind: z.literal('direct'), symbol: z.string(), side: z.enum(['buy', 'sell']) }),
  z.object({
    kind: z.literal('linked'),
    symbol: z.string(),
    side: z.enum(['buy', 'sell']),
    cash: z.object({ asset: z.string(), via: z.string(), label: z.string(), test: z.boolean() }),
  }),
]);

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
  cashLeg: z
    .object({ cash: z.string(), coin: z.string(), rate: decimalSchema, coinSpend: decimalSchema, label: z.string(), test: z.boolean() })
    .nullable()
    .default(null),
});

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
  legs: z
    .object({
      cash: z.union([venueConvertCashLegSchema, z.object({ unread: z.literal(true) })]),
      venue: z.object({ state: z.string(), paid: convertAssetAmount, received: convertAssetAmount }).nullable(),
    })
    .optional(),
});

export const venueConvertHistorySchema = z.object({ conversions: z.array(venueConversionSchema), asOf: isoTime.nullable() });

export const venueAgentLimitsSchema = z.object({
  maxOrderNotional: decimalSchema.nullable(),
  maxLeverage: z.string().nullable(),
  maxDailyLoss: decimalSchema.nullable(),
});

export const venueAgentKeyExpirySchema = z.union([
  z.object({ known: z.literal(true), expiresAt: isoTime.nullable() }),
  z.object({ known: z.literal(false) }),
]);

export const venueAgentActivityRowSchema = z.object({
  at: isoTime,
  tool: z.string(),
  outcome: z.enum(['accepted', 'refused', 'failed']),
  status: z.number().int(),
  code: z.string().nullable(),
  order: z.object({ clientOrderId: z.string(), venueOrderId: z.string().nullable() }).nullable(),
  requestId: z.string(),
});
export type VenueAgentActivityRow = z.infer<typeof venueAgentActivityRowSchema>;

export const venueAgentActivitySchema = z.object({
  keyId: z.string(),
  accountId: z.string(),
  asOf: isoTime,
  rows: z.array(venueAgentActivityRowSchema),
});
export type VenueAgentActivity = z.infer<typeof venueAgentActivitySchema>;

export const venueAgentRevokeSchema = z.object({
  keyId: z.string(),
  accountId: z.string(),
  endedAt: isoTime,
  cancels: z.array(
    z.object({
      orderKey: z.string(),
      venueClientOrderId: z.string().nullable(),
      symbol: z.string(),
      state: z.enum(['cancelled', 'refused', 'unknown']),
    }),
  ),
  agentKeyDropped: z.boolean(),
  agent: z.object({ address: z.string(), onVenue: z.boolean() }),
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

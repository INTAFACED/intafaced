import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { venueGridSchema } from './trade-grid-procedures.js';
import { orderSideSchema } from './order-enums.js';

export const deskQuarantine = z.object({ operatorId: z.string(), reason: z.string(), at: z.string(), requestId: z.string() });

export const deskConnectionsAnswer = z.object({
  rows: z
    .array(
      z.object({
        keyId: z.string(),
        userId: z.string(),
        accountId: z.string(),
        connectedAt: z.string(),
        endedAt: z.string().nullable(),
        asset: z.string().nullable(),
        cap: z.string().nullable(),
        accountStatus: z.string().nullable(),
        balance: z.union([z.object({ known: z.literal(true), value: z.string() }), z.object({ known: z.literal(false) })]),
        keyState: z.enum(['live', 'revoked', 'missing', 'unknown']),
        lastAction: z.union([
          z.object({
            known: z.literal(true),
            value: z.object({ at: z.string(), method: z.string(), path: z.string(), status: z.number() }).nullable(),
          }),
          z.object({ known: z.literal(false) }),
        ]),
        quarantine: deskQuarantine.nullable(),
      }),
    )
    .readonly(),
  limit: z.number(),
  more: z.boolean(),
  test: z.boolean().nullable(),
});

export const deskAuditRow = z.object({
  id: z.string(),
  action: z.literal('quarantine'),
  keyId: z.string(),
  userId: z.string(),
  accountId: z.string(),
  ...deskQuarantine.shape,
});

export const deskAuditAnswer = z.object({ rows: z.array(deskAuditRow).readonly(), limit: z.number() });

export const deskConnectionAnswer = z.object({ keyId: z.string(), userId: z.string(), accountId: z.string() });

export const deskQuarantineAnswer = z.object({ quarantine: deskAuditRow, endedAt: z.string(), replayed: z.boolean() });

export const myLeadApplicationShape = z.object({
  applicationId: z.string(),
  state: z.enum(['submitted', 'under_review', 'approved', 'disapproved']),
  displayName: z.string(),
  submittedAt: z.string(),
  reason: z.string().nullable(),
  reapplyAfter: z.string().nullable(),
});

export const myLeadApplicationAnswer = myLeadApplicationShape.nullable();

export const leadEligibilityAnswer = z.object({
  following: z.object({ leaderRef: z.string().nullable(), displayName: z.string() }).nullable(),
  threshold: z.string().nullable(),
  venue: z.union([
    z.object({ state: z.literal('read'), owner: z.string(), test: z.boolean(), usdc: z.string(), asOf: z.string() }),
    z.object({ state: z.enum(['off', 'none', 'unreadable']) }),
  ]),
});

export const applyToLeadAnswer = myLeadApplicationShape;

export const myLeadAnswer = z
  .object({
    leaderRef: z.string(),
    applicationId: z.string(),
    displayName: z.string(),
    state: z.string(),
    instruments: z.array(z.string()).readonly(),
  })
  .nullable();

export const copyLeaderTradesAnswer = z.object({
  trades: z
    .array(
      z.object({
        tradeId: z.string(),
        symbol: z.string(),
        state: z.enum(['open', 'closed']),
        openedAt: z.string().nullable(),
        closedAt: z.string().nullable(),
        entryPrice: z.string().nullable(),
        qty: z.string(),
        margin: z.string().nullable(),
        takeProfit: z.string().nullable(),
        stopLoss: z.string().nullable(),
        closePrice: z.string().nullable(),
        closedQty: z.string(),
        roiPercent: z.string().nullable(),
      }),
    )
    .readonly(),
  nextCursor: z.string().nullable(),
});

export const decimal = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18 decimal places');

export const copyFollowInput = z.object({
  leaderId: z.string().min(1).max(120).optional(),
  leaderRef: z.string().min(1).max(80).optional(),
  region: z.string().min(1).max(16),
  permittedMarkets: z.array(z.string().min(1).max(64)).min(1).max(64),
  maxNotionalPerOrder: decimal,
  maxAggregateExposure: decimal,
  maxLoss: decimal.optional(),
  maxSlippageBps: z.number().int().min(1).max(10_000).optional(),
  maxConcurrent: z.number().int().min(1).max(2_147_483_647).optional(),
  maxDrawdown: decimal.optional(),
  maxLeverage: z.union([z.string(), z.number()]).optional(),
  expiresAt: z.string().datetime(),
  clientRequestId: z.string().min(8).max(120),
  fixedOrderSize: decimal.optional(),
  sizingMode: z.enum(['fixed_amount', 'smart_sync', 'multiplier']).optional(),
  maxPerMarket: decimal.optional(),
  maxPerDay: decimal.optional(),
  agentAccountId: z.string().uuid().optional(),
  leaderSettings: z
    .object({
      maxAllocation: decimal.optional(),
      permittedInstruments: z.array(z.string().min(1).max(64)).max(64).optional(),
      maxLoss: decimal.optional(),
      maxSlippageBps: z.number().int().min(1).max(10_000).optional(),
      maxConcurrent: z.number().int().min(1).max(2_147_483_647).optional(),
      maxDrawdown: decimal.optional(),
    })
    .optional(),
});

export const copyFollowAnswer = z.object({
  followId: z.string(),
  followerId: z.string(),
  leaderId: z.string().nullable(),
  leaderRef: z.string().nullable(),
  permittedMarkets: z.array(z.string()).readonly(),
  maxNotionalPerOrder: z.string(),
  maxAggregateExposure: z.string(),
  fixedOrderSize: z.string().nullable(),
  sizingMode: z.enum(['fixed_amount', 'smart_sync']),
  smartSync: z.object({ followerTotal: z.string() }).nullable(),
  maxPerMarket: z.string().nullable(),
  maxPerDay: z.string().nullable(),
  reserve: z.object({ asset: z.string(), amount: z.string(), released: z.boolean() }).nullable(),
  maxLoss: z.string().nullable(),
  maxSlippageBps: z.number().nullable(),
  maxConcurrent: z.number().nullable(),
  maxDrawdown: z.string().nullable(),
  peakResult: z.string().nullable(),
  currentExposure: z.string(),
  remainingExposure: z.string(),
  expiresAt: z.string(),
  region: z.string(),
  createdAt: z.string(),
  feeShareKilled: z.boolean(),
  sessionKeyGranted: z.boolean(),
  sessionKeyRevoked: z.boolean(),
  relationshipState: z.enum(['ACTIVE', 'PAUSED', 'STOPPING', 'CLOSE_ONLY', 'DETACHED']),
  newIntentFenced: z.boolean(),
  leaderStatus: z.enum(['listed', 'suspended', 'delisted', 'unknown']),
  sessionKeyPrefix: z.string().optional(),
  sessionKeyId: z.string().optional(),
  sessionKey: z.string().optional(),
});

export const copyCheckVenueFollowAnswer = z.union([
  z.object({ followId: z.string(), follow: z.null(), quoteAsset: z.string(), maxAggregateExposure: z.string() }),
  z.object({ followId: z.string(), follow: copyFollowAnswer }),
]);

export const copyGrantSessionKeyAnswer = copyFollowAnswer.extend({ sessionKeyId: z.string(), sessionKey: z.string() });

export const copyCloseCopiedPositionAnswer = z.object({
  followId: z.string(),
  positionId: z.string(),
  orderId: z.string(),
  qty: z.string(),
  duplicate: z.boolean(),
});

export const copySkipLogAnswer = z.object({
  items: z.array(
    z.object({
      leaderFillId: z.string(),
      reason: z.enum([
        'paused',
        'stopped',
        'lead_stopped',
        'platform_paused',
        'risk_control',
        'insufficient_funds',
        'max_copy_total',
        'per_contract_cap',
        'daily_cap',
        'copy_slippage_exceeded',
        'position_closed',
        'not_lead_order',
        'refused',
      ]),
      at: z.string(),
    }),
  ),
});

export const leadEarningsAnswer = z.object({
  profitShare: z.string(),
  leaderShareBps: z.string().nullable(),
  totals: z.array(z.object({ assetId: assetIdSchema, amount: z.string() })),
  items: z.array(
    z.object({
      fillId: z.string(),
      followId: z.string(),
      assetId: assetIdSchema,
      feeOnFill: z.string(),
      appliedShareBps: z.number(),
      amount: z.string(),
      at: z.string(),
      venueFillId: z.string().nullable(),
      ledgerKey: z.string(),
      owedBy: z.literal('intafaced'),
    }),
  ),
});

export const leadLevelAnswer = z.object({
  leaderRef: z.string().nullable(),
  listingState: z.string().nullable(),
  level: z.null(),
  levelReason: z.literal('thresholds_unset'),
  maxRatio: z.null(),
});

export const leadMissionsAnswer = z.object({
  missions: z.array(z.object({ id: z.enum(['apply', 'fund', 'listed']), done: z.boolean(), detail: z.string() })).readonly(),
  done: z.number(),
  total: z.number(),
});

export const leadTradeShape = z.object({
  orderId: z.string(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  price: z.string().nullable(),
  amount: z.string(),
  filled: z.string(),
  status: z.string(),
  at: z.string(),
});

export const leadTradesAnswer = z.object({
  ongoing: z.array(leadTradeShape).readonly(),
  history: z.array(leadTradeShape).readonly(),
  counts: z.object({ ongoing: z.number(), history: z.number() }),
});

export const leadCopiersAnswer = z.array(
  z.object({
    followRef: z.string(),
    status: z.enum(['Active', 'Paused', 'Stopping', 'Close only', 'Stopped']),
    since: z.string(),
  }),
);

export const platformPausesAnswer = z.object({
  leads: z.array(z.string()).readonly(),
  botTypes: z.array(z.string()).readonly(),
  symbols: z.array(z.string()).readonly(),
});

export const signedDecimal = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'signed amounts are decimal strings with at most 18 decimal places');

export const otcSide = z.enum(['buy', 'sell']);

export const otcCounterparty = z.enum(['platform', 'maker']);

export const boundOtcFillFields = {
  quoteId: z.string(),
  side: otcSide,
  baseAsset: z.string(),
  quoteAsset: z.string(),
  qty: z.string(),
  fillPrice: z.string(),
  fillNotional: z.string(),
  spreadBps: z.number(),
  counterparty: otcCounterparty,
  counterpartyId: z.string(),
  acceptedAt: z.string(),
};

export const otcSettleAnswer = z.object({
  fillId: z.string(),
  takerOrderId: z.string(),
  makerOrderId: z.string(),
  ...boundOtcFillFields,
});

export const convertFlowBounds = z.object({ minQty: z.string(), maxQty: z.string() }).nullable();

export const otcConvertBoundsAnswer = z.object({ convert: convertFlowBounds, oneClickBuy: convertFlowBounds });

export const otcQuoteFields = {
  quoteId: z.string(),
  side: otcSide,
  baseAsset: z.string(),
  quoteAsset: z.string(),
  qty: z.string(),
  midPrice: z.string(),
  quotedPrice: z.string(),
  midNotional: z.string(),
  userNotional: z.string(),
  spreadBps: z.number(),
  spreadNotional: z.string(),
  counterparty: otcCounterparty,
  counterpartyId: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  status: z.literal('open'),
  rfqId: z.string(),
  rfqSeq: z.number(),
  makerId: z.string().nullable(),
  test: z.boolean(),
};

export const firmRfqFields = {
  ...otcQuoteFields,
  lifecycle: z.enum(['open', 'bound', 'expired', 'settled']),
  acceptedAt: z.string().nullable(),
  fillPrice: z.string().nullable(),
  settleBy: z.string().nullable(),
  settleWindowMs: z.number().nullable(),
  bookFill: z.literal(false),
  midInvented: z.literal(false),
};

export const firmRfqAnswer = z.object(firmRfqFields);

export const signalWebhookFields = {
  webhookId: z.string(),
  symbol: z.string(),
  venueOwner: z.string(),
  path: z.string(),
  tokenPrefix: z.string(),
  state: z.enum(['active', 'paused', 'ended']),
  createdAt: z.string(),
};

export const signalWebhookCreatedAnswer = z.object({ ...signalWebhookFields, token: z.string().nullable() });

export const gridAnswer = venueGridSchema;

export const decimalOrBlank = z.string().max(64).optional().nullable();

export const gridWithdrawalAnswer = z.object({
  withdrawalId: z.string(),
  botId: z.string(),
  asset: z.string(),
  amount: z.string(),
  profitBefore: z.string(),
  profitAfter: z.string(),
  reserveBefore: z.string(),
  reserveAfter: z.string(),
  dailyCap: z.string(),
  capUsed: z.string(),
  capRemaining: z.string(),
  stepUpEventId: z.string(),
  appliedAt: z.string(),
});

export const ALGO_API_STATES = ['live', 'effective', 'partially_effective', 'canceled', 'order_failed'] as const;

export const otcConvertQuoteAnswer = z.object({
  flow: z.enum(['convert', 'oneClickBuy']),
  ...otcQuoteFields,
  settleWindowMs: z.number().nullable(),
});

export const COPY_DESK_BLOCKER_CODES = [
  'trade.copy_fee_share_blank',
  'trade.copy_jurisdiction_blank',
  'trade.copy_place_disabled',
  'trade.copy_unavailable',
] as const;

export type CopyDeskBlockerCode = (typeof COPY_DESK_BLOCKER_CODES)[number];

export const blockerCode = z.enum(COPY_DESK_BLOCKER_CODES as unknown as [CopyDeskBlockerCode, ...CopyDeskBlockerCode[]]);

export const copyDeskStatusOutput = z.object({
  sovereign: z.object({
    shape: z.literal('sovereign'),
    custody: z.literal(false),
    feeModel: z.literal('protocol_fee_share'),
    pnlFeeForbidden: z.literal(true),
    rankingForbidden: z.literal(true),
    killUnfollowReal: z.literal(true),
  }),
  feeSharePublished: z.boolean(),
  leaderShareBps: z.string().nullable(),
  jurisdictionPublished: z.boolean(),
  blockers: z.array(z.object({ code: blockerCode })),
  autoMirrorPlace: z.object({
    published: z.boolean(),
    socket: z.string(),
  }),
  minInvestment: z.string().nullable(),
});

export const copyListMyFollowsAnswer = z.array(copyFollowAnswer);

export function wireEnum<T extends string>(values: readonly [T, ...T[]]) {
  return z.enum(values as [T, ...T[]]);
}

export const COPY_RELATIONSHIP_STATES = ['ACTIVE', 'PAUSED', 'STOPPING', 'CLOSE_ONLY', 'DETACHED'] as const;

export const relationshipState = wireEnum(COPY_RELATIONSHIP_STATES);

export function controlOutput<T extends string>(disposition: readonly [T, ...T[]]) {
  return z.object({
    followId: z.string(),
    relationshipState,
    disposition: wireEnum(disposition),
    newIntentFenced: z.boolean(),
    flattenInvented: z.literal(false),
    sessionKeyRevoked: z.boolean(),
  });
}

export const COPY_CONTROL_DISPOSITIONS = ['PAUSE_NEW', 'STOP_NEW', 'STOP_CLOSE_ONLY', 'DETACH_KEEP', 'RESUME'] as const;

export const COPY_PAUSE_DISPOSITIONS = ['PAUSE_NEW'] as const satisfies readonly (typeof COPY_CONTROL_DISPOSITIONS)[number][];

export const copyPauseOutput = controlOutput(COPY_PAUSE_DISPOSITIONS);

export const COPY_STOP_DISPOSITIONS = [
  'STOP_NEW',
  'STOP_CLOSE_ONLY',
] as const satisfies readonly (typeof COPY_CONTROL_DISPOSITIONS)[number][];

export const copyStopOutput = controlOutput(COPY_STOP_DISPOSITIONS);

export const COPY_DETACH_DISPOSITIONS = ['DETACH_KEEP'] as const satisfies readonly (typeof COPY_CONTROL_DISPOSITIONS)[number][];

export const copyDetachOutput = controlOutput(COPY_DETACH_DISPOSITIONS);

export const COPY_RESUME_DISPOSITIONS = ['RESUME'] as const satisfies readonly (typeof COPY_CONTROL_DISPOSITIONS)[number][];

export const copyResumeOutput = controlOutput(COPY_RESUME_DISPOSITIONS);

export const heldText = z.union([
  z.object({ value: z.string(), reason: z.null() }),
  z.object({ value: z.null(), reason: z.literal('no_published_record') }),
]);

export const leaderDirectoryRowAnswer = z.object({
  leaderRef: z.string(),
  displayName: z.string(),
  marketMode: z.enum(['spot', 'futures', 'bot', 'signal']),
  recordKind: z.enum(['verified_live', 'paper', 'backtest', 'imported', 'self_reported']),
  tenureStart: z.string().nullable(),
  assets: z.array(z.string()).readonly(),
  strategyVersion: z.string().nullable(),
  publishedReturn: heldText,
  maximumDrawdown: heldText,
  windowStart: heldText,
  windowEnd: heldText,
  netOfCosts: z.union([
    z.object({ value: z.boolean(), reason: z.null() }),
    z.object({ value: z.null(), reason: z.literal('no_published_record') }),
  ]),
  copiersCount: z.number(),
  capacity: z.union([
    z.object({ value: z.number(), reason: z.null() }),
    z.object({ value: z.null(), reason: z.literal('capacity_unpublished') }),
  ]),
  leaderShareBps: z.union([
    z.object({ value: z.string(), reason: z.null() }),
    z.object({ value: z.null(), reason: z.literal('leader_share_unpublished') }),
  ]),
});

export const copyListLeadersAnswer = z.object({
  leaders: z.array(leaderDirectoryRowAnswer).readonly(),
  nextCursor: z.string().nullable(),
});

export const copyLeaderProfileAnswer = z.object({
  leader: leaderDirectoryRowAnswer,
  status: z.enum(['listed', 'suspended', 'delisted', 'unknown']),
  definitionsVersion: z.string().nullable(),
  metrics: z
    .array(
      z.object({
        key: z.enum(['publishedReturn', 'maximumDrawdown', 'winRate', 'sharpeRatio']),
        value: z.string().nullable(),
        reason: z.enum(['no_published_record', 'definition_unpublished', 'not_held']).nullable(),
        definition: z.string().nullable(),
      }),
    )
    .readonly(),
});

export const copyFollowPositionsAnswer = z.object({
  positions: z.array(
    z.object({
      orderId: z.string(),
      market: z.string(),
      side: z.enum(['buy', 'sell']),
      qty: z.string(),
      filledQty: z.string(),
      price: z.string(),
      status: z.string(),
      placedAt: z.string(),
      venue: z
        .object({
          venueName: z.string(),
          test: z.boolean(),
          asOf: z.string(),
          placedBy: z.string(),
          fills: z
            .array(
              z.object({
                fillId: z.string(),
                amount: z.string(),
                price: z.string(),
                venueFee: z.string(),
                builderFee: z.string(),
                feeAsset: z.string(),
                filledAt: z.string(),
              }),
            )
            .readonly(),
        })
        .optional(),
    }),
  ),
});

export const copyCopiedPositionsAnswer = z.object({
  positions: z.array(
    z.object({
      positionId: z.string(),
      market: z.string(),
      bought: z.string(),
      open: z.string(),
      closing: z.string(),
      status: z.enum(['open', 'closed', 'buying', 'closing']),
      placedAt: z.string(),
      reportedBy: z.object({ venue: z.string(), test: z.boolean(), asOf: z.string() }).optional(),
    }),
  ),
  markets: z.array(
    z.object({
      market: z.string(),
      fills: z.number().nullable(),
      filled: z.string().nullable(),
      open: z.string(),
      averageEntry: z.string().nullable(),
      funding: z.null(),
    }),
  ),
});

export const COPY_FLATTEN_DISPOSITION = 'DETACH_FLATTEN' as const;

export const COPY_FLATTEN_WIRE_DISPOSITIONS = [COPY_FLATTEN_DISPOSITION] as const;

export const copyFlattenOutput = z.object({
  followId: z.string(),
  relationshipState: z.literal('DETACHED'),
  disposition: wireEnum(COPY_FLATTEN_WIRE_DISPOSITIONS),
  newIntentFenced: z.literal(true),
  flattenChosen: z.literal(true),
  flattenInvented: z.literal(false),
  sessionKeyRevoked: z.literal(true),
  orderIds: z.array(z.string()).readonly(),
});

export const midFeedSocket = z.literal('socket.otc-mid-feed');

export const otcMidFeedAnswer = z.union([
  z.object({
    wiring: z.enum(['flag_off', 'flag_on_venue_unwired', 'flag_on_symbol_map_empty', 'live_observation']),
    published: z.boolean(),
    socket: midFeedSocket,
    residual: z.string().nullable(),
    bootMapAllowed: z.boolean(),
    liveObservationFeed: z.boolean(),
  }),
  z.object({
    published: z.literal(true),
    socket: midFeedSocket,
    residual: z.null(),
    bootMapAllowed: z.literal(false),
    liveObservationFeed: z.literal(true),
  }),
  z.object({
    published: z.literal(false),
    socket: midFeedSocket,
    residual: z.string(),
    bootMapAllowed: z.literal(true),
    liveObservationFeed: z.literal(false),
  }),
]);

export const otcDeskStatusAnswer = z.object({
  published: z.boolean(),
  statusLine: z.string(),
  residual: z.string().nullable(),
  assets: z.array(z.string()).readonly().nullable(),
  minTier: z.enum(['basic', 'full', 'institutional']).nullable(),
  makerRouting: z.object({ published: z.literal(false), socket: z.literal('socket.otc-maker-routing'), residual: z.string() }),
  midFeed: otcMidFeedAnswer,
  residuals: z.object({
    deskLaw: z.string().nullable(),
    assets: z.string().nullable(),
    minTier: z.string().nullable(),
    makerRouting: z.string(),
    midFeed: z.string().nullable(),
  }),
});

export const signalWebhooksAnswer = z.array(z.object(signalWebhookFields));

export const optionsCatalogueAnswer = z.object({
  rows: z.array(
    z.object({
      marketId: z.string(),
      symbol: z.string(),
      underlying: z.string(),
      expiry: z.string(),
      strike: z.string(),
      type: z.enum(['call', 'put']),
      style: z.string(),
      settlement: z.string(),
      bid: z.string().nullable(),
      ask: z.string().nullable(),
      iv: z.string().nullable(),
      openInterest: z.string().nullable(),
      volume: z.string().nullable(),
      chanceOfProfit: z.object({ buy: z.string(), sell: z.string() }).nullable(),
      delta: z.string().nullable(),
      test: z.boolean(),
      quoteSource: z.object({ name: z.string(), instrument: z.string(), url: z.string(), at: z.string(), stale: z.boolean() }).nullable(),
      quoteReason: z.enum(['no_quote_feed', 'no_outside_contract', 'quote_unread']).nullable(),
    }),
  ),
  nextCursor: z.string().nullable(),
  reason: z.literal('trade.options_settlement_law_unset').nullable(),
  quoteReason: z.literal('no_quote_feed').nullable(),
});

export const optionsPolicyAnswer = z.object({
  socket: z.literal('socket.options-settlement-asset-law'),
  settlementLawUnsetCode: z.literal('trade.options_settlement_law_unset'),
  fixingUnconfiguredCode: z.literal('trade.options_fixing_unconfigured'),
  termsIncompleteCode: z.literal('trade.options_terms_incomplete'),
  settlementAssetLawStamped: z.boolean(),
  settlementFixingConfigured: z.boolean(),
  statusLine: z.string(),
  residual: z.string(),
  blockers: z.tuple([z.literal('settlement_asset_law'), z.literal('settlement_fixing'), z.literal('european_terms')]).readonly(),
  allowed: z.object({
    nonOptionsListing: z.literal(true),
    optionsListing: z.boolean(),
    optionsOrders: z.boolean(),
    paperOptionsOrders: z.literal(true),
    liveOptionsOrders: z.literal(false),
  }),
  europeanOnly: z.literal(true),
  fullCollateralV1: z.literal(true),
  inventsLiveSet: z.literal(false),
  inventsSettlementAsset: z.literal(false),
  inventsIvSurface: z.literal(false),
  ordersStillRefuseUntilEngine: z.literal(false),
  liveOrdersStillRefuse: z.literal(true),
  paperEngine: z.literal(true),
});

export const refusedAlwaysAnswer = z.never();

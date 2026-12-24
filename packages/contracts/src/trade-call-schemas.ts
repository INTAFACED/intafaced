import { z } from 'zod';
import { venueGridSchema } from './trade-grid-procedures.js';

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

export const decimal = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18 decimal places');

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

export const heldText = z.union([
  z.object({ value: z.string(), reason: z.null() }),
  z.object({ value: z.null(), reason: z.literal('no_published_record') }),
]);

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

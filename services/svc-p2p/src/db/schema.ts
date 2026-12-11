import {
  type AnyPgColumn,
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { amount, bps, createdAt, tstz, updatedAt } from '@intafaced/db';

export const p2p = pgSchema('p2p');

export const offerSideEnum = p2p.enum('offer_side', ['buy', 'sell']);

export const priceTypeEnum = p2p.enum('price_type', ['fixed', 'float']);

export const offerStatusEnum = p2p.enum('offer_status', ['active', 'paused', 'closed']);

export const tradeStatusEnum = p2p.enum('trade_status', ['created', 'escrowed', 'fiat_sent', 'released', 'cancelled', 'disputed']);

export const tradeResolutionEnum = p2p.enum('trade_resolution', ['released', 'refunded', 'voided']);

export const disputeStatusEnum = p2p.enum('dispute_status', ['open', 'resolved']);

export const disputeResolutionEnum = p2p.enum('dispute_resolution', ['release', 'refund']);

export const offers = p2p.table(
  'offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    makerId: text('maker_id').notNull(),
    side: offerSideEnum('side').notNull(),
    asset: text('asset').notNull(),
    fiatCurrency: text('fiat_currency').notNull(),
    priceType: priceTypeEnum('price_type').notNull(),
    price: amount('price').notNull(),
    minAmt: amount('min_amt').notNull(),
    maxAmt: amount('max_amt').notNull(),
    totalAmt: amount('total_amt').notNull(),
    remainingAmt: amount('remaining_amt').notNull(),
    methods: jsonb('methods').notNull().default([]),
    acceptsNonInstant: boolean('accepts_non_instant').notNull().default(false),
    releaseWindowSeconds: integer('release_window_seconds'),
    takerRequirements: jsonb('taker_requirements'),
    autoReply: text('auto_reply').notNull().default(''),
    terms: text('terms').notNull().default(''),
    makerTier: text('maker_tier'),
    status: offerStatusEnum('status').notNull().default('active'),
    visibility: text('visibility').notNull().default('public'),
    closeReason: text('close_reason'),
    statusSince: tstz('status_since').notNull().defaultNow(),
    relistedFrom: uuid('relisted_from').references((): AnyPgColumn => offers.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('offers_book_idx').on(t.asset, t.fiatCurrency, t.side, t.status),
    index('offers_maker_idx').on(t.makerId, t.status),
  ],
);

export const p2pTrades = p2p.table(
  'p2p_trades',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => offers.id),
    takerId: text('taker_id').notNull(),
    makerId: text('maker_id').notNull(),
    sellerId: text('seller_id').notNull(),
    buyerId: text('buyer_id').notNull(),
    asset: text('asset').notNull(),
    fiatCurrency: text('fiat_currency').notNull(),
    amount: amount('amount').notNull(),
    originalTermsClaimedAt: tstz('original_terms_claimed_at'),
    escrowLockAttempts: bigint('escrow_lock_attempts', { mode: 'bigint' }),
    escrowLockAttemptedAt: tstz('escrow_lock_attempted_at'),
    price: amount('price').notNull(),
    fiatAmount: amount('fiat_amount').notNull(),
    method: text('method').notNull(),
    feeBps: bps('fee_bps').notNull().default('0'),
    nonInstant: boolean('non_instant').notNull().default(false),
    settlementWindowSeconds: integer('settlement_window_seconds'),
    cashReleaseSeconds: integer('cash_release_seconds'),
    releaseWindowSeconds: integer('release_window_seconds'),
    sharedFrom: boolean('shared_from').notNull().default(false),
    status: tradeStatusEnum('status').notNull().default('created'),
    resolution: tradeResolutionEnum('resolution'),
    resolutionReason: text('resolution_reason'),
    chatThreadId: uuid('chat_thread_id'),
    deadlines: jsonb('deadlines').notNull().default({}),
    deadlineAt: tstz('deadline_at'),
    createdAt: createdAt(),
    escrowedAt: tstz('escrowed_at'),
    fiatSentAt: tstz('fiat_sent_at'),
    resolvedAt: tstz('resolved_at'),
    settledAt: tstz('settled_at'),
    lastSettleError: text('last_settle_error'),
    lastSettleErrorAt: tstz('last_settle_error_at'),
    escrowKind: text('escrow_kind').notNull().default('ledger'),
    contractChainId: integer('contract_chain_id'),
    contractToken: text('contract_token'),
    contractUnits: numeric('contract_units', { precision: 78, scale: 0 }),
    contractBuyerWallet: text('contract_buyer_wallet'),
    contractDisputeWindowSeconds: integer('contract_dispute_window_seconds'),
    contractDealId: numeric('contract_deal_id', { precision: 78, scale: 0 }),
    contractSellerWallet: text('contract_seller_wallet'),
  },
  (t) => [
    index('p2p_trades_deadline_idx').on(t.deadlineAt),
    index('p2p_trades_unsettled_idx').on(t.resolvedAt, t.settledAt),
    index('p2p_trades_offer_idx').on(t.offerId),
    index('p2p_trades_seller_idx').on(t.sellerId, t.status),
    index('p2p_trades_buyer_idx').on(t.buyerId, t.status),
  ],
);

export const p2pDisputes = p2p.table(
  'p2p_disputes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tradeId: uuid('trade_id')
      .notNull()
      .references(() => p2pTrades.id),
    openedBy: text('opened_by').notNull(),
    openedVia: text('opened_via').notNull().default('party'),
    reason: text('reason').notNull().default(''),
    chatThreadId: uuid('chat_thread_id'),
    evidence: jsonb('evidence').notNull().default([]),
    moderatorId: text('moderator_id'),
    resolution: disputeResolutionEnum('resolution'),
    resolutionNotes: text('resolution_notes'),
    status: disputeStatusEnum('status').notNull().default('open'),
    deadlineAt: tstz('deadline_at').notNull(),
    openedAt: tstz('opened_at').notNull().defaultNow(),
    resolvedAt: tstz('resolved_at'),
    lastSeenByModeratorAt: tstz('last_seen_by_moderator_at'),
    moderatorViews: integer('moderator_views').notNull().default(0),
    escalatedAt: tstz('escalated_at'),
    escalations: integer('escalations').notNull().default(0),
    escalatedBy: text('escalated_by'),
    escalationReason: text('escalation_reason'),
    fourEyes: boolean('four_eyes'),
  },
  (t) => [
    uniqueIndex('p2p_disputes_trade_idx').on(t.tradeId),
    index('p2p_disputes_open_idx').on(t.status, t.deadlineAt),
  ],
);

export const p2pReputation = p2p.table(
  'p2p_reputation',
  {
    userId: text('user_id').primaryKey(),
    tradesTotal: integer('trades_total').notNull().default(0),
    completed: integer('completed').notNull().default(0),
    cancelled: integer('cancelled').notNull().default(0),
    disputed: integer('disputed').notNull().default(0),
    disputesLost: integer('disputes_lost').notNull().default(0),
    completionRate: numeric('completion_rate', { precision: 6, scale: 4 }).notNull().default('0'),
    totalReleaseSecs: bigint('total_release_secs', { mode: 'number' }).notNull().default(0),
    releaseSamples: integer('release_samples').notNull().default(0),
    avgReleaseSecs: integer('avg_release_secs').notNull().default(0),
    badges: text('badges').array().notNull().default([]),
    updatedAt: updatedAt(),
  },
  (t) => [index('p2p_reputation_completed_idx').on(t.completed)],
);

export const paymentMethodSchemas = p2p.table(
  'payment_method_schemas',
  {
    methodId: text('method_id').notNull(),
    country: text('country').notNull(),
    label: text('label').notNull(),
    fields: jsonb('fields').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    delistReason: text('delist_reason'),
    delistedAt: tstz('delisted_at'),
    instant: boolean('instant').notNull().default(true),
    settlementWindowSeconds: integer('settlement_window_seconds'),
    noteRules: jsonb('note_rules'),
    cashRules: jsonb('cash_rules'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.methodId, t.country] })],
);

export const paymentInstruments = p2p.table(
  'payment_instruments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: text('owner_id').notNull(),
    methodId: text('method_id').notNull(),
    country: text('country').notNull(),
    fiatCurrency: text('fiat_currency').notNull(),
    label: text('label').notNull().default(''),
    details: jsonb('details'),
    fingerprint: text('fingerprint').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    removedAt: tstz('removed_at'),
  },
  (t) => [
    uniqueIndex('payment_instruments_active_slot_idx')
      .on(t.ownerId, t.methodId, t.fiatCurrency)
      .where(sql`status = 'active'`),
    index('payment_instruments_owner_idx').on(t.ownerId, t.status),
  ],
);

export const tradePaymentInstruments = p2p.table(
  'trade_payment_instruments',
  {
    tradeId: uuid('trade_id')
      .primaryKey()
      .references(() => p2pTrades.id),
    instrumentId: uuid('instrument_id')
      .notNull()
      .references(() => paymentInstruments.id),
    ownerId: text('owner_id').notNull(),
    methodId: text('method_id').notNull(),
    country: text('country').notNull(),
    fiatCurrency: text('fiat_currency').notNull(),
    label: text('label').notNull().default(''),
    details: jsonb('details'),
    fingerprint: text('fingerprint').notNull(),
    attachedAt: tstz('attached_at').notNull().defaultNow(),
    purgedAt: tstz('purged_at'),
  },
  (t) => [
    index('trade_payment_instruments_owner_idx').on(t.ownerId),
    index('trade_payment_instruments_unpurged_idx')
      .on(t.attachedAt)
      .where(sql`purged_at IS NULL`),
  ],
);

/**
 * Firm block/RFQ quotes (PTX-M12). Not the offer board and not a matching fill.
 * Size, price, expiry, capacity and firmness are required; there is no mid column on purpose.
 * Capacity is never defaulted. Firmness is only `firm` — last look cannot be stored.
 */
export const blockQuoteLifecycleEnum = p2p.enum('block_quote_lifecycle', ['open', 'bound', 'expired']);
export const blockQuoteCapacityEnum = p2p.enum('block_quote_capacity', ['principal', 'matched_principal', 'agency']);
export const blockQuoteFirmnessEnum = p2p.enum('block_quote_firmness', ['firm']);

export const blockQuotes = p2p.table(
  'block_quotes',
  {
    quoteId: uuid('quote_id').primaryKey(),
    makerId: text('maker_id').notNull(),
    takerId: text('taker_id').notNull(),
    side: offerSideEnum('side').notNull(),
    asset: text('asset').notNull(),
    fiatCurrency: text('fiat_currency').notNull(),
    size: amount('size').notNull(),
    price: amount('price').notNull(),
    notional: amount('notional').notNull(),
    createdAt: tstz('created_at').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    lifecycle: blockQuoteLifecycleEnum('lifecycle').notNull().default('open'),
    acceptedAt: tstz('accepted_at'),
    fillPrice: amount('fill_price'),
    capacity: blockQuoteCapacityEnum('capacity').notNull(),
    firmness: blockQuoteFirmnessEnum('firmness').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [index('block_quotes_maker_idx').on(t.makerId, t.lifecycle), index('block_quotes_taker_idx').on(t.takerId, t.lifecycle)],
);

export const instrumentAccessLog = p2p.table(
  'instrument_access_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    instrumentId: uuid('instrument_id').references(() => paymentInstruments.id),
    ownerId: text('owner_id'),
    viewerId: text('viewer_id').notNull(),
    viewerRole: text('viewer_role').notNull(),
    tradeId: uuid('trade_id').references(() => p2pTrades.id),
    outcome: text('outcome').notNull(),
    denyReason: text('deny_reason'),
    at: tstz('at').notNull().defaultNow(),
  },
  (t) => [
    index('instrument_access_log_owner_idx').on(t.ownerId, t.at),
    index('instrument_access_log_viewer_idx').on(t.viewerId, t.at),
    index('instrument_access_log_trade_idx').on(t.tradeId),
  ],
);

export const schema = {
  offers,
  p2pTrades,
  p2pDisputes,
  p2pReputation,
  paymentMethodSchemas,
  paymentInstruments,
  tradePaymentInstruments,
  instrumentAccessLog,
  blockQuotes,
};

export const offerEdits = p2p.table(
  'offer_edits',
  {
    makerId: text('maker_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => offers.id, { onDelete: 'cascade' }),
    editDay: date('edit_day').notNull(),
    editedAt: tstz('edited_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.makerId, t.idempotencyKey] }), index('offer_edits_day_idx').on(t.makerId, t.editDay)],
);

export const merchantPresence = p2p.table('merchant_presence', {
  userId: text('user_id').primaryKey(),
  mode: text('mode').notNull(),
  timezone: text('timezone').notNull().default('UTC'),
  windows: jsonb('windows').notNull().default([]),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const offerBulkRuns = p2p.table(
  'offer_bulk_runs',
  {
    makerId: text('maker_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    action: text('action').notNull(),
    results: jsonb('results'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.makerId, t.idempotencyKey] })],
);

export const offerShareLinks = p2p.table(
  'offer_share_links',
  {
    id: uuid('id').primaryKey(),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => offers.id, { onDelete: 'cascade' }),
    makerId: text('maker_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    expiresAt: tstz('expires_at').notNull(),
    revokedAt: tstz('revoked_at'),
  },
  (t) => [index('offer_share_links_offer_idx').on(t.offerId, t.createdAt)],
);

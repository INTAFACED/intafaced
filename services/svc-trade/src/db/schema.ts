import { bigint, boolean, index, integer, jsonb, pgSchema, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { amount, bps, createdAt, tstz, updatedAt } from '@intafaced/db';
import { ORDER_STATUSES } from '../spot/order-status.js';

export const trade = pgSchema('trade');

export const marketKindEnum = trade.enum('market_kind', ['spot', 'futures', 'options']);

export const optionTypeEnum = trade.enum('option_type', ['call', 'put']);

export const optionStyleEnum = trade.enum('option_style', ['european']);

export const futuresContractStyleEnum = trade.enum('futures_contract_style', ['perpetual', 'dated']);

export const assetClassEnum = trade.enum('asset_class', ['crypto', 'commodity', 'forex']);

export const instrumentUnitEnum = trade.enum('instrument_unit', ['unit', 'troy_ounce', 'barrel', 'mmbtu']);

export const tradingScheduleEnum = trade.enum('trading_schedule', ['crypto-24x7', 'fx-global', 'cme-globex', 'test-sunday-minute']);

export const marketStatusEnum = trade.enum('market_status', ['pending', 'active', 'halted', 'delisted']);

export const orderSideEnum = trade.enum('order_side', ['buy', 'sell']);

export const orderTypeEnum = trade.enum('order_type', ['market', 'limit']);

export const timeInForceEnum = trade.enum('time_in_force', ['GTC', 'IOC', 'FOK', 'PO']);

export const orderStatusEnum = trade.enum('order_status', ORDER_STATUSES);

export const liquidityEnum = trade.enum('liquidity', ['maker', 'taker']);

export const markets = trade.table(
  'markets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    symbol: text('symbol').notNull(),
    baseAsset: text('base_asset').notNull(),
    quoteAsset: text('quote_asset').notNull(),
    kind: marketKindEnum('kind').notNull().default('spot'),
    displayName: text('display_name').notNull().default(''),
    assetClass: assetClassEnum('asset_class').notNull().default('crypto'),
    quoteUnit: instrumentUnitEnum('quote_unit').notNull().default('unit'),
    unitSize: amount('unit_size').notNull().default('1'),
    contractSize: amount('contract_size'),
    pipSize: amount('pip_size'),
    schedule: tradingScheduleEnum('schedule').notNull().default('crypto-24x7'),
    paper: boolean('paper').notNull().default(false),
    test: boolean('test').notNull().default(false),
    testFixture: jsonb('test_fixture'),
    optionType: optionTypeEnum('option_type'),
    optionStyle: optionStyleEnum('option_style'),
    optionStrike: amount('option_strike'),
    optionExpiryAt: tstz('option_expiry_at'),
    settlementFixing: text('settlement_fixing'),
    futuresContractStyle: futuresContractStyleEnum('futures_contract_style'),
    futuresExpiryAt: tstz('futures_expiry_at'),
    futuresSettlementFixing: text('futures_settlement_fixing'),
    planes: text('planes').array().notNull().default(['fiat']),
    tickSize: amount('tick_size').notNull(),
    lotSize: amount('lot_size').notNull(),
    minQty: amount('min_qty').notNull(),
    maxQty: amount('max_qty'),
    minNotional: amount('min_notional').notNull(),
    status: marketStatusEnum('status').notNull().default('pending'),
    makerBps: bps('maker_bps').notNull(),
    takerBps: bps('taker_bps').notNull(),
    listedAt: tstz('listed_at'),
    delistsAt: tstz('delists_at'),
    openingWindowEndsAt: tstz('opening_window_ends_at'),
    zone: text('zone'),
    zoneOrderCap: amount('zone_order_cap'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('markets_symbol_idx').on(t.symbol),
    index('markets_status_idx').on(t.status),
    index('markets_pair_idx').on(t.baseAsset, t.quoteAsset),
    index('markets_asset_class_idx').on(t.assetClass),
  ],
);

export const orders = trade.table(
  'orders',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    subAccountId: uuid('sub_account_id'),
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id),
    clientOrderId: text('client_order_id'),
    side: orderSideEnum('side').notNull(),
    type: orderTypeEnum('type').notNull(),
    price: amount('price'),
    qty: amount('qty').notNull(),
    filledQty: amount('filled_qty').notNull().default('0'),
    status: orderStatusEnum('status').notNull().default('pending'),
    tif: timeInForceEnum('tif').notNull().default('GTC'),
    holdAsset: text('hold_asset').notNull(),
    holdAmount: amount('hold_amount').notNull(),
    amendReleased: amount('amend_released').notNull().default('0'),
    feeDiscountBps: bps('fee_discount_bps').notNull().default('0'),
    feeTier: text('fee_tier').notNull().default('regular'),
    tierVolume: boolean('tier_volume').notNull().default(true),
    feeCurrency: text('fee_currency'),
    feeIfcDiscountBps: integer('fee_ifc_discount_bps'),
    tag: text('tag'),
    protectionPrice: amount('protection_price'),
    engineSequence: integer('engine_sequence'),
    engineVersion: integer('engine_version').notNull().default(1),
    seeded: boolean('seeded').notNull().default(false),
    rejectCode: text('reject_code'),
    recoveryReason: text('recovery_reason'),
    reconciliationKey: text('reconciliation_key'),
    holdCheckedAt: tstz('hold_checked_at'),
    holdStrandedAt: tstz('hold_stranded_at'),
    engineLeftReason: text('engine_left_reason'),
    closeRetriedAt: tstz('close_retried_at'),
    lifecycleProof: jsonb('lifecycle_proof'),
    engineRequest: jsonb('engine_request'),
    replacementOf: uuid('replacement_of'),
    replacementRequestHash: text('replacement_request_hash'),
    sessionId: text('session_id'),
    apiKeyId: text('api_key_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('orders_client_id_idx').on(t.userId, t.marketId, t.clientOrderId),
    index('orders_user_status_idx').on(t.userId, t.status),
    index('orders_market_status_idx').on(t.marketId, t.status),
    index('orders_created_idx').on(t.createdAt),
  ],
);

export const orderReplaceRequests = trade.table(
  'order_replace_requests',
  {
    userId: uuid('user_id').notNull(),
    marketId: uuid('market_id').notNull(),
    clientOrderId: text('client_order_id').notNull(),
    originalOrderId: uuid('original_order_id').notNull(),
    requestHash: text('request_hash').notNull(),
    replacementOrderId: uuid('replacement_order_id'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('order_replace_requests_key_idx').on(t.userId, t.marketId, t.clientOrderId),
    index('order_replace_requests_original_idx').on(t.originalOrderId),
  ],
);

export const fills = trade.table(
  'fills',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    counterOrderId: uuid('counter_order_id').notNull(),
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id),
    userId: uuid('user_id').notNull(),
    side: orderSideEnum('side').notNull(),
    liquidity: liquidityEnum('liquidity').notNull(),
    price: amount('price').notNull(),
    qty: amount('qty').notNull(),
    quoteAmount: amount('quote_amount').notNull(),
    feeAsset: text('fee_asset').notNull(),
    feeAmount: amount('fee_amount').notNull(),
    feeBps: bps('fee_bps').notNull(),
    rebateBps: integer('rebate_bps'),
    rebateAmount: amount('rebate_amount'),
    rebateAsset: text('rebate_asset'),
    feeFallback: text('fee_fallback'),
    bookedAt: tstz('booked_at'),
    payTriedAt: tstz('pay_tried_at'),
    sequence: integer('sequence').notNull(),
    ts: tstz('ts').notNull().defaultNow(),
    sessionId: text('session_id'),
    apiKeyId: text('api_key_id'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('fills_market_sequence_role_idx').on(t.marketId, t.sequence, t.liquidity),
    index('fills_order_idx').on(t.orderId),
    index('fills_user_ts_idx').on(t.userId, t.ts),
    index('fills_market_ts_idx').on(t.marketId, t.ts),
  ],
);

export const spotCandles = trade.table(
  'spot_candles',
  {
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id),
    timeframe: text('timeframe').notNull(),
    openTimeMs: bigint('open_time_ms', { mode: 'number' }).notNull(),
    open: amount('open').notNull(),
    high: amount('high').notNull(),
    low: amount('low').notNull(),
    close: amount('close').notNull(),
    volume: amount('volume').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.marketId, t.timeframe, t.openTimeMs] }),
    index('spot_candles_market_tf_time_idx').on(t.marketId, t.timeframe, t.openTimeMs),
  ],
);

export const positionSideEnum = trade.enum('position_side', ['long', 'short']);
export const marginModeEnum = trade.enum('margin_mode', ['cross', 'isolated']);
export const positionStatusEnum = trade.enum('position_status', ['open', 'closing', 'closed', 'liquidated']);

export const positions = trade.table(
  'positions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id),
    side: positionSideEnum('side').notNull(),
    status: positionStatusEnum('status').notNull().default('open'),
    marginMode: marginModeEnum('margin_mode').notNull().default('isolated'),
    size: amount('size').notNull(),
    entryPrice: amount('entry_price').notNull(),
    leverage: amount('leverage').notNull().default('1'),
    marginInitial: amount('margin_initial').notNull(),
    marginCurrent: amount('margin_current').notNull(),
    marginAsset: text('margin_asset').notNull(),
    fundingPaid: amount('funding_paid').notNull().default('0'),
    marginAdjustSeq: integer('margin_adjust_seq').notNull().default(1),
    marginAdjustRequest: text('margin_adjust_request'),
    liqPrice: amount('liq_price'),
    openedAt: tstz('opened_at').notNull().defaultNow(),
    closedAt: tstz('closed_at'),
    closingReason: text('closing_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('positions_user_status_idx').on(t.userId, t.status), index('positions_market_idx').on(t.marketId)],
);

export const positionMarginAdjustments = trade.table(
  'position_margin_adjustments',
  {
    positionId: uuid('position_id')
      .notNull()
      .references(() => positions.id, { onDelete: 'cascade' }),
    clientAdjustmentId: text('client_adjustment_id').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    sequence: integer('sequence').notNull(),
    status: text('status').notNull().default('pending'),
    result: jsonb('result'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    completedAt: tstz('completed_at'),
    postAttemptedAt: tstz('post_attempted_at'),
    plannedDelta: amount('planned_delta'),
  },
  (t) => [
    primaryKey({ columns: [t.positionId, t.clientAdjustmentId] }),
    uniqueIndex('position_margin_adjustments_one_pending_idx')
      .on(t.positionId)
      .where(sql`${t.status} = 'pending'`),
    uniqueIndex('position_margin_adjustments_position_sequence_idx').on(t.positionId, t.sequence),
    index('position_margin_adjustments_pending_idx')
      .on(t.createdAt, t.positionId)
      .where(sql`${t.status} = 'pending'`),
  ],
);

export const positionFundingApplied = trade.table(
  'position_funding_applied',
  {
    positionId: uuid('position_id')
      .notNull()
      .references(() => positions.id, { onDelete: 'cascade' }),
    periodId: text('period_id').notNull(),
    paid: amount('paid').notNull(),
    appliedAt: tstz('applied_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.positionId, t.periodId] }), index('position_funding_applied_period_idx').on(t.periodId)],
);

export const futuresMarkSamples = trade.table(
  'futures_mark_samples',
  {
    marketId: uuid('market_id')
      .notNull()
      .references(() => markets.id, { onDelete: 'cascade' }),
    price: amount('price').notNull(),
    observedAt: tstz('observed_at').notNull(),
    source: text('source').notNull(),
  },
  (t) => [primaryKey({ columns: [t.marketId, t.observedAt] })],
);

export const schema = {
  markets,
  orders,
  orderReplaceRequests,
  fills,
  positions,
  positionMarginAdjustments,
  positionFundingApplied,
  futuresMarkSamples,
};

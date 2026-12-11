import type { AssetClass, ScheduleKey } from '@intafaced/contracts';
import type { Amount } from '@intafaced/ledger-client';
import type { LifecycleAdmissionProof } from '../lifecycle-proof.js';
import type { EngineSubmitRequest } from './matching-client.js';
import type { OrderStatus } from './order-status.js';

export type { OrderStatus };

export type MarketKind = 'spot' | 'futures' | 'options';
export type MarketStatus = 'pending' | 'active' | 'halted' | 'delisted';
export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit';
export type TimeInForce = 'GTC' | 'IOC' | 'FOK' | 'PO' | 'MOC' | 'GTD' | 'GTT';
export type RecoveryReason = 'SUBMIT_UNKNOWN' | 'CANCEL_UNKNOWN' | 'AMEND_UNKNOWN' | 'RECONCILIATION_REQUIRED';
export type AmendPriority = 'retained' | 'lost';
export type Liquidity = 'maker' | 'taker';

export type ReconcileCase =
  | 'orphan_pending'
  | 'pending_in_flight'
  | 'open_hold_no_engine'
  | 'open_hold_no_engine_unknown'
  | 'open_hold_engine_cleared'
  | 'open_engine_no_hold'
  | 'open_engine_live_left'
  | 'recovery_required_live'
  | 'recovery_required_absent'
  | 'recovery_required_no_hold'
  | 'terminal'
  | 'not_found';

export type ReconcileAction = 'deleted' | 'released' | 'fail_closed' | 'none';

export interface ReconcileResult {
  readonly orderId: string;
  readonly case: ReconcileCase;
  readonly action: ReconcileAction;
  readonly holdBefore: string;
  readonly engineLive: boolean | null;
  readonly detail: string;
}

export type MarketZone = 'higher_risk';

export interface Market {
  readonly id: string;
  readonly symbol: string;
  readonly baseAsset: string;
  readonly quoteAsset: string;
  readonly kind: MarketKind;
  readonly tickSize: Amount;
  readonly lotSize: Amount;
  readonly minQty: Amount;
  readonly maxQty: Amount | null;
  readonly minNotional: Amount;
  readonly status: MarketStatus;
  readonly makerBps: number;
  readonly takerBps: number;
  readonly listedAt: Date | null;
  readonly delistsAt?: Date | null;
  readonly openingWindowEndsAt?: Date | null;
  readonly zone?: MarketZone | null;
  readonly zoneOrderCap?: Amount | null;
  readonly assetClass: AssetClass;
  readonly schedule: ScheduleKey;
  readonly paper: boolean;
  readonly displayName?: string;
  readonly test?: boolean;
  readonly testFixture?: {
    readonly leverageCap: string;
    readonly markFeed: string;
    readonly liquidationPolicy: string | Record<string, unknown>;
  } | null;
  readonly futuresContractStyle?: 'perpetual' | 'dated' | null;
  readonly futuresExpiryAt?: Date | null;
  readonly futuresSettlementFixing?: string | null;
  readonly futuresFamily?: 'linear' | 'inverse' | null;
  readonly futuresSettleAsset?: string | null;
  readonly contractSize?: Amount | null;
  readonly option?: { readonly type: 'call' | 'put'; readonly strike: Amount; readonly expiryAt: Date };
}

export interface OrderAmendment {
  readonly kind: 'amend' | 'replace';
  readonly at: string;
  readonly quantity: string | null;
  readonly price: string | null;
  readonly version: string | null;
  readonly relatedOrderId: string | null;
  readonly direction: 'replaced_by' | 'replaces' | null;
}

export interface OrderRecord {
  readonly id: string;
  readonly userId: string;
  readonly subAccountId: string | null;
  readonly marketId: string;
  readonly clientOrderId: string | null;
  readonly side: OrderSide;
  readonly type: OrderType;
  readonly price: Amount | null;
  readonly qty: Amount;
  readonly filledQty: Amount;
  readonly status: OrderStatus;
  readonly tif: TimeInForce;
  readonly holdAsset: string;
  readonly holdAmount: Amount;
  readonly amendReleased: Amount;
  readonly feeDiscountBps: number;
  readonly feeTier: string;
  readonly feeCurrency?: string | null;
  readonly feeIfcDiscountBps?: number | null;
  readonly tag: string | null;
  readonly protectionPrice: Amount | null;
  readonly engineSequence: number | null;
  readonly engineVersion: number;
  readonly seeded: boolean;
  readonly rejectCode: string | null;
  readonly recoveryReason: RecoveryReason | null;
  readonly reconciliationKey: string | null;
  readonly lifecycleProof: LifecycleAdmissionProof | null;
  readonly engineRequest?: EngineSubmitRequest | null;
  readonly replacementOf: string | null;
  readonly replacementRequestHash: string | null;
  readonly sessionId: string | null;
  readonly apiKeyId: string | null;
  readonly createdAt: Date;
}

export type ReplaceOutcomeCode =
  | 'REPLACED'
  | 'IDEMPOTENT_RETRY'
  | 'ORIGINAL_NOT_REPLACEABLE'
  | 'ORIGINAL_PARTIAL'
  | 'REPLACE_CONFLICT'
  | 'CANCEL_UNKNOWN'
  | 'RECONCILIATION_REQUIRED'
  | 'REPLACEMENT_SUBMIT_UNKNOWN'
  | 'REPLACEMENT_NOT_SUBMITTED'
  | 'LIFECYCLE_REFUSED'
  | 'LIMIT_REFUSED';

export interface ReplaceOrderOutcome {
  readonly accepted: boolean;
  readonly idempotent: boolean;
  readonly code: ReplaceOutcomeCode;
  readonly reasonCode: string | null;
  readonly reconciliationRequired: boolean;
  readonly original: OrderRecord;
  readonly replacement: OrderRecord | null;
}

export type AmendOutcomeCode =
  | 'AMENDED'
  | 'IDEMPOTENT_RETRY'
  | 'NOT_AMENDABLE'
  | 'CANCEL_REPLACE'
  | 'LIFECYCLE_REFUSED'
  | 'AMEND_UNKNOWN'
  | 'VERSION_MISMATCH'
  | 'ENGINE_REFUSED';

export interface AmendOrderOutcome {
  readonly accepted: boolean;
  readonly idempotent: boolean;
  readonly code: AmendOutcomeCode;
  readonly reasonCode: string | null;
  readonly reconciliationRequired: boolean;
  readonly path: 'NATIVE_AMEND';
  readonly priority: AmendPriority | null;
  readonly order: OrderRecord;
}

export interface FillRecord {
  readonly id: string;
  readonly orderId: string;
  readonly counterOrderId: string;
  readonly marketId: string;
  readonly userId: string;
  readonly side: OrderSide;
  readonly liquidity: Liquidity;
  readonly price: Amount;
  readonly qty: Amount;
  readonly quoteAmount: Amount;
  readonly feeAsset: string;
  readonly feeAmount: Amount;
  readonly feeBps: number;
  readonly rebate?: { readonly bps: number; readonly amount: Amount; readonly asset: string } | null;
  readonly feeFallback?: string | null;
  readonly sequence: number;
  readonly ts: Date;
  readonly sessionId: string | null;
  readonly apiKeyId: string | null;
}

export interface PublicTapePrint {
  readonly id: string;
  readonly side: OrderSide;
  readonly price: Amount;
  readonly qty: Amount;
  readonly quoteAmount: Amount;
  readonly sequence: number;
  readonly ts: Date;
}

export interface Candle {
  readonly openTimeMs: number;
  readonly open: Amount;
  readonly high: Amount;
  readonly low: Amount;
  readonly close: Amount;
  readonly volume: Amount;
}

export type TradeErrorCode =
  | 'trade.market_not_found'
  | 'trade.market_not_tradable'
  // Distinct from `market_not_tradable` on purpose: that one means an operator
  // halted the listing and the caller should stop asking, this one means the
  // venue is between sessions and the same order will be fine on Monday.
  | 'trade.market_closed'
  | 'trade.mode_limit_only'
  | 'trade.opening_window'
  | 'trade.higher_risk_zone'
  | 'trade.zone_setting_unset'
  | 'trade.zone_cap_exceeded'
  | 'trade.rpi_unavailable'
  | 'trade.mode_cancel_only'
  | 'trade.mode_post_only'
  | 'trade.market_halted'
  | 'trade.venue_halted'
  | 'trade.market_reduce_only'
  | 'trade.market_post_only'
  | 'trade.market_prelaunch'
  | 'trade.market_expired'
  | 'trade.market_delisted'
  | 'trade.market_suspended'
  | 'trade.lifecycle_authority_unavailable'
  | 'trade.lifecycle_dossier_required'
  | 'trade.lifecycle_dossier_invalid'
  | 'trade.lifecycle_readiness_socket'
  | 'trade.lifecycle_transition_partial'
  | 'trade.lifecycle_transition_unknown'
  | 'trade.lifecycle_recovery_required'
  | 'trade.hold_unknown'
  | 'trade.hold_not_booked'
  | 'trade.product_disabled'
  | 'trade.matching_market_missing'
  | 'trade.matching_unavailable'
  | 'trade.no_book'
  | 'trade.lifecycle_wrong_market'
  | 'trade.market_status_unknown'
  | 'trade.lifecycle_authority_stale'
  | 'trade.lifecycle_proof_mismatch'
  | 'trade.unknown_schedule'
  | 'trade.unknown_asset_class'
  | 'trade.fx_not_spot'
  | 'trade.fx_holiday_calendar_unpublished'
  | 'trade.fx_holiday'
  | 'trade.market_kind_unsupported'
  | 'trade.order_type_unsupported'
  | 'trade.request_expired'
  | 'trade.stp_mode_unsupported'
  | 'trade.tag_unsupported'
  | 'trade.invalid_tag'
  | 'trade.fee_currency_unsupported'
  | 'trade.fee_currency_ifc_unset'
  | 'trade.fee_ifc_index_unset'
  | 'trade.fee_ifc_discount_unavailable'
  | 'trade.trigger_source_unset'
  | 'trade.invalid_qty'
  | 'trade.invalid_price'
  | 'trade.ieee_money'
  | 'trade.below_min_notional'
  | 'trade.client_order_id_required'
  | 'trade.client_order_id_conflict'
  | 'trade.bracket_exit_failed'
  | 'trade.no_reference_price'
  | 'trade.spot_disabled'
  | 'trade.futures_disabled'
  | 'trade.seed_disabled'
  | 'trade.buyback_house_maker'
  | 'trade.buyback_invalid'
  | 'trade.buyback_in_flight'
  | 'trade.buyback_conflict'
  | 'trade.buyback_book_unreadable'
  | 'trade.seed_must_make'
  | 'trade.order_not_found'
  | 'trade.invalid_cursor'
  | 'trade.order_not_open'
  | 'trade.queue_unavailable'
  | 'trade.not_owner'
  | 'trade.perks_unavailable'
  | 'trade.dust_fill'
  | 'trade.fee_exceeds_fill'
  | 'trade.fee_schedule_blank'
  | 'trade.fee_product_unpublished'
  | 'trade.rebate_recipe_unavailable'
  | 'trade.min_fee_recipe_unavailable'
  | 'trade.unsettled_asset_class_listing'
  | 'trade.options_settlement_law_unset'
  | 'trade.options_fixing_unconfigured'
  | 'trade.options_terms_incomplete'
  | 'trade.insurance_fund_empty'
  | 'trade.dated_futures_expiry_required'
  | 'trade.dated_futures_terms_incomplete'
  | 'trade.dated_futures_fixing_unconfigured'
  | 'trade.dated_futures_settlement_price_unset'
  | 'trade.dated_futures_expired'
  | 'trade.paper_fill_refused'
  | 'trade.paper_options_balance_unset'
  | 'trade.paper_options_buying_power'
  | 'trade.paper_option_no_position'
  | 'trade.paper_option_terms_incomplete'
  | 'trade.paper_option_expired'
  | 'trade.paper_option_not_marketable'
  | 'trade.paper_option_post_only'
  | 'trade.paper_option_asset_mismatch'
  | 'trade.hold_uncovered'
  | 'trade.cancel_ahead_of_fill'
  | 'trade.amend_ahead_of_fill'
  | 'trade.fill_unpaid'
  | 'trade.engine_miss_unproven'
  | 'trade.reconcile_unknown_engine_miss'
  | 'trade.convert_disabled'
  | 'trade.convert_two_leg_unbuilt'
  | 'trade.convert_pair_unlisted'
  | 'trade.convert_limit_unset'
  | 'trade.convert_limit_conflict'
  | 'trade.convert_limit_not_found'
  | 'trade.convert_limit_not_waiting'
  | 'trade.standing_instruction_disabled'
  | 'trade.convert_no_liquidity'
  | 'trade.convert_liquidity_unavailable'
  | 'trade.convert_insufficient_depth'
  | 'trade.convert_price_moved'
  | 'trade.convert_missing_id'
  | 'trade.convert_quote_missing'
  | 'trade.convert_quote_expired'
  | 'trade.convert_expiry_missing'
  | 'trade.convert_amounts_missing'
  | 'trade.convert_source_missing'
  | 'trade.convert_not_owner'
  | 'trade.convert_invalid_qty'
  | 'trade.convert_bad_depth'
  | 'trade.convert_bad_spread'
  | 'trade.convert_spread_unset'
  | 'trade.convert_quote_ttl_unset'
  | 'trade.convert_spread_too_high'
  | 'trade.slippage_cap_unset'
  | 'trade.spread_limit_unset'
  | 'trade.close_slippage_unset'
  | 'trade.slippage_tolerance_invalid'
  | 'trade.protection_unset'
  | 'trade.price_band_unset'
  | 'trade.open_orders_cap_unset'
  | 'trade.min_notional_unset'
  | 'trade.limit_max_order'
  | 'trade.limit_max_position'
  | 'trade.limit_max_loss'
  | 'trade.limit_max_open_orders'
  | 'trade.max_open_orders_invalid'
  | 'trade.mm_seed_bps_unset'
  | 'trade.otc_desk_law_blank'
  | 'trade.otc_stake_gate'
  | 'trade.otc_stake_unavailable'
  | 'trade.otc_no_reference_price'
  | 'trade.otc_invalid_qty'
  | 'trade.otc_invalid_price'
  | 'trade.otc_bad_spread'
  | 'trade.otc_quote_expired'
  | 'trade.otc_last_look_forbidden'
  | 'trade.otc_not_owner'
  | 'trade.otc_quote_missing'
  | 'trade.otc_already_settled'
  | 'trade.otc_settle_refused'
  | 'trade.rfq_missing_size'
  | 'trade.rfq_size_not_set'
  | 'trade.rfq_below_minimum'
  | 'trade.rfq_missing_price'
  | 'trade.rfq_already_bound'
  | 'trade.rfq_allocation_refused'
  | 'trade.rfq_give_up_refused'
  | 'trade.algo_disabled'
  | 'trade.algo_invalid_qty'
  | 'trade.algo_invalid_schedule'
  | 'trade.algo_unsupported_kind'
  | 'trade.bots_paused_by_platform'
  | 'trade.algo_not_found'
  | 'trade.algo_duplicate_id'
  | 'trade.algo_bad_state'
  | 'trade.algo_no_liquidity'
  | 'trade.algo_price_band'
  | 'trade.algo_mark_unusable'
  | 'trade.algo_mark_missing'
  | 'trade.algo_mark_invalid'
  | 'trade.algo_mark_policy_unset'
  | 'trade.algo_insufficient_balance'
  | 'trade.bots_verification_level_not_set'
  | 'trade.bots_verification_insufficient'
  | 'trade.algo_balance_unreadable'
  | 'trade.algo_child_refused'
  | 'trade.algo_child_cancel_failed'
  | 'trade.algo_principal_unavailable'
  | 'trade.algo_market_closed'
  | 'trade.algo_volume_immature'
  | 'trade.algo_no_volume'
  | 'trade.algo_kind_not_built'
  | 'trade.algo_params_immutable'
  | 'trade.amend_qty_up'
  | 'trade.algo_amend_below_placed'
  | 'trade.algo_resume_extends_too_far'
  | 'trade.algo_cancel_incomplete'
  | 'trade.algo_chase_distance_required'
  | 'trade.sub_account_unavailable'
  | 'trade.sub_account_denied'
  | 'trade.sub_account_revoked'
  | 'trade.email_proof_required'
  | 'trade.identity_unavailable'
  /**
   * Two DIFFERENT matches claimed one `(market, sequence, role)`.
   *
   * Not a redelivery — that case is absorbed silently and correctly. This is
   * the engine's business key being REUSED, which means `fillIdFor(market,
   * seq)` no longer identifies one match and the ledger's `trade.fill:<id>`
   * key would fold two trades onto one transaction. Loud on purpose; see
   * `settleFill`.
   */
  | 'trade.fill_sequence_conflict'
  | 'trade.engine_sequence_regressed'
  | 'trade.missing_expire_at'
  | 'trade.invalid_expiry'
  | 'trade.engine_clock_missing'
  | 'trade.missing_oco_trigger'
  | 'trade.oco_stop_limit_required'
  | 'trade.oco_price_order'
  | 'trade.cancel_all_after_rejected'
  | 'trade.cancel_all_after_unset'
  | 'trade.oco_sibling_terminal'
  | 'trade.position_flat'
  | 'trade.invalid_tif'
  | 'trade.min_qty_exceeds_qty'
  | 'trade.iceberg_display_missing'
  | 'trade.iceberg_display_not_smaller'
  | 'trade.iceberg_display_invalid'
  | 'trade.iceberg_symbol_cap'
  | 'trade.stop_trigger_invalid'
  | 'trade.missing_strike'
  | 'trade.missing_expiry'
  | 'trade.missing_qty'
  | 'trade.missing_stop_price'
  | 'trade.missing_price'
  | 'trade.missing_trail'
  | 'trade.missing_mark'
  | 'trade.aon_iceberg'
  | 'trade.peg_unsupported'
  | 'trade.midpoint_unsupported'
  | 'trade.relative_unsupported'
  | 'trade.auction_unsupported'
  | 'trade.benchmark_unsupported'
  | 'trade.self_trade'
  | 'trade.missing_collar'
  | 'trade.outside_collar'
  | 'trade.missing_combo_legs'
  | 'trade.missing_ratio'
  | 'trade.combo_disagrees'
  | 'trade.combo_unsupported'
  | 'trade.combo_double_hold'
  | 'trade.auth_attribution_missing'
  | 'trade.operator_fat_finger'
  | 'trade.price_band'
  | 'trade.operator_throttle'
  | 'trade.circuit_breaker_reference_unset'
  | 'trade.candles_range_point_cap'
  | 'trade.inverse_family_unsupported'
  | 'trade.futures_settle_asset_mismatch'
  | 'trade.futures_settle_asset_unconfigured'
  | 'trade.futures_family_terms_incomplete'
  | 'trade.premarket_params_unset'
  | 'trade.history_book_interval_unset'
  | 'trade.history_dataset_not_found'
  | 'trade.history_venue_file_not_corrected';

export class TradeError extends Error {
  readonly data?: Readonly<Record<string, string>>;

  constructor(
    message: string,
    readonly code: TradeErrorCode,
    data?: Readonly<Record<string, string>>,
  ) {
    super(message);
    this.name = 'TradeError';
    this.data = data;
  }
}

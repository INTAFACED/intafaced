import { AuthError, type AuthErrorCode } from '@intafaced/auth';
import { type ExchangeErrorCode } from '@intafaced/exchange-contract';
import { LedgerError, MoneyError } from '@intafaced/ledger-client';
import { MatchingNoBookError, MatchingUnavailableError, TRADE_QUEUE_UNAVAILABLE } from './spot/matching-client.js';
import { TradeError, type TradeErrorCode } from './spot/types.js';
import { TradingControlError } from './controls/trading-controls.js';
import { POSTING_FROZEN, publicLedgerCode, publicLedgerMessage, SETTLEMENT_PENDING } from './ledger-public-code.js';
import { safeErrorFields } from './trpc-error-log.js';

export interface CcxtErrorBody {
  code: ExchangeErrorCode;
  message: string;
  intafacedCode?: string;
  retryAfter?: number;
}

export interface CcxtErrorResponse {
  status: number;
  body: CcxtErrorBody;
}

interface Arm {
  ccxt: ExchangeErrorCode;
  status: number;
}

const LEDGER_CCXT_CLASS: Partial<Record<string, ExchangeErrorCode>> = {
  'ledger.insufficient_funds': 'InsufficientFunds',
};

const TRADE_ERROR_MAP: Record<TradeErrorCode, Arm> = {
  'trade.market_not_found': { ccxt: 'BadSymbol', status: 404 },
  'trade.market_not_tradable': { ccxt: 'BadSymbol', status: 403 },
  'trade.market_kind_unsupported': { ccxt: 'BadSymbol', status: 403 },
  'trade.futures_disabled': { ccxt: 'NotSupported', status: 403 },

  'trade.market_closed': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.mode_limit_only': { ccxt: 'InvalidOrder', status: 400 },
  'trade.opening_window': { ccxt: 'InvalidOrder', status: 400 },
  'trade.higher_risk_zone': { ccxt: 'InvalidOrder', status: 400 },
  'trade.zone_setting_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.zone_cap_exceeded': { ccxt: 'InvalidOrder', status: 400 },
  'trade.rpi_unavailable': { ccxt: 'InvalidOrder', status: 400 },
  'trade.mode_cancel_only': { ccxt: 'InvalidOrder', status: 400 },
  'trade.mode_post_only': { ccxt: 'InvalidOrder', status: 400 },
  'trade.market_halted': { ccxt: 'BadSymbol', status: 403 },
  'trade.venue_halted': { ccxt: 'InvalidOrder', status: 403 },
  'trade.market_reduce_only': { ccxt: 'InvalidOrder', status: 403 },
  'trade.market_post_only': { ccxt: 'InvalidOrder', status: 403 },
  'trade.market_prelaunch': { ccxt: 'InvalidOrder', status: 403 },
  'trade.market_expired': { ccxt: 'InvalidOrder', status: 403 },
  'trade.market_delisted': { ccxt: 'InvalidOrder', status: 403 },
  'trade.market_suspended': { ccxt: 'BadSymbol', status: 403 },
  'trade.lifecycle_authority_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_dossier_required': { ccxt: 'BadSymbol', status: 403 },
  'trade.lifecycle_dossier_invalid': { ccxt: 'BadSymbol', status: 403 },
  'trade.lifecycle_readiness_socket': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_transition_partial': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_transition_unknown': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_recovery_required': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.hold_unknown': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.hold_not_booked': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.product_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.matching_market_missing': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.matching_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.bracket_exit_failed': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.no_book': { ccxt: 'ExchangeError', status: 404 },
  'trade.lifecycle_wrong_market': { ccxt: 'BadSymbol', status: 403 },
  'trade.market_status_unknown': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_authority_stale': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.lifecycle_proof_mismatch': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.unknown_schedule': { ccxt: 'BadRequest', status: 400 },
  'trade.unknown_asset_class': { ccxt: 'BadRequest', status: 400 },
  'trade.fx_not_spot': { ccxt: 'NotSupported', status: 403 },
  'trade.fx_holiday_calendar_unpublished': { ccxt: 'BadRequest', status: 400 },
  'trade.fx_holiday': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.unsettled_asset_class_listing': { ccxt: 'BadRequest', status: 400 },
  'trade.options_settlement_law_unset': { ccxt: 'BadRequest', status: 400 },
  'trade.options_fixing_unconfigured': { ccxt: 'BadRequest', status: 400 },
  'trade.options_terms_incomplete': { ccxt: 'BadRequest', status: 400 },
  'trade.insurance_fund_empty': { ccxt: 'BadRequest', status: 400 },
  'trade.dated_futures_expiry_required': { ccxt: 'BadRequest', status: 400 },
  'trade.dated_futures_terms_incomplete': { ccxt: 'BadRequest', status: 400 },
  'trade.dated_futures_fixing_unconfigured': { ccxt: 'BadRequest', status: 400 },
  'trade.inverse_family_unsupported': { ccxt: 'NotSupported', status: 403 },
  'trade.futures_settle_asset_mismatch': { ccxt: 'BadRequest', status: 400 },
  'trade.futures_settle_asset_unconfigured': { ccxt: 'BadRequest', status: 400 },
  'trade.futures_family_terms_incomplete': { ccxt: 'BadRequest', status: 400 },
  'trade.premarket_params_unset': { ccxt: 'BadRequest', status: 400 },
  'trade.dated_futures_settlement_price_unset': { ccxt: 'BadRequest', status: 400 },
  'trade.dated_futures_expired': { ccxt: 'InvalidOrder', status: 403 },
  'trade.spot_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.seed_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.buyback_house_maker': { ccxt: 'InvalidOrder', status: 409 },
  'trade.buyback_invalid': { ccxt: 'BadRequest', status: 400 },
  'trade.buyback_in_flight': { ccxt: 'InvalidOrder', status: 409 },
  'trade.buyback_conflict': { ccxt: 'InvalidOrder', status: 409 },
  'trade.buyback_book_unreadable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.seed_must_make': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.convert_two_leg_unbuilt': { ccxt: 'NotSupported', status: 501 },
  'trade.convert_pair_unlisted': { ccxt: 'BadSymbol', status: 400 },
  'trade.convert_limit_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.convert_limit_conflict': { ccxt: 'InvalidOrder', status: 409 },
  'trade.convert_limit_not_found': { ccxt: 'OrderNotFound', status: 404 },
  'trade.convert_limit_not_waiting': { ccxt: 'InvalidOrder', status: 409 },
  'trade.standing_instruction_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.convert_quote_missing': { ccxt: 'OrderNotFound', status: 404 },
  'trade.convert_quote_expired': { ccxt: 'InvalidOrder', status: 409 },
  'trade.convert_expiry_missing': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_amounts_missing': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_source_missing': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.convert_not_owner': { ccxt: 'PermissionDenied', status: 403 },
  'trade.otc_desk_law_blank': { ccxt: 'OnMaintenance', status: 503 },
  'trade.otc_settle_refused': { ccxt: 'OnMaintenance', status: 503 },
  'trade.otc_stake_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.otc_stake_gate': { ccxt: 'PermissionDenied', status: 403 },
  'trade.otc_not_owner': { ccxt: 'PermissionDenied', status: 403 },
  'trade.otc_no_reference_price': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.otc_invalid_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.otc_invalid_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.otc_bad_spread': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.otc_quote_expired': { ccxt: 'InvalidOrder', status: 409 },
  'trade.otc_last_look_forbidden': { ccxt: 'InvalidOrder', status: 409 },
  'trade.otc_quote_missing': { ccxt: 'OrderNotFound', status: 404 },
  'trade.otc_already_settled': { ccxt: 'InvalidOrder', status: 409 },
  'trade.rfq_missing_size': { ccxt: 'InvalidOrder', status: 400 },
  'trade.rfq_size_not_set': { ccxt: 'OnMaintenance', status: 503 },
  'trade.rfq_below_minimum': { ccxt: 'InvalidOrder', status: 400 },
  'trade.rfq_missing_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.rfq_already_bound': { ccxt: 'InvalidOrder', status: 409 },
  'trade.rfq_allocation_refused': { ccxt: 'OnMaintenance', status: 503 },
  'trade.rfq_give_up_refused': { ccxt: 'OnMaintenance', status: 503 },

  'trade.order_type_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.request_expired': { ccxt: 'InvalidOrder', status: 400 },
  'trade.stp_mode_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.tag_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_tag': { ccxt: 'InvalidOrder', status: 400 },
  'trade.fee_currency_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.fee_currency_ifc_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.fee_ifc_index_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.fee_ifc_discount_unavailable': { ccxt: 'OnMaintenance', status: 503 },
  'trade.trigger_source_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.ieee_money': { ccxt: 'InvalidOrder', status: 400 },
  'trade.below_min_notional': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_invalid_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.convert_missing_id': { ccxt: 'BadRequest', status: 400 },
  'trade.client_order_id_required': { ccxt: 'InvalidOrder', status: 400 },
  'trade.client_order_id_conflict': { ccxt: 'InvalidOrder', status: 409 },
  'trade.sub_account_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.sub_account_denied': { ccxt: 'PermissionDenied', status: 403 },
  'trade.sub_account_revoked': { ccxt: 'PermissionDenied', status: 403 },
  'trade.email_proof_required': { ccxt: 'PermissionDenied', status: 403 },
  'trade.identity_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },

  'trade.order_not_found': { ccxt: 'OrderNotFound', status: 404 },
  'trade.invalid_cursor': { ccxt: 'BadRequest', status: 400 },
  'trade.order_not_open': { ccxt: 'InvalidOrder', status: 409 },
  'trade.queue_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.not_owner': { ccxt: 'PermissionDenied', status: 403 },

  'trade.convert_no_liquidity': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.convert_liquidity_unavailable': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.convert_insufficient_depth': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.convert_bad_depth': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.convert_price_moved': { ccxt: 'InvalidOrder', status: 409 },

  'trade.convert_spread_too_high': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.convert_bad_spread': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.convert_spread_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.convert_quote_ttl_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.slippage_cap_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.spread_limit_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.close_slippage_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.slippage_tolerance_invalid': { ccxt: 'InvalidOrder', status: 400 },
  'trade.protection_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.price_band_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.open_orders_cap_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.min_notional_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.limit_max_order': { ccxt: 'InvalidOrder', status: 422 },
  'trade.limit_max_position': { ccxt: 'InvalidOrder', status: 422 },
  'trade.limit_max_loss': { ccxt: 'InvalidOrder', status: 422 },
  'trade.limit_max_open_orders': { ccxt: 'InvalidOrder', status: 422 },
  'trade.max_open_orders_invalid': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.mm_seed_bps_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.no_reference_price': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.perks_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },

  'trade.dust_fill': { ccxt: 'ExchangeError', status: 500 },
  'trade.fee_exceeds_fill': { ccxt: 'ExchangeError', status: 500 },
  'trade.fee_schedule_blank': { ccxt: 'BadRequest', status: 400 },
  'trade.fee_product_unpublished': { ccxt: 'BadRequest', status: 400 },
  'trade.rebate_recipe_unavailable': { ccxt: 'BadRequest', status: 400 },
  'trade.min_fee_recipe_unavailable': { ccxt: 'BadRequest', status: 400 },
  'trade.paper_fill_refused': { ccxt: 'NotSupported', status: 403 },
  'trade.paper_options_balance_unset': { ccxt: 'BadRequest', status: 400 },
  'trade.paper_options_buying_power': { ccxt: 'InsufficientFunds', status: 400 },
  'trade.paper_option_no_position': { ccxt: 'InvalidOrder', status: 422 },
  'trade.paper_option_terms_incomplete': { ccxt: 'BadSymbol', status: 400 },
  'trade.paper_option_expired': { ccxt: 'InvalidOrder', status: 400 },
  'trade.paper_option_not_marketable': { ccxt: 'InvalidOrder', status: 400 },
  'trade.paper_option_post_only': { ccxt: 'InvalidOrder', status: 400 },
  'trade.paper_option_asset_mismatch': { ccxt: 'BadSymbol', status: 400 },
  'trade.hold_uncovered': { ccxt: 'ExchangeError', status: 500 },
  'trade.cancel_ahead_of_fill': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.amend_ahead_of_fill': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.fill_unpaid': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.engine_miss_unproven': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.reconcile_unknown_engine_miss': { ccxt: 'ExchangeError', status: 500 },
  'trade.fill_sequence_conflict': { ccxt: 'ExchangeError', status: 500 },
  'trade.engine_sequence_regressed': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.missing_expire_at': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_expiry': { ccxt: 'InvalidOrder', status: 400 },
  'trade.engine_clock_missing': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_oco_trigger': { ccxt: 'InvalidOrder', status: 400 },
  'trade.oco_stop_limit_required': { ccxt: 'InvalidOrder', status: 400 },
  'trade.oco_price_order': { ccxt: 'InvalidOrder', status: 400 },
  'trade.cancel_all_after_rejected': { ccxt: 'InvalidOrder', status: 400 },
  'trade.cancel_all_after_unset': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.oco_sibling_terminal': { ccxt: 'InvalidOrder', status: 400 },
  'trade.position_flat': { ccxt: 'InvalidOrder', status: 400 },
  'trade.invalid_tif': { ccxt: 'InvalidOrder', status: 400 },
  'trade.min_qty_exceeds_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.iceberg_display_missing': { ccxt: 'InvalidOrder', status: 400 },
  'trade.iceberg_display_not_smaller': { ccxt: 'InvalidOrder', status: 400 },
  'trade.iceberg_display_invalid': { ccxt: 'InvalidOrder', status: 400 },
  'trade.iceberg_symbol_cap': { ccxt: 'InvalidOrder', status: 409 },
  'trade.stop_trigger_invalid': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_strike': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_expiry': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_stop_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_price': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_trail': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_mark': { ccxt: 'InvalidOrder', status: 400 },
  'trade.aon_iceberg': { ccxt: 'InvalidOrder', status: 400 },
  'trade.peg_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.midpoint_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.relative_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.auction_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.benchmark_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.self_trade': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_collar': { ccxt: 'InvalidOrder', status: 400 },
  'trade.outside_collar': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_combo_legs': { ccxt: 'InvalidOrder', status: 400 },
  'trade.missing_ratio': { ccxt: 'InvalidOrder', status: 400 },
  'trade.combo_disagrees': { ccxt: 'InvalidOrder', status: 400 },
  'trade.combo_unsupported': { ccxt: 'InvalidOrder', status: 400 },
  'trade.combo_double_hold': { ccxt: 'InvalidOrder', status: 400 },
  'trade.auth_attribution_missing': { ccxt: 'AuthenticationError', status: 403 },
  'trade.candles_range_point_cap': { ccxt: 'BadRequest', status: 400 },

  'trade.algo_disabled': { ccxt: 'OnMaintenance', status: 503 },
  'trade.algo_invalid_qty': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_invalid_schedule': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_unsupported_kind': { ccxt: 'NotSupported', status: 400 },
  'trade.algo_not_found': { ccxt: 'OrderNotFound', status: 404 },
  'trade.algo_duplicate_id': { ccxt: 'InvalidOrder', status: 409 },
  'trade.algo_bad_state': { ccxt: 'InvalidOrder', status: 409 },
  'trade.algo_no_liquidity': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.algo_no_volume': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.algo_volume_immature': { ccxt: 'OrderNotFillable', status: 400 },
  'trade.algo_price_band': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_mark_unusable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_mark_missing': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_mark_invalid': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_mark_policy_unset': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_insufficient_balance': { ccxt: 'InsufficientFunds', status: 400 },
  'trade.bots_verification_level_not_set': { ccxt: 'PermissionDenied', status: 403 },
  'trade.bots_verification_insufficient': { ccxt: 'PermissionDenied', status: 403 },
  'trade.bots_paused_by_platform': { ccxt: 'PermissionDenied', status: 403 },
  'trade.algo_balance_unreadable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_child_refused': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_kind_not_built': { ccxt: 'NotSupported', status: 400 },
  'trade.algo_params_immutable': { ccxt: 'InvalidOrder', status: 400 },
  'trade.amend_qty_up': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_amend_below_placed': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_child_cancel_failed': { ccxt: 'InvalidOrder', status: 409 },
  'trade.algo_principal_unavailable': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_market_closed': { ccxt: 'ExchangeNotAvailable', status: 503 },
  'trade.algo_resume_extends_too_far': { ccxt: 'InvalidOrder', status: 400 },
  'trade.algo_cancel_incomplete': { ccxt: 'InvalidOrder', status: 409 },
  'trade.algo_chase_distance_required': { ccxt: 'InvalidOrder', status: 400 },
  'trade.operator_fat_finger': { ccxt: 'InvalidOrder', status: 400 },
  'trade.price_band': { ccxt: 'InvalidOrder', status: 400 },
  'trade.operator_throttle': { ccxt: 'InvalidOrder', status: 400 },
  'trade.circuit_breaker_reference_unset': { ccxt: 'ExchangeError', status: 400 },
  'trade.history_book_interval_unset': { ccxt: 'NotSupported', status: 400 },
  'trade.history_dataset_not_found': { ccxt: 'OrderNotFound', status: 404 },
  'trade.history_venue_file_not_corrected': { ccxt: 'NotSupported', status: 409 },
};

const AUTH_ERROR_MAP: Record<AuthErrorCode, Arm> = {
  'token.expired': { ccxt: 'AuthenticationError', status: 401 },
  'token.invalid': { ccxt: 'AuthenticationError', status: 401 },
  'token.malformed': { ccxt: 'AuthenticationError', status: 401 },
  'mfa.required': { ccxt: 'AuthenticationError', status: 401 },
  'scope.denied': { ccxt: 'PermissionDenied', status: 403 },
  'scope.interactive_only': { ccxt: 'PermissionDenied', status: 403 },
  'tier.insufficient': { ccxt: 'PermissionDenied', status: 403 },
  'ownership.denied': { ccxt: 'PermissionDenied', status: 403 },
};

export const UNAUTHENTICATED: CcxtErrorResponse = {
  status: 401,
  body: { code: 'AuthenticationError', message: 'Authentication required', intafacedCode: 'auth.required' },
};

export function badSymbol(symbol: string): CcxtErrorResponse {
  return {
    status: 404,
    body: { code: 'BadSymbol', message: `market ${symbol} not found`, intafacedCode: 'trade.market_not_found' },
  };
}

export function badRequest(message: string, intafacedCode: string): CcxtErrorResponse {
  return { status: 400, body: { code: 'BadRequest', message, intafacedCode } };
}

/** A route we mount on purpose and will not serve in this venue's shape. */
export function notSupported(message: string, intafacedCode: string): CcxtErrorResponse {
  return { status: 501, body: { code: 'NotSupported', message, intafacedCode } };
}

export function rateLimited(retryAfterSeconds: number, message = 'rate limit exceeded'): CcxtErrorResponse {
  return {
    status: 429,
    body: {
      code: 'RateLimitExceeded',
      message,
      intafacedCode: 'trade.rate_limited',
      retryAfter: Math.max(1, Math.ceil(retryAfterSeconds)),
    },
  };
}

export function permissionDenied(message: string, intafacedCode: string): CcxtErrorResponse {
  return { status: 403, body: { code: 'PermissionDenied', message, intafacedCode } };
}

export function invalidOrder(message: string, intafacedCode = 'trade.validation_failed'): CcxtErrorResponse {
  return { status: 400, body: { code: 'InvalidOrder', message, intafacedCode } };
}

const MATCHING_UNAVAILABLE_MESSAGES: Readonly<Record<string, string>> = {
  'trade.matching_unavailable': 'Matching engine is temporarily unavailable',
  [TRADE_QUEUE_UNAVAILABLE]: 'Order book queue is temporarily unavailable',
};
const DEFAULT_MATCHING_UNAVAILABLE_MESSAGE = 'Matching engine is temporarily unavailable';

export function logMappedUpstreamError(
  log: { error(obj: Record<string, unknown>, msg: string): void } | undefined,
  err: unknown,
  mapped: CcxtErrorResponse,
): void {
  if (!log) return;
  const upstream =
    err instanceof MatchingUnavailableError
      ? err
      : err instanceof Error && err.cause instanceof MatchingUnavailableError
        ? err.cause
        : null;
  if (!upstream) return;
  log.error(
    {
      err: safeErrorFields(upstream),
      ...(upstream.upstreamDetail ? { upstreamDetail: upstream.upstreamDetail } : {}),
      status: mapped.status,
      code: mapped.body.intafacedCode,
    },
    'upstream matching request failed',
  );
}

export function toCcxtError(err: unknown): CcxtErrorResponse | null {
  if (err instanceof TradingControlError) {
    let status = 403;
    if (err.code === 'authority.unavailable') status = 503;
    else if (err.code === 'operation.conflict') status = 409;
    return {
      status,
      body: {
        code: err.code === 'authority.unavailable' ? 'ExchangeNotAvailable' : 'PermissionDenied',
        message: err.message,
        intafacedCode: err.code,
      },
    };
  }
  if (err instanceof MatchingNoBookError) {
    return {
      status: 404,
      body: {
        code: 'ExchangeError',
        message: err.message,
        intafacedCode: 'trade.no_book',
      },
    };
  }

  if (err instanceof MatchingUnavailableError) {
    const intafacedCode = err.code || 'trade.matching_unavailable';
    return {
      status: 502,
      body: {
        code: 'ExchangeNotAvailable',
        message: MATCHING_UNAVAILABLE_MESSAGES[intafacedCode] ?? DEFAULT_MATCHING_UNAVAILABLE_MESSAGE,
        intafacedCode,
      },
    };
  }

  if (err instanceof AuthError) {
    const arm = AUTH_ERROR_MAP[err.code];
    return { status: arm.status, body: { code: arm.ccxt, message: err.message, intafacedCode: err.code } };
  }

  if (err instanceof TradeError) {
    const arm = TRADE_ERROR_MAP[err.code];
    if (!arm) return { status: 400, body: { code: 'ExchangeError', message: err.message, intafacedCode: err.code } };
    return { status: arm.status, body: { code: arm.ccxt, message: err.message, intafacedCode: err.code } };
  }

  if (err instanceof MoneyError) {
    return { status: 400, body: { code: 'BadRequest', message: err.message, intafacedCode: 'money.invalid' } };
  }

  if (err instanceof LedgerError) {
    const intafacedCode = publicLedgerCode(err);
    if (intafacedCode === POSTING_FROZEN) {
      return { status: 400, body: { code: 'OnMaintenance', message: publicLedgerMessage(err), intafacedCode } };
    }
    if (intafacedCode === SETTLEMENT_PENDING) {
      return {
        status: 503,
        body: {
          code: 'ExchangeNotAvailable',
          message: `${publicLedgerMessage(err)}; the ledger refused a later posting, so its settlement is not confirmed: read the order or trade before sending it again`,
          intafacedCode,
        },
      };
    }
    return { status: 400, body: { code: LEDGER_CCXT_CLASS[err.code] ?? 'ExchangeError', message: err.message, intafacedCode } };
  }

  return null;
}

export const CCXT_ERROR_MAPPING: Readonly<Record<TradeErrorCode, Arm>> = TRADE_ERROR_MAP;
export const CCXT_AUTH_MAPPING: Readonly<Record<AuthErrorCode, Arm>> = AUTH_ERROR_MAP;

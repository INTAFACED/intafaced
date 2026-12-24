import { LedgerError, refusedWith } from '@intafaced/ledger-client';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { TradingControlError } from '../controls/trading-controls.js';
import { TradeError } from '../spot/types.js';
import { AgentAccountError, type AgentAccountCode } from '../venue/agent-account.js';
import { AgentVenueRefusal } from '../venue/agent-orders.js';
import { isFinalRefusal } from '../venue/refusal-finality.js';
import { UserVenueDoorError, type UserVenueDoorCode } from '../venue/user-venue-door.js';
import { CopyCloseError } from './copy-close-errors.js';
import { CopyError } from './errors.js';
import type { MirrorEventLog } from './mirror-events.js';

const COPY_SKIP_REASONS = [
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
] as const;
export type CopySkipReason = (typeof COPY_SKIP_REASONS)[number];

const BY_COPY_CODE: Partial<Record<string, CopySkipReason>> = {
  'trade.copy_paused': 'paused',
  'trade.copy_stopped': 'stopped',
  'trade.copy_detached': 'stopped',
  'trade.copy_session_key_missing': 'stopped',
  'trade.copy_session_key_revoked': 'stopped',
  'trade.copy_key_expired': 'stopped',
  'trade.copy_leader_suspended': 'lead_stopped',
  'trade.copy_leader_delisted': 'lead_stopped',
  'trade.copy_paused_by_platform': 'platform_paused',
  'trade.copy_drawdown_stop': 'risk_control',
  'trade.copy_concurrency_exceeded': 'risk_control',
  'trade.copy_limit_unevaluable': 'risk_control',
  'trade.copy_limit_missing': 'risk_control',
  'trade.copy_cap_exceeded': 'max_copy_total',
  'trade.copy_market_cap_reached': 'per_contract_cap',
  'trade.copy_daily_cap_reached': 'daily_cap',
  'trade.copy_slippage_exceeded': 'copy_slippage_exceeded',
  'trade.copy_reserve_exceeds_balance': 'insufficient_funds',
  'trade.copy_position_closed': 'position_closed',
  'trade.copy_not_lead_order': 'not_lead_order',
};

const BY_ACCOUNT_CODE_TABLE: Record<AgentAccountCode | UserVenueDoorCode, CopySkipReason> = {
  'agents.order_size_cap_exceeded': 'max_copy_total',
  'agents.order_cap_exceeded': 'max_copy_total',
  'agents.account_cap_exceeded': 'max_copy_total',
  'agents.daily_loss_cap_reached': 'risk_control',
  'agents.daily_loss_uncounted': 'risk_control',
  'trade.daily_loss_limit_reached': 'risk_control',
  'trade.daily_loss_unreadable': 'risk_control',
  'trade.cool_down_active': 'risk_control',
  'trade.trading_done': 'risk_control',
  'trade.cool_down_unreadable': 'risk_control',
  'trade.trade_limit_reached': 'risk_control',
  'trade.trade_limit_unreadable': 'risk_control',
  'trade.account_restricted': 'risk_control',
  'trade.account_frozen_self': 'risk_control',
  'agents.account_ceiling_unset': 'refused',
  'agents.account_cap_above_ceiling': 'refused',
  'agents.account_cap_invalid': 'refused',
  'agents.account_asset_unset': 'refused',
  'agents.account_funding_asset': 'refused',
  'agents.agent_key_unset': 'refused',
  'agents.account_unknown': 'refused',
  'agents.account_key_reused': 'refused',
  'agents.account_not_open': 'refused',
  'agents.account_not_opening': 'refused',
  'agents.account_action_unknown': 'refused',
  'agents.account_action_signed': 'refused',
  'agents.account_close_open_position': 'refused',
  'agents.account_close_open_order': 'refused',
  'agents.account_close_balance': 'refused',
  'agents.account_close_move_pending': 'refused',
  'agents.account_request_invalid': 'refused',
  'agents.account_venue_no_sub_accounts': 'refused',
  'agents.account_venue_volume': 'refused',
  'agents.account_name_taken': 'refused',
  'agents.limit_ceiling_unset': 'refused',
  'agents.limit_above_ceiling': 'refused',
  'agents.leverage_cap_exceeded': 'refused',
  'agents.key_unknown': 'refused',
  'agents.key_revoked': 'refused',
  'agents.key_not_agent': 'refused',
  'agents.key_scope_not_trade': 'refused',
  'agents.key_read_unavailable': 'refused',
  'agents.key_already_connected': 'refused',
  'agents.key_expiry_above_venue_max': 'refused',
  'agents.venue_agent_expiry_max_unknown': 'refused',
  'agents.key_not_connected': 'refused',
  'agents.activity_read_unavailable': 'refused',
  'agents.agent_revoked': 'refused',
  'agents.desk_reason_required': 'refused',
  'agents.desk_request_invalid': 'refused',
  'agents.order_needs_agent_key': 'refused',
  'agents.order_request_invalid': 'refused',
  'agents.order_leverage_unknown': 'refused',
  'agents.order_cap_refused': 'refused',
  'agents.order_bound_unset': 'refused',
  'agents.price_bound_unset': 'refused',
  'agents.markets_unset': 'refused',
  'agents.order_above_bound': 'refused',
  'agents.price_past_bound': 'refused',
  'agents.market_not_allowed': 'refused',
  'trade.freeze_unavailable': 'refused',
  'trade.venue_market_not_listed': 'refused',
  'trade.venue_routing_stopped': 'refused',
  'trade.venue_market_not_open': 'refused',
  'trade.venue_market_delisted': 'refused',
  'trade.venue_routing_close_only': 'refused',
  'trade.venue_order_above_limit': 'refused',
  'trade.instant_cap_unset': 'refused',
  'trade.instant_cap_invalid': 'refused',
  'trade.instant_over_cap': 'refused',
  'trade.instant_limit_only': 'refused',
  'trade.instant_worth_unknown': 'refused',
  'trade.slippage_invalid': 'refused',
  'trade.slippage_above_cap': 'refused',
  'trade.user_venue_off': 'refused',
  'trade.venue_book_not_pushed': 'refused',
  'trade.venue_trades_not_pushed': 'refused',
  'trade.paid_signatures_spent': 'refused',
  'trade.paid_signature_ceiling_unset': 'refused',
  'trade.paid_signatures_unavailable': 'refused',
  'trade.wallet_sanctioned': 'refused',
  'trade.wallet_sanctions_unset': 'refused',
  'trade.wallet_connection_none': 'refused',
  'trade.wallet_connection_expired': 'refused',
  'trade.wallet_connection_unavailable': 'refused',
  'trade.demo_unavailable': 'refused',
  'trade.request_expired': 'refused',
  'trade.cancel_all_after_rejected': 'refused',
  'trade.cancel_all_after_unset': 'refused',
  'trade.venue.withdraw_own_wallet_only': 'refused',
  'trade.venue_withdrawal_route_closed': 'refused',
  'trade.venue_withdrawal_route_dearer': 'refused',
  'trade.venue_withdrawal_below_fee': 'refused',
  'trade.venue_request_invalid': 'refused',
  'trade.venue_together_owner_only': 'refused',
  'trade.venue_exit_price_changed': 'refused',
  'trade.venue_exits_protect_nothing': 'refused',
  'trade.venue_entry_fires_now': 'refused',
  'trade.venue_order_holds_exits': 'refused',
  'trade.protection_wrong_side': 'refused',
  'trade.venue_order_not_resting': 'refused',
  'trade.venue_order_amount_raise': 'refused',
  'trade.venue_order_price_change': 'refused',
  'trade.replace_not_offered': 'refused',
  'trade.venue_order_is_trigger': 'refused',
  'trade.venue_whole_close_taken': 'refused',
  'trade.venue_stop_left_open': 'refused',
  'trade.equity_licence_unset': 'refused',
  'trade.venue_account_mode_unknown': 'refused',
  'trade.venue_action_key_invalid': 'refused',
  'idempotency.conflict': 'refused',
  'idempotency.in_progress': 'refused',
  'idempotency.key_invalid': 'refused',
  'trade.venue_orders_page_max_unset': 'refused',
  'trade.venue_orders_limit_invalid': 'refused',
  'trade.invalid_cursor': 'refused',
  'trade.invalid_filter': 'refused',
  'trade.order_label_invalid': 'refused',
  'trade.venue_order_not_found': 'refused',
  'trade.venue_builder_fee_changed': 'refused',
  'trade.venue_action_unknown': 'refused',
  'trade.venue_market_busy': 'refused',
  'trade.venue_same_order_sent': 'refused',
  'trade.venue_review_off': 'refused',
  'trade.venue_review_invalid': 'refused',
  'trade.venue_review_stale': 'refused',
  'trade.venue_target_changed': 'refused',
  'trade.venue_target_gone': 'refused',
  'trade.venue_reduce_only_flip': 'refused',
  'trade.venue_fee_unknown': 'refused',
  'trade.venue_fee_above_review': 'refused',
  'trade.venue_risk_tier_unconfirmed': 'refused',
  'trade.venue.price_outside_protection': 'refused',
  'trade.venue.spread_too_wide': 'refused',
  'trade.venue_agent_account_only': 'refused',
  'trade.venue_live_run_only': 'refused',
  'trade.venue_action_other_venue': 'refused',
  'trade.venue_unknown': 'refused',
  'trade.venue_action_key_reserved': 'refused',
  'trade.venue_session_key_reused': 'refused',
  'trade.venue_session_pending': 'refused',
  'trade.venue_session_places_full': 'refused',
  'trade.venue_session_none': 'refused',
  'trade.venue_session_unavailable': 'refused',
  'trade.public_agent_key_seed': 'refused',
  'trade.venue_session_superseded': 'refused',
  'trade.venue_session_signed_out': 'refused',
  'trade.venue_own_key_misused': 'refused',
  'trade.venue_sub_account_not_own': 'refused',
  'trade.venue_send_not_own': 'refused',
  'trade.pq_account_check_unavailable': 'refused',
  'trade.venue_eligibility_level_unset': 'refused',
  'trade.venue_eligibility_level_insufficient': 'refused',
  'trade.venue_builder_fees_unmounted': 'refused',
  'trade.venue_sell_quote_unwired': 'refused',
  'trade.venue_sell_quote_market_unknown': 'refused',
  'trade.venue_sell_quote_not_spot': 'refused',
  'trade.venue_sell_quote_key_reused': 'refused',
  'trade.venue_convert_only': 'refused',
  'trade.venue_convert_unwired': 'refused',
  'trade.convert_disabled': 'refused',
  'trade.convert_window_unset': 'refused',
  'trade.convert_quote_unknown': 'refused',
  'trade.convert_quote_expired': 'refused',
  'trade.convert_quote_key_reused': 'refused',
  'trade.convert_pair_unlisted': 'refused',
  'trade.convert_cash_not_offered': 'refused',
  'trade.convert_cash_not_enough': 'refused',
  'trade.convert_cash_leg_refused': 'refused',
  'trade.convert_cash_leg_unknown': 'refused',
  'trade.convert_no_price': 'refused',
  'trade.convert_amount_too_small': 'refused',
  'trade.convert_amount_not_on_lot': 'refused',
  'trade.convert_price_not_on_tick': 'refused',
  'trade.venue_adl_acks_unmounted': 'refused',
  'trade.venue_adl_version_stale': 'refused',
  'trade.analytics_window_unset': 'refused',
  'trade.analytics_window_invalid': 'refused',
  'trade.account_restriction_unavailable': 'refused',
  'trade.email_proof_required': 'refused',
  'trade.identity_unavailable': 'refused',
  'trade.capability_inactive': 'refused',
  'trade.capability_required': 'refused',
  'trade.kyc_gates_unavailable': 'refused',
};

const BY_ACCOUNT_CODE: ReadonlyMap<string, CopySkipReason> = new Map(Object.entries(BY_ACCOUNT_CODE_TABLE));

const BY_LEDGER_CODE: Partial<Record<string, CopySkipReason>> = {
  'ledger.insufficient_funds': 'insufficient_funds',
};

export function copySkipReasonFor(err: unknown): CopySkipReason {
  if (err instanceof LedgerError) return BY_LEDGER_CODE[err.code] ?? 'refused';
  if (err instanceof TradingControlError) return 'risk_control';
  if (err instanceof CopyError || err instanceof CopyCloseError || err instanceof TradeError) {
    return BY_COPY_CODE[err.code] ?? 'refused';
  }
  if (err instanceof AgentVenueRefusal || err instanceof VenueRefusalError) {
    return err.refusal.code === 'insufficient_balance' ? 'insufficient_funds' : 'refused';
  }
  if (err instanceof AgentAccountError || err instanceof UserVenueDoorError) return BY_ACCOUNT_CODE.get(err.code) ?? 'refused';
  return 'refused';
}

export function isCopySkipRefusal(err: unknown): boolean {
  return (
    err instanceof CopyError ||
    err instanceof CopyCloseError ||
    err instanceof TradingControlError ||
    err instanceof TradeError ||
    refusedWith(err, ['ledger.insufficient_funds']) ||
    isFinalRefusal(err)
  );
}

export function recordCopySkip(
  events: MirrorEventLog,
  input: { followId: string; leaderFillId: string; reason: CopySkipReason; at: Date },
): Promise<'inserted' | 'replay'> {
  return events.append({ followId: input.followId, leaderFillId: input.leaderFillId, kind: 'skipped', code: input.reason, at: input.at });
}

export const COPY_SKIP_LOG_LIMIT = 100;

export function asCopySkipReason(code: string | null): CopySkipReason {
  return (COPY_SKIP_REASONS as readonly string[]).includes(code ?? '') ? (code as CopySkipReason) : 'refused';
}

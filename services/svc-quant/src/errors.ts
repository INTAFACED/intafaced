export const QUANT_SANDBOX_UNWIRED = 'quant.sandbox_unwired' as const;
export const QUANT_SANDBOX_ESCAPE = 'quant.sandbox_escape' as const;
export const QUANT_SANDBOX_TIMEOUT = 'quant.sandbox_timeout' as const;
export const QUANT_SANDBOX_SYNTAX = 'quant.sandbox_syntax' as const;
export const QUANT_SANDBOX_MAX_OPS_UNSET = 'quant.sandbox_max_ops_unset' as const;
export const QUANT_SANDBOX_MAX_SOURCE_UNSET = 'quant.sandbox_max_source_unset' as const;
export const QUANT_SANDBOX_LIMIT_UNSET = 'quant.sandbox_limit_unset' as const;
export const QUANT_SANDBOX_MEMORY = 'quant.sandbox_memory' as const;
export const QUANT_SANDBOX_OUTPUT = 'quant.sandbox_output' as const;
export const QUANT_VENUE_VAULT_UNSET = 'quant.venue_vault_unset' as const;
export const QUANT_STUDIO_RISK_BLOCK_REQUIRED = 'quant.studio_risk_block_required' as const;
export const QUANT_BACKTEST_LAKE_MISSING = 'quant.backtest_lake_missing' as const;
export const QUANT_BACKTEST_FILLS_MISSING = 'quant.backtest_fills_missing' as const;
export const QUANT_BACKTEST_WALK_FORWARD_REQUIRED = 'quant.backtest_walk_forward_required' as const;
export const QUANT_BACKTEST_SURFACE_REFUSED = 'quant.backtest_surface_refused' as const;
export const QUANT_ENVIRONMENT_REQUIRED = 'quant.environment_required' as const;
export const QUANT_ENVIRONMENT_UNKNOWN = 'quant.environment_unknown' as const;
export const QUANT_SIMULATED_AS_LIVE = 'quant.simulated_as_live' as const;
export const QUANT_CASH_UNSET = 'quant.cash_unset' as const;
export const QUANT_STUDIO_LIST_LIMIT_UNSET = 'quant.studio_list_limit_unset' as const;
export const QUANT_STUDIO_NOT_FOUND = 'quant.studio_not_found' as const;
export const QUANT_CLIENT_STRATEGY_ID_UNSET = 'quant.client_strategy_id_unset' as const;
export const QUANT_IDEMPOTENCY_KEY_UNSET = 'quant.idempotency_key_unset' as const;
export const QUANT_IDEMPOTENCY_CONFLICT = 'quant.idempotency_conflict' as const;
export const QUANT_STRATEGY_VERSION_UNSET = 'quant.strategy_version_unset' as const;
export const QUANT_LIST_CURSOR_INVALID = 'quant.list_cursor_invalid' as const;
export const QUANT_DATABASE_URL_UNSET = 'quant.database_url_unset' as const;
export const QUANT_DATABASE_POOL_MAX_UNSET = 'quant.database_pool_max_unset' as const;
export const QUANT_RUN_NOT_FOUND = 'quant.run_not_found' as const;
export const QUANT_RUN_IMMUTABLE = 'quant.run_immutable' as const;
export const QUANT_KEY_NO_SUCH_ENDPOINT = 'quant.key_no_such_endpoint' as const;
export const QUANT_IDEMPOTENCY_KEY_REQUIRED = 'quant.idempotency_key_required' as const;
export const QUANT_IDEMPOTENCY_KEY_INVALID = 'quant.idempotency_key_invalid' as const;
export const QUANT_IDEMPOTENCY_KEY_REUSED = 'quant.idempotency_key_reused' as const;
export const QUANT_RUN_UNFINISHED = 'quant.run_unfinished' as const;
export const QUANT_RUN_NOT_SIMULATED = 'quant.run_not_simulated' as const;
export const QUANT_MONTECARLO_RUNS_UNSET = 'quant.montecarlo_runs_unset' as const;
/** A search's grid tries no pair, too many, or a repeated input (J-algo-dev-02 #8). */
export const QUANT_SEARCH_INVALID = 'quant.search_invalid' as const;
/** The owner's maximum p-value is blank, so runs cannot be checked against chance together (J-algo-dev-02 #8). */
export const QUANT_CHANCE_P_VALUE_UNSET = 'quant.chance_p_value_unset' as const;
export const QUANT_MONTECARLO_MIN_TRADES_UNSET = 'quant.montecarlo_min_trades_unset' as const;
export const QUANT_MONTECARLO_TRADES_INSUFFICIENT = 'quant.montecarlo_trades_insufficient' as const;
export const QUANT_LAKE_STORE_UNSET = 'quant.lake_store_unset' as const;
export const QUANT_LAKE_RETENTION_UNSET = 'quant.lake_retention_unset' as const;
export const QUANT_LAKE_SYMBOL_UNKNOWN = 'quant.lake_symbol_unknown' as const;
export const QUANT_APPROVAL_POLICY_UNSET = 'quant.approval_policy_unset' as const;
export const QUANT_APPROVAL_REQUIRED = 'quant.approval_required' as const;
export const QUANT_APPROVAL_SELF_REVIEW = 'quant.approval_self_review' as const;
export const QUANT_APPROVAL_HASH_STALE = 'quant.approval_hash_stale' as const;
export const QUANT_APPROVAL_NOT_FOUND = 'quant.approval_not_found' as const;
export const QUANT_APPROVAL_NOT_REVIEWER = 'quant.approval_not_reviewer' as const;
export const QUANT_APPROVAL_DECIDED = 'quant.approval_decided' as const;
export const QUANT_RUN_RESULT_CAP_UNSET = 'quant.run_result_cap_unset' as const;
export const QUANT_RUN_RESULT_TOO_LARGE = 'quant.run_result_too_large' as const;
export const QUANT_CLAIM_PNL_UNSET = 'quant.claim_pnl_unset' as const;
export const QUANT_OPS_RUNS_LIMIT_UNSET = 'quant.ops_runs_limit_unset' as const;
export const QUANT_OPS_RUNS_FROM_UNSET = 'quant.ops_runs_from_unset' as const;
export const QUANT_OPS_RUNS_TO_UNSET = 'quant.ops_runs_to_unset' as const;
export const QUANT_DISCLOSURE_UNSET = 'quant.disclosure_unset' as const;
export const QUANT_DISCLOSURE_VERSION_STALE = 'quant.disclosure_version_stale' as const;
export const QUANT_PARAM_UNSET = 'quant.param_unset' as const;
export const QUANT_PARAM_OUT_OF_RANGE = 'quant.param_out_of_range' as const;
export const QUANT_SIZING_RULE_UNSET = 'quant.sizing_rule_unset' as const;
export const QUANT_SIGNAL_RULES_SANDBOX = 'quant.signal_rules_sandbox' as const;
export const QUANT_TEMPLATE_NOT_FOUND = 'quant.template_not_found' as const;
export const QUANT_TEMPLATE_LIST_LIMIT_UNSET = 'quant.template_list_limit_unset' as const;
export const QUANT_TEMPLATE_NUMBER_SET = 'quant.template_number_set' as const;
export const QUANT_COST_UNSET = 'quant.cost_unset' as const;
export const QUANT_FILL_TIMING_UNSET = 'quant.fill_timing_unset' as const;
export const QUANT_BACKTEST_WINDOW_INVALID = 'quant.backtest_window_invalid' as const;
export const QUANT_BACKTEST_WINDOW_OPEN = 'quant.backtest_window_open' as const;
export const QUANT_BACKTEST_HISTORY_RANGE = 'quant.backtest_history_range' as const;
export const QUANT_BACKTEST_RULES_REQUIRED = 'quant.backtest_rules_required' as const;
export const QUANT_HOLDOUT_DATE_UNSET = 'quant.holdout_date_unset' as const;
export const QUANT_HOLDOUT_OVERLAP = 'quant.holdout_overlap' as const;
export const QUANT_ACCOUNT_RULE_UNSET = 'quant.account_rule_unset' as const;
export const QUANT_SHARE_RATE_UNSET = 'quant.share_rate_unset' as const;
export const QUANT_SHARE_WINDOW_UNSET = 'quant.share_window_unset' as const;
export const QUANT_SHARE_RATE_LIMITED = 'quant.share_rate_limited' as const;
export const QUANT_EMBED_ORIGINS_UNSET = 'quant.embed_origins_unset' as const;
export const QUANT_SHARE_NOT_FOUND = 'quant.share_not_found' as const;
export const QUANT_SHARE_SEQ_UNSET = 'quant.share_seq_unset' as const;
export const QUANT_SHARE_SEQ_STALE = 'quant.share_seq_stale' as const;
export const QUANT_SHARE_TOKEN_UNSET = 'quant.share_token_unset' as const;
export const QUANT_RELEASE_NOTE_LIMIT_UNSET = 'quant.release_note_limit_unset' as const;
export const QUANT_VERSION_NOT_FOUND = 'quant.version_not_found' as const;
export const QUANT_QUOTA_UNSET = 'quant.quota_unset' as const;
export const QUANT_QUOTA_EXCEEDED = 'quant.quota_exceeded' as const;
export const QUANT_QUOTA_PROFILE_UNSET = 'quant.quota_profile_unset' as const;
export const QUANT_QUOTA_REASON_UNSET = 'quant.quota_reason_unset' as const;
export const QUANT_PAPER_CASH_UNSET = 'quant.paper_cash_unset' as const;
export const QUANT_PAPER_FEE_UNSET = 'quant.paper_fee_unset' as const;
export const QUANT_PAPER_LIST_LIMIT_UNSET = 'quant.paper_list_limit_unset' as const;
export const QUANT_NOTIFY_CHANNEL_UNAVAILABLE = 'quant.notify_channel_unavailable' as const;
export const QUANT_RISK_CAP_UNSET = 'quant.risk_cap_unset' as const;
export const QUANT_RISK_CAP_INVALID = 'quant.risk_cap_invalid' as const;
export const QUANT_ALERT_TEMPLATE_INVALID = 'alert.template_invalid' as const;
export const QUANT_GATE_CRITERIA_UNSET = 'quant.gate_criteria_unset' as const;
export const QUANT_STAGE_TRANSITION_INVALID = 'quant.stage_transition_invalid' as const;
export const QUANT_CRITERIA_REASON_UNSET = 'quant.criteria_reason_unset' as const;
export const QUANT_PERMISSION_DENIED = 'quant.permission_denied' as const;
export const QUANT_EDIT_LOCKED = 'quant.edit_locked' as const;
export const QUANT_PAPER_MANUAL_ORDER_UNSUPPORTED = 'quant.paper_manual_order_unsupported' as const;
export const QUANT_EDIT_LOCK_UNSET = 'quant.edit_lock_unset' as const;
export const QUANT_TEAM_MEMBER_INVALID = 'quant.team_member_invalid' as const;
export const QUANT_GRANT_INVALID = 'quant.grant_invalid' as const;

export const QUANT_LIBRARY_LICENCES_UNSET = 'quant.library_licences_unset' as const;
export const QUANT_REALISM_CHECKLIST_UNSET = 'quant.realism_checklist_unset' as const;
export const QUANT_REALISM_CHECKLIST_UNACCEPTED = 'quant.realism_checklist_unaccepted' as const;
export const QUANT_LISTING_CHECK_FAILED = 'quant.listing_check_failed' as const;
export const QUANT_LISTING_STALE = 'quant.listing_stale' as const;
export const QUANT_LISTING_NOT_FOUND = 'quant.listing_not_found' as const;
export const QUANT_LISTING_ACCESS_DENIED = 'quant.listing_access_denied' as const;
export const QUANT_LISTING_SOURCE_PROTECTED = 'quant.listing_source_protected' as const;
export const QUANT_REVIEW_NEEDS_RUN = 'quant.review_needs_run' as const;
export const QUANT_LIBRARY_QUEUE_LIMIT_UNSET = 'quant.library_queue_limit_unset' as const;
export const QUANT_MODERATION_REASON_REQUIRED = 'quant.moderation_reason_required' as const;
export const QUANT_DISPUTE_TICKET_REQUIRED = 'quant.dispute_ticket_required' as const;
export const QUANT_MODERATION_STATE_INVALID = 'quant.moderation_state_invalid' as const;
export const QUANT_DISPUTE_NOT_FOUND = 'quant.dispute_not_found' as const;

export const QUANT_LIVE_DISABLED = 'quant.live_disabled' as const;
export const QUANT_LIVE_PLAN_UNSUPPORTED = 'quant.live_plan_unsupported' as const;
export const QUANT_LIVE_ORDER_TYPE_UNSUPPORTED = 'trade.order_type_unsupported' as const;
export const QUANT_LIVE_DEPLOY_UNAVAILABLE = 'quant.live_deploy_unavailable' as const;

export type QuantCode =
  | typeof QUANT_SANDBOX_UNWIRED
  | typeof QUANT_SANDBOX_ESCAPE
  | typeof QUANT_SANDBOX_TIMEOUT
  | typeof QUANT_SANDBOX_SYNTAX
  | typeof QUANT_SANDBOX_MAX_OPS_UNSET
  | typeof QUANT_SANDBOX_MAX_SOURCE_UNSET
  | typeof QUANT_SANDBOX_LIMIT_UNSET
  | typeof QUANT_SANDBOX_MEMORY
  | typeof QUANT_SANDBOX_OUTPUT
  | typeof QUANT_VENUE_VAULT_UNSET
  | typeof QUANT_STUDIO_RISK_BLOCK_REQUIRED
  | typeof QUANT_BACKTEST_LAKE_MISSING
  | typeof QUANT_BACKTEST_FILLS_MISSING
  | typeof QUANT_BACKTEST_WALK_FORWARD_REQUIRED
  | typeof QUANT_BACKTEST_SURFACE_REFUSED
  | typeof QUANT_ENVIRONMENT_REQUIRED
  | typeof QUANT_ENVIRONMENT_UNKNOWN
  | typeof QUANT_SIMULATED_AS_LIVE
  | typeof QUANT_CASH_UNSET
  | typeof QUANT_STUDIO_LIST_LIMIT_UNSET
  | typeof QUANT_STUDIO_NOT_FOUND
  | typeof QUANT_CLIENT_STRATEGY_ID_UNSET
  | typeof QUANT_IDEMPOTENCY_KEY_UNSET
  | typeof QUANT_IDEMPOTENCY_CONFLICT
  | typeof QUANT_STRATEGY_VERSION_UNSET
  | typeof QUANT_LIST_CURSOR_INVALID
  | typeof QUANT_DATABASE_URL_UNSET
  | typeof QUANT_DATABASE_POOL_MAX_UNSET
  | typeof QUANT_RUN_NOT_FOUND
  | typeof QUANT_RUN_IMMUTABLE
  | typeof QUANT_RUN_UNFINISHED
  | typeof QUANT_RUN_NOT_SIMULATED
  | typeof QUANT_RUN_RESULT_CAP_UNSET
  | typeof QUANT_RUN_RESULT_TOO_LARGE
  | typeof QUANT_CLAIM_PNL_UNSET
  | typeof QUANT_OPS_RUNS_LIMIT_UNSET
  | typeof QUANT_OPS_RUNS_FROM_UNSET
  | typeof QUANT_OPS_RUNS_TO_UNSET
  | typeof QUANT_DISCLOSURE_UNSET
  | typeof QUANT_DISCLOSURE_VERSION_STALE
  | typeof QUANT_PARAM_UNSET
  | typeof QUANT_PARAM_OUT_OF_RANGE
  | typeof QUANT_SIZING_RULE_UNSET
  | typeof QUANT_SIGNAL_RULES_SANDBOX
  | typeof QUANT_TEMPLATE_NOT_FOUND
  | typeof QUANT_TEMPLATE_LIST_LIMIT_UNSET
  | typeof QUANT_TEMPLATE_NUMBER_SET
  | typeof QUANT_COST_UNSET
  | typeof QUANT_FILL_TIMING_UNSET
  | typeof QUANT_BACKTEST_WINDOW_INVALID
  | typeof QUANT_BACKTEST_WINDOW_OPEN
  | typeof QUANT_BACKTEST_HISTORY_RANGE
  | typeof QUANT_BACKTEST_RULES_REQUIRED
  | typeof QUANT_HOLDOUT_DATE_UNSET
  | typeof QUANT_HOLDOUT_OVERLAP
  | typeof QUANT_ACCOUNT_RULE_UNSET
  | typeof QUANT_SHARE_RATE_UNSET
  | typeof QUANT_SHARE_WINDOW_UNSET
  | typeof QUANT_SHARE_RATE_LIMITED
  | typeof QUANT_EMBED_ORIGINS_UNSET
  | typeof QUANT_SHARE_NOT_FOUND
  | typeof QUANT_SHARE_SEQ_UNSET
  | typeof QUANT_SHARE_SEQ_STALE
  | typeof QUANT_SHARE_TOKEN_UNSET
  | typeof QUANT_RELEASE_NOTE_LIMIT_UNSET
  | typeof QUANT_VERSION_NOT_FOUND
  | typeof QUANT_QUOTA_UNSET
  | typeof QUANT_QUOTA_EXCEEDED
  | typeof QUANT_QUOTA_PROFILE_UNSET
  | typeof QUANT_QUOTA_REASON_UNSET
  | typeof QUANT_PAPER_CASH_UNSET
  | typeof QUANT_PAPER_FEE_UNSET
  | typeof QUANT_PAPER_LIST_LIMIT_UNSET
  | typeof QUANT_NOTIFY_CHANNEL_UNAVAILABLE
  | typeof QUANT_ALERT_TEMPLATE_INVALID
  | typeof QUANT_RISK_CAP_UNSET
  | typeof QUANT_RISK_CAP_INVALID
  | typeof QUANT_GATE_CRITERIA_UNSET
  | typeof QUANT_STAGE_TRANSITION_INVALID
  | typeof QUANT_CRITERIA_REASON_UNSET
  | typeof QUANT_PERMISSION_DENIED
  | typeof QUANT_EDIT_LOCKED
  | typeof QUANT_PAPER_MANUAL_ORDER_UNSUPPORTED
  | typeof QUANT_EDIT_LOCK_UNSET
  | typeof QUANT_TEAM_MEMBER_INVALID
  | typeof QUANT_GRANT_INVALID
  | typeof QUANT_LIBRARY_LICENCES_UNSET
  | typeof QUANT_REALISM_CHECKLIST_UNSET
  | typeof QUANT_REALISM_CHECKLIST_UNACCEPTED
  | typeof QUANT_LISTING_CHECK_FAILED
  | typeof QUANT_LISTING_STALE
  | typeof QUANT_LISTING_NOT_FOUND
  | typeof QUANT_LISTING_ACCESS_DENIED
  | typeof QUANT_LISTING_SOURCE_PROTECTED
  | typeof QUANT_REVIEW_NEEDS_RUN
  | typeof QUANT_LIBRARY_QUEUE_LIMIT_UNSET
  | typeof QUANT_MODERATION_REASON_REQUIRED
  | typeof QUANT_DISPUTE_TICKET_REQUIRED
  | typeof QUANT_MODERATION_STATE_INVALID
  | typeof QUANT_DISPUTE_NOT_FOUND
  | typeof QUANT_LIVE_DISABLED
  | typeof QUANT_LIVE_PLAN_UNSUPPORTED
  | typeof QUANT_LIVE_ORDER_TYPE_UNSUPPORTED
  | typeof QUANT_LIVE_DEPLOY_UNAVAILABLE
  | typeof QUANT_KEY_NO_SUCH_ENDPOINT
  | typeof QUANT_IDEMPOTENCY_KEY_REQUIRED
  | typeof QUANT_IDEMPOTENCY_KEY_INVALID
  | typeof QUANT_IDEMPOTENCY_KEY_REUSED
  | typeof QUANT_MONTECARLO_RUNS_UNSET
  | typeof QUANT_SEARCH_INVALID
  | typeof QUANT_CHANCE_P_VALUE_UNSET
  | typeof QUANT_MONTECARLO_MIN_TRADES_UNSET
  | typeof QUANT_MONTECARLO_TRADES_INSUFFICIENT
  | typeof QUANT_LAKE_STORE_UNSET
  | typeof QUANT_LAKE_RETENTION_UNSET
  | typeof QUANT_LAKE_SYMBOL_UNKNOWN
  | typeof QUANT_APPROVAL_POLICY_UNSET
  | typeof QUANT_APPROVAL_REQUIRED
  | typeof QUANT_APPROVAL_SELF_REVIEW
  | typeof QUANT_APPROVAL_HASH_STALE
  | typeof QUANT_APPROVAL_NOT_FOUND
  | typeof QUANT_APPROVAL_NOT_REVIEWER
  | typeof QUANT_APPROVAL_DECIDED
  | 'quant.params_invalid';

export class QuantError extends Error {
  readonly code: QuantCode;

  constructor(code: QuantCode, detail: string) {
    super(`${code} — ${detail}`);
    this.name = 'QuantError';
    this.code = code;
  }
}

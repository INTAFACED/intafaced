// Recorded from the TypeScript service this one replaced. The recorder is gone: edit this file by hand.
//! The user copy of every `ledger.*` code svc-ledger and `@intafaced/ledger-client` name, sorted. A code without catalogue copy reads as itself.

/// `(code, user copy)`.
pub const USER_COPY: [(&str, &str); 94] = [
    (
        "ledger.account_metadata.delete",
        "ledger.account_metadata.delete",
    ),
    (
        "ledger.account_metadata_approval_spent",
        "ledger.account_metadata_approval_spent",
    ),
    (
        "ledger.account_metadata_invalid",
        "ledger.account_metadata_invalid",
    ),
    (
        "ledger.account_metadata_key_absent",
        "ledger.account_metadata_key_absent",
    ),
    (
        "ledger.account_metadata_stale",
        "ledger.account_metadata_stale",
    ),
    ("ledger.account_not_found", "ledger.account_not_found"),
    ("ledger.asset_edit_stale", "ledger.asset_edit_stale"),
    (
        "ledger.asset_list_filter_invalid",
        "ledger.asset_list_filter_invalid",
    ),
    (
        "ledger.asset_operation_conflict",
        "ledger.asset_operation_conflict",
    ),
    (
        "ledger.booking_record_missing",
        "ledger.booking_record_missing",
    ),
    ("ledger.caller_binding", "ledger.caller_binding"),
    ("ledger.caller_forbidden", "ledger.caller_forbidden"),
    ("ledger.caller_unbound", "ledger.caller_unbound"),
    (
        "ledger.campaign_lock_unbound",
        "ledger.campaign_lock_unbound",
    ),
    ("ledger.chain_tip_corrupt", "ledger.chain_tip_corrupt"),
    ("ledger.charge_price_unset", "ledger.charge_price_unset"),
    ("ledger.corrupt_index", "ledger.corrupt_index"),
    (
        "ledger.custody.adapter_is_not_book",
        "ledger.custody.adapter_is_not_book",
    ),
    ("ledger.custody.age_missing", "ledger.custody.age_missing"),
    (
        "ledger.custody.amounts_missing",
        "ledger.custody.amounts_missing",
    ),
    (
        "ledger.custody.break_auto_clear_refused",
        "ledger.custody.break_auto_clear_refused",
    ),
    (
        "ledger.custody.break_id_missing",
        "ledger.custody.break_id_missing",
    ),
    (
        "ledger.custody.off_exchange_owner_unset",
        "ledger.custody.off_exchange_owner_unset",
    ),
    (
        "ledger.custody_layer_off",
        "INTAFACED does not hold customer money, so this money movement is not offered. Nothing was moved.",
    ),
    (
        "ledger.custody_layer_open_balances",
        "ledger.custody_layer_open_balances",
    ),
    (
        "ledger.fee_giveback_approvers",
        "ledger.fee_giveback_approvers",
    ),
    (
        "ledger.fee_giveback_exceeded",
        "ledger.fee_giveback_exceeded",
    ),
    ("ledger.fee_share_exceeded", "ledger.fee_share_exceeded"),
    ("ledger.fee_share_over_claim", "ledger.fee_share_over_claim"),
    ("ledger.fee_share_rate_unset", "ledger.fee_share_rate_unset"),
    (
        "ledger.finance.client_corporate_commingled",
        "ledger.finance.client_corporate_commingled",
    ),
    (
        "ledger.finance.owners_unnamed",
        "ledger.finance.owners_unnamed",
    ),
    (
        "ledger.finance.por_misleading",
        "ledger.finance.por_misleading",
    ),
    (
        "ledger.finance.recipes_incomplete",
        "ledger.finance.recipes_incomplete",
    ),
    (
        "ledger.finance.reserve_invented",
        "ledger.finance.reserve_invented",
    ),
    ("ledger.freeze", "ledger.freeze"),
    ("ledger.freeze_attributed", "ledger.freeze_attributed"),
    ("ledger.frozen", "ledger.frozen"),
    (
        "ledger.history_cursor_invalid",
        "ledger.history_cursor_invalid",
    ),
    ("ledger.history_page_socket", "ledger.history_page_socket"),
    (
        "ledger.history_range_invalid",
        "ledger.history_range_invalid",
    ),
    (
        "ledger.history_range_too_large",
        "ledger.history_range_too_large",
    ),
    ("ledger.idempotency_conflict", "ledger.idempotency_conflict"),
    ("ledger.idempotency_mismatch", "ledger.idempotency_mismatch"),
    ("ledger.insufficient_funds", "Insufficient balance."),
    ("ledger.invalid_entry", "ledger.invalid_entry"),
    ("ledger.lookup_input_invalid", "ledger.lookup_input_invalid"),
    ("ledger.lookup_unavailable", "ledger.lookup_unavailable"),
    ("ledger.lookup_unrecorded", "ledger.lookup_unrecorded"),
    ("ledger.merchant_fee_unset", "ledger.merchant_fee_unset"),
    (
        "ledger.operator_request_failed",
        "ledger.operator_request_failed",
    ),
    ("ledger.outbox_payload", "ledger.outbox_payload"),
    ("ledger.owner_id_space", "ledger.owner_id_space"),
    ("ledger.owner_identity_space", "ledger.owner_identity_space"),
    (
        "ledger.partner_fee_rate_unset",
        "ledger.partner_fee_rate_unset",
    ),
    (
        "ledger.persisted_amount_corrupt",
        "ledger.persisted_amount_corrupt",
    ),
    ("ledger.post", "ledger.post"),
    (
        "ledger.posted_claim_mismatch",
        "ledger.posted_claim_mismatch",
    ),
    ("ledger.rebate_unbound", "ledger.rebate_unbound"),
    ("ledger.recipe_input_invalid", "ledger.recipe_input_invalid"),
    ("ledger.recipe_required", "ledger.recipe_required"),
    ("ledger.recipe_unknown", "ledger.recipe_unknown"),
    ("ledger.reconcile", "ledger.reconcile"),
    (
        "ledger.reconcile_freeze_failed",
        "ledger.reconcile_freeze_failed",
    ),
    (
        "ledger.reconcile_in_progress",
        "ledger.reconcile_in_progress",
    ),
    ("ledger.reconcile_incomplete", "ledger.reconcile_incomplete"),
    (
        "ledger.reconcile_source_unavailable",
        "ledger.reconcile_source_unavailable",
    ),
    (
        "ledger.reconciliation_control.lifecycle",
        "ledger.reconciliation_control.lifecycle",
    ),
    (
        "ledger.reconciliation_control.run",
        "ledger.reconciliation_control.run",
    ),
    (
        "ledger.reconciliation_control.schedule_failed",
        "ledger.reconciliation_control.schedule_failed",
    ),
    (
        "ledger.resilience.degraded_refuses_new_risk",
        "ledger.resilience.degraded_refuses_new_risk",
    ),
    (
        "ledger.resilience.slo_owner_unset",
        "ledger.resilience.slo_owner_unset",
    ),
    (
        "ledger.resilience.split_brain_money",
        "ledger.resilience.split_brain_money",
    ),
    ("ledger.restore_asof_invalid", "ledger.restore_asof_invalid"),
    (
        "ledger.restore_asof_unanswerable",
        "ledger.restore_asof_unanswerable",
    ),
    (
        "ledger.reward_ceiling_exceeded",
        "ledger.reward_ceiling_exceeded",
    ),
    ("ledger.reward_ceiling_unset", "ledger.reward_ceiling_unset"),
    ("ledger.shard_unwired", "ledger.shard_unwired"),
    ("ledger.skew_bound_unset", "ledger.skew_bound_unset"),
    (
        "ledger.statement.lot_basis_missing",
        "ledger.statement.lot_basis_missing",
    ),
    (
        "ledger.statement.lots_missing",
        "ledger.statement.lots_missing",
    ),
    (
        "ledger.statement.mark_missing",
        "ledger.statement.mark_missing",
    ),
    (
        "ledger.statement.nav_inputs_missing",
        "ledger.statement.nav_inputs_missing",
    ),
    ("ledger.trace_inconsistent", "ledger.trace_inconsistent"),
    ("ledger.tx_not_found", "ledger.tx_not_found"),
    ("ledger.unauthenticated", "Sign in to continue."),
    ("ledger.unbalanced", "ledger.unbalanced"),
    ("ledger.unfreeze", "ledger.unfreeze"),
    ("ledger.uninitialised", "ledger.uninitialised"),
    ("ledger.withdraw_fee_unbound", "ledger.withdraw_fee_unbound"),
    (
        "ledger.withdraw_return_unbound",
        "ledger.withdraw_return_unbound",
    ),
    (
        "ledger.writes_blocked_clock_skew",
        "ledger.writes_blocked_clock_skew",
    ),
    (
        "ledger.writes_blocked_store_disk_full",
        "ledger.writes_blocked_store_disk_full",
    ),
    (
        "ledger.writes_blocked_store_unavailable",
        "ledger.writes_blocked_store_unavailable",
    ),
];

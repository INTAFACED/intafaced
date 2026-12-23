//! The crate's one test binary (`autotests = false` in Cargo.toml): every other `tests/*.rs` and `tests/*/main.rs` is a
//! module here, so a test build links one binary, not one per file (intafaced#9589). Written by
//! `node tooling/scripts/rust-test-roots.mjs`; do not edit by hand. One file's tests: `--test it -- <file>::`.

#[path = "activity_analytics_db.rs"]
mod activity_analytics_db;
#[path = "activity_calendar_db.rs"]
mod activity_calendar_db;
#[path = "activity_feed_db.rs"]
mod activity_feed_db;
#[path = "activity_portfolio_db.rs"]
mod activity_portfolio_db;
#[path = "activity_statements_db.rs"]
mod activity_statements_db;
#[path = "activity_work_items_db.rs"]
mod activity_work_items_db;
#[path = "automations_auto_invest_db.rs"]
mod automations_auto_invest_db;
#[path = "automations_own_moves_db.rs"]
mod automations_own_moves_db;
#[path = "automations_pay_yourself_db.rs"]
mod automations_pay_yourself_db;
#[path = "automations_rules_db.rs"]
mod automations_rules_db;
#[path = "automations_sorter_db.rs"]
mod automations_sorter_db;
#[path = "bank_api_db.rs"]
mod bank_api_db;
#[path = "bills_direct_debits_db.rs"]
mod bills_direct_debits_db;
#[path = "bills_pay_db.rs"]
mod bills_pay_db;
#[path = "bills_rail_sends_db.rs"]
mod bills_rail_sends_db;
#[path = "business_dual_control_db.rs"]
mod business_dual_control_db;
#[path = "business_guards_db.rs"]
mod business_guards_db;
#[path = "business_holds_payroll_db.rs"]
mod business_holds_payroll_db;
#[path = "business_payouts_db.rs"]
mod business_payouts_db;
#[path = "business_procedures_db.rs"]
mod business_procedures_db;
#[path = "business_retry_db.rs"]
mod business_retry_db;
#[path = "business_roles_db.rs"]
mod business_roles_db;
#[path = "business_spend_bills_db.rs"]
mod business_spend_bills_db;
#[path = "business_spend_books_db.rs"]
mod business_spend_books_db;
#[path = "business_spend_cards_db.rs"]
mod business_spend_cards_db;
#[path = "business_team_db.rs"]
mod business_team_db;
#[path = "business_team_membership_db.rs"]
mod business_team_membership_db;
#[path = "card_ops_desk_disputes_db.rs"]
mod card_ops_desk_disputes_db;
#[path = "card_ops_desk_programme_db.rs"]
mod card_ops_desk_programme_db;
#[path = "card_ops_desk_reads_db.rs"]
mod card_ops_desk_reads_db;
#[path = "card_ops_desk_record_db.rs"]
mod card_ops_desk_record_db;
#[path = "card_ops_ledger_db.rs"]
mod card_ops_ledger_db;
#[path = "card_ops_partner_db.rs"]
mod card_ops_partner_db;
#[path = "card_ops_product_db.rs"]
mod card_ops_product_db;
#[path = "card_programme_db.rs"]
mod card_programme_db;
#[path = "cards_conversion_quote.rs"]
mod cards_conversion_quote;
#[path = "cards_core_db.rs"]
mod cards_core_db;
#[path = "cards_orders_db.rs"]
mod cards_orders_db;
#[path = "cards_own_rules_db.rs"]
mod cards_own_rules_db;
#[path = "cards_reads_db.rs"]
mod cards_reads_db;
#[path = "cards_safety_db.rs"]
mod cards_safety_db;
#[path = "cards_secrets_db.rs"]
mod cards_secrets_db;
#[path = "closure_body.rs"]
mod closure_body;
#[path = "credit_previews.rs"]
mod credit_previews;
#[path = "dispute_desk_db.rs"]
mod dispute_desk_db;
#[path = "door_callers.rs"]
mod door_callers;
#[path = "earn_db.rs"]
mod earn_db;
#[path = "env_parity.rs"]
mod env_parity;
#[path = "global_send_db.rs"]
mod global_send_db;
#[path = "global_sim_db.rs"]
mod global_sim_db;
#[path = "guard_grid.rs"]
mod guard_grid;
#[path = "input_parity.rs"]
mod input_parity;
#[path = "loans_collateral_db.rs"]
mod loans_collateral_db;
#[path = "loans_db.rs"]
mod loans_db;
#[path = "loans_ops_db.rs"]
mod loans_ops_db;
#[path = "loans_repay_db.rs"]
mod loans_repay_db;
#[path = "loans_sweep_db.rs"]
mod loans_sweep_db;
#[path = "ops_approval_golden.rs"]
mod ops_approval_golden;
#[path = "ops_desk_db.rs"]
mod ops_desk_db;
#[path = "ops_desk_partner_balances_db.rs"]
mod ops_desk_partner_balances_db;
#[path = "partner_account_cash_out.rs"]
mod partner_account_cash_out;
#[path = "partner_account_closure.rs"]
mod partner_account_closure;
#[path = "partner_account_deposits.rs"]
mod partner_account_deposits;
#[path = "partner_account_linked.rs"]
mod partner_account_linked;
#[path = "partner_account_payouts.rs"]
mod partner_account_payouts;
#[path = "partner_account_recovery.rs"]
mod partner_account_recovery;
#[path = "partner_account_salary.rs"]
mod partner_account_salary;
#[path = "partner_db.rs"]
mod partner_db;
#[path = "partner_probe.rs"]
mod partner_probe;
#[path = "partner_public_stack.rs"]
mod partner_public_stack;
#[path = "pay_links_db.rs"]
mod pay_links_db;
#[path = "pay_withdrawal_addresses_keys.rs"]
mod pay_withdrawal_addresses_keys;
#[path = "payment_disputes_db.rs"]
mod payment_disputes_db;
#[path = "ramps_book_db.rs"]
mod ramps_book_db;
#[path = "ramps_offramp_db.rs"]
mod ramps_offramp_db;
#[path = "ramps_onramp_db.rs"]
mod ramps_onramp_db;
#[path = "spaces_db.rs"]
mod spaces_db;
#[path = "split_pay_db.rs"]
mod split_pay_db;
#[path = "store_pg.rs"]
mod store_pg;
#[path = "test_seed_db.rs"]
mod test_seed_db;
#[path = "transfers_guards_db.rs"]
mod transfers_guards_db;
#[path = "transfers_refunds_db.rs"]
mod transfers_refunds_db;
#[path = "transfers_schedules_db.rs"]
mod transfers_schedules_db;
#[path = "transfers_send_db.rs"]
mod transfers_send_db;
#[path = "transfers_step_up_db.rs"]
mod transfers_step_up_db;
#[path = "transfers_terms_db.rs"]
mod transfers_terms_db;
#[path = "transfers_withdrawal_db.rs"]
mod transfers_withdrawal_db;

// The helpers the files share: `use crate::<helper>;`, never a `mod` of their own.
mod business_kit;
mod card_ops_desk_kit;
mod card_ops_kit;
mod loans_kit;
mod partner_account_kit;
mod support;

/// A `tests/*.rs` or `tests/*/main.rs` file this root does not list would never run.
#[test]
fn every_test_file_is_listed() {
    let root = include_str!("it.rs");
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    let mut unlisted = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let entry = entry.unwrap();
        let name = entry.file_name().into_string().unwrap();
        let module = if entry.path().join("main.rs").is_file() {
            Some(name.as_str())
        } else {
            name.strip_suffix(".rs").filter(|stem| *stem != "it")
        };
        if let Some(module) = module
            && !root.contains(&format!("\nmod {module};\n"))
        {
            unlisted.push(name);
        }
    }
    assert!(
        unlisted.is_empty(),
        "tests/it.rs does not list {unlisted:?}, so they never run: run `node tooling/scripts/rust-test-roots.mjs`"
    );
}

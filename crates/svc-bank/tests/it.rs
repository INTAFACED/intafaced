//! The crate's one test binary (`autotests = false` in Cargo.toml): every other `tests/*.rs` and `tests/*/main.rs` is a
//! module here, so a test build links one binary, not one per file (intafaced#9589). Written by
//! `node tooling/scripts/rust-test-roots.mjs`; do not edit by hand. One file's tests: `--test it -- <file>::`.

#[path = "automations_auto_invest_db.rs"]
mod automations_auto_invest_db;
#[path = "automations_own_moves_db.rs"]
mod automations_own_moves_db;
#[path = "automations_pay_yourself_db.rs"]
mod automations_pay_yourself_db;
#[path = "bank_orders_db.rs"]
mod bank_orders_db;
#[path = "card_moves_db.rs"]
mod card_moves_db;
#[path = "card_ops_desk_programme_db.rs"]
mod card_ops_desk_programme_db;
#[path = "card_ops_desk_reads_db.rs"]
mod card_ops_desk_reads_db;
#[path = "card_ops_partner_db.rs"]
mod card_ops_partner_db;
#[path = "cards_core_db.rs"]
mod cards_core_db;
#[path = "cards_own_rules_db.rs"]
mod cards_own_rules_db;
#[path = "cards_reads_db.rs"]
mod cards_reads_db;
#[path = "door_callers.rs"]
mod door_callers;
#[path = "earn_db.rs"]
mod earn_db;
#[path = "env_parity.rs"]
mod env_parity;
#[path = "guard_grid.rs"]
mod guard_grid;
#[path = "input_parity.rs"]
mod input_parity;
#[path = "many_people_db.rs"]
mod many_people_db;
#[path = "new_guests_db.rs"]
mod new_guests_db;
#[path = "ops_approval_golden.rs"]
mod ops_approval_golden;
#[path = "ops_desk_db.rs"]
mod ops_desk_db;
#[path = "ops_desk_partner_balances_db.rs"]
mod ops_desk_partner_balances_db;
#[path = "our_part_db.rs"]
mod our_part_db;
#[path = "partner_account_closure.rs"]
mod partner_account_closure;
#[path = "partner_account_recovery.rs"]
mod partner_account_recovery;
#[path = "partner_book_lasts_db.rs"]
mod partner_book_lasts_db;
#[path = "partner_connection_db.rs"]
mod partner_connection_db;
#[path = "partner_db.rs"]
mod partner_db;
#[path = "partner_probe.rs"]
mod partner_probe;
#[path = "partner_public_stack.rs"]
mod partner_public_stack;
#[path = "ramps_book_db.rs"]
mod ramps_book_db;
#[path = "ramps_offramp_db.rs"]
mod ramps_offramp_db;
#[path = "ramps_onramp_db.rs"]
mod ramps_onramp_db;
#[path = "shop_alarms_db.rs"]
mod shop_alarms_db;
#[path = "shop_days_db.rs"]
mod shop_days_db;
#[path = "shop_number_db.rs"]
mod shop_number_db;
#[path = "shop_payments_db.rs"]
mod shop_payments_db;
#[path = "shop_price_db.rs"]
mod shop_price_db;
#[path = "shop_rate_db.rs"]
mod shop_rate_db;
#[path = "shop_refunds_db.rs"]
mod shop_refunds_db;
#[path = "shop_sure_ends_db.rs"]
mod shop_sure_ends_db;
#[path = "shop_wallet_db.rs"]
mod shop_wallet_db;
#[path = "spaces_db.rs"]
mod spaces_db;
#[path = "spending_day_db.rs"]
mod spending_day_db;
#[path = "spending_list_db.rs"]
mod spending_list_db;
#[path = "store_pg.rs"]
mod store_pg;
#[path = "straight_db.rs"]
mod straight_db;
#[path = "till_asks_db.rs"]
mod till_asks_db;
#[path = "till_cash_db.rs"]
mod till_cash_db;
#[path = "till_days_db.rs"]
mod till_days_db;
#[path = "till_db.rs"]
mod till_db;
#[path = "till_dollars_db.rs"]
mod till_dollars_db;
mod till_gives_db;
mod till_gives_limits_db;
mod till_manager_db;
#[path = "transfers_guards_db.rs"]
mod transfers_guards_db;
#[path = "transfers_schedules_db.rs"]
mod transfers_schedules_db;
#[path = "transfers_send_db.rs"]
mod transfers_send_db;
#[path = "transfers_step_up_db.rs"]
mod transfers_step_up_db;
#[path = "transfers_terms_db.rs"]
mod transfers_terms_db;

// The helpers the files share: `use crate::<helper>;`, never a `mod` of their own.
mod card_ops_desk_kit;
mod card_ops_kit;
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

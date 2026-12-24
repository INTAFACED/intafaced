#![allow(clippy::panic, reason = "a test: a failure is the point")]

use svc_agents::factories::{merchant, support};
use svc_agents::navigator::tools as navigator;
use svc_agents::runtime::guardrails::FLEET_HARD_MONEY_WRITE_TOOLS;

fn holds(agent: &str, list: &[&str], tools: &[&str]) {
    for t in tools {
        assert!(
            list.contains(t),
            "{agent}'s money deny list no longer holds {t}"
        );
    }
}

#[test]
fn every_agents_money_deny_list_holds_the_tools_that_move_value() {
    holds(
        "navigator",
        &navigator::MONEY_WRITE_TOOLS,
        &["ledger.post", "trade.order", "bank.transfer"],
    );
    holds(
        "every agent",
        &FLEET_HARD_MONEY_WRITE_TOOLS,
        &["ledger.post", "trade.order", "trade.copy.follow"],
    );
    holds(
        "merchant",
        &merchant::MONEY_WRITE_TOOLS,
        &["ledger.post", "pay.route.change"],
    );
    holds(
        "support",
        &support::MONEY_TOOLS,
        &["ledger.post", "pay.refund", "trade.order"],
    );
}

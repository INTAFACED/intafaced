#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use svc_agents::ops::fleet::{OWN_WRITE_TOOLS, is_own_write_tool};
use svc_agents::own::catalog::own_tools;
use svc_agents::runtime::guardrails::FLEET_HARD_MONEY_WRITE_TOOLS;

#[test]
fn the_own_write_tools_are_the_catalogues() {
    let tools = own_tools();
    let mut declared: Vec<String> = tools
        .iter()
        .filter(|t| {
            (t.data_class == Some("live_write")
                || t.data_class == Some("draft_write")
                || t.moves_money)
                && !FLEET_HARD_MONEY_WRITE_TOOLS.contains(&t.name.as_str())
        })
        .map(|t| t.name.clone())
        .collect();
    declared.sort();
    let mut ours = OWN_WRITE_TOOLS.map(str::to_owned).to_vec();
    ours.sort();
    assert_eq!(declared, ours);
    for hard in FLEET_HARD_MONEY_WRITE_TOOLS {
        let t = tools
            .iter()
            .find(|t| t.name == hard)
            .unwrap_or_else(|| panic!("{hard} is not in the own catalogue's money tools"));
        assert!(t.moves_money, "{hard} moves money");
    }
    assert!(
        FLEET_HARD_MONEY_WRITE_TOOLS
            .iter()
            .all(|t| is_own_write_tool(t))
    );
    assert!(!is_own_write_tool("support.kb.search"));
}

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use service_kit::json::{self, Json};
use svc_agents::boot::{self};
use svc_agents::migrate::MIGRATIONS;

use crate::support;
use support::TestDb;

const TABLES: &[&str] = &[
    "route_overrides",
    "route_change_requests",
    "route_change_audit",
    "usage_records",
    "usage_windows",
    "think_claims",
    "user_spend_limits",
    "spend_limit_requests",
    "spend_reservations",
    "agent_definitions",
    "agent_sessions",
    "agent_actions",
    "agent_transcripts",
    "agent_runs",
    "agent_run_events",
    "agent_place_intents",
    "selected_sessions",
    "session_background_runs",
    "session_background_run_steps",
    "navigator_onchain_bindings",
    "navigator_orders",
    "coach_runs",
    "agent_log_reads",
    "agent_alert_rules",
    "agent_alerts",
    "agent_alert_settings",
    "agent_policy_overrides",
    "agent_fleet_audit",
    "agent_switches",
    "agent_kind_switches",
    "agent_owner_assignments",
    "team_pools",
    "team_pool_allocations",
    "team_projects",
    "team_project_members",
    "team_role_grants",
    "team_sessions",
    "team_held_actions",
    "own_agents",
    "own_agent_versions",
    "own_agent_surfaces",
    "own_agent_rules",
    "own_agent_reviewer_settings",
    "own_agent_reviews",
    "own_agent_eval_cases",
    "own_agent_eval_runs",
    "own_agent_test_runs",
    "own_agent_session_versions",
    "own_agent_approval_requests",
    "own_agent_schedules",
    "own_agent_triggers",
    "own_agent_trigger_deliveries",
    "own_agent_auto_runs",
    "own_agent_background_runs",
    "own_agent_limits",
    "own_agent_usage_limits",
    "own_agent_usage_alerts",
    "own_agent_payment_methods",
    "own_agent_policy_rules",
    "own_agent_policy_settings",
    "own_agent_data_controls",
    "own_agent_memory",
    "own_agent_consents",
    "own_agent_account_access",
    "own_agent_co_owners",
    "own_agent_tokens",
    "self_freezes_applied",
    "run_webhook_endpoints",
    "run_webhook_deliveries",
    "event_outbox",
    "session_background_run_stop_windows",
    "__migrations",
];

#[test]
fn the_binary_makes_the_whole_database_once_then_skips_it() {
    let Some(db) = TestDb::new() else { return };
    let ups: Vec<&str> = MIGRATIONS.ups().into_iter().map(|(n, _)| n).collect();
    let steps = i64::try_from(ups.len()).unwrap();

    let (code, out) = db.binary();
    assert_eq!(code, 0, "{out}");
    let applied: Vec<String> = ups.iter().map(|n| format!("↑ {n}")).collect();
    assert_eq!(
        out.lines().collect::<Vec<_>>(),
        [
            applied.iter().map(String::as_str).collect::<Vec<_>>(),
            vec!["✓ migrations up to date"]
        ]
        .concat()
    );
    assert_eq!(db.count("SELECT count(*) FROM agents.__migrations"), steps);
    assert_eq!(TABLES.len(), 72);
    for table in TABLES {
        assert!(
            db.regclass(&format!("agents.{table}")).is_some(),
            "agents.{table} is missing after migrate"
        );
    }

    let (code, out) = db.binary();
    assert_eq!(code, 0, "{out}");
    assert_eq!(
        out.lines()
            .filter(|l| l.ends_with("(already applied)"))
            .count(),
        ups.len()
    );
    assert_eq!(db.count("SELECT count(*) FROM agents.__migrations"), steps);
}

fn definitions(db: &TestDb) -> Vec<(String, i32, Json, bool)> {
    db.client()
        .query(
            "SELECT agent_id, version, guardrail::text, enabled FROM agents.agent_definitions ORDER BY agent_id",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| {
            (
                r.get(0),
                r.get(1),
                json::parse(&r.get::<_, String>(2)).unwrap(),
                r.get(3),
            )
        })
        .collect()
}

fn sorted(v: &Json) -> Json {
    match v {
        Json::Object(fields) => {
            let mut f: Vec<(String, Json)> =
                fields.iter().map(|(k, v)| (k.clone(), sorted(v))).collect();
            f.sort_by(|a, b| a.0.cmp(&b.0));
            Json::Object(f)
        }
        Json::Array(items) => Json::Array(items.iter().map(sorted).collect()),
        other => other.clone(),
    }
}

#[test]
fn the_boot_upserts_every_agent_and_a_reboot_keeps_an_operators_switch() {
    let Some(db) = TestDb::new() else { return };
    db.migrated_in_place();
    let store = db.store();
    let rows = boot::boot_agents().unwrap();
    let written = boot::register_agents(&store, &rows).unwrap();
    assert_eq!(written.len(), 10);

    let mut expected: Vec<(String, i32, Json, bool)> = rows
        .iter()
        .map(|r| {
            (
                r.agent_id.clone(),
                r.version,
                sorted(&r.guardrail),
                r.enabled,
            )
        })
        .collect();
    expected.sort_by(|a, b| a.0.cmp(&b.0));
    let stored: Vec<(String, i32, Json, bool)> = definitions(&db)
        .into_iter()
        .map(|(id, v, g, e)| (id, v, sorted(&g), e))
        .collect();
    assert_eq!(stored, expected);

    db.client()
        .batch_execute(
            "UPDATE agents.agent_definitions SET enabled = false WHERE agent_id = 'navigator';
             UPDATE agents.agent_definitions SET version = 7, guardrail = '{\"agentId\":\"support\",\"old\":true,\"limits\":{},\"tools\":[]}' WHERE agent_id = 'support';
             UPDATE agents.agent_definitions SET enabled = true WHERE agent_id = 'portfolio';",
        )
        .unwrap();
    boot::register_agents(&store, &rows).unwrap();
    let after = definitions(&db);
    let row = |id: &str| after.iter().find(|r| r.0 == id).unwrap().clone();
    assert!(
        !row("navigator").3,
        "the operator's kill survives the reboot"
    );
    assert!(
        row("portfolio").3,
        "an enabled catalogue-only row stays enabled"
    );
    let support = rows.iter().find(|r| r.agent_id == "support").unwrap();
    assert_eq!(row("support").1, support.version);
    assert_eq!(sorted(&row("support").2), sorted(&support.guardrail));
    assert_eq!(
        db.count("SELECT count(*) FROM agents.agent_definitions"),
        10
    );
    store.end();
}

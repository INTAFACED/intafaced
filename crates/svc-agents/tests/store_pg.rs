#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use service_kit::json::{self, Json};
use svc_agents::boot::{self};

use crate::support;
use support::TestDb;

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

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;
use std::sync::Arc;

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::s2s::CallSigner;
use service_kit::server::Request;
use support::TestDb;
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth, system_now};
use svc_agents::gateway::Gateway;
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::providers::{MockOptions, MockProvider, Provider};
use svc_agents::gateway::readiness::ReadyInput;
use svc_agents::gateway::routing;
use svc_agents::own::Own;

const SECRET: &str = "an-agents-own-agent-test-secret-of-32-plus-chars";
const SERVICE_SECRET: &str = "an-agents-own-builder-service-secret-long";
const USER: &str = "a1111111-1111-4111-8111-111111111111";
const OTHER: &str = "b2222222-2222-4222-8222-222222222222";
fn door(db: &TestDb, own: Own) -> AgentsDoor {
    let mock: Arc<dyn Provider> = Arc::new(MockProvider::new(
        MockOptions {
            id: Some("primary".to_owned()),
            ..MockOptions::default()
        },
        system_now,
    ));
    let env: BTreeMap<String, String> = [
        ("APP_ENV", "test"),
        ("NODE_ENV", "test"),
        ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
        ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    AgentsDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(SERVICE_SECRET.to_owned()),
            keys: None,
        },
        env,
        now: system_now,
        store: db.store(),
        gateway: GatewaySlice {
            gateway: Arc::new(Gateway::new(
                vec![mock],
                routing::unpriced(&routing::default_table()),
            )),
            fee_asset_id: "IFC".to_owned(),
            metering_enabled: Some(false),
            window_minutes: 60,
        },
        ready: ReadyInput::unwired(),
        metering: svc_agents::metering::Metering::unwired("IFC", 60),
        runtime: svc_agents::runtime::Runtime::unwired(),
        advisors: svc_agents::advisors::Advisors::unwired(),
        background: svc_agents::background::Settings::default(),
        own,

        team: svc_agents::team::Team::unwired(),
        ops: svc_agents::ops::Ops::unwired(),
    })
    .unwrap()
}

fn caller(user: &str, scopes: &[&str], kid: Option<&str>) -> Vec<(String, String)> {
    let mut fields = vec![
        ("sub", Json::str(user)),
        ("userId", Json::str(user)),
        ("sid", Json::str("55555555-5555-4555-8555-555555555555")),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("none")),
        ("mfa", Json::Bool(false)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ];
    if let Some(kid) = kid {
        fields.push(("kid", Json::str(kid)));
    }
    let raw = Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()).compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

fn person(user: &str) -> Vec<(String, String)> {
    caller(user, &["agents:read", "identity:write"], None)
}

fn query(door: &AgentsDoor, path: &str, input: &Json, headers: &[(String, String)]) -> (u16, Json) {
    let enc: String = input
        .compact()
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    let url = format!("/trpc/{path}?input={enc}");
    let res = door.handle(&Request {
        method: "GET",
        url: &url,
        headers,
        body: "",
    });
    (res.status, json::parse(&res.body).unwrap())
}

fn mutate(
    door: &AgentsDoor,
    path: &str,
    input: &Json,
    headers: &[(String, String)],
) -> (u16, Json) {
    let body = input.compact();
    let mut headers = headers.to_vec();
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let url = format!("/trpc/{path}");
    let res = door.handle(&Request {
        method: "POST",
        url: &url,
        headers: &headers,
        body: &body,
    });
    (res.status, json::parse(&res.body).unwrap())
}

fn with_service(
    mut headers: Vec<(String, String)>,
    path: &str,
    input: &Json,
    method: &str,
) -> Vec<(String, String)> {
    let body = if method == "POST" {
        input.compact()
    } else {
        String::new()
    };
    headers.extend(
        CallSigner::new("svc-support", "svc-agents", SERVICE_SECRET, None)
            .sign(&body, method, &format!("/trpc/{path}"), "application/json")
            .unwrap(),
    );
    headers
}

fn data(answer: &(u16, Json)) -> Json {
    assert_eq!(answer.0, 200, "{}", answer.1.compact());
    answer
        .1
        .get("result")
        .and_then(|r| r.get("data"))
        .cloned()
        .unwrap()
}

fn refused(answer: &(u16, Json)) -> (String, String) {
    assert_ne!(answer.0, 200, "not refused: {}", answer.1.compact());
    let e = answer.1.get("error").unwrap();
    let s = |j: Option<&Json>| match j {
        Some(Json::String(v)) => v.clone(),
        _ => String::new(),
    };
    (
        s(e.get("data").and_then(|d| d.get("code"))),
        s(e.get("message")),
    )
}

fn s(v: &Json, key: &str) -> String {
    match v.get(key) {
        Some(Json::String(x)) => x.clone(),
        other => panic!("{key} is not a string: {other:?}"),
    }
}

fn ids(v: &Json) -> Vec<String> {
    match v {
        Json::Array(items) => items.iter().map(|a| s(a, "id")).collect(),
        other => panic!("not a list: {other:?}"),
    }
}

fn obj(fields: &[(&str, Json)]) -> Json {
    Json::Object(
        fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

fn create(door: &AgentsDoor, who: &[(String, String)], template: &str, key: &str) -> (u16, Json) {
    mutate(
        door,
        "own.create",
        &obj(&[
            ("template", Json::str(template)),
            ("createKey", Json::str(key)),
        ]),
        who,
    )
}

fn list(door: &AgentsDoor, who: &[(String, String)], limit: i64) -> (u16, Json) {
    query(door, "own.list", &obj(&[("limit", Json::int(limit))]), who)
}

fn get(door: &AgentsDoor, who: &[(String, String)], id: &str) -> (u16, Json) {
    query(door, "own.get", &obj(&[("id", Json::str(id))]), who)
}

fn save(
    door: &AgentsDoor,
    who: &[(String, String)],
    id: &str,
    name: &str,
    instructions: &str,
    tools: &[&str],
    cap: Option<&str>,
) -> (u16, Json) {
    mutate(
        door,
        "own.save",
        &obj(&[
            ("id", Json::str(id)),
            ("name", Json::str(name)),
            ("instructions", Json::str(instructions)),
            (
                "tools",
                Json::Array(tools.iter().map(|t| Json::str(*t)).collect()),
            ),
            ("perSessionCap", cap.map_or(Json::Null, Json::str)),
        ]),
        who,
    )
}

macro_rules! db_or_skip {
    () => {
        match TestDb::new() {
            Some(db) => {
                db.migrated();
                db
            }
            None => {
                eprintln!("skipped: no TEST_DATABASE_URL");
                return;
            }
        }
    };
}

#[test]
fn never_reads_or_writes_another_person_s_agent_and_a_delegated_token_cannot_build() {
    let db = db_or_skip!();
    let d = door(&db, Own::unwired());
    let me = person(USER);
    let other = person(OTHER);
    let id = s(&data(&create(&d, &me, "blank", "picker:mine")), "id");
    assert_eq!(refused(&get(&d, &other, &id)).0, "NOT_FOUND");
    assert_eq!(
        refused(&save(&d, &other, &id, "x", "", &[], None)).0,
        "NOT_FOUND"
    );
    assert_eq!(data(&list(&d, &other, 10)), Json::Array(vec![]));
    assert_eq!(refused(&get(&d, &other, "not-a-uuid")).0, "NOT_FOUND");
    let delegated = caller(
        USER,
        &["agents:read", "identity:write"],
        Some("66666666-6666-4666-8666-666666666666"),
    );
    assert_eq!(
        refused(&create(&d, &delegated, "blank", "picker:delegated")).0,
        "FORBIDDEN"
    );
    assert_eq!(refused(&list(&d, &delegated, 10)).0, "FORBIDDEN");
    assert_eq!(refused(&get(&d, &delegated, &id)).0, "FORBIDDEN");
    let read_only = caller(USER, &["agents:read"], None);
    assert_eq!(
        refused(&create(&d, &read_only, "blank", "picker:read")).0,
        "FORBIDDEN"
    );
}

#[test]
fn a_service_forwarding_the_person_cannot_read_their_drafts_the_instructions_are_theirs_alone() {
    let db = db_or_skip!();
    let d = door(&db, Own::unwired());
    let me = person(USER);
    let id = s(&data(&create(&d, &me, "blank", "picker:service")), "id");
    let get_in = obj(&[("id", Json::str(&id))]);
    assert_eq!(
        refused(&query(
            &d,
            "own.get",
            &get_in,
            &with_service(person(USER), "own.get", &get_in, "GET")
        ))
        .0,
        "FORBIDDEN"
    );
    let list_in = obj(&[("limit", Json::int(10))]);
    assert_eq!(
        refused(&query(
            &d,
            "own.list",
            &list_in,
            &with_service(person(USER), "own.list", &list_in, "GET")
        ))
        .0,
        "FORBIDDEN"
    );
    let create_in = obj(&[
        ("template", Json::str("blank")),
        ("createKey", Json::str("picker:service-2")),
    ]);
    assert_eq!(
        refused(&mutate(
            &d,
            "own.create",
            &create_in,
            &with_service(person(USER), "own.create", &create_in, "POST")
        ))
        .0,
        "FORBIDDEN"
    );
    assert_eq!(ids(&data(&list(&d, &me, 10))), vec![id]);
}

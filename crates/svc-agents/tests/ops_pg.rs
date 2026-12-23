#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::json::Json;
use service_kit::server::Request;
use support::TestDb;
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth, system_now};
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::readiness::ReadyInput;
use svc_agents::metering::Metering;
use svc_agents::metering::ports::Bus;
use svc_agents::ops::fleet::{own_agent_switch, product_kind_off, read_fleet};
use svc_agents::ops::{Ops, PolicyBaseline, parse_policy_baseline};
use svc_agents::own::gates::effective_requirement;
use svc_agents::runtime::Runtime;

const SECRET: &str = "agents-ops-backend-edge-secret-32-chars";
const SID: &str = "33333333-3333-4333-8333-333333333333";

#[derive(Clone, Default)]
struct FakeBus {
    sent: Arc<Mutex<Vec<(String, String, Json)>>>,
    down: bool,
}

impl Bus for FakeBus {
    fn publish(&self, subject: &str, msg_id: &str, envelope: &Json) -> Result<(), String> {
        if self.down {
            return Err("bus down".to_owned());
        }
        self.sent
            .lock()
            .unwrap()
            .push((subject.to_owned(), msg_id.to_owned(), envelope.clone()));
        Ok(())
    }
}

impl FakeBus {}

struct World {
    db: TestDb,
    bus: FakeBus,
}

macro_rules! world_or_skip {
    () => {
        match TestDb::new() {
            Some(db) => {
                let mut sink = Vec::new();
                svc_agents::migrate::run(&db.url, &mut sink).unwrap();
                World {
                    db,
                    bus: FakeBus::default(),
                }
            }
            None => {
                eprintln!("skipped: no TEST_DATABASE_URL");
                return;
            }
        }
    };
}

fn metering(bus: &FakeBus) -> Metering {
    let mut m = Metering::unwired("FEE", 60);
    m.bus = Box::new(bus.clone());
    m
}

impl World {
    fn door(&self, ops: Ops) -> AgentsDoor {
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
            services: ServiceAuth::unwired(),
            env,
            now: system_now,
            store: self.db.store(),
            gateway: GatewaySlice::unwired("FEE"),
            ready: ReadyInput::unwired(),
            metering: metering(&self.bus),
            runtime: Runtime::unwired(),
            ops,
            background: svc_agents::background::Settings::default(),
            advisors: svc_agents::advisors::Advisors::unwired(),
            team: svc_agents::team::Team::unwired(),
            own: svc_agents::own::Own::unwired(),
        })
        .unwrap()
    }

    fn exec(&self, sql: &str) {
        self.db.client().batch_execute(sql).unwrap();
    }

    fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
    }
}

fn signed(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        ("userId", Json::str(user)),
        ("sid", Json::str(SID)),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("none")),
        ("mfa", Json::Bool(true)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

fn call(door: &AgentsDoor, path: &str, input: &Json, who: &[(String, String)]) -> (u16, Json) {
    let query = svc_agents::door::call(path).unwrap().kind == svc_agents::door::Kind::Query;
    let mut headers = who.to_vec();
    let res = if query {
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
        let url = if matches!(input, Json::Null) {
            format!("/trpc/{path}")
        } else {
            format!("/trpc/{path}?input={enc}")
        };
        door.handle(&Request {
            method: "GET",
            url: &url,
            headers: &headers,
            body: "",
        })
    } else {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        let body = input.compact();
        let url = format!("/trpc/{path}");
        door.handle(&Request {
            method: "POST",
            url: &url,
            headers: &headers,
            body: &body,
        })
    };
    (
        res.status,
        service_kit::json::parse(&res.body).unwrap_or(Json::Null),
    )
}

fn data(answer: &(u16, Json)) -> Json {
    assert_eq!(answer.0, 200, "{}", answer.1.compact());
    answer
        .1
        .get("result")
        .and_then(|r| r.get("data"))
        .cloned()
        .unwrap_or(Json::Null)
}

fn refused(answer: &(u16, Json)) -> (String, String) {
    assert_ne!(answer.0, 200, "not refused: {}", answer.1.compact());
    let e = answer.1.get("error").unwrap();
    let s = |v: Option<&Json>| match v {
        Some(Json::String(s)) => s.clone(),
        other => panic!("not a string: {other:?}"),
    };
    (
        s(e.get("message")),
        s(e.get("data").and_then(|d| d.get("code"))),
    )
}

fn text(v: &Json, key: &str) -> String {
    match v.get(key) {
        Some(Json::String(s)) => s.clone(),
        other => panic!("{key} is not a string in {}: {other:?}", v.compact()),
    }
}

fn int(v: &Json, key: &str) -> i64 {
    match v.get(key) {
        Some(Json::Number(n)) => service_kit::json::whole(*n)
            .unwrap_or_else(|| panic!("{key} is not whole in {}", v.compact())),
        other => panic!("{key} is not a number in {}: {other:?}", v.compact()),
    }
}

fn list(v: &Json, key: &str) -> Vec<Json> {
    match v.get(key) {
        Some(Json::Array(a)) => a.clone(),
        other => panic!("{key} is not a list in {}: {other:?}", v.compact()),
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

fn s(v: &str) -> Json {
    Json::str(v)
}

fn n(v: i64) -> Json {
    Json::int(v)
}

const USER_A: &str = "11111111-1111-4111-8111-111111111111";
const USER_B: &str = "22222222-2222-4222-8222-222222222222";
const GUARDRAIL: &str = r#"{"limits":{"maxActionsPerSession":1},"tools":[]}"#;

fn insert_session(
    w: &World,
    user: &str,
    agent: &str,
    status: &str,
    opened_at: &str,
    actions: i32,
) -> String {
    let mut c = w.db.client();
    let id: String = c
        .query_one(
            "INSERT INTO agents.agent_sessions (user_id, agent_id, guardrail, guardrail_version, status, opened_at, closed_at)
             VALUES ($1::text, $2::text, $3::text::jsonb, 1, $4::text::agents.session_status, $5::text::timestamptz,
                     CASE WHEN $4::text = 'closed' THEN $5::text::timestamptz END)
             RETURNING id::text",
            &[&user, &agent, &GUARDRAIL, &status, &opened_at],
        )
        .unwrap()
        .get(0);
    for sequence in 1..=actions {
        c.execute(
            "INSERT INTO agents.agent_actions (session_id, user_id, agent_id, sequence, kind, status, user_message_key, hash)
             VALUES ($1::text::uuid, $2::text, $3::text, $4::int, 'tool_call'::agents.action_kind,
                     'executed'::agents.action_status, 'agents.action.executed', $5::text)",
            &[&id, &user, &agent, &sequence, &format!("hash-{id}-{sequence}")],
        )
        .unwrap();
    }
    id
}

fn ids(page: &Json) -> Vec<String> {
    list(page, "items").iter().map(|i| text(i, "id")).collect()
}

fn ops_sessions(door: &AgentsDoor, input: &Json) -> (u16, Json) {
    call(
        door,
        "ops.sessions",
        input,
        &signed(USER_A, &["admin:read"]),
    )
}

fn mine(door: &AgentsDoor, user: &str, input: &Json) -> (u16, Json) {
    call(door, "session.mine", input, &signed(user, &["agents:read"]))
}

#[test]
fn a_caller_pages_past_500_of_their_own_sessions_and_never_sees_another_users() {
    let w = world_or_skip!();
    let door = w.door(Ops::unwired());
    w.exec(&format!(
        "INSERT INTO agents.agent_sessions (user_id, agent_id, guardrail, guardrail_version, status, opened_at)
         SELECT '{USER_A}', 'navigator', '{GUARDRAIL}'::jsonb, 1, 'open'::agents.session_status,
                timestamptz '2026-06-01T00:00:00.000Z' - (g || ' seconds')::interval
           FROM generate_series(1, 501) AS g"
    ));
    let foreign = insert_session(
        &w,
        USER_B,
        "navigator",
        "open",
        "2026-07-01T00:00:00.000Z",
        0,
    );
    let first = data(&mine(&door, USER_A, &obj(&[("limit", n(500))])));
    assert_eq!(ids(&first).len(), 500);
    assert!(!ids(&first).contains(&foreign));
    let cursor = text(&first, "nextCursor");
    let second = data(&mine(
        &door,
        USER_A,
        &obj(&[("limit", n(500)), ("cursor", s(&cursor))]),
    ));
    assert_eq!(ids(&second).len(), 1);
    assert_ne!(ids(&second)[0], foreign);
    assert_eq!(second.get("nextCursor"), Some(&Json::Null));
    let page = data(&ops_sessions(
        &door,
        &obj(&[("limit", n(10)), ("userId", s(USER_A))]),
    ));
    assert!(
        list(&page, "items")
            .iter()
            .all(|r| text(r, "userId") != USER_B)
    );
}

const ALERT_OPERATOR: &str = "51515151-5151-4151-8151-515151515151";

fn alert_ops() -> Ops {
    Ops {
        baseline: parse_policy_baseline(Some(
            r#"{"own_data":"act_on_request","market_data":"act_on_request","draft_write":"ask_before","live_write":"act_on_request"}"#,
        ))
        .unwrap(),
        ..Ops::unwired()
    }
}

fn desk(door: &AgentsDoor, path: &str, input: &Json) -> (u16, Json) {
    call(
        door,
        &format!("opsAlerts.{path}"),
        input,
        &signed(ALERT_OPERATOR, &["admin:read", "admin:write"]),
    )
}

#[test]
fn alerts_an_override_looser_than_the_baseline_is_refused_and_a_narrower_one_narrows_the_gate() {
    let w = world_or_skip!();
    let ops = alert_ops();
    let door = w.door(ops.clone());
    let store = w.db.store();
    let pool = store.pool().unwrap();
    let class = |policy: &Json, dc: &str| {
        list(policy, "classes")
            .into_iter()
            .find(|c| text(c, "dataClass") == dc)
            .unwrap()
    };
    let before = class(&data(&desk(&door, "policy", &Json::Null)), "own_data");
    assert_eq!(
        (text(&before, "baseline"), before.get("override")),
        ("act_on_request".to_owned(), Some(&Json::Null))
    );
    let set = |choice: &str| {
        desk(
            &door,
            "setOverride",
            &obj(&[("dataClass", s("own_data")), ("choice", s(choice))]),
        )
    };
    assert_eq!(
        refused(&set("act_without_asking")).0,
        "agents.baseline_loosen_refused"
    );
    assert!(
        list(&data(&desk(&door, "policy", &Json::Null)), "classes")
            .iter()
            .all(|c| c.get("override") == Some(&Json::Null))
    );
    assert_eq!(
        effective_requirement(pool, &ops.baseline, "own_data")
            .unwrap()
            .as_deref(),
        Some("act_on_request")
    );
    let after = class(&data(&set("ask_before")), "own_data");
    assert_eq!(
        (
            text(&after, "baseline"),
            text(&after, "override"),
            text(&after, "effective"),
            text(&after, "overrideSetBy")
        ),
        (
            "act_on_request".to_owned(),
            "ask_before".to_owned(),
            "ask_before".to_owned(),
            ALERT_OPERATOR.to_owned()
        )
    );
    assert_eq!(
        effective_requirement(pool, &ops.baseline, "own_data")
            .unwrap()
            .as_deref(),
        Some("ask_before")
    );
    assert_eq!(
        effective_requirement(pool, &PolicyBaseline::default(), "own_data").unwrap(),
        None
    );
}

const FOUNDER_A: &str = "44444444-4444-4444-8444-444444444444";
const FOUNDER_B: &str = "66666666-6666-4666-8666-666666666666";
const CUSTOMER: &str = "11111111-1111-4111-8111-111111111111";
const OWN: &str = "77777777-7777-4777-8777-777777777777";

fn fleet_world(w: &World) {
    let guardrail = |tools: &str, cap: &str| {
        format!(
            r#"{{"agentId":"x","version":1,"tools":{tools},"limits":{{"maxActionsPerSession":5,"maxOutputTokensPerCall":100,"maxSpendPerSession":{cap},"allowedModules":[],"allowedTasks":[]}}}}"#
        )
    };
    let nav = guardrail(
        r#"[{"name":"a","module":"trade","mode":"read","requiresApproval":false}]"#,
        "\"5\"",
    );
    let sup = guardrail(
        r#"[{"name":"b","module":"support","mode":"write","requiresApproval":true}]"#,
        "null",
    );
    let mut c = w.db.client();
    c.execute(
        "INSERT INTO agents.agent_definitions (agent_id, guardrail, name, enabled) VALUES
           ('navigator', $1::text::jsonb, 'Navigator', true), ('support', $2::text::jsonb, 'Support', true)",
        &[&nav, &sup],
    )
    .unwrap();
    c.execute(
        "INSERT INTO agents.own_agents (id, owner_id, template, name, create_key, per_session_cap)
         VALUES ($1::text::uuid, $2::text, 'service-starter', 'TEST helper', 'k1', 1)",
        &[&OWN, &CUSTOMER],
    )
    .unwrap();
}

fn fleet_ops(limit: Option<i64>) -> Ops {
    Ops {
        registry_limit: limit,
        ..Ops::unwired()
    }
}

fn founder(door: &AgentsDoor, who: &str, path: &str, input: &Json) -> (u16, Json) {
    call(
        door,
        &format!("fleet.{path}"),
        input,
        &signed(who, &["admin:read", "admin:write"]),
    )
}

fn audits(w: &World, action: &str) -> Vec<(String, Option<String>, Option<i32>)> {
    w.db.client()
        .query(
            "SELECT operator_id, reason, row_count FROM agents.agent_fleet_audit WHERE action = $1::text ORDER BY at",
            &[&action],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect()
}

fn row_of(read: &Json, reference: &str) -> Json {
    list(read, "rows")
        .into_iter()
        .find(|r| text(r, "ref") == reference)
        .unwrap()
}

fn switch_of(w: &World) -> &'static str {
    own_agent_switch(&mut w.db.client(), OWN).unwrap()
}

#[test]
fn fleet_quarantines_with_a_reason_and_restores_only_with_two_distinct_founders() {
    let w = world_or_skip!();
    fleet_world(&w);
    let door = w.door(fleet_ops(Some(50)));
    let reference = format!("own:{OWN}");
    let q = |reason: &str, request: &str| {
        founder(
            &door,
            FOUNDER_A,
            "quarantine",
            &obj(&[
                ("ref", s(&reference)),
                ("reason", s(reason)),
                ("requestId", s(request)),
            ]),
        )
    };
    assert_eq!(
        refused(&q("  ", "req-fleet-q0")).0,
        "agents.reason_required"
    );
    data(&q("TEST quarantine", "req-fleet-q1"));
    data(&q("TEST quarantine", "req-fleet-q1"));
    assert_eq!(
        audits(&w, "quarantine"),
        vec![(
            FOUNDER_A.to_owned(),
            Some("TEST quarantine".to_owned()),
            None
        )]
    );
    assert_eq!(switch_of(&w), "quarantined");
    let store = w.db.store();
    let row = read_fleet(store.pool().unwrap())
        .unwrap()
        .into_iter()
        .find(|r| r.reference == reference)
        .unwrap()
        .json();
    assert_eq!(text(&row, "status"), "quarantined");
    let qs = row.get("quarantine").unwrap();
    assert_eq!(
        (text(qs, "setBy"), text(qs, "reason")),
        (FOUNDER_A.to_owned(), "TEST quarantine".to_owned())
    );

    let restore = |who: &str, request: &str| {
        founder(
            &door,
            who,
            "restore",
            &obj(&[("ref", s(&reference)), ("requestId", s(request))]),
        )
    };
    let waiting = r#"{"outcome":"waiting_second_founder"}"#;
    let restored = r#"{"outcome":"restored"}"#;
    assert_eq!(data(&restore(FOUNDER_A, "req-fleet-r1")).compact(), waiting);
    assert_eq!(data(&restore(FOUNDER_A, "req-fleet-r2")).compact(), waiting);
    assert_eq!(switch_of(&w), "quarantined");
    assert_eq!(
        data(&restore(FOUNDER_B, "req-fleet-r3")).compact(),
        restored
    );
    assert_eq!(switch_of(&w), "active");
    assert_eq!(
        data(&restore(FOUNDER_B, "req-fleet-r3")).compact(),
        restored
    );
    assert_eq!(
        refused(&restore(FOUNDER_B, "req-fleet-r4")).0,
        "agents.fleet_not_quarantined"
    );
    assert_eq!(
        audits(&w, "restore")
            .into_iter()
            .map(|a| a.0)
            .collect::<Vec<_>>(),
        vec![FOUNDER_B.to_owned()]
    );
}

#[test]
fn fleet_quarantines_a_product_agent_through_its_own_switch() {
    let w = world_or_skip!();
    fleet_world(&w);
    let door = w.door(fleet_ops(Some(50)));
    let q = |reference: &str, request: &str| {
        founder(
            &door,
            FOUNDER_A,
            "quarantine",
            &obj(&[
                ("ref", s(reference)),
                ("reason", s("TEST")),
                ("requestId", s(request)),
            ]),
        )
    };
    data(&q("product:navigator", "req-fleet-q2"));
    assert_eq!(
        w.count("SELECT count(*) FROM agents.agent_definitions WHERE agent_id = 'navigator' AND NOT enabled"),
        1
    );
    assert_eq!(
        refused(&q("product:nobody", "req-fleet-q3")).0,
        "agents.agent_not_found"
    );
}

#[test]
fn fleet_kills_a_whole_kind_in_one_audited_action_and_restores_it_with_two_founders() {
    let w = world_or_skip!();
    fleet_world(&w);
    let door = w.door(fleet_ops(Some(50)));
    let out = data(&founder(
        &door,
        FOUNDER_A,
        "killKind",
        &obj(&[
            ("kind", s("customer_built")),
            ("reason", s("TEST kind kill")),
            ("requestId", s("req-fleet-k1")),
        ]),
    ));
    assert_eq!(int(&out, "agents"), 1);
    assert_eq!(
        audits(&w, "kill_kind"),
        vec![(
            FOUNDER_A.to_owned(),
            Some("TEST kind kill".to_owned()),
            Some(1)
        )]
    );
    let store = w.db.store();
    let pool = store.pool().unwrap();
    let status = read_fleet(pool)
        .unwrap()
        .into_iter()
        .find(|r| r.reference == format!("own:{OWN}"))
        .unwrap()
        .status;
    assert_eq!(status, "disabled_by_kind");
    assert_eq!(switch_of(&w), "disabled_by_kind");
    assert!(!product_kind_off(pool).unwrap());
    let restore = |who: &str, request: &str| {
        founder(
            &door,
            who,
            "restoreKind",
            &obj(&[("kind", s("customer_built")), ("requestId", s(request))]),
        )
    };
    assert_eq!(
        data(&restore(FOUNDER_A, "req-fleet-k2")).compact(),
        r#"{"outcome":"waiting_second_founder"}"#
    );
    assert_eq!(
        data(&restore(FOUNDER_B, "req-fleet-k3")).compact(),
        r#"{"outcome":"restored"}"#
    );
    assert_eq!(switch_of(&w), "active");
}

#[test]
fn fleet_gives_an_ownerless_agent_an_owner_and_never_takes_one_from_its_owner() {
    let w = world_or_skip!();
    fleet_world(&w);
    let door = w.door(fleet_ops(Some(50)));
    let reassign = |reference: &str, owner: &str, request: &str| {
        founder(
            &door,
            FOUNDER_A,
            "reassign",
            &obj(&[
                ("ref", s(reference)),
                ("ownerId", s(owner)),
                ("requestId", s(request)),
            ]),
        )
    };
    data(&reassign("product:support", CUSTOMER, "req-fleet-o1"));
    let read = data(&founder(&door, FOUNDER_A, "registry", &obj(&[])));
    assert_eq!(int(read.get("counts").unwrap(), "ownerless"), 1);
    assert_eq!(text(&row_of(&read, "product:support"), "ownerId"), CUSTOMER);
    assert_eq!(
        refused(&reassign("product:support", FOUNDER_B, "req-fleet-o2")).0,
        "agents.fleet_owner_present"
    );
    assert_eq!(
        refused(&reassign(&format!("own:{OWN}"), FOUNDER_B, "req-fleet-o3")).0,
        "agents.fleet_owner_present"
    );
}

fn sign_principal(
    user: &str,
    scopes: &[&str],
    mfa: bool,
    kid: Option<&str>,
    sub_account: Option<&str>,
    region: &str,
) -> Vec<(String, String)> {
    let mut fields = vec![
        ("sub", Json::str(user)),
        ("userId", Json::str(user)),
        ("sid", Json::str(SID)),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("none")),
        ("mfa", Json::Bool(mfa)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ];
    if let Some(k) = kid {
        fields.push(("kid", Json::str(k)));
    }
    if let Some(sub) = sub_account {
        fields.push(("sub_account", Json::str(sub)));
    }
    let raw = Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()).compact();
    let sig = edge::sign(&raw, SECRET, region).unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), region.to_owned()),
    ]
}

fn post_reconcile(door: &AgentsDoor, headers: &[(String, String)], body: &str) -> (u16, Json) {
    let mut h = headers.to_vec();
    h.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = door.handle(&Request {
        method: "POST",
        url: "/trpc/ops.reconcileSpendHolds",
        headers: &h,
        body,
    });
    (
        res.status,
        service_kit::json::parse(&res.body).unwrap_or(Json::Null),
    )
}

fn error_code(answer: &(u16, Json)) -> String {
    let e = answer.1.get("error").unwrap();
    let d = e.get("data").unwrap();
    for c in [
        d.get("cause").and_then(|c| c.get("code")),
        d.get("intafacedCode"),
    ] {
        if let Some(Json::String(s)) = c {
            return s.clone();
        }
    }
    panic!("no error code in {}", answer.1.compact());
}

fn seed_spend_holds(w: &World, session: &str) {
    w.exec(&format!(
        "INSERT INTO agents.agent_definitions (agent_id, version, guardrail, enabled, name)
         VALUES ('navigator', 1, '{GUARDRAIL}'::jsonb, true, 'Navigator')
         ON CONFLICT (agent_id) DO NOTHING;
         INSERT INTO agents.agent_sessions (id, agent_id, guardrail_version, user_id, guardrail)
         VALUES ('{session}', 'navigator', 1, '{CUSTOMER}', '{GUARDRAIL}'::jsonb);
         INSERT INTO agents.spend_reservations
           (user_id, reservation_key, session_id, asset_id, amount, status, created_at, updated_at)
         VALUES
           ('{CUSTOMER}', 'stale-crashed', '{session}', 'FEE', 1, 'held',
            '2026-10-23T10:00:00Z'::timestamptz, '2026-10-23T10:00:00Z'::timestamptz),
           ('{CUSTOMER}', 'fresh-in-flight', '{session}', 'FEE', 1, 'held',
            '2026-10-23T11:59:30Z'::timestamptz, '2026-10-23T11:59:30Z'::timestamptz),
           ('{CUSTOMER}', 'stale-with-usage', '{session}', 'FEE', 1, 'held',
            '2026-10-23T10:00:00Z'::timestamptz, '2026-10-23T10:00:00Z'::timestamptz);
         INSERT INTO agents.think_claims (session_id, request_id)
         VALUES ('{session}', 'stale-crashed'), ('{session}', 'fresh-in-flight'), ('{session}', 'stale-with-usage');
         INSERT INTO agents.usage_windows (session_id, window_id)
         VALUES ('{session}', 'w-reconcile');
         INSERT INTO agents.usage_records
           (session_id, window_id, request_id, task, provider_id, model,
            input_tokens, output_tokens, input_price_per_million, output_price_per_million)
         VALUES
           ('{session}', 'w-reconcile', 'stale-with-usage', 'plan', 'primary', 'reasoning-lg', 1, 1, 1, 1);"
    ));
}

fn hold_statuses(w: &World) -> Vec<(String, String)> {
    w.db.client()
        .query(
            "SELECT reservation_key, status FROM agents.spend_reservations WHERE user_id = $1::text ORDER BY reservation_key",
            &[&CUSTOMER],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
}

fn claim_keys(w: &World, session: &str) -> Vec<String> {
    w.db.client()
        .query(
            "SELECT request_id FROM agents.think_claims WHERE session_id = $1::text::uuid ORDER BY request_id",
            &[&session],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect()
}

fn reconcile_now() -> service_kit::time::Instant {
    service_kit::time::Instant(1_792_756_800_000)
}

fn reconcile_door(
    store: svc_agents::db::Store,
    bus: &FakeBus,
    max_age: Option<&str>,
    blocked_region: Option<&str>,
    service_secret: Option<&str>,
) -> AgentsDoor {
    let mut env: BTreeMap<String, String> = [
        ("APP_ENV", "test"),
        ("NODE_ENV", "test"),
        ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
        ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    if let Some(region) = blocked_region {
        env.insert("INTAFACED_SANCTIONS_REGIONS".to_owned(), region.to_owned());
    }
    let ops = Ops {
        spend_hold_max_age_seconds: max_age.map(str::to_owned),
        ..Ops::unwired()
    };
    let services = match service_secret {
        Some(s) => ServiceAuth {
            secret: Some(s.to_owned()),
            keys: None,
        },
        None => ServiceAuth::unwired(),
    };
    AgentsDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services,
        env,
        now: reconcile_now,
        store,
        gateway: GatewaySlice::unwired("FEE"),
        ready: ReadyInput::unwired(),
        metering: metering(bus),
        runtime: Runtime::unwired(),
        ops,
        background: svc_agents::background::Settings::default(),
        advisors: svc_agents::advisors::Advisors::unwired(),
        team: svc_agents::team::Team::unwired(),
        own: svc_agents::own::Own::unwired(),
    })
    .unwrap()
}

#[test]
fn ops_reconcile_spend_holds_enforces_admin_mfa_and_blank_owner_age() {
    let w = world_or_skip!();
    let session = "77777777-7777-4777-8777-777777777771";
    seed_spend_holds(&w, session);

    let s2s_secret = "agents-reconcile-s2s-secret-32-chars!!";
    let door = reconcile_door(
        w.db.store(),
        &w.bus,
        Some("3600"),
        Some("KP"),
        Some(s2s_secret),
    );
    let initial = vec![
        ("fresh-in-flight".to_owned(), "held".to_owned()),
        ("stale-crashed".to_owned(), "held".to_owned()),
        ("stale-with-usage".to_owned(), "held".to_owned()),
    ];

    let anon = post_reconcile(&door, &[], "");
    assert_eq!(anon.0, 401);
    assert_eq!(refused(&anon).1, "UNAUTHORIZED");

    let customer = sign_principal(
        CUSTOMER,
        &["agents:read", "agents:execute"],
        true,
        None,
        None,
        "DE",
    );
    let ans = post_reconcile(&door, &customer, "");
    assert_eq!(ans.0, 403);
    assert_eq!(error_code(&ans), "scope.denied");

    let reader = sign_principal(FOUNDER_A, &["admin:read"], true, None, None, "DE");
    let ans = post_reconcile(&door, &reader, "");
    assert_eq!(ans.0, 403);
    assert_eq!(error_code(&ans), "scope.denied");

    let api_key = sign_principal(FOUNDER_A, &["admin:write"], true, Some("key-1"), None, "DE");
    let ans = post_reconcile(&door, &api_key, "");
    assert_eq!(ans.0, 403);
    assert_eq!(error_code(&ans), "scope.interactive_only");

    let sub = sign_principal(
        FOUNDER_A,
        &["admin:write"],
        true,
        None,
        Some("88888888-8888-4888-8888-888888888888"),
        "DE",
    );
    let ans = post_reconcile(&door, &sub, "");
    assert_eq!(ans.0, 403);
    assert_eq!(refused(&ans).0, "A signed-in user session is required");

    let mut svc_headers = sign_principal(FOUNDER_A, &["admin:write"], true, None, None, "DE");
    svc_headers.extend(
        service_kit::s2s::legacy_headers(
            "svc-ops",
            s2s_secret,
            "",
            reconcile_now().0.div_euclid(1000),
        )
        .unwrap(),
    );
    let ans = post_reconcile(&door, &svc_headers, "");
    assert_eq!(ans.0, 403);
    assert_eq!(refused(&ans).0, "A signed-in user session is required");

    let no_mfa = sign_principal(FOUNDER_A, &["admin:write"], false, None, None, "DE");
    let ans = post_reconcile(&door, &no_mfa, "");
    assert_eq!(ans.0, 401);
    assert_eq!(refused(&ans).1, "UNAUTHORIZED");
    assert_eq!(error_code(&ans), "mfa.required");

    let blocked = sign_principal(FOUNDER_A, &["admin:write"], true, None, None, "KP");
    let ans = post_reconcile(&door, &blocked, "");
    assert_eq!(ans.0, 403);
    assert_eq!(error_code(&ans), "denied.region_blocked");

    assert_eq!(hold_statuses(&w), initial);

    let operator_mfa = sign_principal(FOUNDER_A, &["admin:write"], true, None, None, "DE");
    for cfg in [None, Some(""), Some("   ")] {
        let blank_door = reconcile_door(w.db.store(), &w.bus, cfg, None, None);
        let ans = post_reconcile(
            &blank_door,
            &operator_mfa,
            r#"{"maxAge":"0","maxAgeSeconds":"0"}"#,
        );
        assert_eq!(ans.0, 412, "cfg={cfg:?}: {}", ans.1.compact());
        assert_eq!(
            refused(&ans),
            (
                "agents.refused.spend_hold_max_age_unset".to_owned(),
                "PRECONDITION_FAILED".to_owned()
            )
        );
        assert_eq!(error_code(&ans), "agents.spend_hold_max_age_unset");
    }

    let bad_door = reconcile_door(w.db.store(), &w.bus, Some("-10"), None, None);
    let ans = post_reconcile(&bad_door, &operator_mfa, "");
    assert_eq!(ans.0, 400);
    assert_eq!(error_code(&ans), "agents.spend_limit_invalid");

    let down_door = reconcile_door(
        svc_agents::db::Store::Down("no db".to_owned()),
        &w.bus,
        Some("3600"),
        None,
        None,
    );
    let ans = post_reconcile(&down_door, &operator_mfa, "");
    assert_eq!(ans.0, 503);
    assert_eq!(
        refused(&ans),
        (
            "agents.capability_unavailable".to_owned(),
            "SERVICE_UNAVAILABLE".to_owned()
        )
    );

    assert_eq!(hold_statuses(&w), initial);
}

#[test]
fn ops_reconcile_spend_holds_releases_stale_holds_and_claims_and_honors_zero_age() {
    let w = world_or_skip!();
    let session = "77777777-7777-4777-8777-777777777772";
    seed_spend_holds(&w, session);

    let operator_mfa = sign_principal(FOUNDER_A, &["admin:write"], true, None, None, "DE");
    let door = reconcile_door(w.db.store(), &w.bus, Some("3600"), None, None);

    let first = data(&post_reconcile(&door, &operator_mfa, ""));
    assert_eq!(int(&first, "released"), 1);
    assert_eq!(text(&first, "maxAgeSeconds"), "3600");
    assert_eq!(text(&first, "reconciledAt"), "2026-10-23T12:00:00.000Z");

    assert_eq!(
        hold_statuses(&w),
        vec![
            ("fresh-in-flight".to_owned(), "held".to_owned()),
            ("stale-crashed".to_owned(), "released".to_owned()),
            ("stale-with-usage".to_owned(), "held".to_owned()),
        ]
    );
    assert_eq!(
        claim_keys(&w, session),
        vec!["fresh-in-flight".to_owned(), "stale-with-usage".to_owned()]
    );

    let second = data(&post_reconcile(&door, &operator_mfa, ""));
    assert_eq!(int(&second, "released"), 0);
    assert_eq!(text(&second, "maxAgeSeconds"), "3600");

    let zero_door = reconcile_door(w.db.store(), &w.bus, Some("0"), None, None);
    let zero = data(&post_reconcile(&zero_door, &operator_mfa, ""));
    assert_eq!(int(&zero, "released"), 1);
    assert_eq!(text(&zero, "maxAgeSeconds"), "0");

    assert_eq!(
        hold_statuses(&w),
        vec![
            ("fresh-in-flight".to_owned(), "released".to_owned()),
            ("stale-crashed".to_owned(), "released".to_owned()),
            ("stale-with-usage".to_owned(), "held".to_owned()),
        ]
    );
    assert_eq!(claim_keys(&w, session), vec!["stale-with-usage".to_owned()]);
}

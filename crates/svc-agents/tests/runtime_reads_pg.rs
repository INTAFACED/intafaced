#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use postgres::{Client, IsolationLevel};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::pg::Pool;
use service_kit::server::Request;
use service_kit::time::Instant;
use support::TestDb;
use svc_agents::db::{self, Store};
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth, system_now};
use svc_agents::gateway::Gateway;
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::providers::{ChatMessage, MockOptions, MockProvider, Provider, Role};
use svc_agents::gateway::readiness::ReadyInput;
use svc_agents::gateway::routing::{RoutingTable, parse_routing_table};
use svc_agents::metering::Metering;
use svc_agents::metering::meter;
use svc_agents::metering::ports::{Bus, Ledger, LedgerError, Recipe};
use svc_agents::metering::spend;
use svc_agents::runtime::guardrails::{parse_guardrail, serialise_guardrail};
use svc_agents::runtime::holds::{self, HoldError, Reservation, ReserveInput};
use svc_agents::runtime::runs::{self, RUN_LEASE_MS, RunInput};
use svc_agents::runtime::{self as rtm, Rt, RunError, Runtime, ThinkInput};

macro_rules! db_or_skip {
    () => {
        match TestDb::new() {
            Some(db) => {
                let mut sink = Vec::new();
                svc_agents::migrate::run(&db.url, &mut sink).unwrap();
                db
            }
            None => {
                eprintln!("skipped: no TEST_DATABASE_URL");
                return;
            }
        }
    };
}

#[derive(Default)]
struct Book {
    by_key: BTreeMap<String, String>,
    house: Amount,
    available: BTreeMap<String, Amount>,
}

#[derive(Default, Clone)]
struct FakeLedger(Arc<Mutex<Book>>);

impl FakeLedger {
    fn deposit(&self, user: &str, amount: Amount) {
        *self
            .0
            .lock()
            .unwrap()
            .available
            .entry(user.to_owned())
            .or_default() += amount;
    }
    fn available(&self, user: &str) -> String {
        format_amount(
            self.0
                .lock()
                .unwrap()
                .available
                .get(user)
                .copied()
                .unwrap_or(Amount::ZERO),
        )
    }
}

impl Ledger for FakeLedger {
    fn post_recipe(&self, recipe: &Recipe) -> Result<String, LedgerError> {
        let mut b = self.0.lock().unwrap();
        let key = recipe.idempotency_key();
        if let Some(tx) = b.by_key.get(&key) {
            return Ok(tx.clone());
        }
        let Recipe::FeeCharge {
            user_id, amount, ..
        } = recipe
        else {
            panic!("only the custodial fee charge is expected here, got {recipe:?}");
        };
        let have = b.available.get(user_id).copied().unwrap_or(Amount::ZERO);
        if have < *amount {
            return Err(LedgerError {
                code: Some("ledger.insufficient_funds".to_owned()),
                message: format!("Insufficient funds: requested {}", format_amount(*amount)),
            });
        }
        *b.available.entry(user_id.clone()).or_default() -= *amount;
        b.house += *amount;
        let tx = format!("tx-{}", b.by_key.len() + 1);
        b.by_key.insert(key, tx.clone());
        Ok(tx)
    }
}

#[derive(Default, Clone)]
struct FakeBus(Arc<Mutex<Vec<(String, String)>>>);

impl Bus for FakeBus {
    fn publish(&self, subject: &str, msg_id: &str, _: &Json) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .push((subject.to_owned(), msg_id.to_owned()));
        Ok(())
    }
}

const SECRET: &str = "an-agents-run-entity-db-test-secret-32";
const KEY_ID: &str = "33333333-3333-4333-8333-333333333333";
const PROMPT: &str = "TEST: summarise my plan";

const RUNS_TABLE: &str = r#"{"routes":[{"task":"plan","providerId":"primary","model":"reasoning-lg","maxOutputTokens":64,"price":{"inputPerMillion":"3","outputPerMillion":"15"}}]}"#;
const REVIEW_TABLE: &str = r#"{"routes":[{"task":"plan","providerId":"primary","model":"reasoning-lg","maxOutputTokens":64,"price":{"inputPerMillion":"3","outputPerMillion":"15"}},{"task":"other","providerId":"primary","model":"reasoning-lg","maxOutputTokens":64,"price":{"inputPerMillion":"3","outputPerMillion":"15"}}]}"#;

fn probe(max_actions: i64) -> Json {
    json::parse(&format!(
        r#"{{"agentId":"probe","version":1,"capacityMode":"confirm_each","tools":[{{"name":"trade.quote","module":"trade","mode":"read"}}],
            "limits":{{"maxActionsPerSession":{max_actions},"maxOutputTokensPerCall":64,"maxSpendPerSession":null,
            "allowedModules":["trade"],"allowedTasks":["plan"]}}}}"#
    ))
    .unwrap()
}

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

static HOLDS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

struct World {
    db: TestDb,
    store: Store,
    ledger: FakeLedger,
    gateway: Arc<Gateway>,
    door: AgentsDoor,
    m: Metering,
    rt: Runtime,
    hold: PathBuf,
}

fn metering(ledger: &FakeLedger, bus: &FakeBus) -> Metering {
    let mut m = Metering::unwired("IFC", 60);
    m.enabled = true;
    m.ledger = Box::new(ledger.clone());
    m.bus = Box::new(bus.clone());
    m
}

fn runtime_settings() -> Runtime {
    let mut rt = Runtime::unwired();
    rt.spend = false;
    rt
}

impl World {
    fn new(db: TestDb, table: RoutingTable, max_actions: i64, users: &[&str]) -> World {
        let hold = std::env::temp_dir().join(format!(
            "runtime-reads-pg-{}-{}.hold",
            std::process::id(),
            HOLDS.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
        ));
        let provider = Arc::new(MockProvider::new(
            MockOptions {
                id: Some("primary".to_owned()),
                hold_file: Some(hold.clone()),
                ..MockOptions::default()
            },
            system_now,
        ));
        let as_provider: Arc<dyn Provider> = provider.clone();
        let gateway = Arc::new(Gateway::new(vec![as_provider], table));
        let ledger = FakeLedger::default();
        let bus = FakeBus::default();
        let env: BTreeMap<String, String> = [
            ("APP_ENV", "test"),
            ("NODE_ENV", "test"),
            ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
            ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
        ]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        let door = AgentsDoor::new(DoorConfig {
            edge_secret: SECRET.to_owned(),
            services: ServiceAuth::unwired(),
            env,
            now: system_now,
            store: db.store(),
            gateway: GatewaySlice {
                gateway: gateway.clone(),
                fee_asset_id: "IFC".to_owned(),
                metering_enabled: Some(true),
                window_minutes: 60,
            },
            ready: ReadyInput::unwired(),
            metering: metering(&ledger, &bus),
            runtime: runtime_settings(),
            ops: svc_agents::ops::Ops::unwired(),
            background: svc_agents::background::Settings::default(),
            advisors: svc_agents::advisors::Advisors::unwired(),
            own: svc_agents::own::Own::unwired(),
            team: svc_agents::team::Team::unwired(),
        })
        .unwrap();
        let g = parse_guardrail(&probe(max_actions)).unwrap();
        db.client()
            .execute(
                "INSERT INTO agents.agent_definitions (agent_id, version, guardrail, enabled) VALUES ('probe', 1, $1::text::jsonb, true)",
                &[&serialise_guardrail(&g).compact()],
            )
            .unwrap();
        for user in users {
            ledger.deposit(user, amt("1000"));
        }
        World {
            store: db.store(),
            db,
            m: metering(&ledger, &bus),
            rt: runtime_settings(),
            ledger,
            gateway,
            door,
            hold,
        }
    }

    fn pool(&self) -> &Pool {
        self.store.pool().unwrap()
    }

    fn rt(&self) -> Rt<'_> {
        Rt {
            rt: &self.rt,
            pool: self.pool(),
            gateway: &self.gateway,
            m: &self.m,
            now: system_now(),
        }
    }

    fn client(&self) -> Client {
        self.db.client()
    }

    fn count(&self, sql: &str) -> i64 {
        self.client().query_one(sql, &[]).unwrap().get(0)
    }

    fn usage_count(&self) -> i64 {
        self.count("SELECT count(*) FROM agents.usage_records")
    }

    fn run_count(&self) -> i64 {
        self.count("SELECT count(*) FROM agents.agent_runs")
    }

    fn stored(&self, run_id: &str) -> (String, Option<String>, Option<String>, Option<bool>) {
        let r = self
            .client()
            .query_one(
                "SELECT state, reply, cost::text, metered FROM agents.agent_runs WHERE id = $1::text::uuid",
                &[&run_id],
            )
            .unwrap();
        (r.get(0), r.get(1), r.get(2), r.get(3))
    }

    fn trail(&self, run_id: &str) -> Vec<(i32, String, Option<String>)> {
        self.client()
            .query(
                "SELECT sequence, state, code FROM agents.agent_run_events WHERE run_id = $1::text::uuid ORDER BY sequence",
                &[&run_id],
            )
            .unwrap()
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2)))
            .collect()
    }

    fn states(&self, run_id: &str) -> Vec<String> {
        self.trail(run_id).into_iter().map(|t| t.1).collect()
    }

    fn run_id_of(&self, request_id: &str) -> String {
        self.client()
            .query_one(
                "SELECT id::text FROM agents.agent_runs WHERE request_id = $1::text",
                &[&request_id],
            )
            .unwrap()
            .get(0)
    }

    fn fault(&self, when: &str, message: Option<&str>) {
        let body = message.map_or_else(
            || "RETURN NULL;".to_owned(),
            |m| format!("RAISE EXCEPTION '{m}';"),
        );
        self.client()
            .batch_execute(&format!(
                "CREATE FUNCTION agents.test_fault() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN {body} END $f$;
                 CREATE TRIGGER test_fault BEFORE UPDATE ON agents.agent_runs FOR EACH ROW WHEN ({when})
                   EXECUTE FUNCTION agents.test_fault();"
            ))
            .unwrap();
    }

    fn heal(&self) {
        self.client()
            .batch_execute(
                "DROP TRIGGER test_fault ON agents.agent_runs; DROP FUNCTION agents.test_fault();",
            )
            .unwrap();
    }

    fn call(&self, path: &str, input: &Json, headers: &[(String, String)], post: bool) -> Answer {
        let mut headers = headers.to_vec();
        let (method, url, body) = if post {
            headers.push(("content-type".to_owned(), "application/json".to_owned()));
            ("POST", format!("/trpc/{path}"), input.compact())
        } else {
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
            ("GET", format!("/trpc/{path}?input={enc}"), String::new())
        };
        let res = self.door.handle(&Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        });
        Answer(res.status, json::parse(&res.body).unwrap())
    }

    fn query(&self, path: &str, input: &Json, who: &[(String, String)]) -> Answer {
        self.call(path, input, who, false)
    }

    fn mutate(&self, path: &str, input: &Json, who: &[(String, String)]) -> Answer {
        self.call(path, input, who, true)
    }

    fn open(&self, who: &[(String, String)]) -> String {
        let s = self
            .mutate("session.open", &obj([("agentId", Json::str("probe"))]), who)
            .data();
        text(&s, "id")
    }

    fn complete(&self, who: &[(String, String)], session: &str, request: &str) -> Answer {
        self.complete_task(who, session, request, "plan")
    }

    fn complete_task(
        &self,
        who: &[(String, String)],
        session: &str,
        request: &str,
        task: &str,
    ) -> Answer {
        self.mutate(
            "run.complete",
            &obj([
                ("sessionId", Json::str(session)),
                ("requestId", Json::str(request)),
                ("task", Json::str(task)),
                (
                    "messages",
                    Json::Array(vec![obj([
                        ("role", Json::str("user")),
                        ("content", Json::str(PROMPT)),
                    ])]),
                ),
            ]),
            who,
        )
    }
}

impl Drop for World {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.hold);
    }
}

fn obj<const N: usize>(fields: [(&str, Json); N]) -> Json {
    Json::obj(fields)
}

fn text(v: &Json, k: &str) -> String {
    match v.get(k) {
        Some(Json::String(s)) => s.clone(),
        other => panic!("{k} is not a string: {other:?} in {}", v.compact()),
    }
}

struct Answer(u16, Json);

impl Answer {
    fn data(&self) -> Json {
        assert_eq!(self.0, 200, "{}", self.1.compact());
        self.1
            .get("result")
            .and_then(|r| r.get("data"))
            .cloned()
            .unwrap()
    }

    fn refused(&self) -> (String, String) {
        assert_ne!(self.0, 200, "{}", self.1.compact());
        let e = self.1.get("error").unwrap();
        let code = e
            .get("data")
            .and_then(|d| d.get("code"))
            .map(|c| match c {
                Json::String(s) => s.clone(),
                _ => panic!("no code"),
            })
            .unwrap();
        (code, text(e, "message"))
    }
}

fn principal(user: &str, scopes: &[&str], kid: Option<&str>) -> Vec<(String, String)> {
    let mut fields = vec![
        ("sub", Json::str(user)),
        ("userId", Json::str(user)),
        ("sid", Json::str("34343434-3434-4434-8434-343434343434")),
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
    principal(user, &["agents:read", "agents:execute"], None)
}

fn key(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    principal(user, scopes, Some(KEY_ID))
}

fn items(v: &Json) -> Vec<Json> {
    match v {
        Json::Array(a) => a.clone(),
        other => panic!("not a list: {}", other.compact()),
    }
}

fn num(v: &Json, k: &str) -> i64 {
    match v.get(k) {
        Some(Json::Number(n)) => {
            service_kit::json::whole(*n).unwrap_or_else(|| panic!("{k} is not whole"))
        }
        other => panic!("{k} is not a number: {other:?}"),
    }
}

fn messages() -> Vec<ChatMessage> {
    vec![ChatMessage {
        role: Role::User,
        content: PROMPT.to_owned(),
    }]
}

fn think_input<'a>(session: &'a str, request: &'a str, msgs: &'a [ChatMessage]) -> ThinkInput<'a> {
    ThinkInput {
        session_id: session,
        request_id: request,
        task: "plan",
        system: None,
        messages: msgs,
        max_output_tokens: None,
        team_run: false,
    }
}

fn later() -> Instant {
    Instant(system_now().0 + RUN_LEASE_MS + 1)
}

const USER: &str = "31313131-3131-4131-8131-313131313131";
const OTHER: &str = "32323232-3232-4232-8232-323232323232";

fn runs_world(db: TestDb) -> World {
    World::new(db, parse_routing_table(RUNS_TABLE).unwrap(), 20, &[USER])
}

#[test]
fn session_events_from_a_cursor_are_only_the_sessions_later_actions_only_for_the_caller() {
    let db = db_or_skip!();
    let w = runs_world(db);
    let me = person(USER);
    let session = w.open(&me);
    let elsewhere = w.open(&me);
    let first = w.complete(&me, &session, "runs:db:events:1").data();
    w.complete(&me, &elsewhere, "runs:db:events:elsewhere")
        .data();
    let next = w.complete(&me, &session, "runs:db:events:2").data();
    let reader = key(USER, &["agents:read"]);
    let ask = |who: &[(String, String)], cursor: Option<&str>, limit: i64| {
        let mut input = vec![
            ("sessionId".to_owned(), Json::str(session.clone())),
            ("limit".to_owned(), Json::int(limit)),
        ];
        if let Some(c) = cursor {
            input.push(("cursor".to_owned(), Json::str(c)));
        }
        w.query("session.events", &Json::Object(input), who)
    };
    let rows = |page: &Json| -> Vec<(i64, String, String, String)> {
        items(page.get("events").unwrap())
            .iter()
            .map(|e| {
                (
                    num(e, "sequence"),
                    text(e, "kind"),
                    text(e, "status"),
                    text(e, "sessionId"),
                )
            })
            .collect()
    };
    let costs = |page: &Json| -> Vec<String> {
        items(page.get("events").unwrap())
            .iter()
            .map(|e| text(e, "cost"))
            .collect()
    };
    let ids = |page: &Json| -> Vec<String> {
        items(page.get("events").unwrap())
            .iter()
            .map(|e| text(e, "id"))
            .collect()
    };

    let page1 = ask(&reader, None, 1).data();
    assert_eq!(
        rows(&page1),
        [(
            0,
            "session_open".to_owned(),
            "executed".to_owned(),
            session.clone()
        )]
    );
    assert_eq!(text(&page1, "cursor"), "0");
    let page2 = ask(&reader, Some("0"), 10).data();
    assert_eq!(
        rows(&page2),
        [
            (
                1,
                "completion".to_owned(),
                "executed".to_owned(),
                session.clone()
            ),
            (
                2,
                "completion".to_owned(),
                "executed".to_owned(),
                session.clone()
            ),
        ]
    );
    assert_eq!(costs(&page2), [text(&first, "cost"), text(&next, "cost")]);
    assert_eq!(text(&page2, "cursor"), "2");
    assert_eq!(
        ask(&reader, Some("2"), 10).data().compact(),
        r#"{"events":[],"cursor":"2"}"#
    );

    let later_run = w.complete(&me, &session, "runs:db:events:3").data();
    let page3 = ask(&reader, Some("2"), 10).data();
    let three: Vec<(i64, String, String)> = rows(&page3)
        .into_iter()
        .map(|(s, k, _, id)| (s, k, id))
        .collect();
    assert_eq!(three, [(3, "completion".to_owned(), session.clone())]);
    assert_eq!(costs(&page3), [text(&later_run, "cost")]);
    assert_eq!(text(&page3, "cursor"), "3");
    let log = w
        .query(
            "session.log",
            &obj([
                ("sessionId", Json::str(session.clone())),
                ("limit", Json::int(50)),
            ]),
            &me,
        )
        .data();
    let log_ids: Vec<String> = items(&log).iter().map(|e| text(e, "id")).collect();
    let all: Vec<String> = [ids(&page1), ids(&page2), ids(&page3)].concat();
    assert_eq!(all, log_ids);
    assert!(!page3.compact().contains(PROMPT));

    assert_eq!(
        ask(&key(OTHER, &["agents:read"]), None, 10).refused(),
        (
            "NOT_FOUND".to_owned(),
            "agents.refused.session_closed".to_owned()
        )
    );
    assert_eq!(
        ask(&key(USER, &["trade:read"]), None, 10).refused().0,
        "FORBIDDEN"
    );
    assert_eq!(
        ask(&reader, Some("x"), 10).refused(),
        (
            "BAD_REQUEST".to_owned(),
            "agents.refused.cursor_invalid".to_owned()
        )
    );
}

#[test]
fn reads_stay_the_owners_and_a_key_never_starts_a_run() {
    let db = db_or_skip!();
    let w = runs_world(db);
    let me = person(USER);
    let session = w.open(&me);
    let ran = w.complete(&me, &session, "runs:db:owner").data();
    let run_id = text(&ran, "runId");
    let other = key(OTHER, &["agents:read"]);
    let not_found = ("NOT_FOUND".to_owned(), "agents.run_not_found".to_owned());

    assert_eq!(
        w.query(
            "run.get",
            &obj([("runId", Json::str(run_id.clone()))]),
            &other
        )
        .refused(),
        not_found
    );
    assert_eq!(
        w.query(
            "run.events",
            &obj([
                ("runId", Json::str(run_id.clone())),
                ("limit", Json::int(5))
            ]),
            &other
        )
        .refused(),
        not_found
    );
    assert_eq!(
        w.query(
            "run.list",
            &obj([
                ("sessionId", Json::str(session.clone())),
                ("limit", Json::int(10))
            ]),
            &other
        )
        .refused()
        .0,
        "NOT_FOUND"
    );
    assert_eq!(
        w.query(
            "run.get",
            &obj([("runId", Json::str(run_id.clone()))]),
            &key(USER, &["trade:read"])
        )
        .refused()
        .0,
        "FORBIDDEN"
    );
    for bad in ["-1", "01"] {
        assert_eq!(
            w.query(
                "run.events",
                &obj([
                    ("runId", Json::str(run_id.clone())),
                    ("cursor", Json::str(bad)),
                    ("limit", Json::int(5))
                ]),
                &key(USER, &["agents:read"])
            )
            .refused(),
            (
                "BAD_REQUEST".to_owned(),
                "agents.refused.cursor_invalid".to_owned()
            ),
            "{bad}"
        );
    }
    assert_eq!(
        w.complete(
            &key(USER, &["agents:read", "agents:execute"]),
            &session,
            "runs:db:by-key"
        )
        .refused()
        .0,
        "FORBIDDEN"
    );
    assert_eq!(w.run_count(), 1);
    let (state, reply, _, _) = w.stored(&run_id);
    assert_eq!(
        (state.as_str(), reply),
        ("completed", Some(text(&ran, "text")))
    );
}

#[test]
fn a_crash_after_the_row_is_written_and_before_the_engine_the_retry_continues_the_same_run() {
    let db = db_or_skip!();
    let w = runs_world(db);
    let me = person(USER);
    let session = w.open(&me);
    w.fault("true", Some("crash after admit"));
    assert_eq!(
        w.complete(&me, &session, "runs:db:crash-admit").refused().0,
        "INTERNAL_SERVER_ERROR"
    );
    w.heal();
    let run_id = w.run_id_of("runs:db:crash-admit");
    assert_eq!(w.stored(&run_id).0, "admitted");
    assert_eq!(w.usage_count(), 0);

    let retried = w.complete(&me, &session, "runs:db:crash-admit").data();
    assert_eq!(text(&retried, "runId"), run_id);
    let (state, reply, _, _) = w.stored(&run_id);
    assert_eq!(
        (state.as_str(), reply),
        ("completed", Some(text(&retried, "text")))
    );
    assert_eq!(w.states(&run_id), ["admitted", "running", "completed"]);
    assert_eq!(w.usage_count(), 1);
}

fn run_input<'a>(session: &'a str, request: &'a str, task: &'a str) -> RunInput<'a> {
    RunInput {
        user_id: USER,
        session_id: session,
        agent_id: "probe",
        request_id: request,
        task,
        asset_id: "IFC",
        request_digest: None,
        provenance_of: None,
    }
}

#[test]
fn a_crash_after_the_engine_answered_inside_the_lease_changes_nothing_past_it_the_run_is_adopted_billed_once()
 {
    let db = db_or_skip!();
    let w = runs_world(db);
    let session = rtm::open_session(&w.rt(), USER, "probe").unwrap().id;
    let msgs = messages();
    let request = "runs:db:crash-engine";
    let input = run_input(&session, request, "plan");
    let think = || rtm::think(&w.rt(), &think_input(&session, request, &msgs));
    w.fault(
        "NEW.state = 'completed'",
        Some("crash before the run was marked"),
    );
    let (_, first) = runs::run_recorded(w.pool(), &input, system_now(), think).unwrap();
    w.heal();
    assert_eq!(first.state, "running");
    assert_eq!(w.usage_count(), 1);
    assert!(meter::has_request(w.pool(), &session, request).unwrap());
    let charged = w.ledger.available(USER);

    assert_eq!(
        w.complete(&person(USER), &session, request).refused(),
        (
            "BAD_REQUEST".to_owned(),
            "agents.error.request_id_replay".to_owned()
        )
    );
    let (state, reply, _, _) = w.stored(&first.id);
    assert_eq!((state.as_str(), reply), ("running", None));
    assert_eq!(w.trail(&first.id).len(), 2);

    let replay = runs::run_recorded(w.pool(), &input, later(), think).unwrap_err();
    assert_eq!(replay.code(), Some("agents.request_id_replay"));
    assert_eq!(
        w.stored(&first.id),
        (
            "completed".to_owned(),
            Some(String::new()),
            None,
            Some(true)
        )
    );
    assert_eq!(
        w.trail(&first.id).last().cloned().unwrap(),
        (
            3,
            "completed".to_owned(),
            Some("agents.request_id_replay".to_owned())
        )
    );
    assert_eq!(w.usage_count(), 1);
    assert_eq!(w.ledger.available(USER), charged);
    let got = w
        .query(
            "run.get",
            &obj([("runId", Json::str(first.id.clone()))]),
            &key(USER, &["agents:read"]),
        )
        .data();
    assert_eq!(got.get("refusalCodes").unwrap().compact(), "[]");
    let again = runs::run_recorded(w.pool(), &input, later(), think).unwrap_err();
    assert_eq!(again.code(), Some("agents.request_id_replay"));
    assert_eq!(w.trail(&first.id).len(), 3);
    assert_eq!(w.usage_count(), 1);
}

#[test]
fn a_crash_after_the_claim_and_before_the_meter_past_the_lease_ends_the_run_refused_billed_nothing()
{
    let db = db_or_skip!();
    let w = runs_world(db);
    let session = rtm::open_session(&w.rt(), USER, "probe").unwrap().id;
    let request = "runs:db:crash-claim";
    let input = run_input(&session, request, "plan");
    let before = w.ledger.available(USER);
    w.fault("NEW.state <> 'running'", Some("died"));
    let died = runs::run_recorded(w.pool(), &input, system_now(), || {
        meter::claim_request(w.pool(), &session, request).unwrap();
        Err(RunError::Other("died inside the engine call".to_owned()))
    })
    .unwrap_err();
    w.heal();
    assert_eq!(
        died,
        RunError::Other("died inside the engine call".to_owned())
    );
    let msgs = messages();
    let think = || rtm::think(&w.rt(), &think_input(&session, request, &msgs));
    let replay = runs::run_recorded(w.pool(), &input, later(), think).unwrap_err();
    assert_eq!(replay.code(), Some("agents.request_id_replay"));
    let run_id = w.run_id_of(request);
    assert_eq!(w.stored(&run_id), ("refused".to_owned(), None, None, None));
    assert_eq!(
        w.trail(&run_id).last().cloned().unwrap(),
        (
            3,
            "refused".to_owned(),
            Some("agents.request_id_replay".to_owned())
        )
    );
    assert_eq!(w.usage_count(), 0);
    assert_eq!(w.ledger.available(USER), before);
}

fn transition_invalid(e: &RunError) -> bool {
    matches!(e, RunError::Trpc(t) if t.code == "CONFLICT" && t.message == "agents.run_transition_invalid")
}

#[test]
fn one_request_id_names_one_request_a_retry_asking_another_task_is_a_replay_and_runs_nothing() {
    let db = db_or_skip!();
    let w = runs_world(db);
    let session = rtm::open_session(&w.rt(), USER, "probe").unwrap().id;
    let request = "runs:db:other-task";
    let msgs = messages();
    let calls = Cell::new(0);
    let think = || {
        calls.set(calls.get() + 1);
        rtm::think(&w.rt(), &think_input(&session, request, &msgs))
    };
    w.fault("true", Some("crash after admit"));
    let crashed = runs::run_recorded(
        w.pool(),
        &run_input(&session, request, "plan"),
        system_now(),
        think,
    )
    .unwrap_err();
    w.heal();
    assert!(
        format!("{crashed:?}").contains("crash after admit"),
        "{crashed:?}"
    );
    let run_id = w.run_id_of(request);

    let replay = runs::run_recorded(
        w.pool(),
        &run_input(&session, request, "summary"),
        system_now(),
        think,
    )
    .unwrap_err();
    match &replay {
        RunError::Agent(d) => {
            assert_eq!(d.error.code, "agents.request_id_replay");
            assert_eq!(d.error.user_key, "agents.error.request_id_replay");
        }
        other => panic!("expected the replay, got {other:?}"),
    }
    assert_eq!(calls.get(), 0);
    let (state, reply, _, _) = w.stored(&run_id);
    assert_eq!((state.as_str(), reply), ("admitted", None));
    assert_eq!(w.trail(&run_id), [(1, "admitted".to_owned(), None)]);
    assert_eq!(w.usage_count(), 0);
}

#[test]
fn two_retries_racing_for_a_running_run_past_its_lease_the_loser_is_refused_before_the_engine_runs()
{
    let db = db_or_skip!();
    let w = runs_world(db);
    let session = rtm::open_session(&w.rt(), USER, "probe").unwrap().id;
    let request = "runs:db:lost-race";
    let input = run_input(&session, request, "plan");
    w.fault("NEW.state <> 'running'", Some("crash mid-run"));
    let crashed = runs::run_recorded(w.pool(), &input, system_now(), || {
        Err(RunError::Other("crash mid-run".to_owned()))
    })
    .unwrap_err();
    w.heal();
    assert_eq!(crashed, RunError::Other("crash mid-run".to_owned()));
    let run_id = w.run_id_of(request);
    assert_eq!(w.stored(&run_id).0, "running");

    let calls = Cell::new(0);
    let msgs = messages();
    let think = || {
        calls.set(calls.get() + 1);
        rtm::think(&w.rt(), &think_input(&session, request, &msgs))
    };
    w.fault("OLD.state = 'running' AND NEW.state = 'running'", None);
    let lost = runs::run_recorded(w.pool(), &input, later(), think).unwrap_err();
    w.heal();
    assert!(transition_invalid(&lost), "{lost:?}");
    assert_eq!(calls.get(), 0);
    let (state, reply, _, _) = w.stored(&run_id);
    assert_eq!((state.as_str(), reply), ("running", None));
    assert_eq!(w.trail(&run_id).len(), 2);
    assert_eq!(w.usage_count(), 0);
}

const R_USER: &str = "41414141-4141-4141-8141-414141414141";
const R_OTHER: &str = "42424242-4242-4242-8242-424242424242";

fn review_world(db: TestDb) -> World {
    World::new(
        db,
        parse_routing_table(REVIEW_TABLE).unwrap(),
        1000,
        &[R_USER, R_OTHER],
    )
}

fn ran_session(w: &World, user: &str, refusals: usize) -> (String, Json) {
    let me = person(user);
    let session = w.open(&me);
    let ran = w
        .complete(&me, &session, &format!("review:{session}:ok"))
        .data();
    for n in 0..refusals {
        let refused = w.complete_task(&me, &session, &format!("review:{session}:no:{n}"), "other");
        assert!(
            refused
                .refused()
                .1
                .contains("agents.refused.task_not_allowed"),
            "{}",
            refused.1.compact()
        );
    }
    w.mutate(
        "session.close",
        &obj([("sessionId", Json::str(session.clone()))]),
        &me,
    )
    .data();
    (session, ran)
}

#[test]
fn a_run_trace_is_the_runs_timed_events_and_its_engine_call_and_another_persons_session_is_not_found()
 {
    let db = db_or_skip!();
    let w = review_world(db);
    let (session, ran) = ran_session(&w, R_USER, 2);
    let input = obj([
        ("sessionId", Json::str(session.clone())),
        ("requestId", Json::str(format!("review:{session}:ok"))),
    ]);
    let trace = w.query("run.trace", &input, &person(R_USER)).data();
    let plan = items(trace.get("plan").unwrap());
    let states: Vec<String> = plan.iter().map(|s| text(s, "state")).collect();
    assert_eq!(states, ["admitted", "running", "completed"]);
    assert_eq!(plan.last().unwrap().get("tookMs"), Some(&Json::Null));
    let at = |s: &Json| service_kit::time::js_date(&text(s, "startedAt")).unwrap().0;
    for (i, step) in plan[..plan.len() - 1].iter().enumerate() {
        assert_eq!(num(step, "tookMs"), at(&plan[i + 1]) - at(step));
    }
    let calls = items(trace.get("calls").unwrap());
    assert_eq!(calls.len(), 1);
    assert_eq!(text(&calls[0], "kind"), "completion");
    assert_eq!(text(&calls[0], "status"), "executed");
    assert_eq!(text(&calls[0], "task"), "plan");
    assert_eq!(text(&calls[0], "cost"), text(&ran, "cost"));
    assert!(num(&calls[0], "tookMs") >= 0);
    assert_eq!(text(&trace, "cost"), text(&ran, "cost"));
    assert_ne!(w.query("run.trace", &input, &person(R_OTHER)).0, 200);
    let none = obj([
        ("sessionId", Json::str(session)),
        ("requestId", Json::str("review:none")),
    ]);
    assert!(
        w.query("run.trace", &none, &person(R_USER))
            .refused()
            .1
            .contains("agents.run_not_found")
    );
}

const S_USER: &str = "11111111-1111-4111-8111-111111111111";
const S_OTHER: &str = "22222222-2222-4222-8222-222222222222";
const SESSION: &str = "33333333-3333-4333-8333-333333333333";
const OTHER_SESSION: &str = "44444444-4444-4444-8444-444444444444";

fn spend_db(db: &TestDb) -> Store {
    db.client()
        .execute(
            "INSERT INTO agents.agent_sessions (id, user_id, agent_id, guardrail, guardrail_version)
             VALUES ($1::text::uuid, $2::text, 'probe', '{\"limits\":{\"maxSpendPerSession\":null}}'::jsonb, 1),
                    ($3::text::uuid, $4::text, 'probe', '{\"limits\":{}}'::jsonb, 1)",
            &[&SESSION, &S_USER, &OTHER_SESSION, &S_OTHER],
        )
        .unwrap();
    db.store()
}

fn set_caps(pool: &Pool, call: &str, session: &str, period: &str) {
    let some = |s: &str| Some(s.to_owned());
    spend::set(
        pool,
        S_USER,
        &spend::SetInput {
            asset_id: some("IFC"),
            per_call: some(call),
            per_session: some(session),
            per_period: some(period),
            period: some("week"),
            idempotency_key: some("set-caps"),
        },
    )
    .unwrap();
}

fn at(iso: &str) -> Instant {
    service_kit::time::js_date(iso).unwrap()
}

fn hold_of<'a>(
    session: &'a str,
    key: &'a str,
    asset: &'a str,
    amount: &str,
    now: Instant,
) -> ReserveInput<'a> {
    ReserveInput {
        user_id: S_USER,
        session_id: session,
        reservation_key: key,
        asset_id: asset,
        amount: amt(amount),
        now,
        agent_cap: None,
        funds: None,
        overage_grace: None,
        team_run: false,
    }
}

fn reserve(pool: &Pool, key: &str, amount: &str, now: Instant) -> Result<Reservation, HoldError> {
    holds::reserve(pool, &hold_of(SESSION, key, "IFC", amount, now))
}

fn denied(r: Result<Reservation, HoldError>) -> svc_agents::runtime::Denied {
    match r {
        Err(HoldError::Denied(d)) => d,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn commit(pool: &Pool, key: &str, amount: &str) -> Result<Reservation, HoldError> {
    db::transaction_retrying(pool, IsolationLevel::ReadCommitted, 1, |tx| {
        holds::commit_in(tx, S_USER, key, amt(amount))
    })
}

#[test]
fn refuses_another_users_session_and_a_different_asset_without_converting() {
    let db = db_or_skip!();
    let store = spend_db(&db);
    let pool = store.pool().unwrap();
    set_caps(pool, "2", "3", "4");
    let d = denied(holds::reserve(
        pool,
        &hold_of(OTHER_SESSION, "k", "IFC", "1", system_now()),
    ));
    assert_eq!(d.error.code, "agents.session_not_found");
    let d = denied(holds::reserve(
        pool,
        &hold_of(SESSION, "k", "OTHER", "1", system_now()),
    ));
    assert_eq!(d.error.code, "agents.spend_limit_invalid");
}

#[test]
fn commits_once_replays_the_same_amount_and_refuses_another_actual() {
    let db = db_or_skip!();
    let store = spend_db(&db);
    let pool = store.pool().unwrap();
    set_caps(pool, "2", "3", "4");
    reserve(pool, "hold", "2", system_now()).unwrap();
    let committed = commit(pool, "hold", "1.25").unwrap();
    assert_eq!(
        (
            committed.status.as_str(),
            committed.committed_amount,
            committed.amount,
            committed.replayed
        ),
        ("committed", Some(amt("1.25")), amt("2"), false)
    );
    let replay = commit(pool, "hold", "1.250").unwrap();
    assert!(replay.replayed);
    assert_eq!(
        replay.committed_amount.map(format_amount).as_deref(),
        Some("1.25")
    );
    let d = denied(commit(pool, "hold", "1"));
    assert_eq!(d.error.code, "agents.spend_reservation_conflict");
    let d = denied(holds::release(pool, S_USER, "hold"));
    assert_eq!(d.error.code, "agents.spend_reservation_closed");
}

#[test]
fn two_identical_concurrent_reservations_leave_one_hold() {
    let db = db_or_skip!();
    let store = spend_db(&db);
    let pool = store.pool().unwrap();
    set_caps(pool, "2", "3", "4");
    let now = at("2026-10-23T12:00:00Z");
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| reserve(pool, "same", "1", now).unwrap().replayed);
        let b = s.spawn(|| reserve(pool, "same", "1", now).unwrap().replayed);
        (a.join().unwrap(), b.join().unwrap())
    });
    let mut both = [a, b];
    both.sort_unstable();
    assert_eq!(both, [false, true]);
    assert_eq!(
        db.count("SELECT count(*) FROM agents.spend_reservations"),
        1
    );
}

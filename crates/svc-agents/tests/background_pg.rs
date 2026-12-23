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
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::server::Request;
use service_kit::time::Instant;
use support::TestDb;
use svc_agents::background::{self, Settings};
use svc_agents::db;
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth};
use svc_agents::gateway::Gateway;
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::providers::{
    ChatMessage, CompletionRequest, CompletionResult, EmbedRequest, EmbedResult, Failure, Health,
    MockOptions, MockProvider, Provider, Role,
};
use svc_agents::gateway::readiness::ReadyInput;
use svc_agents::gateway::routing::{Capability, Engine, parse_routing_table};
use svc_agents::metering::Metering;
use svc_agents::metering::ports::{
    Bus, Collected, HeldBy, Ledger, LedgerError, PaymentUnavailable, Recipe, UsagePayment,
};
use svc_agents::runtime::guardrails::{parse_guardrail, serialise_guardrail};
use svc_agents::runtime::{Rt, Runtime};
use svc_agents::self_freeze::{Reading, SelfFreezeRead, Unavailable};

#[derive(Default)]
struct Book {
    by_key: BTreeMap<String, String>,
    house: Amount,
    available: BTreeMap<String, Amount>,
    journal: Vec<&'static str>,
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
    fn balance(&self, user: &str) -> Amount {
        self.0
            .lock()
            .unwrap()
            .available
            .get(user)
            .copied()
            .unwrap_or(Amount::ZERO)
    }
    fn house(&self) -> Amount {
        self.0.lock().unwrap().house
    }
}

impl Ledger for FakeLedger {
    fn post_recipe(&self, recipe: &Recipe) -> Result<String, LedgerError> {
        let mut b = self.0.lock().unwrap();
        let key = recipe.idempotency_key();
        if let Some(tx) = b.by_key.get(&key) {
            return Ok(tx.clone());
        }
        match recipe {
            Recipe::FeeCharge {
                user_id, amount, ..
            } => {
                let have = b.available.get(user_id).copied().unwrap_or(Amount::ZERO);
                if have < *amount {
                    return Err(LedgerError {
                        code: Some("ledger.insufficient_funds".to_owned()),
                        message: "Insufficient funds".to_owned(),
                    });
                }
                *b.available.entry(user_id.clone()).or_default() -= *amount;
                b.house += *amount;
            }
            Recipe::ChargeEarn { .. } => b.journal.push("charge.earned"),
            Recipe::ChargeCollect { .. } => b.journal.push("charge.collected"),
        }
        let tx = format!("tx-{}", b.by_key.len() + 1);
        b.by_key.insert(key, tx.clone());
        Ok(tx)
    }
}

#[derive(Default, Clone)]
struct FakeBus(Arc<Mutex<Vec<(String, String, Json)>>>);

impl Bus for FakeBus {
    fn publish(&self, subject: &str, msg_id: &str, envelope: &Json) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .push((subject.to_owned(), msg_id.to_owned(), envelope.clone()));
        Ok(())
    }
}

struct LedgerPays;

impl UsagePayment for LedgerPays {
    fn read(&self, _: &str, _: &str, _: Option<&str>) -> Result<HeldBy, PaymentUnavailable> {
        Ok(HeldBy::Ledger)
    }
    fn collect(
        &self,
        _: &str,
        _: &str,
        _: Amount,
        _: &str,
        _: Option<&str>,
    ) -> Result<Collected, PaymentUnavailable> {
        Ok(Collected::Refused("not_partner_held".to_owned()))
    }
}

#[derive(Default, Clone)]
struct Freezes(Arc<Mutex<BTreeMap<String, String>>>);

impl SelfFreezeRead for Freezes {
    fn read(&self, user_id: &str) -> Result<Reading, Unavailable> {
        Ok(match self.0.lock().unwrap().get(user_id) {
            Some(since) => Reading::Frozen {
                since: Some(since.clone()),
            },
            None => Reading::Open,
        })
    }
}

struct Seen {
    mock: MockProvider,
    asked: Mutex<Vec<Vec<ChatMessage>>>,
}

impl Provider for Seen {
    fn id(&self) -> &str {
        self.mock.id()
    }
    fn capabilities(&self) -> &[Capability] {
        self.mock.capabilities()
    }
    fn engine(&self) -> Engine {
        self.mock.engine()
    }
    fn health(&self, now: Instant) -> Health {
        self.mock.health(now)
    }
    fn complete(&self, request: &CompletionRequest) -> Result<CompletionResult, Failure> {
        self.asked.lock().unwrap().push(request.messages.clone());
        self.mock.complete(request)
    }
    fn embed(&self, request: &EmbedRequest) -> Option<Result<EmbedResult, Failure>> {
        self.mock.embed(request)
    }
}

const USER: &str = "41414141-4141-4141-8141-414141414141";
const OTHER: &str = "42424242-4242-4242-8242-424242424242";
const UNFUNDED: &str = "44444444-4444-4444-8444-444444444444";
const SECRET: &str = "an-agents-background-run-db-test-secret";
const ASK: &str = "TEST: check each market";

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn now() -> Instant {
    svc_agents::door::system_now()
}

fn settings() -> Settings {
    Settings {
        max_steps: Some(10),
        step_ms: Some(1000),
    }
}

struct World {
    db: TestDb,
    ledger: FakeLedger,
    seen: Arc<Seen>,
    freezes: Freezes,
}

impl World {
    fn new() -> Option<World> {
        let db = TestDb::new()?;
        let mut sink = Vec::new();
        svc_agents::migrate::run(&db.url, &mut sink).unwrap();
        let w = World {
            db,
            ledger: FakeLedger::default(),
            seen: Arc::new(Seen {
                mock: MockProvider::new(
                    MockOptions {
                        id: Some("primary".to_owned()),
                        ..MockOptions::default()
                    },
                    now,
                ),
                asked: Mutex::new(Vec::new()),
            }),
            freezes: Freezes::default(),
        };
        let raw = r#"{"agentId":"probe","version":1,"capacityMode":"confirm_each","tools":[{"name":"trade.quote","module":"trade","mode":"read"}],"limits":{"maxActionsPerSession":50,"maxOutputTokensPerCall":64,"maxSpendPerSession":null,"allowedModules":["trade"],"allowedTasks":["plan"]}}"#;
        let stored =
            serialise_guardrail(&parse_guardrail(&json::parse(raw).unwrap()).unwrap()).compact();
        w.db.client()
            .execute(
                "INSERT INTO agents.agent_definitions (agent_id, version, guardrail, enabled) VALUES ('probe', 1, $1::text::jsonb, true)",
                &[&stored],
            )
            .unwrap();
        w.ledger.deposit(USER, amt("1000"));
        w.ledger.deposit(OTHER, amt("1000"));
        Some(w)
    }

    fn door(&self, settings: Settings, payment: Box<dyn UsagePayment>) -> AgentsDoor {
        let table = parse_routing_table(
            r#"{"routes":[{"task":"plan","providerId":"primary","model":"reasoning-lg","maxOutputTokens":64,"price":{"inputPerMillion":"3","outputPerMillion":"15"}}]}"#,
        )
        .unwrap();
        let mut m = Metering::unwired("IFC", 60);
        m.enabled = true;
        m.ledger = Box::new(self.ledger.clone());
        m.payment = payment;
        m.bus = Box::new(FakeBus::default());
        let mut rt = Runtime::unwired();
        rt.spend = false;
        rt.self_freeze = Some(Box::new(self.freezes.clone()));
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
            now,
            store: db::open(&self.db.url, "svc-agents", 6, false).unwrap(),
            gateway: GatewaySlice {
                gateway: Arc::new(Gateway::new(vec![self.seen.clone()], table)),
                fee_asset_id: "IFC".to_owned(),
                metering_enabled: Some(true),
                window_minutes: 60,
            },
            ready: ReadyInput::unwired(),
            metering: m,
            runtime: rt,
            background: settings,
            ops: svc_agents::ops::Ops::unwired(),
            own: svc_agents::own::Own::unwired(),
            advisors: svc_agents::advisors::Advisors::unwired(),
            team: svc_agents::team::Team::unwired(),
        })
        .unwrap()
    }

    fn plain(&self) -> AgentsDoor {
        self.door(settings(), Box::new(LedgerPays))
    }

    fn calls(&self) -> Vec<Vec<ChatMessage>> {
        self.seen.asked.lock().unwrap().clone()
    }

    fn usage(&self) -> i64 {
        self.db.count("SELECT count(*) FROM agents.usage_records")
    }
}

macro_rules! world_or_skip {
    () => {
        match World::new() {
            Some(w) => w,
            None => {
                eprintln!("skipped: no TEST_DATABASE_URL");
                return;
            }
        }
    };
}

fn tick(door: &AgentsDoor) {
    let x = Rt {
        rt: door.runtime(),
        pool: door.store().pool().unwrap(),
        gateway: &door.gateway().gateway,
        m: door.metering(),
        now: now(),
    };
    background::advance(&x, 0, 50).unwrap();
}

fn signed(user: &str) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        ("userId", Json::str(user)),
        ("sid", Json::str("43434343-4343-4343-8343-434343434343")),
        (
            "scopes",
            Json::Array(vec![Json::str("agents:read"), Json::str("agents:execute")]),
        ),
        ("tier", Json::str("none")),
        ("mfa", Json::Bool(false)),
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

fn call(door: &AgentsDoor, user: &str, path: &str, input: &Json, query: bool) -> (u16, Json) {
    let headers = signed(user);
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
        let url = format!("/trpc/{path}?input={enc}");
        door.handle(&Request {
            method: "GET",
            url: &url,
            headers: &headers,
            body: "",
        })
    } else {
        let body = input.compact();
        let mut headers = headers;
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        let url = format!("/trpc/{path}");
        door.handle(&Request {
            method: "POST",
            url: &url,
            headers: &headers,
            body: &body,
        })
    };
    (res.status, json::parse(&res.body).unwrap())
}

fn ok(answer: (u16, Json)) -> Json {
    assert_eq!(answer.0, 200, "{}", answer.1.compact());
    answer
        .1
        .get("result")
        .and_then(|r| r.get("data"))
        .cloned()
        .unwrap()
}

fn refused(answer: (u16, Json)) -> (String, String) {
    assert_ne!(answer.0, 200, "not refused: {}", answer.1.compact());
    let e = answer.1.get("error").unwrap();
    let s = |v: Option<&Json>| match v {
        Some(Json::String(c)) => c.clone(),
        _ => panic!("no string: {}", answer.1.compact()),
    };
    (
        s(e.get("data").and_then(|d| d.get("code"))),
        s(e.get("message")),
    )
}

fn s(v: &Json, key: &str) -> String {
    match v.get(key) {
        Some(Json::String(t)) => t.clone(),
        other => panic!("{key} is not a string: {other:?}"),
    }
}

fn arr<'a>(v: &'a Json, key: &str) -> &'a [Json] {
    match v.get(key) {
        Some(Json::Array(a)) => a,
        other => panic!("{key} is not an array: {other:?}"),
    }
}

fn step_states(run: &Json) -> Vec<String> {
    arr(run, "steps").iter().map(|st| s(st, "state")).collect()
}

fn open_session(door: &AgentsDoor, user: &str) -> String {
    s(
        &ok(call(
            door,
            user,
            "session.open",
            &Json::obj([("agentId", Json::str("probe"))]),
            false,
        )),
        "id",
    )
}

fn start_input(session: &str, request_id: &str, steps: i64, notice: &str) -> Json {
    Json::obj([
        ("sessionId", Json::str(session)),
        ("requestId", Json::str(request_id)),
        ("task", Json::str("plan")),
        ("ask", Json::str(ASK)),
        ("steps", Json::int(steps)),
        ("notice", Json::str(notice)),
    ])
}

fn begin(door: &AgentsDoor, steps: i64, request_id: &str, notice: &str) -> Json {
    let session = open_session(door, USER);
    ok(call(
        door,
        USER,
        "run.background.start",
        &start_input(&session, request_id, steps, notice),
        false,
    ))
}

fn by_id(run_id: &str) -> Json {
    Json::obj([("runId", Json::str(run_id))])
}

fn get(door: &AgentsDoor, user: &str, run_id: &str) -> Json {
    ok(call(door, user, "run.background.get", &by_id(run_id), true))
}

fn user_says(text: &str) -> ChatMessage {
    ChatMessage {
        role: Role::User,
        content: text.to_owned(),
    }
}

#[test]
fn stop_lets_the_call_in_flight_finish_runs_nothing_more_settles_once_and_a_second_stop_returns_the_first_result()
 {
    let w = world_or_skip!();
    let door = w.plain();
    let run_id = s(&begin(&door, 5, "background:db:run", "email"), "runId");
    tick(&door);
    tick(&door);
    let before = w.ledger.balance(USER);

    let stopped = ok(call(
        &door,
        USER,
        "run.background.stop",
        &by_id(&run_id),
        false,
    ));
    assert_eq!(stopped.get("repeated"), Some(&Json::Bool(false)));
    let run = stopped.get("run").unwrap();
    assert_eq!(s(run, "state"), "stopped");
    assert_eq!(step_states(run), ["done", "done_after_stop"]);
    assert!(matches!(
        arr(run, "steps")[1].get("reply"),
        Some(Json::String(_))
    ));
    assert_eq!(w.calls().len(), 2);
    let result = run.get("stop").unwrap().clone();
    assert_eq!(result.get("unpaid"), Some(&Json::Null));
    let settlements = arr(&result, "settlements");
    assert_eq!(settlements.len(), 1);
    assert_eq!(settlements[0].get("settled"), Some(&Json::Bool(true)));
    let billed = amt(&s(&result, "billed"));
    assert!(billed > Amount::ZERO);
    assert_eq!(before - w.ledger.balance(USER), billed);
    assert_eq!(w.ledger.house(), billed);

    let twice = ok(call(
        &door,
        USER,
        "run.background.stop",
        &by_id(&run_id),
        false,
    ));
    assert_eq!(twice.get("repeated"), Some(&Json::Bool(true)));
    assert_eq!(twice.get("run").unwrap().get("stop"), Some(&result));
    assert_eq!(
        format_amount(w.ledger.balance(USER)),
        format_amount(before - billed)
    );
    assert_eq!(w.ledger.house(), billed);

    tick(&door);
    tick(&door);
    assert_eq!(w.calls().len(), 2);
    assert_eq!(w.usage(), 2);
    assert_eq!(arr(&get(&door, USER, &run_id), "steps").len(), 2);
    assert_eq!(
        refused(call(
            &door,
            USER,
            "run.background.resume",
            &by_id(&run_id),
            false
        )),
        ("CONFLICT".to_owned(), "agents.run.ended".to_owned())
    );
}

fn assert_unpaid(stop: &Json) {
    assert_eq!(s(stop, "unpaid"), "agents.window_unpaid");
    assert_eq!(s(stop, "billed"), "0");
    assert!(arr(stop, "settlements").is_empty());
}

#[test]
fn a_stop_whose_window_the_ledger_refuses_for_funds_names_it_unpaid_charges_nothing_and_a_second_stop_returns_the_same()
 {
    let w = world_or_skip!();
    let door = w.plain();
    let session = open_session(&door, UNFUNDED);
    let run = ok(call(
        &door,
        UNFUNDED,
        "run.background.start",
        &start_input(&session, "background:db:unpaid", 3, "inapp"),
        false,
    ));
    let run_id = s(&run, "runId");
    tick(&door);
    tick(&door);
    let stopped = ok(call(
        &door,
        UNFUNDED,
        "run.background.stop",
        &by_id(&run_id),
        false,
    ));
    let run = stopped.get("run").unwrap();
    assert_eq!(s(run, "state"), "stopped");
    assert_eq!(step_states(run), ["done", "done_after_stop"]);
    let stop = run.get("stop").unwrap().clone();
    assert_unpaid(&stop);
    assert_eq!(w.ledger.house(), Amount::ZERO);
    let twice = ok(call(
        &door,
        UNFUNDED,
        "run.background.stop",
        &by_id(&run_id),
        false,
    ));
    assert_eq!(twice.get("repeated"), Some(&Json::Bool(true)));
    assert_eq!(twice.get("run").unwrap().get("stop"), Some(&stop));
    assert_eq!(w.ledger.house(), Amount::ZERO);
}

#[test]
fn another_persons_run_id_is_not_found_for_every_read_and_change() {
    let w = world_or_skip!();
    let door = w.plain();
    let run = begin(&door, 3, "background:db:run", "email");
    let run_id = s(&run, "runId");
    let not_found = ("NOT_FOUND".to_owned(), "agents.run_not_found".to_owned());
    assert_eq!(
        refused(call(
            &door,
            OTHER,
            "run.background.get",
            &by_id(&run_id),
            true
        )),
        not_found
    );
    for path in [
        "run.background.stop",
        "run.background.pause",
        "run.background.resume",
    ] {
        assert_eq!(
            refused(call(&door, OTHER, path, &by_id(&run_id), false)),
            not_found,
            "{path}"
        );
    }
    let more = Json::obj([
        ("runId", Json::str(run_id.clone())),
        ("text", Json::str("TEST")),
    ]);
    assert_eq!(
        refused(call(&door, OTHER, "run.background.askMore", &more, false)),
        not_found
    );
    let mut theirs = start_input(&s(&run, "sessionId"), "background:db:theirs", 1, "inapp");
    if let Json::Object(fields) = &mut theirs {
        for (k, v) in fields.iter_mut() {
            if k == "ask" {
                *v = Json::str("TEST");
            }
        }
    }
    assert_eq!(
        refused(call(&door, OTHER, "run.background.start", &theirs, false)).0,
        "NOT_FOUND"
    );
    let row = w
        .db
        .client()
        .query_one(
            "SELECT state, stop_result IS NULL FROM agents.session_background_runs WHERE id = $1::text::uuid",
            &[&run_id],
        )
        .unwrap();
    assert_eq!(
        (row.get::<_, String>(0), row.get::<_, bool>(1)),
        ("queued".to_owned(), true)
    );
}

#[test]
fn the_persons_own_freeze_refuses_a_new_run_and_a_resume_until_it_is_lifted() {
    let w = world_or_skip!();
    let door = w.plain();
    let run_id = s(&begin(&door, 3, "background:db:run", "email"), "runId");
    ok(call(
        &door,
        USER,
        "run.background.pause",
        &by_id(&run_id),
        false,
    ));
    w.freezes
        .0
        .lock()
        .unwrap()
        .insert(USER.to_owned(), "2026-11-20T10:00:00.000Z".to_owned());
    let frozen = (
        "FORBIDDEN".to_owned(),
        "agents.identity.owner_frozen_self".to_owned(),
    );
    assert_eq!(
        refused(call(
            &door,
            USER,
            "run.background.resume",
            &by_id(&run_id),
            false
        )),
        frozen
    );
    let session = open_session(&door, USER);
    assert_eq!(
        refused(call(
            &door,
            USER,
            "run.background.start",
            &start_input(&session, "background:db:frozen", 1, "inapp"),
            false
        )),
        frozen
    );
    w.freezes.0.lock().unwrap().clear();
    assert_eq!(
        s(
            &ok(call(
                &door,
                USER,
                "run.background.resume",
                &by_id(&run_id),
                false
            )),
            "state"
        ),
        "running"
    );
}

#[test]
fn stop_retry_includes_the_window_already_billed() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use svc_agents::runtime::{self, ThinkInput};

    #[derive(Default)]
    struct FailSecondRead(AtomicUsize);

    impl UsagePayment for FailSecondRead {
        fn read(&self, _: &str, _: &str, _: Option<&str>) -> Result<HeldBy, PaymentUnavailable> {
            match self.0.fetch_add(1, Ordering::SeqCst) {
                1 => Err(PaymentUnavailable),
                _ => Ok(HeldBy::Ledger),
            }
        }

        fn collect(
            &self,
            _: &str,
            _: &str,
            _: Amount,
            _: &str,
            _: Option<&str>,
        ) -> Result<Collected, PaymentUnavailable> {
            unreachable!("the ledger holds the test funds")
        }
    }

    let w = world_or_skip!();
    let door = w.door(settings(), Box::new(FailSecondRead::default()));
    let run = begin(&door, 1, "two-windows", "inapp");
    let session_id = s(&run, "sessionId");
    let run_id = s(&run, "runId");
    let messages = [user_says(ASK)];
    let mut expected = Amount::ZERO;

    for (request_id, at) in [
        ("first-window", now().0 - 3_600_000),
        ("second-window", now().0),
    ] {
        let x = Rt {
            rt: door.runtime(),
            pool: door.store().pool().unwrap(),
            gateway: &door.gateway().gateway,
            m: door.metering(),
            now: Instant(at),
        };
        let result = runtime::think(
            &x,
            &ThinkInput {
                session_id: &session_id,
                request_id,
                task: "plan",
                system: None,
                messages: &messages,
                max_output_tokens: None,
                team_run: false,
            },
        )
        .unwrap();
        expected += result.cost;
    }

    let stop = || call(&door, USER, "run.background.stop", &by_id(&run_id), false);
    assert_ne!(stop().0, 200);
    assert!(w.ledger.house() > Amount::ZERO);
    let answer = ok(stop());
    assert_eq!(w.ledger.house(), expected);
    let receipt = answer.get("run").unwrap().get("stop").unwrap();
    assert_eq!(s(receipt, "billed"), format_amount(expected));
}

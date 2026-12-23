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
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::server::Request;
use service_kit::time::Instant;
use support::TestDb;
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth};
use svc_agents::gateway::Gateway;
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::providers::{
    CompletionRequest, CompletionResult, EmbedRequest, EmbedResult, Failure, Health, MockOptions,
    MockProvider, Provider,
};
use svc_agents::gateway::readiness::ReadyInput;
use svc_agents::gateway::routing::{self, Capability, parse_routing_table};
use svc_agents::metering::Metering;
use svc_agents::metering::ports::{Bus, Ledger, LedgerError, Recipe};
use svc_agents::own::gates::parse_policy_baseline;
use svc_agents::own::{Own, catalog};
use svc_agents::runtime::Runtime;
use svc_agents::self_freeze::{Reading, SelfFreezeRead, Unavailable};

const USER: &str = "11111111-1111-4111-8111-111111111111";
const OTHER: &str = "22222222-2222-4222-8222-222222222222";
const SECRET: &str = "an-agents-own-testing-secret-of-32-plus-chars!";
const SERVICE_SECRET: &str = "an-agents-own-testing-service-secret-long";
const PERSON: [&str; 3] = ["agents:read", "agents:execute", "identity:write"];
const V1: &str = "Answer TEST questions.";
const V2: &str = "Answer TEST questions, briefly.";
const CONFIRM: &str = "delete for good";
const BASELINE: &str = r#"{"own_data":"act_on_request","market_data":"act_on_request","draft_write":"ask_before","live_write":"act_on_request"}"#;

#[derive(Default, Clone)]
struct CountingLedger(Arc<AtomicUsize>);

impl Ledger for CountingLedger {
    fn post_recipe(&self, _: &Recipe) -> Result<String, LedgerError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Ok("tx-test".to_owned())
    }
}

struct Recording {
    inner: Arc<MockProvider>,
    systems: Arc<Mutex<Vec<Option<String>>>>,
}

impl Provider for Recording {
    fn id(&self) -> &str {
        self.inner.id()
    }
    fn capabilities(&self) -> &[Capability] {
        self.inner.capabilities()
    }
    fn engine(&self) -> routing::Engine {
        self.inner.engine()
    }
    fn health(&self, now: Instant) -> Health {
        self.inner.health(now)
    }
    fn complete(&self, request: &CompletionRequest) -> Result<CompletionResult, Failure> {
        self.systems.lock().unwrap().push(request.system.clone());
        self.inner.complete(request)
    }
    fn embed(&self, request: &EmbedRequest) -> Option<Result<EmbedResult, Failure>> {
        self.inner.embed(request)
    }
}

struct Sink;
impl Bus for Sink {
    fn publish(&self, _: &str, _: &str, _: &Json) -> Result<(), String> {
        Ok(())
    }
}

struct Open;
impl SelfFreezeRead for Open {
    fn read(&self, _: &str) -> Result<Reading, Unavailable> {
        Ok(Reading::Open)
    }
}

fn now() -> Instant {
    svc_agents::door::system_now()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Engine {
    Sandbox,
}

struct World {
    db: TestDb,
    ledger: CountingLedger,
    mock: Arc<MockProvider>,
    systems: Arc<Mutex<Vec<Option<String>>>>,
}

impl World {
    fn new() -> Option<World> {
        let db = TestDb::new()?;
        let mut sink = Vec::new();
        svc_agents::migrate::run(&db.url, &mut sink).unwrap();
        Some(World {
            db,
            ledger: CountingLedger::default(),
            mock: Arc::new(MockProvider::new(
                MockOptions {
                    id: Some("primary".to_owned()),
                    ..MockOptions::default()
                },
                now,
            )),
            systems: Arc::new(Mutex::new(Vec::new())),
        })
    }

    fn door(&self, baseline: &str, engine: Engine, fallback: bool) -> AgentsDoor {
        let task = if fallback { "general.chat" } else { "own.run" };
        let table = parse_routing_table(&format!(
            r#"{{{}"routes":[{{"task":"{task}","providerId":"primary","model":"reasoning-md","maxOutputTokens":2048,"price":{{"inputPerMillion":"1","outputPerMillion":"5"}}}}]}}"#,
            if fallback {
                format!(r#""fallbackTask":"{task}","#)
            } else {
                String::new()
            }
        ))
        .unwrap();
        let provider: Arc<dyn Provider> = match engine {
            Engine::Sandbox => Arc::new(Recording {
                inner: self.mock.clone(),
                systems: self.systems.clone(),
            }),
        };
        let gateway = Arc::new(Gateway::new(vec![provider], table));
        let env: BTreeMap<String, String> = [
            ("APP_ENV", "test"),
            ("NODE_ENV", "test"),
            ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
            ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
        ]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        let mut metering = Metering::unwired("USDT", 60);
        metering.enabled = true;
        metering.ledger = Box::new(self.ledger.clone());
        metering.bus = Box::new(Sink);
        let mut own = Own::unwired();
        own.templates = catalog::template_ids();
        own.baseline = parse_policy_baseline(Some(baseline)).unwrap();
        let mut runtime = Runtime::unwired();
        runtime.self_freeze = Some(Box::new(Open));
        AgentsDoor::new(DoorConfig {
            edge_secret: SECRET.to_owned(),
            services: ServiceAuth {
                secret: Some(SERVICE_SECRET.to_owned()),
                keys: None,
            },
            env,
            now,
            store: self.db.store(),
            gateway: GatewaySlice {
                gateway,
                fee_asset_id: "USDT".to_owned(),
                metering_enabled: Some(true),
                window_minutes: 60,
            },
            ready: ReadyInput::unwired(),
            metering,
            runtime,
            advisors: svc_agents::advisors::Advisors::unwired(),
            background: svc_agents::background::Settings::default(),
            own,

            team: svc_agents::team::Team::unwired(),
            ops: svc_agents::ops::Ops::unwired(),
        })
        .unwrap()
    }

    fn sandbox(&self) -> AgentsDoor {
        self.door(BASELINE, Engine::Sandbox, false)
    }

    fn sql(&self, statement: &str, args: &[&(dyn postgres::types::ToSql + Sync)]) -> u64 {
        self.db.client().execute(statement, args).unwrap()
    }

    fn count(&self, table: &str) -> i64 {
        self.db
            .count(&format!("SELECT count(*)::bigint FROM agents.{table}"))
    }

    fn limits_set(
        &self,
        owner: &str,
        id: &str,
        per_call: &str,
        per_session: &str,
        per_period: &str,
    ) {
        self.sql(
            "INSERT INTO agents.own_agent_limits (agent_id, owner_id, per_call, per_session, per_period, period)
             VALUES ($1::text::uuid, $2::text, $3::text::numeric, $4::text::numeric, $5::text::numeric, 'month')",
            &[&id, &owner, &per_call, &per_session, &per_period],
        );
    }

    fn memory_enabled(&self, owner: &str, id: &str, enabled: bool) {
        self.sql(
            "INSERT INTO agents.own_agent_data_controls (agent_id, owner_id, memory_enabled, updated_at)
             VALUES ($1::text::uuid, $2::text, $3::bool, now())
             ON CONFLICT (agent_id) DO UPDATE SET memory_enabled = EXCLUDED.memory_enabled, updated_at = now()",
            &[&id, &owner, &enabled],
        );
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

fn signed(user: &str) -> Vec<(String, String)> {
    let fields = vec![
        ("sub", Json::str(user)),
        ("userId", Json::str(user)),
        ("sid", Json::str("55555555-5555-4555-8555-555555555555")),
        (
            "scopes",
            Json::Array(PERSON.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("basic")),
        ("mfa", Json::Bool(false)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ];
    let raw = Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()).compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

struct Caller<'a> {
    door: &'a AgentsDoor,
    headers: Vec<(String, String)>,
}

type Answer = (u16, Json);

impl Caller<'_> {
    fn query(&self, path: &str, input: &Json) -> Answer {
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
        let res = self.door.handle(&Request {
            method: "GET",
            url: &url,
            headers: &self.headers,
            body: "",
        });
        (res.status, json::parse(&res.body).unwrap())
    }

    fn mutate(&self, path: &str, input: &Json) -> Answer {
        let body = input.compact();
        let mut headers = self.headers.clone();
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        let url = format!("/trpc/{path}");
        let res = self.door.handle(&Request {
            method: "POST",
            url: &url,
            headers: &headers,
            body: &body,
        });
        (res.status, json::parse(&res.body).unwrap())
    }
}

fn caller<'a>(door: &'a AgentsDoor, user: &str) -> Caller<'a> {
    Caller {
        door,
        headers: signed(user),
    }
}

fn data(answer: &Answer) -> Json {
    assert_eq!(answer.0, 200, "{}", answer.1.compact());
    answer
        .1
        .get("result")
        .and_then(|r| r.get("data"))
        .cloned()
        .unwrap()
}

fn message(answer: &Answer) -> String {
    assert_ne!(answer.0, 200, "not refused: {}", answer.1.compact());
    s(answer.1.get("error").and_then(|e| e.get("message")))
}

fn code(answer: &Answer) -> String {
    assert_ne!(answer.0, 200, "not refused: {}", answer.1.compact());
    s(answer
        .1
        .get("error")
        .and_then(|e| e.get("data"))
        .and_then(|d| d.get("code")))
}

fn s(v: Option<&Json>) -> String {
    match v {
        Some(Json::String(t)) => t.clone(),
        other => panic!("not a string: {other:?}"),
    }
}

fn at<'a>(v: &'a Json, key: &str) -> &'a Json {
    v.get(key)
        .unwrap_or_else(|| panic!("no {key} in {}", v.compact()))
}

fn text_at(v: &Json, key: &str) -> String {
    s(v.get(key))
}

fn items(v: &Json) -> &[Json] {
    match v {
        Json::Array(a) => a,
        other => panic!("not an array: {}", other.compact()),
    }
}

fn j(text: &str) -> Json {
    json::parse(text).unwrap()
}

fn strings(list: &[&str]) -> Json {
    Json::Array(list.iter().map(|t| Json::str(*t)).collect())
}

static CREATE: AtomicUsize = AtomicUsize::new(0);

fn draft_with(
    p: &Caller<'_>,
    name: &str,
    instructions: &str,
    tools: &[&str],
    cap: Option<&str>,
) -> String {
    let key = format!("own-testing:{}", CREATE.fetch_add(1, Ordering::SeqCst));
    let id = text_at(
        &data(&p.mutate(
            "own.create",
            &Json::obj([
                ("template", Json::str("service-starter")),
                ("createKey", Json::str(key)),
            ]),
        )),
        "id",
    );
    save(p, &id, name, instructions, tools, cap);
    id
}

fn save(
    p: &Caller<'_>,
    id: &str,
    name: &str,
    instructions: &str,
    tools: &[&str],
    cap: Option<&str>,
) -> Json {
    data(&p.mutate(
        "own.save",
        &Json::obj([
            ("id", Json::str(id)),
            ("name", Json::str(name)),
            ("instructions", Json::str(instructions)),
            ("tools", strings(tools)),
            ("perSessionCap", cap.map_or(Json::Null, Json::str)),
        ]),
    ))
}

fn id_input(id: &str) -> Json {
    Json::obj([("id", Json::str(id))])
}

fn session_open(p: &Caller<'_>, id: &str) -> (String, f64) {
    let opened = data(&p.mutate("own.session.open", &id_input(id)));
    (text_at(&opened, "sessionId"), num(at(&opened, "version")))
}

fn agent_with(p: &Caller<'_>, cap: Option<&str>, name: &str) -> String {
    draft_with(p, name, V1, &["support.kb.search"], cap)
}

fn edit(p: &Caller<'_>, id: &str, instructions: &str) -> Json {
    save(
        p,
        id,
        "TEST helper",
        instructions,
        &["support.kb.search"],
        Some("1"),
    )
}

fn publish(p: &Caller<'_>, id: &str, surfaces: &[&str]) -> Answer {
    p.mutate(
        "own.publish",
        &Json::obj([("id", Json::str(id)), ("surfaces", strings(surfaces))]),
    )
}

fn surface_of(publication: &Json, surface: &str) -> Json {
    items(at(publication, "surfaces"))
        .iter()
        .find(|row| text_at(row, "surface") == surface)
        .map(|row| at(row, "version").clone())
        .unwrap()
}

fn num(v: &Json) -> f64 {
    match v {
        Json::Number(n) => *n,
        other => panic!("not a number: {}", other.compact()),
    }
}

#[test]
fn version_1_never_changes_the_edit_is_version_2_a_draft_republishing_moves_only_the_surface_chosen()
 {
    let w = world_or_skip!();
    let door = w.sandbox();
    let person = caller(&door, USER);
    let id = agent_with(&person, Some("1"), "TEST helper");
    let first = data(&publish(&person, &id, &["my_agents"]));
    assert_eq!(num(at(&first, "version")), 1.0);
    assert_eq!(text_at(&first, "state"), "published");
    let v1 = items(at(&first, "versions"))[0].clone();
    assert_eq!(items(at(&first, "versions")).len(), 1);
    assert_eq!(num(at(&v1, "version")), 1.0);
    assert_eq!(text_at(&v1, "instructions"), V1);
    assert_eq!(at(&v1, "tools").compact(), r#"["support.kb.search"]"#);
    assert_eq!(text_at(&v1, "perSessionCap"), "1");
    assert_eq!(surface_of(&first, "my_agents"), Json::int(1));
    assert_eq!(surface_of(&first, "chat"), Json::Null);

    let edited = edit(&person, &id, V2);
    assert_eq!(
        (num(at(&edited, "version")), text_at(&edited, "state")),
        (2.0, "draft".to_owned())
    );
    assert_eq!(text_at(&edited, "instructions"), V2);
    let again = edit(&person, &id, V2);
    assert_eq!(
        (num(at(&again, "version")), text_at(&again, "state")),
        (2.0, "draft".to_owned())
    );
    assert_eq!(
        at(
            &data(&person.query("own.publication", &id_input(&id))),
            "versions"
        ),
        at(&first, "versions")
    );

    let second = data(&publish(&person, &id, &["chat"]));
    assert_eq!(num(at(&second, "version")), 2.0);
    assert_eq!(text_at(&second, "state"), "published");
    let pairs: Vec<(f64, String)> = items(at(&second, "versions"))
        .iter()
        .map(|v| (num(at(v, "version")), text_at(v, "instructions")))
        .collect();
    assert_eq!(pairs, [(1.0, V1.to_owned()), (2.0, V2.to_owned())]);
    assert_eq!(items(at(&second, "versions"))[0], v1);
    assert_eq!(surface_of(&second, "chat"), Json::int(2));
    assert_eq!(surface_of(&second, "my_agents"), Json::int(1));

    assert_eq!(
        at(&data(&publish(&person, &id, &["chat"])), "versions"),
        at(&second, "versions")
    );
    let refused = w
        .db
        .client()
        .execute(
            "UPDATE agents.own_agent_versions SET instructions = 'changed' WHERE agent_id = $1::text::uuid",
            &[&id],
        )
        .unwrap_err();
    assert!(
        refused
            .as_db_error()
            .is_some_and(|e| e.message().contains("agents.own.version_immutable")),
        "{refused}"
    );
}

fn delete(p: &Caller<'_>, id: &str, confirm: &str) -> Answer {
    p.mutate(
        "own.delete",
        &Json::obj([("id", Json::str(id)), ("confirm", Json::str(confirm))]),
    )
}

#[test]
fn deletes_a_draft_only_with_the_confirmation_for_good_a_published_agent_or_one_that_ran_a_session_is_kept()
 {
    let w = world_or_skip!();
    let door = w.sandbox();
    let (person, other) = (caller(&door, USER), caller(&door, OTHER));
    let spare = agent_with(&person, Some("1"), "TEST spare");
    w.limits_set(USER, &spare, "0.5", "1", "5");
    w.sql(
        "INSERT INTO agents.own_agent_co_owners (agent_id, owner_id, co_owner_id) VALUES ($1::text::uuid, $2::text, $3::text)",
        &[&spare, &USER, &OTHER],
    );
    assert_eq!(
        message(&delete(&person, &spare, "yes")),
        "agents.own.delete_unconfirmed"
    );
    assert_eq!(code(&delete(&other, &spare, CONFIRM)), "NOT_FOUND");
    assert_eq!(
        text_at(&data(&person.query("own.get", &id_input(&spare))), "name"),
        "TEST spare"
    );
    assert_eq!(
        data(&delete(&person, &spare, CONFIRM)).compact(),
        format!(r#"{{"id":"{spare}","deleted":true}}"#)
    );
    assert_eq!(
        message(&person.query("own.get", &id_input(&spare))),
        "agents.own.not_found"
    );
    assert_eq!(
        message(&delete(&person, &spare, CONFIRM)),
        "agents.own.not_found"
    );
    assert_eq!(w.count("own_agent_co_owners"), 0);
    assert_eq!(w.count("own_agent_limits"), 0);

    let published = agent_with(&person, Some("1"), "TEST helper");
    data(&publish(&person, &published, &["my_agents"]));
    assert_eq!(
        message(&delete(&person, &published, CONFIRM)),
        "agents.own.delete_published"
    );
    edit(&person, &published, V2);
    assert_eq!(
        message(&delete(&person, &published, CONFIRM)),
        "agents.own.delete_published"
    );

    let ran = agent_with(&person, Some("1"), "TEST helper");
    w.limits_set(USER, &ran, "0.5", "1", "5");
    session_open(&person, &ran);
    assert_eq!(
        message(&delete(&person, &ran, CONFIRM)),
        "agents.own.delete_has_sessions"
    );
    let mut listed: Vec<String> = items(&data(&person.query("own.list", &j(r#"{"limit":10}"#))))
        .iter()
        .map(|row| text_at(row, "id"))
        .collect();
    listed.sort();
    let mut expected = vec![published, ran];
    expected.sort();
    assert_eq!(listed, expected);
}

const KB_TOOL: &str = "support.kb.search";
const KB_INPUT: &str = r#"{"kbQuery":"TEST question","limit":"5"}"#;
fn dry_draft(w: &World, p: &Caller<'_>, capped: bool) -> String {
    let id = draft_with(
        p,
        "TEST helper",
        "",
        &["support.kb.search", "support.ticket.comment"],
        Some("1"),
    );
    if capped {
        w.limits_set(USER, &id, "0.1", "0.5", "5");
    }
    id
}

fn dry_run(p: &Caller<'_>, id: &str, request_id: &str, tool: &str, input: &str) -> Answer {
    p.mutate(
        "own.dryRun",
        &Json::obj([
            ("id", Json::str(id)),
            ("requestId", Json::str(request_id)),
            ("tool", Json::str(tool)),
            ("input", j(input)),
        ]),
    )
}

fn dry(answer: &Answer) -> Json {
    let run = data(answer);
    assert_eq!(text_at(&run, "kind"), "dry_run");
    run
}

fn test_run(p: &Caller<'_>, fields: &[(&str, &str)]) -> Answer {
    p.mutate(
        "own.testRun",
        &Json::Object(
            fields
                .iter()
                .map(|(k, v)| ((*k).to_owned(), Json::str(*v)))
                .collect(),
        ),
    )
}

fn engine(answer: &Answer) -> Json {
    let run = data(answer);
    assert_eq!(text_at(&run, "kind"), "engine_run");
    run
}

fn ask(p: &Caller<'_>, id: &str, request_id: &str, text: &str) -> Json {
    engine(&test_run(
        p,
        &[("id", id), ("requestId", request_id), ("ask", text)],
    ))
}

fn memory_draft(p: &Caller<'_>) -> String {
    let key = format!(
        "own-testing:memory:{}",
        CREATE.fetch_add(1, Ordering::SeqCst)
    );
    text_at(
        &data(&p.mutate(
            "own.create",
            &Json::obj([
                ("template", Json::str("service-starter")),
                ("createKey", Json::str(key)),
            ]),
        )),
        "id",
    )
}

#[test]
fn an_account_number_is_refused_and_never_stored_or_echoed_in_the_outcome() {
    let w = world_or_skip!();
    let door = w.sandbox();
    let person = caller(&door, USER);
    let id = memory_draft(&person);
    let text = "TEST: remember my account number DE89 3704 0044 0532 0130 00";
    let run = ask(&person, &id, "memory:refuse:0001", text);
    assert_eq!(
        at(&run, "memory").compact(),
        r#"{"outcome":"refused","itemId":null,"text":null,"code":"agents.memory_item_refused"}"#
    );
    let not_remembered = items(at(&run, "log"))
        .iter()
        .find(|r| text_at(r, "step") == "not_remembered")
        .map(|r| text_at(r, "text"));
    assert_eq!(
        not_remembered.as_deref(),
        Some("agents.memory_item_refused")
    );
    assert_eq!(w.count("own_agent_memory"), 0);
    assert!(!run.compact().contains("DE89"));
    let stored: String = w
        .db
        .client()
        .query_one(
            "SELECT concat(ask, reply, log_json::text) FROM agents.own_agent_test_runs WHERE id = $1::text::uuid",
            &[&text_at(&run, "id")],
        )
        .unwrap()
        .get(0);
    assert!(!stored.contains("DE89"), "{stored}");
    assert_eq!(text_at(&run, "ask"), "agents.memory_item_refused");
    assert_eq!(
        text_at(&ask(&person, &id, "memory:refuse:0001", text), "id"),
        text_at(&run, "id")
    );
    w.memory_enabled(USER, &id, false);
    let off = ask(
        &person,
        &id,
        "memory:refuse:0002",
        "remember my IBAN DE89 3704 0044 0532 0130 00",
    );
    assert_eq!(text_at(at(&off, "memory"), "outcome"), "off");
    assert!(!off.compact().contains("DE89"));
}

#[test]
fn the_status_reads_the_operators_switch_and_a_stopped_agent_takes_no_test_run() {
    let w = world_or_skip!();
    let door = w.sandbox();
    let (person, other) = (caller(&door, USER), caller(&door, OTHER));
    let id = dry_draft(&w, &person, true);
    let status = |p: &Caller<'_>| p.query("own.status", &id_input(&id));
    assert_eq!(data(&status(&person)).compact(), r#"{"status":"active"}"#);
    assert_eq!(message(&status(&other)), "agents.own.not_found");
    w.sql(
        "INSERT INTO agents.agent_kind_switches (kind, reason, set_by) VALUES ('customer_built', 'TEST', 'TEST operator')",
        &[],
    );
    assert_eq!(
        data(&status(&person)).compact(),
        r#"{"status":"disabled_by_kind"}"#
    );
    w.sql(
        "INSERT INTO agents.agent_switches (agent_ref, reason, set_by) VALUES ($1::text, 'TEST', 'TEST operator')",
        &[&format!("own:{id}")],
    );
    assert_eq!(
        data(&status(&person)).compact(),
        r#"{"status":"quarantined"}"#
    );
    let refused = test_run(
        &person,
        &[
            ("id", &id),
            ("requestId", "status:run:0001"),
            ("ask", "TEST question"),
        ],
    );
    assert_eq!(
        (code(&refused), message(&refused)),
        ("FORBIDDEN".to_owned(), "agents.agent.disabled".to_owned())
    );
    assert_eq!(w.count("own_agent_test_runs"), 0);
    dry(&dry_run(&person, &id, "status:dry:0001", KB_TOOL, KB_INPUT));
}

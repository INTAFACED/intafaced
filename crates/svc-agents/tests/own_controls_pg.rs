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
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use service_kit::approvals::{IdentityClient, customer_payload_hash};
use service_kit::edge;
use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::pg::Pool;
use service_kit::s2s::CallSigner;
use service_kit::server::Request;
use support::TestDb;
use svc_agents::db::Store;
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth, system_now};
use svc_agents::gateway::Gateway;
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::providers::{ChatMessage, MockOptions, MockProvider, Provider, Role};
use svc_agents::gateway::readiness::ReadyInput;
use svc_agents::gateway::routing::parse_routing_table;
use svc_agents::metering::Metering;
use svc_agents::metering::ports::{Bus, Ledger, LedgerError, LedgerOnly, Recipe};
use svc_agents::navigator::onchain::ports::{Linked, LinkedWallet, LinkedWallets};
use svc_agents::own::Own;
use svc_agents::own::controls::memory::Retention;
use svc_agents::own::store;
use svc_agents::own::tool_try::own_guardrail;
use svc_agents::runtime::chain_balance::{ChainBalance, WalletBalance};
use svc_agents::runtime::funds::{Balances, Funds, PersonFunds, Reading, Rows, Unread};
use svc_agents::runtime::{
    self, Rt, RunError, Runtime, ThinkInput, ThinkResult, USAGE_ALERT_CROSSED, open_own_session,
};
use svc_agents::self_freeze::{Reading as FreezeReading, SelfFreezeRead, Unavailable};

const USER: &str = "11111111-1111-4111-8111-111111111111";
const OTHER: &str = "22222222-2222-4222-8222-222222222222";
const SECRET: &str = "an-agents-own-controls-test-secret-of-32-plus-chars";
const SERVICE_SECRET: &str = "an-agents-own-controls-service-secret-long!!";
const FEE: &str = "USDT";
const ASK: &str = "TEST question";
const INSTRUCTIONS: &str = "Answer TEST questions.";
const LINKED: &str = "0x00000000000000000000000000000000000a11ce";
const OTHER_WALLET: &str = "0x00000000000000000000000000000000000b0b00";
const AS_OF: &str = "2026-11-09T00:00:00.000Z";
const SUB: &str = "sub:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const TABLE: &str = r#"{"routes":[{"task":"own.run","providerId":"primary","model":"reasoning-md","maxOutputTokens":2048,"price":{"inputPerMillion":"1","outputPerMillion":"5"}}]}"#;

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn msgs() -> Vec<ChatMessage> {
    vec![ChatMessage {
        role: Role::User,
        content: ASK.to_owned(),
    }]
}

fn worst() -> Amount {
    let input = runtime::estimate_input_tokens(Some(INSTRUCTIONS), &msgs());
    amt("0.000001") * i128::from(input) + amt("0.000005") * 2048
}

#[derive(Clone, Default)]
struct Freeze(Arc<AtomicBool>);
impl SelfFreezeRead for Freeze {
    fn read(&self, _: &str) -> Result<FreezeReading, Unavailable> {
        Ok(if self.0.load(Ordering::SeqCst) {
            FreezeReading::Frozen { since: None }
        } else {
            FreezeReading::Open
        })
    }
}

#[derive(Default, Clone)]
struct FakeBus {
    sent: Arc<Mutex<Vec<(String, String, Json)>>>,
    down: Arc<AtomicBool>,
}
impl FakeBus {}
impl Bus for FakeBus {
    fn publish(&self, subject: &str, msg_id: &str, envelope: &Json) -> Result<(), String> {
        if subject == USAGE_ALERT_CROSSED && self.down.load(Ordering::SeqCst) {
            return Err("TEST bus down".to_owned());
        }
        self.sent
            .lock()
            .unwrap()
            .push((subject.to_owned(), msg_id.to_owned(), envelope.clone()));
        Ok(())
    }
}

#[derive(Default, Clone)]
struct FakeLedger(Arc<Mutex<BTreeMap<String, String>>>);
impl Ledger for FakeLedger {
    fn post_recipe(&self, recipe: &Recipe) -> Result<String, LedgerError> {
        let mut b = self.0.lock().unwrap();
        let n = b.len() + 1;
        Ok(b.entry(recipe.idempotency_key())
            .or_insert_with(|| format!("tx-{n}"))
            .clone())
    }
}

struct Ample;
impl Funds for Ample {
    fn available(
        &self,
        _: &mut dyn Rows,
        _: &str,
        _: &str,
        _: &str,
        _: &str,
    ) -> Result<Reading, Unread> {
        Ok(Reading::Ledger(amt("100")))
    }
}

#[derive(Clone)]
struct Wallets {
    linked: Arc<Mutex<Option<Linked>>>,
    asks: Arc<AtomicUsize>,
}
impl Wallets {
    fn usable() -> Wallets {
        Wallets {
            linked: Arc::new(Mutex::new(Some(Linked::Usable(vec![LinkedWallet {
                address: LINKED.to_owned(),
                linked_at: AS_OF.to_owned(),
            }])))),
            asks: Arc::new(AtomicUsize::new(0)),
        }
    }
    fn set(&self, l: Option<Linked>) {
        *self.linked.lock().unwrap() = l;
    }
}
impl LinkedWallets for Wallets {
    fn read(&self, _: &str) -> Option<Linked> {
        self.asks.fetch_add(1, Ordering::SeqCst);
        self.linked.lock().unwrap().clone()
    }
}

#[derive(Clone)]
struct Chain {
    answer: Arc<Mutex<Result<Amount, &'static str>>>,
    reads: Arc<Mutex<Vec<String>>>,
    hangs: Arc<AtomicBool>,
}
impl ChainBalance for Chain {
    fn read(&self, address: &str) -> Result<WalletBalance, &'static str> {
        self.reads.lock().unwrap().push(address.to_owned());
        if self.hangs.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_secs(10));
        }
        let available = (*self.answer.lock().unwrap())?;
        Ok(WalletBalance {
            available,
            token: "TESTUSD".to_owned(),
            chain_id: 84532,
            block: "777".to_owned(),
            as_of: AS_OF.to_owned(),
        })
    }
}

#[derive(Clone)]
struct Platform {
    balance: Arc<Mutex<Amount>>,
    reads: Arc<AtomicUsize>,
}
impl Balances for Platform {
    fn available(&self, _: &str, _: &str) -> Result<Amount, String> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        Ok(*self.balance.lock().unwrap())
    }
}

/// Identity's side of a confirmation: each belongs to one person and one payload, and is spent once.
#[derive(Clone, Default)]
struct Identity {
    given: Arc<Mutex<BTreeMap<String, Given>>>,
    asks: Arc<AtomicUsize>,
    down: Arc<AtomicBool>,
    meanwhile: Arc<Mutex<Option<Meanwhile>>>,
}
struct Given {
    user: String,
    hash: String,
    spent: bool,
}
type Meanwhile = Box<dyn FnOnce() + Send>;
impl Identity {
    fn confirms(&self, user: &str, agent: &str, changed: &[(&str, &str, &str)]) -> String {
        let mut fields = vec![
            ("actor".to_owned(), user.to_owned()),
            ("agentId".to_owned(), agent.to_owned()),
        ];
        for limit in [
            "perSessionCap",
            "perCall",
            "perSession",
            "perPeriod",
            "hardLimit",
        ] {
            let (from, to) = changed
                .iter()
                .find(|(name, _, _)| *name == limit)
                .map_or(("", ""), |(_, from, to)| (from, to));
            fields.push((format!("{limit}From"), from.to_owned()));
            fields.push((format!("{limit}To"), to.to_owned()));
        }
        let mut given = self.given.lock().unwrap();
        let id = format!("approval-{}", given.len() + 1);
        given.insert(
            id.clone(),
            Given {
                user: user.to_owned(),
                hash: customer_payload_hash("agents.step_up.own.limits", &fields),
                spent: false,
            },
        );
        id
    }
    fn asks(&self) -> usize {
        self.asks.load(Ordering::SeqCst)
    }
    /// Runs while the next confirmation is being spent.
    fn meanwhile(&self, work: impl FnOnce() + Send + 'static) {
        *self.meanwhile.lock().unwrap() = Some(Box::new(work));
    }
}
impl Fetch for Identity {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        self.asks.fetch_add(1, Ordering::SeqCst);
        let work = self.meanwhile.lock().unwrap().take();
        if let Some(work) = work {
            work();
        }
        if self.down.load(Ordering::SeqCst) {
            return Err(FetchError {
                message: "TEST identity down".to_owned(),
            });
        }
        assert_eq!(req.url, "http://identity.test/trpc/actionApproval.consume");
        let sent = json::parse(req.body.as_deref().unwrap()).unwrap();
        assert_eq!(sent.get("requestId"), None);
        assert_eq!(text(&sent, "targetService"), "svc-agents");
        let refuse = |code: &str| {
            Ok(HttpResponse {
                status: 409,
                body: format!(
                    r#"{{"error":{{"message":"TEST refusal [action_approval.{code}]"}}}}"#
                ),
            })
        };
        let id = text(&sent, "approvalId");
        let mut given = self.given.lock().unwrap();
        let Some(one) = given.get_mut(&id) else {
            return refuse("not_found");
        };
        if one.user != text(&sent, "principalUserId") {
            return refuse("not_requester");
        }
        if one.hash != text(&sent, "payloadHash") {
            return refuse("payload_mismatch");
        }
        if std::mem::replace(&mut one.spent, true) {
            return refuse("consumed");
        }
        let approval = obj(&[
            ("approvalId", Json::str(id.clone())),
            ("operationId", Json::str(id)),
            ("actionType", Json::str("agents.step_up.own.limits")),
            ("kind", Json::str("same_person")),
            ("payloadHash", Json::str(one.hash.clone())),
            ("targetService", Json::str("svc-agents")),
            ("targetId", Json::str(text(&sent, "targetId"))),
            ("expectedVersion", Json::str("1")),
            ("policyVersion", Json::str("TEST")),
            ("status", Json::str("CONSUMED")),
            ("requesterId", Json::str(one.user.clone())),
            ("approverId", Json::str(one.user.clone())),
            ("createdAt", Json::str(AS_OF)),
            ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
        ]);
        Ok(HttpResponse {
            status: 200,
            body: obj(&[("result", obj(&[("data", approval)]))]).compact(),
        })
    }
}

struct World {
    identity: Identity,
    db: TestDb,
    store: Store,
    gateway: Arc<Gateway>,
    bus: FakeBus,
    ledger: FakeLedger,
    freeze: Freeze,
    wallets: Wallets,
    chain: Chain,
    platform: Platform,
    m: Metering,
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

impl World {
    fn new() -> Option<World> {
        let db = TestDb::new()?;
        db.migrated();
        let provider = Arc::new(MockProvider::new(
            MockOptions {
                id: Some("primary".to_owned()),
                ..MockOptions::default()
            },
            system_now,
        ));
        let gateway = Arc::new(Gateway::new(
            vec![provider as Arc<dyn Provider>],
            parse_routing_table(TABLE).unwrap(),
        ));
        let mut w = World {
            identity: Identity::default(),
            store: db.store(),
            db,
            gateway,
            bus: FakeBus::default(),
            ledger: FakeLedger::default(),
            freeze: Freeze::default(),
            wallets: Wallets::usable(),
            chain: Chain {
                answer: Arc::new(Mutex::new(Ok(Amount::ZERO))),
                reads: Arc::new(Mutex::new(Vec::new())),
                hangs: Arc::new(AtomicBool::new(false)),
            },
            platform: Platform {
                balance: Arc::new(Mutex::new(amt("100"))),
                reads: Arc::new(AtomicUsize::new(0)),
            },
            m: Metering::unwired(FEE, 60),
        };
        w.m = w.metering();
        Some(w)
    }

    fn metering(&self) -> Metering {
        let mut m = Metering::unwired(FEE, 60);
        m.enabled = true;
        m.bus = Box::new(self.bus.clone());
        m.ledger = Box::new(self.ledger.clone());
        m
    }

    fn pool(&self) -> &Pool {
        self.store.pool().unwrap()
    }

    fn runtime(&self, funds: Box<dyn Funds>, spend: bool) -> Runtime {
        let mut r = Runtime::unwired();
        r.spend = spend;
        r.funds = Some(funds);
        r.overage_grace = Some(amt("0"));
        r.self_freeze = Some(Box::new(self.freeze.clone()));
        r
    }

    fn wallet_funds(&self, chain_set: bool) -> Box<dyn Funds> {
        Box::new(PersonFunds {
            payment: Box::new(LedgerOnly),
            balances: Box::new(self.platform.clone()),
            wallets: Some(Arc::new(self.wallets.clone())),
            chain: chain_set.then(|| Arc::new(self.chain.clone()) as Arc<dyn ChainBalance>),
            deadline_ms: 200,
        })
    }

    fn door_with(&self, retention: Retention) -> AgentsDoor {
        let env: BTreeMap<String, String> = [
            ("APP_ENV", "test"),
            ("NODE_ENV", "test"),
            ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
            ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
        ]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        let mut own = Own::unwired();
        own.retention = retention;
        own.linked_wallets = Some(Arc::new(self.wallets.clone()));
        own.confirmations = Some(IdentityClient::new(
            "svc-agents",
            "http://identity.test",
            SERVICE_SECRET,
            Arc::new(self.identity.clone()),
            || 1_800_000_000,
        ));
        let mut rt = self.runtime(Box::new(Ample), true);
        rt.overage_grace = Some(amt("0.5"));
        AgentsDoor::new(DoorConfig {
            edge_secret: SECRET.to_owned(),
            services: ServiceAuth {
                secret: Some(SERVICE_SECRET.to_owned()),
                keys: None,
            },
            env,
            now: system_now,
            store: self.db.store(),
            gateway: GatewaySlice {
                gateway: self.gateway.clone(),
                fee_asset_id: FEE.to_owned(),
                metering_enabled: Some(true),
                window_minutes: 60,
            },
            ready: ReadyInput::unwired(),
            metering: self.metering(),
            runtime: rt,
            advisors: svc_agents::advisors::Advisors::unwired(),
            background: svc_agents::background::Settings::default(),
            own,
            team: svc_agents::team::Team::unwired(),
            ops: svc_agents::ops::Ops::unwired(),
        })
        .unwrap()
    }

    fn door(&self) -> AgentsDoor {
        self.door_with(Retention::default())
    }

    fn x<'a>(&'a self, rt: &'a Runtime) -> Rt<'a> {
        Rt {
            rt,
            pool: self.pool(),
            gateway: &self.gateway,
            m: &self.m,
            now: system_now(),
        }
    }

    fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
    }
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
        ("tier", Json::str("basic")),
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

const PERSON: [&str; 3] = ["agents:read", "agents:execute", "identity:write"];

fn person(user: &str) -> Vec<(String, String)> {
    caller(user, &PERSON, None)
}

fn not_session(user: &str) -> Vec<(String, String)> {
    caller(user, &["agents:read", "agents:execute"], None)
}

type Answer = (u16, Json);

fn query(
    door: &AgentsDoor,
    path: &str,
    input: Option<&Json>,
    headers: &[(String, String)],
) -> Answer {
    let url = match input {
        Some(input) => {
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
            format!("/trpc/{path}?input={enc}")
        }
        None => format!("/trpc/{path}"),
    };
    let res = door.handle(&Request {
        method: "GET",
        url: &url,
        headers,
        body: "",
    });
    (res.status, json::parse(&res.body).unwrap())
}

fn mutate(door: &AgentsDoor, path: &str, input: &Json, headers: &[(String, String)]) -> Answer {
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

fn data(a: &Answer) -> Json {
    assert_eq!(a.0, 200, "{}", a.1.compact());
    a.1.get("result").unwrap().get("data").unwrap().clone()
}

fn refused(a: &Answer) -> (String, String) {
    assert_ne!(a.0, 200, "{}", a.1.compact());
    let e = a.1.get("error").unwrap();
    (text(e.get("data").unwrap(), "code"), text(e, "message"))
}

fn text(v: &Json, key: &str) -> String {
    match v.get(key) {
        Some(Json::String(s)) => s.clone(),
        other => panic!("{key} is not a string: {other:?}"),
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

fn id_of(id: &str) -> Json {
    obj(&[("id", Json::str(id))])
}

fn own_agent(door: &AgentsDoor, user: &str, cap: Option<&str>) -> String {
    let created = data(&mutate(
        door,
        "own.create",
        &obj(&[
            ("template", Json::str("service-starter")),
            (
                "createKey",
                Json::str(format!(
                    "controls:{}",
                    svc_agents::metering::settle::random_uuid().unwrap()
                )),
            ),
        ]),
        &person(user),
    ));
    let id = text(&created, "id");
    data(&mutate(
        door,
        "own.save",
        &obj(&[
            ("id", Json::str(id.clone())),
            ("name", Json::str("TEST helper")),
            ("instructions", Json::str(INSTRUCTIONS)),
            ("tools", Json::Array(vec![Json::str("support.kb.search")])),
            ("perSessionCap", cap.map_or(Json::Null, Json::str)),
        ]),
        &person(user),
    ));
    id
}

fn set_limits(
    door: &AgentsDoor,
    user: &str,
    id: &str,
    call: &str,
    session: &str,
    period: &str,
) -> Answer {
    mutate(
        door,
        "own.limits.set",
        &obj(&[
            ("id", Json::str(id)),
            ("perCall", Json::str(call)),
            ("perSession", Json::str(session)),
            ("perPeriod", Json::str(period)),
        ]),
        &person(user),
    )
}

fn usage_limits(
    door: &AgentsDoor,
    id: &str,
    alert: Option<&str>,
    hard: Option<&str>,
    email: bool,
) -> Answer {
    mutate(
        door,
        "own.usageLimits.set",
        &obj(&[
            ("id", Json::str(id)),
            ("alertAt", alert.map_or(Json::Null, Json::str)),
            ("hardLimit", hard.map_or(Json::Null, Json::str)),
            ("email", Json::Bool(email)),
        ]),
        &person(USER),
    )
}

fn open(w: &World, rt: &Runtime, user: &str, id: &str) -> String {
    let agent = store::get(w.pool(), user, id).unwrap();
    open_own_session(&w.x(rt), user, &own_guardrail(&agent).unwrap())
        .unwrap()
        .id
}

fn run(w: &World, rt: &Runtime, session: &str, request: &str) -> Result<ThinkResult, RunError> {
    runtime::think(
        &w.x(rt),
        &ThinkInput {
            session_id: session,
            request_id: request,
            task: "own.run",
            system: Some(INSTRUCTIONS),
            messages: &msgs(),
            max_output_tokens: None,
            team_run: false,
        },
    )
}

fn refusal_code(r: &Result<ThinkResult, RunError>) -> String {
    match r {
        Err(RunError::Refused { refusal, .. }) => refusal.code.clone(),
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn canon(j: &Json) -> Json {
    match j {
        Json::Object(fields) => {
            let mut f: Vec<(String, Json)> =
                fields.iter().map(|(k, v)| (k.clone(), canon(v))).collect();
            f.sort_by(|a, b| a.0.cmp(&b.0));
            Json::Object(f)
        }
        Json::Array(xs) => Json::Array(xs.iter().map(canon).collect()),
        other => other.clone(),
    }
}

fn canon_str(s: &str) -> String {
    canon(&json::parse(s).unwrap()).compact()
}

fn refused_params(w: &World) -> String {
    let row =
        w.db.client()
            .query_one(
                "SELECT user_message_params::text FROM agents.agent_actions
              WHERE status = 'refused' ORDER BY occurred_at DESC, sequence DESC LIMIT 1",
                &[],
            )
            .unwrap();
    canon_str(&row.get::<_, String>(0))
}

#[test]
fn limits_read_blank_store_all_three_and_refuse_what_could_never_apply() {
    let w = world_or_skip!();
    let door = w.door();
    let id = own_agent(&door, USER, Some("1"));
    assert_eq!(
        data(&query(
            &door,
            "own.limits.get",
            Some(&id_of(&id)),
            &person(USER)
        ))
        .compact(),
        r#"{"limits":null,"agentCap":"1","effectivePerSession":null,"overageGrace":"0.5","assetId":"USDT"}"#
    );
    let set = data(&set_limits(&door, USER, &id, "0.012", "0.5", "5"));
    assert_eq!(
        set.compact(),
        r#"{"limits":{"perCall":"0.012","perSession":"0.5","perPeriod":"5","period":"month"},"agentCap":"1","effectivePerSession":"0.5","overageGrace":"0.5","assetId":"USDT"}"#
    );
    assert_eq!(
        data(&set_limits(&door, USER, &id, "0.012", "0.5", "5")),
        set
    );
    for (call, session, period, code) in [
        ("", "0.5", "5", "agents.spend.cap_unset"),
        ("lots", "0.5", "5", "agents.own.cap_invalid"),
        ("-1", "0.5", "5", "agents.own.cap_invalid"),
        ("0.1", "2", "5", "agents.spend.above_agent_cap"),
        ("0.6", "0.5", "5", "agents.spend.per_call_above_session"),
    ] {
        assert_eq!(
            refused(&set_limits(&door, USER, &id, call, session, period)),
            ("BAD_REQUEST".to_owned(), code.to_owned()),
            "{call} {session}"
        );
    }
    assert_eq!(
        refused(&set_limits(&door, OTHER, &id, "0.1", "0.5", "5")),
        ("NOT_FOUND".to_owned(), "agents.own.not_found".to_owned())
    );
    assert_eq!(
        refused(&query(
            &door,
            "own.limits.get",
            Some(&id_of(&id)),
            &person(OTHER)
        ))
        .1,
        "agents.own.not_found"
    );
    assert_eq!(
        data(&query(
            &door,
            "own.limits.get",
            Some(&id_of(&id)),
            &person(USER)
        )),
        set
    );
    let uncapped = own_agent(&door, USER, None);
    assert_eq!(
        refused(&set_limits(&door, USER, &uncapped, "0.1", "0.5", "5")).1,
        "agents.spend.cap_unset"
    );
}

fn change(
    door: &AgentsDoor,
    path: &str,
    id: &str,
    values: &[(&str, Json)],
    confirmed: Option<&str>,
) -> Answer {
    let mut input = vec![("id", Json::str(id))];
    input.extend_from_slice(values);
    if let Some(approval) = confirmed {
        input.push(("stepUpApprovalId", Json::str(approval)));
    }
    mutate(door, path, &obj(&input), &person(USER))
}

fn save_cap(door: &AgentsDoor, id: &str, cap: &str, confirmed: Option<&str>) -> Answer {
    let cap = if cap.is_empty() {
        Json::Null
    } else {
        Json::str(cap)
    };
    change(
        door,
        "own.save",
        id,
        &[
            ("name", Json::str("TEST helper")),
            ("instructions", Json::str(INSTRUCTIONS)),
            ("tools", Json::Array(vec![Json::str("support.kb.search")])),
            ("perSessionCap", cap),
        ],
        confirmed,
    )
}

fn save_limits(door: &AgentsDoor, id: &str, to: [&str; 3], confirmed: Option<&str>) -> Answer {
    change(
        door,
        "own.limits.set",
        id,
        &[
            ("perCall", Json::str(to[0])),
            ("perSession", Json::str(to[1])),
            ("perPeriod", Json::str(to[2])),
        ],
        confirmed,
    )
}

fn save_hard_limit(door: &AgentsDoor, id: &str, hard: &str, confirmed: Option<&str>) -> Answer {
    let hard = if hard.is_empty() {
        Json::Null
    } else {
        Json::str(hard)
    };
    change(
        door,
        "own.usageLimits.set",
        id,
        &[
            ("alertAt", Json::Null),
            ("hardLimit", hard),
            ("email", Json::Bool(false)),
        ],
        confirmed,
    )
}

/// The agent's cap, its three limits and its hard limit, as they stand.
fn stands(door: &AgentsDoor, id: &str) -> [String; 5] {
    let shown = |v: Option<&Json>| match v {
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    };
    let limits = data(&query(
        door,
        "own.limits.get",
        Some(&id_of(id)),
        &person(USER),
    ));
    let usage = data(&query(
        door,
        "own.usageLimits.get",
        Some(&id_of(id)),
        &person(USER),
    ));
    let three = limits.get("limits").unwrap();
    [
        shown(limits.get("agentCap")),
        shown(three.get("perCall")),
        shown(three.get("perSession")),
        shown(three.get("perPeriod")),
        shown(usage.get("hardLimit")),
    ]
}

fn unconfirmed(answer: &Answer) {
    assert_eq!(
        refused(answer),
        (
            "FORBIDDEN".to_owned(),
            "identity.step_up_required".to_owned()
        )
    );
}

/// An agent with a cap of 10, limits of 1, 5 and 50, and a hard limit of 40.
fn limited(w: &World, door: &AgentsDoor) -> String {
    let asks = w.identity.asks();
    let id = own_agent(door, USER, Some("10"));
    data(&save_limits(door, &id, ["1", "5", "50"], None));
    data(&save_hard_limit(door, &id, "40", None));
    assert_eq!(w.identity.asks(), asks, "a first value is not a looser one");
    id
}

type Save = fn(&AgentsDoor, &str, &str, Option<&str>) -> Answer;

/// Every limit with the way to change only that one, from what `limited` gives it.
fn each_limit() -> [(&'static str, &'static str, Save); 5] {
    [
        ("perSessionCap", "10", save_cap),
        ("perCall", "1", |door, id, to, a| {
            save_limits(door, id, [to, "5", "50"], a)
        }),
        ("perSession", "5", |door, id, to, a| {
            save_limits(door, id, ["1", to, "50"], a)
        }),
        ("perPeriod", "50", |door, id, to, a| {
            save_limits(door, id, ["1", "5", to], a)
        }),
        ("hardLimit", "40", save_hard_limit),
    ]
}

/// What a confirmation of one limit's change names: the three limits of one form always go together.
fn named<'a>(limit: &'a str, from: &'a str, to: &'a str) -> Vec<(&'static str, &'a str, &'a str)> {
    let three = [("perCall", "1"), ("perSession", "5"), ("perPeriod", "50")];
    if three.iter().any(|(name, _)| *name == limit) {
        return three
            .iter()
            .map(|(name, stands)| {
                if *name == limit {
                    (*name, from, to)
                } else {
                    (*name, *stands, *stands)
                }
            })
            .collect();
    }
    let name = if limit == "hardLimit" {
        "hardLimit"
    } else {
        "perSessionCap"
    };
    vec![(name, from, to)]
}

#[test]
fn a_looser_limit_needs_its_own_confirmation_and_a_tighter_one_none() {
    let w = world_or_skip!();
    let door = w.door();
    for (limit, from, save) in each_limit() {
        let id = limited(&w, &door);
        let before = stands(&door, &id);
        let higher = match limit {
            "perCall" => "2.5",
            "perSession" => "7.5",
            _ => "60",
        };
        let bound = named(limit, from, higher);
        let asks = w.identity.asks();
        unconfirmed(&save(&door, &id, higher, None));
        unconfirmed(&save(&door, &id, higher, Some(" ")));
        assert_eq!(w.identity.asks(), asks, "{limit}: nothing to check yet");
        let another = own_agent(&door, USER, Some("10"));
        for wrong in [
            w.identity.confirms(USER, &id, &named(limit, from, "8")),
            w.identity.confirms(USER, &id, &named(limit, "3", higher)),
            w.identity.confirms(USER, &another, &bound),
            w.identity.confirms(OTHER, &id, &bound),
            "never-given".to_owned(),
        ] {
            unconfirmed(&save(&door, &id, higher, Some(&wrong)));
        }
        assert_eq!(stands(&door, &id), before, "{limit}: refused, so unchanged");

        let yes = w.identity.confirms(USER, &id, &bound);
        data(&save(&door, &id, higher, Some(&yes)));
        assert_ne!(stands(&door, &id), before, "{limit}: confirmed");
        let asks = w.identity.asks();
        data(&save(&door, &id, higher, None));
        data(&save(&door, &id, from, None));
        assert_eq!(stands(&door, &id), before, "{limit}: tighter again");
        assert_eq!(w.identity.asks(), asks, "{limit}: tighter asks nothing");
        unconfirmed(&save(&door, &id, higher, Some(&yes)));
        assert_eq!(stands(&door, &id), before, "{limit}: it counts once");
    }
}

#[test]
fn a_change_that_tightens_one_limit_and_loosens_another_needs_the_confirmation_of_both() {
    let w = world_or_skip!();
    let door = w.door();
    let id = limited(&w, &door);
    let before = stands(&door, &id);
    let to = ["0.5", "5", "75"];
    unconfirmed(&save_limits(&door, &id, to, None));
    let only_one = w.identity.confirms(USER, &id, &[("perPeriod", "50", "75")]);
    unconfirmed(&save_limits(&door, &id, to, Some(&only_one)));
    assert_eq!(stands(&door, &id), before);
    let both = w.identity.confirms(
        USER,
        &id,
        &[
            ("perCall", "1", "0.5"),
            ("perSession", "5", "5"),
            ("perPeriod", "50", "75"),
        ],
    );
    data(&save_limits(&door, &id, to, Some(&both)));
    assert_eq!(stands(&door, &id), ["10", "0.5", "5", "75", "40"]);
}

#[test]
fn a_confirmation_does_not_count_when_the_limit_changed_while_it_was_checked() {
    let w = world_or_skip!();
    for (limit, from, save) in each_limit() {
        let door = w.door();
        let id = limited(&w, &door);
        let lower = if limit == "perCall" { "0.5" } else { "2" };
        let higher = if limit == "perCall" { "3" } else { "9.5" };
        let higher = if from.len() > 1 { "60" } else { higher };
        let yes = w.identity.confirms(USER, &id, &named(limit, from, higher));
        let (other, same) = (w.door(), id.clone());
        w.identity.meanwhile(move || {
            data(&save(&other, &same, lower, None));
        });
        unconfirmed(&save(&door, &id, higher, Some(&yes)));
        assert!(
            stands(&door, &id).iter().any(|v| v == lower),
            "{limit}: the tighter value stands"
        );
    }
}

#[test]
fn a_cleared_cap_stays_the_measure_for_the_next_one() {
    let w = world_or_skip!();
    let door = w.door();
    let id = limited(&w, &door);
    data(&save_cap(&door, &id, "", None));
    data(&save_cap(&door, &id, "", None));
    unconfirmed(&save_cap(&door, &id, "10.5", None));
    assert_eq!(stands(&door, &id)[0], "");
    data(&save_cap(&door, &id, "4", None));
    data(&save_cap(&door, &id, "", None));
    unconfirmed(&save_cap(&door, &id, "10", None));
    let yes = w
        .identity
        .confirms(USER, &id, &[("perSessionCap", "", "10")]);
    data(&save_cap(&door, &id, "10", Some(&yes)));
    assert_eq!(stands(&door, &id)[0], "10");
}

#[test]
fn taking_the_hard_limit_away_is_looser_and_changing_only_the_alert_is_not() {
    let w = world_or_skip!();
    let door = w.door();
    let id = limited(&w, &door);
    data(&usage_limits(&door, &id, Some("20"), Some("40"), true));
    assert_eq!(w.identity.asks(), 0);
    unconfirmed(&save_hard_limit(&door, &id, "", None));
    let higher = w.identity.confirms(USER, &id, &[("hardLimit", "40", "60")]);
    unconfirmed(&save_hard_limit(&door, &id, "", Some(&higher)));
    assert_eq!(stands(&door, &id)[4], "40");
    let yes = w
        .identity
        .confirms(USER, &id, &[("hardLimit", "40", "none")]);
    data(&save_hard_limit(&door, &id, "", Some(&yes)));
    assert_eq!(stands(&door, &id)[4], "");
}

#[test]
fn a_confirmation_that_cannot_be_checked_changes_nothing_and_a_value_that_cannot_apply_spends_none()
{
    let w = world_or_skip!();
    let door = w.door();
    let id = limited(&w, &door);
    let before = stands(&door, &id);
    let yes = w.identity.confirms(USER, &id, &named("perCall", "1", "20"));
    assert_eq!(
        refused(&save_limits(&door, &id, ["20", "5", "50"], Some(&yes))).1,
        "agents.spend.above_agent_cap"
    );
    assert_eq!(w.identity.asks(), 0);
    w.identity.down.store(true, Ordering::SeqCst);
    for (limit, from, save) in each_limit() {
        let higher = if limit == "perCall" { "4" } else { "9.5" };
        let higher = if from.len() > 1 { "60" } else { higher };
        let yes = w.identity.confirms(USER, &id, &named(limit, from, higher));
        assert_eq!(
            refused(&save(&door, &id, higher, Some(&yes))),
            (
                "SERVICE_UNAVAILABLE".to_owned(),
                "identity.step_up_unavailable".to_owned()
            ),
            "{limit}"
        );
    }
    assert_eq!(stands(&door, &id), before);
}

fn ready(w: &World, door: &AgentsDoor, rt: &Runtime) -> (String, String) {
    let id = own_agent(door, USER, Some("1"));
    data(&set_limits(door, USER, &id, "0.012", "0.1", "5"));
    let session = open(w, rt, USER, &id);
    (id, session)
}

#[test]
fn the_hard_limit_room_counts_held_runs_and_a_run_that_does_not_fit_is_refused() {
    let w = world_or_skip!();
    let door = w.door();
    let rt = w.runtime(Box::new(Ample), true);
    let (id, session) = ready(&w, &door, &rt);
    data(&usage_limits(&door, &id, None, Some("1"), false));
    let first = run(&w, &rt, &session, "usage-hard-1").unwrap();
    let short = format_amount(first.cost + worst() - Amount::from_scaled(1));
    data(&usage_limits(&door, &id, None, Some(&short), false));
    let view = data(&query(
        &door,
        "own.usageLimits.get",
        Some(&id_of(&id)),
        &person(USER),
    ));
    assert_eq!(view.get("hardLimitReached"), Some(&Json::Bool(false)));
    assert_eq!(
        text(&view, "hardLimitRoom"),
        format_amount(worst() - Amount::from_scaled(1))
    );
    assert_eq!(text(&view, "spent"), format_amount(first.cost));
    let err = run(&w, &rt, &session, "usage-hard-2");
    assert_eq!(refusal_code(&err), "agents.usage.hard_limit_reached");
    let exact = format_amount(first.cost + worst());
    let raised = w
        .identity
        .confirms(USER, &id, &[("hardLimit", &short, &exact)]);
    data(&save_hard_limit(&door, &id, &exact, Some(&raised)));
    run(&w, &rt, &session, "usage-hard-3").unwrap();
    let view = data(&query(
        &door,
        "own.usageLimits.get",
        Some(&id_of(&id)),
        &person(USER),
    ));
    assert!(amt(&text(&view, "spent")) <= amt(&exact));
}

fn pm_set(door: &AgentsDoor, user: &str, id: &str, address: Option<&str>) -> Answer {
    mutate(
        door,
        "own.paymentMethod.set",
        &obj(&[
            ("id", Json::str(id)),
            ("address", address.map_or(Json::Null, Json::str)),
        ]),
        &person(user),
    )
}

fn stored_method(w: &World) -> Vec<(String, String)> {
    w.db.client()
        .query(
            "SELECT kind, address FROM agents.own_agent_payment_methods",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect()
}

#[test]
fn a_wallet_not_linked_an_inactive_account_or_identity_down_is_refused_and_nothing_stored() {
    let w = world_or_skip!();
    let door = w.door();
    let id = own_agent(&door, USER, Some("1"));
    assert_eq!(
        refused(&pm_set(&door, USER, &id, Some(OTHER_WALLET))),
        (
            "BAD_REQUEST".to_owned(),
            "agents.payment_method.wallet_not_linked".to_owned()
        )
    );
    w.wallets.set(Some(Linked::AccountInactive));
    assert_eq!(
        refused(&pm_set(&door, USER, &id, Some(LINKED))),
        (
            "BAD_REQUEST".to_owned(),
            "agents.payment_method.account_inactive".to_owned()
        )
    );
    w.wallets.set(None);
    assert_eq!(
        refused(&pm_set(&door, USER, &id, Some(LINKED))),
        (
            "SERVICE_UNAVAILABLE".to_owned(),
            "agents.payment_method.wallets_unread".to_owned()
        )
    );
    assert!(stored_method(&w).is_empty());
    assert_eq!(
        refused(&query(
            &door,
            "own.paymentMethod.get",
            Some(&id_of(&id)),
            &person(OTHER)
        ))
        .1,
        "agents.own.not_found"
    );
    assert_eq!(
        refused(&pm_set(&door, OTHER, &id, Some(LINKED))).1,
        "agents.own.not_found"
    );
}

fn with_wallet(w: &World, door: &AgentsDoor, rt: &Runtime) -> String {
    let id = own_agent(door, USER, Some("1"));
    data(&set_limits(door, USER, &id, "0.012", "0.02", "5"));
    data(&pm_set(door, USER, &id, Some(LINKED)));
    open(w, rt, USER, &id)
}

fn holds(w: &World) -> i64 {
    w.count("SELECT count(*)::bigint FROM agents.spend_reservations")
}

fn usage_rows(w: &World) -> i64 {
    w.count("SELECT count(*)::bigint FROM agents.usage_records")
}

#[test]
fn a_wallet_below_the_worst_case_refuses_naming_the_wallet_and_its_figure_with_nothing_held() {
    for spend in [true, false] {
        let w = world_or_skip!();
        let door = w.door();
        let rt = w.runtime(w.wallet_funds(true), spend);
        *w.chain.answer.lock().unwrap() = Ok(worst() - Amount::from_scaled(1));
        let session = with_wallet(&w, &door, &rt);
        let err = run(&w, &rt, &session, "pm-poor-run");
        assert_eq!(refusal_code(&err), "agents.funds_insufficient");
        assert_eq!(*w.chain.reads.lock().unwrap(), vec![LINKED.to_owned()]);
        assert_eq!(w.platform.reads.load(Ordering::SeqCst), 1);
        assert_eq!((holds(&w), usage_rows(&w)), (0, 0));
        assert_eq!(
            refused_params(&w),
            canon_str(&format!(
                r#"{{"worstCase":"{}","asset":"USDT","method":"wallet","address":"{LINKED}","available":"{}","token":"TESTUSD","source":"chain","chainId":84532,"block":"777","asOf":"{AS_OF}"}}"#,
                format_amount(worst()),
                format_amount(worst() - Amount::from_scaled(1))
            ))
        );
    }
}

#[test]
fn a_covering_wallet_with_a_platform_balance_that_cannot_pay_refuses_as_today() {
    for spend in [true, false] {
        let w = world_or_skip!();
        let door = w.door();
        let rt = w.runtime(w.wallet_funds(true), spend);
        *w.chain.answer.lock().unwrap() = Ok(worst() * 10);
        *w.platform.balance.lock().unwrap() = Amount::ZERO;
        let session = with_wallet(&w, &door, &rt);
        let err = run(&w, &rt, &session, "pm-unbilled-run");
        assert_eq!(refusal_code(&err), "agents.funds_insufficient");
        assert_eq!((holds(&w), usage_rows(&w)), (0, 0));
        assert_eq!(
            refused_params(&w),
            canon_str(&format!(
                r#"{{"worstCase":"{}","asset":"USDT"}}"#,
                format_amount(worst())
            ))
        );
    }
}

#[test]
fn each_unread_wallet_says_why_and_the_run_does_not_start() {
    for reason in [
        "chain_unreachable",
        "wallet_unlinked",
        "account_inactive",
        "identity_unreachable",
        "payment_token_unset",
    ] {
        let w = world_or_skip!();
        let door = w.door();
        let rt = w.runtime(w.wallet_funds(reason != "payment_token_unset"), true);
        let session = with_wallet(&w, &door, &rt);
        match reason {
            "chain_unreachable" => *w.chain.answer.lock().unwrap() = Err("chain_unreachable"),
            "wallet_unlinked" => w.wallets.set(Some(Linked::Usable(vec![]))),
            "account_inactive" => w.wallets.set(Some(Linked::AccountInactive)),
            "identity_unreachable" => w.wallets.set(None),
            _ => {}
        }
        let err = run(&w, &rt, &session, &format!("pm-unread-{reason}"));
        assert_eq!(refusal_code(&err), "agents.funds_unread", "{reason}");
        assert_eq!(w.platform.reads.load(Ordering::SeqCst), 0, "{reason}");
        assert_eq!((holds(&w), usage_rows(&w)), (0, 0), "{reason}");
        if reason != "chain_unreachable" {
            assert!(w.chain.reads.lock().unwrap().is_empty(), "{reason}");
        }
        assert_eq!(
            refused_params(&w),
            canon_str(&format!(
                r#"{{"worstCase":"{}","asset":"USDT","method":"wallet","address":"{LINKED}","reason":"{reason}"}}"#,
                format_amount(worst())
            ))
        );
    }
}

fn policy_add(
    door: &AgentsDoor,
    who: &[(String, String)],
    id: &str,
    effect: &str,
    action: &str,
    scope: &str,
) -> Answer {
    mutate(
        door,
        "own.policy.add",
        &obj(&[
            ("id", Json::str(id)),
            ("effect", Json::str(effect)),
            ("action", Json::str(action)),
            ("scope", Json::str(scope)),
        ]),
        who,
    )
}

fn check(door: &AgentsDoor, id: &str, action: &str, account: &str) -> Answer {
    query(
        door,
        "own.policy.check",
        Some(&obj(&[
            ("id", Json::str(id)),
            ("action", Json::str(action)),
            ("account", Json::str(account)),
        ])),
        &person(USER),
    )
}

fn decision_of(policy: &Json, action: &str) -> Json {
    match policy.get("decisions") {
        Some(Json::Array(ds)) => ds
            .iter()
            .find(|d| text(d, "action") == action)
            .unwrap()
            .clone(),
        _ => panic!("no decisions"),
    }
}

fn rules(policy: &Json) -> Vec<Json> {
    match policy.get("rules") {
        Some(Json::Array(rs)) => rs.clone(),
        _ => panic!("no rules"),
    }
}

#[test]
fn allow_then_deny_and_deny_then_allow_both_refuse_and_the_check_refuses_with_the_code() {
    let w = world_or_skip!();
    let door = w.door();
    for order in [["allow", "deny"], ["deny", "allow"]] {
        let id = own_agent(&door, USER, Some("1"));
        let mut policy = Json::Null;
        for effect in order {
            let scope = if effect == "allow" { "all" } else { "main" };
            policy = data(&policy_add(
                &door,
                &person(USER),
                &id,
                effect,
                "place_order",
                scope,
            ));
        }
        let deny = rules(&policy)
            .into_iter()
            .find(|r| text(r, "effect") == "deny")
            .unwrap();
        assert_eq!(
            decision_of(&policy, "place_order").compact(),
            format!(
                r#"{{"action":"place_order","account":"main","outcome":"denied","ruleId":"{}"}}"#,
                text(&deny, "id")
            )
        );
        assert_eq!(
            refused(&check(&door, &id, "place_order", "main")),
            ("FORBIDDEN".to_owned(), "agents.policy_denied".to_owned())
        );
    }
}

#[test]
fn only_the_person_writes_their_rules() {
    let w = world_or_skip!();
    let door = w.door();
    let id = own_agent(&door, USER, Some("1"));
    let policy = data(&policy_add(
        &door,
        &person(USER),
        &id,
        "allow",
        "place_order",
        "all",
    ));
    assert_eq!(
        refused(&policy_add(
            &door,
            &person(OTHER),
            &id,
            "allow",
            "cancel_order",
            "all"
        ))
        .1,
        "agents.own.not_found"
    );
    let removed = mutate(
        &door,
        "own.policy.remove",
        &obj(&[
            ("id", Json::str(id.clone())),
            ("ruleId", Json::str(text(&rules(&policy)[0], "id"))),
        ]),
        &person(OTHER),
    );
    assert_eq!(refused(&removed).1, "agents.own.not_found");
    assert_ne!(
        policy_add(
            &door,
            &not_session(USER),
            &id,
            "allow",
            "cancel_order",
            "all"
        )
        .0,
        200
    );
    let require = mutate(
        &door,
        "own.policy.require",
        &obj(&[
            ("id", Json::str(id.clone())),
            ("rulesRequired", Json::Bool(true)),
        ]),
        &not_session(USER),
    );
    assert_ne!(require.0, 200);
    assert_eq!(
        rules(&data(&query(
            &door,
            "own.policy.get",
            Some(&id_of(&id)),
            &person(USER)
        )))
        .len(),
        1
    );
}

#[test]
fn an_allow_and_turning_rules_off_wait_for_the_owners_freeze_and_a_deny_does_not() {
    let w = world_or_skip!();
    let door = w.door();
    let id = own_agent(&door, USER, Some("1"));
    w.freeze.0.store(true, Ordering::SeqCst);
    assert_eq!(
        refused(&policy_add(
            &door,
            &person(USER),
            &id,
            "allow",
            "place_order",
            "all"
        )),
        (
            "FORBIDDEN".to_owned(),
            "agents.identity.owner_frozen_self".to_owned()
        )
    );
    data(&policy_add(
        &door,
        &person(USER),
        &id,
        "deny",
        "place_order",
        "main",
    ));
    let off = mutate(
        &door,
        "own.policy.require",
        &obj(&[
            ("id", Json::str(id.clone())),
            ("rulesRequired", Json::Bool(false)),
        ]),
        &person(USER),
    );
    assert_eq!(refused(&off).0, "FORBIDDEN");
}

#[test]
fn a_sub_account_with_no_live_access_is_refused_before_the_rules_and_svc_trade_asks_the_same() {
    let w = world_or_skip!();
    let door = w.door();
    let id = own_agent(&door, USER, Some("1"));
    data(&policy_add(
        &door,
        &person(USER),
        &id,
        "allow",
        "place_order",
        "all",
    ));
    assert_eq!(
        refused(&check(&door, &id, "place_order", SUB)),
        (
            "FORBIDDEN".to_owned(),
            "agents.access_account_denied".to_owned()
        )
    );
    let sub = SUB.strip_prefix("sub:").unwrap();
    let grant = |ends: &str| {
        w.db.client()
            .execute(
                &format!(
                    "INSERT INTO agents.own_agent_account_access
                       (agent_id, owner_id, grant_key, venue_id, venue_owner, sub_account, name, granted_at, ends_at)
                     VALUES ($1::text::uuid, $2::text, $3::text, 'TEST venue', $4::text, $4::text, 'TEST', now() - interval '2 days', {ends})"
                ),
                &[&id, &USER, &format!("agents:access:{id}:{ends}"), &sub],
            )
            .unwrap();
    };
    grant("now() - interval '1 day'");
    assert_eq!(
        refused(&check(&door, &id, "place_order", SUB)).1,
        "agents.access_expired"
    );
    w.db.client()
        .execute(
            "UPDATE agents.own_agent_account_access SET ended_at = now()",
            &[],
        )
        .unwrap();
    grant("now() + interval '1 day'");
    assert_eq!(
        text(&data(&check(&door, &id, "place_order", SUB)), "outcome"),
        "allowed"
    );
    let ask = |user: &str| {
        let input = obj(&[
            ("userId", Json::str(user)),
            ("id", Json::str(id.clone())),
            ("action", Json::str("cancel_order")),
            ("account", Json::str(SUB)),
        ]);
        let body = input.compact();
        let headers = CallSigner::new("svc-trade", "svc-agents", SERVICE_SECRET, None)
            .sign(
                &body,
                "POST",
                "/trpc/own.policy.forService",
                "application/json",
            )
            .unwrap();
        mutate(&door, "own.policy.forService", &input, &headers)
    };
    assert_eq!(text(&data(&ask(USER)), "outcome"), "no_rule");
    assert_eq!(refused(&ask(OTHER)).1, "agents.own.not_found");

    let pause = |who: &str, paused: bool| {
        mutate(
            &door,
            "own.pause",
            &obj(&[
                ("id", Json::str(id.clone())),
                ("paused", Json::Bool(paused)),
            ]),
            &person(who),
        )
    };
    assert_eq!(refused(&pause(OTHER, true)).1, "agents.own.not_found");
    let paused = data(&pause(USER, true));
    assert_eq!(text(&paused, "status"), "paused");
    assert_eq!(
        data(&pause(USER, true)),
        paused,
        "the first pause's time stays"
    );
    let forbidden = |code: &str| ("FORBIDDEN".to_owned(), code.to_owned());
    assert_eq!(refused(&ask(USER)), forbidden("agents.agent.paused"));
    assert_eq!(
        data(&pause(USER, false)).compact(),
        r#"{"status":"active"}"#
    );
    assert_eq!(text(&data(&ask(USER)), "outcome"), "no_rule");
    w.db.client()
        .batch_execute(&format!(
            "INSERT INTO agents.agent_switches (agent_ref, reason, set_by) VALUES ('own:{id}', 'TEST quarantine', 'founder-a')"
        ))
        .unwrap();
    assert_eq!(refused(&ask(USER)), forbidden("agents.agent.quarantined"));
}

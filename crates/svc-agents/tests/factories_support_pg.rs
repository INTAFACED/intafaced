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
use service_kit::pg::Pool;
use service_kit::server::Request;
use support::TestDb;
use svc_agents::db::Store;
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth, system_now};
use svc_agents::factories::Factories;
use svc_agents::factories::support::{
    Account, AccountRead, Article, Desk, Found, Ticket, TicketRead, guardrail,
};
use svc_agents::gateway::desk::GatewaySlice;
use svc_agents::gateway::readiness::ReadyInput;
use svc_agents::metering::ports::Bus;
use svc_agents::runtime::eligibility::parse_tier_laws;
use svc_agents::runtime::guardrails::serialise_guardrail;
use svc_agents::runtime::{RunError, Runtime};

const SECRET: &str = "placeholder-agents-support-pg-edge-secret";
const USER: &str = "11111111-1111-4111-8111-111111111111";
const OTHER_USER: &str = "99999999-9999-4999-8999-999999999999";
const KB: &str = "support.kb.search";
fn article(key: &str, title: &str, body: &str) -> Article {
    Article {
        article_key: key.to_owned(),
        title_key: title.to_owned(),
        body_key: body.to_owned(),
    }
}

fn withdrawal_hold() -> Article {
    article(
        "support.kb.withdrawal_hold",
        "support.kb.withdrawal_hold.title",
        "support.kb.withdrawal_hold.body",
    )
}

type Headers = Vec<(String, String)>;

struct FixtureDesk {
    articles: Vec<Article>,
    tickets: Vec<Ticket>,
    accounts: Vec<Account>,
    unread_accounts: bool,
    account_override: Option<AccountRead>,
    search_fails: bool,
    searched: Mutex<Vec<(String, Option<f64>)>>,
    ticket_headers: Arc<Mutex<Vec<Headers>>>,
}

fn test_desk() -> FixtureDesk {
    FixtureDesk {
        articles: vec![withdrawal_hold()],
        tickets: vec![Ticket {
            ticket_id: "tkt-1".to_owned(),
            owner_user_id: USER.to_owned(),
            status: "open".to_owned(),
            category: "withdrawals".to_owned(),
        }],
        accounts: vec![account(USER, "tier2")],
        unread_accounts: false,
        account_override: None,
        search_fails: false,
        searched: Mutex::new(Vec::new()),
        ticket_headers: Arc::default(),
    }
}

fn account(user: &str, tier: &str) -> Account {
    Account {
        user_id: user.to_owned(),
        status: "active".to_owned(),
        kyc_tier: tier.to_owned(),
    }
}

impl Desk for FixtureDesk {
    fn search_kb(&self, query: &str, limit: Option<f64>) -> Result<Found, RunError> {
        self.searched
            .lock()
            .unwrap()
            .push((query.to_owned(), limit));
        if self.search_fails {
            return Err(RunError::Other("storage exploded".to_owned()));
        }
        let Some(page) = limit.filter(|l| l.is_finite() && l.floor() >= 1.0) else {
            return Ok(Found::LimitUnset);
        };
        let q = query.trim().to_lowercase();
        let hits: Vec<Article> = self
            .articles
            .iter()
            .filter(|a| {
                q.is_empty()
                    || a.article_key.to_lowercase().contains(&q)
                    || a.title_key.to_lowercase().contains(&q)
                    || a.body_key.to_lowercase().contains(&q)
            })
            .take(page.floor().min(500.0) as usize)
            .cloned()
            .collect();
        Ok(Found::Ok(hits))
    }

    fn read_ticket(
        &self,
        ticket_id: &str,
        headers: &[(String, String)],
    ) -> Result<TicketRead, RunError> {
        self.ticket_headers.lock().unwrap().push(headers.to_vec());
        Ok(self
            .tickets
            .iter()
            .find(|t| t.ticket_id == ticket_id)
            .map_or(TicketRead::Missing, |t| TicketRead::Ok(t.clone())))
    }

    fn read_account(&self, user_id: &str) -> Result<AccountRead, RunError> {
        if let Some(o) = &self.account_override {
            return Ok(o.clone());
        }
        if self.unread_accounts {
            return Ok(AccountRead::Unread);
        }
        Ok(self
            .accounts
            .iter()
            .find(|a| a.user_id == user_id)
            .map_or(AccountRead::Unread, |a| AccountRead::Ok(a.clone())))
    }
}

fn law_of(tools: &[&str]) -> String {
    Json::obj([(
        "support",
        Json::obj([
            ("published", Json::Bool(true)),
            (
                "matrix",
                Json::obj([(
                    "basic",
                    Json::Array(tools.iter().map(|t| Json::str(*t)).collect()),
                )]),
            ),
        ]),
    )])
    .compact()
}

fn law() -> String {
    law_of(&[KB, "support.ticket.read", "identity.account.read"])
}

struct World {
    db: TestDb,
    store: Store,
}

impl World {
    fn new() -> Option<World> {
        let db = TestDb::new()?;
        let mut sink = Vec::new();
        svc_agents::migrate::run(&db.url, &mut sink).unwrap();
        let w = World {
            store: db.store(),
            db,
        };
        w.register(&guardrail().unwrap());
        Some(w)
    }

    fn pool(&self) -> &Pool {
        self.store.pool().unwrap()
    }

    fn register(&self, g: &svc_agents::runtime::guardrails::Guardrail) {
        let stored = serialise_guardrail(g).compact();
        let mut conn = self.pool().get().unwrap();
        conn.client()
            .unwrap()
            .execute(
                "INSERT INTO agents.agent_definitions (agent_id, version, guardrail, enabled)
                 VALUES ('support', $1::int, $2::text::jsonb, true)
                 ON CONFLICT (agent_id) DO UPDATE SET version = EXCLUDED.version, guardrail = EXCLUDED.guardrail",
                &[&i32::try_from(g.version).unwrap(), &stored],
            )
            .unwrap();
    }

    fn door(&self, laws: Option<&str>, desk: Option<FixtureDesk>) -> AgentsDoor {
        let env: BTreeMap<String, String> = [
            ("APP_ENV", "test"),
            ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
            ("NODE_ENV", "test"),
            ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
        ]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
        let mut runtime = Runtime::unwired();
        runtime.tier_laws = parse_tier_laws(laws).unwrap();
        let mut metering = svc_agents::metering::Metering::unwired("IFC", 60);
        metering.bus = Box::new(Events);
        AgentsDoor::new(DoorConfig {
            edge_secret: SECRET.to_owned(),
            services: ServiceAuth::unwired(),
            env,
            now: system_now,
            store: self.db.store(),
            gateway: GatewaySlice::unwired("IFC"),
            ready: ReadyInput::unwired(),
            metering,
            runtime,
            advisors: svc_agents::advisors::Advisors::unwired(),
            background: svc_agents::background::Settings::default(),
            team: svc_agents::team::Team::unwired(),
            own: svc_agents::own::Own::unwired(),
            ops: svc_agents::ops::Ops::unwired(),
        })
        .unwrap()
        .with_factories(Factories {
            support_desk: desk.map(|d| Box::new(d) as Box<dyn Desk>),
            ..Factories::unwired()
        })
    }

    fn actions(&self) -> Vec<(String, String, Option<String>, Option<String>)> {
        self.db
            .client()
            .query(
                "SELECT kind::text, status::text, tool, refusal_code FROM agents.agent_actions ORDER BY occurred_at, sequence",
                &[],
            )
            .unwrap()
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3)))
            .collect()
    }

    fn tools_with(&self, status: &str) -> Vec<String> {
        self.actions()
            .into_iter()
            .filter(|a| a.1 == status)
            .filter_map(|a| a.2)
            .collect()
    }

    fn sessions(&self) -> Vec<(String, String)> {
        self.db
            .client()
            .query(
                "SELECT id::text, status::text FROM agents.agent_sessions ORDER BY opened_at",
                &[],
            )
            .unwrap()
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect()
    }
}

struct Events;

impl Bus for Events {
    fn publish(&self, _: &str, _: &str, _: &Json) -> Result<(), String> {
        Ok(())
    }
}

fn headers(scopes: &[&str], tier: &str) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(USER)),
        ("userId", Json::str(USER)),
        ("sid", Json::str("22222222-2222-4222-8222-222222222222")),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str(tier)),
        ("mfa", Json::Bool(false)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
        ("content-type".to_owned(), "application/json".to_owned()),
    ]
}

fn run_as(door: &AgentsDoor, input: &Json, scopes: &[&str], tier: &str) -> Json {
    let h = headers(scopes, tier);
    let body = input.compact();
    let res = door.handle(&Request {
        method: "POST",
        url: "/trpc/support.runSession",
        headers: &h,
        body: &body,
    });
    let parsed = json::parse(&res.body).unwrap();
    if res.status == 200 {
        return Json::obj([(
            "data",
            parsed
                .get("result")
                .and_then(|r| r.get("data"))
                .cloned()
                .unwrap(),
        )]);
    }
    let e = parsed.get("error").unwrap();
    Json::obj([(
        "error",
        Json::obj([
            (
                "code",
                e.get("data").and_then(|d| d.get("code")).cloned().unwrap(),
            ),
            ("message", e.get("message").cloned().unwrap()),
        ]),
    )])
}

fn run(door: &AgentsDoor, input: &Json) -> Json {
    run_as(door, input, &["agents:read", "agents:execute"], "basic")
}

fn data(answer: &Json) -> &Json {
    answer
        .get("data")
        .unwrap_or_else(|| panic!("an error: {}", answer.compact()))
}

fn s<'a>(v: &'a Json, k: &str) -> &'a str {
    match v.get(k) {
        Some(Json::String(s)) => s,
        other => panic!("{k}: {other:?} in {}", v.compact()),
    }
}

fn arr<'a>(v: &'a Json, k: &str) -> &'a [Json] {
    match v.get(k) {
        Some(Json::Array(a)) => a,
        other => panic!("{k}: {other:?} in {}", v.compact()),
    }
}

fn parse(text: &str) -> Json {
    json::parse(text).unwrap()
}

const CATALOG: &str = r#"[{"id":"support.kb.withdrawal_hold","titleKey":"support.kb.withdrawal_hold.title","bodyKey":"support.kb.withdrawal_hold.body"}]"#;

const KB_ASK: &str = r#"{"tool":"support.kb.search","articles":[{"articleKey":"support.kb.withdrawal_hold","titleKey":"support.kb.withdrawal_hold.title","bodyKey":"support.kb.withdrawal_hold.body"}],"limit":20}"#;

fn account_ask(user: &str) -> String {
    format!(
        r#"{{"tool":"identity.account.read","account":{{"userId":"{user}","status":"active","kycTier":"tier2"}}}}"#
    )
}

const TICKET_ASK: &str = r#"{"tool":"support.ticket.read","ticket":{"ticketId":"tkt-1","ownerUserId":"11111111-1111-4111-8111-111111111111","status":"open","category":"withdrawals"}}"#;

fn input(asks: &[&str]) -> Json {
    parse(&format!(
        r#"{{"plane":"live","kbCatalog":{CATALOG},"asks":[{}]}}"#,
        asks.join(",")
    ))
}

#[test]
fn reads_the_ticket_as_the_person_with_their_signed_principal_forwarded() {
    let Some(w) = World::new() else { return };
    let desk = test_desk();
    let seen = Arc::clone(&desk.ticket_headers);
    let door = w.door(Some(&law()), Some(desk));
    let a = run(&door, &input(&[KB_ASK, TICKET_ASK]));
    assert_eq!(s(data(&a), "status"), "ok", "{}", a.compact());
    let mut sent = headers(&["agents:read", "agents:execute"], "basic");
    sent.retain(|(k, _)| k != "content-type");
    assert_eq!(*seen.lock().unwrap(), vec![sent]);
}

#[test]
fn refuses_when_account_state_was_asked_and_missing() {
    let Some(w) = World::new() else { return };
    let mut desk = test_desk();
    desk.tickets = Vec::new();
    desk.account_override = Some(AccountRead::Ok(account(OTHER_USER, "tier2")));
    let door = w.door(Some(&law()), Some(desk));
    let a = run(
        &door,
        &input(&[
            KB_ASK,
            r#"{"tool":"support.ticket.read","ticket":null}"#,
            &account_ask(OTHER_USER),
        ]),
    );
    let d = data(&a);
    assert_eq!(s(d, "status"), "refuse", "{}", a.compact());
    assert_eq!(s(d, "reason"), "account_state_missing");
    assert_eq!(s(d, "userMessageKey"), "agents.support.unavailable");
    let got: Vec<(&str, &str)> = arr(d, "unanswered")
        .iter()
        .map(|u| (s(u, "refusedBy"), s(u, "reason")))
        .collect();
    assert_eq!(
        got,
        [
            ("tool", "missing_fixture"),
            ("tool", "account_owner_mismatch")
        ]
    );
    assert_eq!(s(d.get("metering").unwrap(), "billedAmount"), "0");
    assert_eq!(w.sessions()[0].1, "closed");
}

#[test]
fn settles_and_closes_even_when_the_run_throws() {
    let Some(w) = World::new() else { return };
    let mut desk = test_desk();
    desk.search_fails = true;
    let door = w.door(Some(&law()), Some(desk));
    let a = run(&door, &input(&[KB_ASK]));
    let e = a.get("error").unwrap_or_else(|| panic!("{}", a.compact()));
    assert_eq!(s(e, "code"), "INTERNAL_SERVER_ERROR");
    let sessions = w.sessions();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].1, "closed");
    assert_eq!(w.tools_with("failed"), vec![KB]);
}

#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test harness: each suite uses part of it, and a failure is the point"
)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use service_kit::approvals::{ConsumeError, ConsumeInput, Consumed, Facts, PrincipalBinding};
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{DirError, Directory, Lookup, Lookups};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules, with};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::ports::{
    AccountOf, ExtraControls, Extras, HandleUnavailable, LockState, MemoryIdentity, PartyHandles,
    RecipientState, RecipientUnavailable, SecurityLock,
};
use svc_bank::transfers::step_up::{Binding, payload_hash};
use svc_bank::transfers::{Approvals, Deps, Settings, Wiring as TransfersWiring};

use crate::support::TestDb;

pub const SECRET: &str = "a-bank-business-db-edge-secret-long-enough";
pub const INTERNAL: &str = "a-bank-business-db-internal-secret-long-ok";
pub const SID: &str = "77777777-7777-4777-8777-777777777777";
pub const WRITE: &[&str] = &["bank:read", "bank:write"];

pub fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Default)]
pub struct DirState {
    pub handles: BTreeMap<String, String>,
    pub emails: BTreeMap<String, String>,
    pub names: BTreeMap<String, String>,
    pub inactive: Vec<String>,
    pub failure: Option<DirError>,
    pub asked: Vec<Vec<String>>,
}

#[derive(Clone, Default)]
pub struct People(pub Arc<Mutex<DirState>>);

impl People {
    pub fn person(&self, id: &str, handle: &str, email: Option<&str>) {
        let mut s = self.0.lock().unwrap();
        s.handles.insert(id.to_owned(), handle.to_owned());
        if let Some(e) = email {
            s.emails.insert(e.to_owned(), id.to_owned());
        }
    }
    pub fn name(&self, id: &str, name: &str) {
        self.0
            .lock()
            .unwrap()
            .names
            .insert(id.to_owned(), name.to_owned());
    }
    pub fn deactivate(&self, id: &str) {
        self.0.lock().unwrap().inactive.push(id.to_owned());
    }
    pub fn fail(&self, e: Option<DirError>) {
        self.0.lock().unwrap().failure = e;
    }
}

fn dir_err(e: &DirError) -> DirError {
    *e
}

impl Directory for People {
    fn handles_of(&self, ids: &[String]) -> Result<BTreeMap<String, String>, DirError> {
        let mut s = self.0.lock().unwrap();
        s.asked.push(ids.to_vec());
        if let Some(e) = &s.failure {
            return Err(dir_err(e));
        }
        Ok(ids
            .iter()
            .filter_map(|i| s.handles.get(i).map(|h| (i.clone(), h.clone())))
            .collect())
    }
    fn find_active(&self, q: &Lookup) -> Result<Option<(String, String)>, DirError> {
        let s = self.0.lock().unwrap();
        if let Some(e) = &s.failure {
            return Err(dir_err(e));
        }
        let id = match q {
            Lookup::Handle(h) => s
                .handles
                .iter()
                .find(|(_, v)| v.to_lowercase() == h.to_lowercase())
                .map(|(k, _)| k.clone()),
            Lookup::Email(e) => s
                .emails
                .iter()
                .find(|(k, _)| k.to_lowercase() == e.to_lowercase())
                .map(|(_, v)| v.clone()),
        };
        Ok(id
            .filter(|i| !s.inactive.contains(i))
            .and_then(|i| s.handles.get(&i).map(|h| (i.clone(), h.clone()))))
    }
}

#[derive(Clone, Default)]
pub struct Identity(pub Arc<MemoryIdentity>);

impl RecipientState for Identity {
    fn account_of(&self, user_id: &str) -> Result<Option<AccountOf>, RecipientUnavailable> {
        self.0.account_of(user_id)
    }
}
impl SecurityLock for Identity {
    fn read(&self, user_id: &str) -> Result<LockState, svc_bank::errors::Refusal> {
        SecurityLock::read(&*self.0, user_id)
    }
}
impl PartyHandles for Identity {
    fn handle_of(&self, user_id: &str) -> Result<Option<String>, HandleUnavailable> {
        self.0.handle_of(user_id)
    }
}
impl ExtraControls for Identity {
    fn read(&self, user_id: &str) -> Result<Extras, svc_bank::errors::Refusal> {
        ExtraControls::read(&*self.0, user_id)
    }
}

struct Row {
    user_id: String,
    session_id: String,
    action_type: String,
    hash: String,
    expires_at: i64,
    consumed: bool,
}

#[derive(Default)]
pub struct ApprovalsState {
    rows: BTreeMap<String, Row>,
    pub calls: usize,
}

#[derive(Clone, Default)]
pub struct FakeIdentity(pub Arc<Mutex<ApprovalsState>>);

impl FakeIdentity {
    pub fn approve(&self, user: &str, b: &Binding) -> String {
        let mut s = self.0.lock().unwrap();
        let id = format!("approval-{}", s.rows.len() + 1);
        s.rows.insert(
            id.clone(),
            Row {
                user_id: user.to_owned(),
                session_id: SID.to_owned(),
                action_type: b.action_type.to_owned(),
                hash: payload_hash(b.action_type, &b.fields),
                expires_at: door::system_now().0 + 300_000,
                consumed: false,
            },
        );
        id
    }
    pub fn calls(&self) -> usize {
        self.0.lock().unwrap().calls
    }
}

impl Approvals for FakeIdentity {
    fn consume(
        &self,
        input: &ConsumeInput<'_>,
        principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError> {
        let mut s = self.0.lock().unwrap();
        s.calls += 1;
        let refused = |code: &str| {
            Err(ConsumeError::Refused(format!(
                "identity refused consume (412) {{\"message\":\"x [action_approval.{code}]\"}}"
            )))
        };
        let now = door::system_now().0;
        let Some(row) = s.rows.get_mut(input.approval_id) else {
            return refused("not_found");
        };
        if now >= row.expires_at {
            return refused("expired");
        }
        if input.target_service != "svc-bank"
            || input.target_id != row.action_type
            || input.operation_id != input.approval_id
        {
            return refused("target_mismatch");
        }
        if row.hash != input.payload_hash {
            return refused("payload_mismatch");
        }
        let p = principal.expect("a same-person consume binds the person");
        if row.user_id != p.user_id || row.session_id != p.session_id {
            return refused("not_requester");
        }
        if row.consumed {
            return refused("consumed");
        }
        row.consumed = true;
        Ok((
            Consumed {
                action_type: row.action_type.clone(),
                target_service: "svc-bank".to_owned(),
                target_id: input.target_id.to_owned(),
                status: "CONSUMED".to_owned(),
                requester_id: row.user_id.clone(),
                approver_id: Some(row.user_id.clone()),
                approver_is_founder: None,
                requester_is_founder: None,
            },
            Facts {
                kind: Some("same_person".to_owned()),
                expires_at: Instant(row.expires_at).iso(),
            },
        ))
    }
}

struct Open;

impl Freeze for Open {
    fn read(&self) -> Result<FreezeReading, String> {
        Ok(FreezeReading {
            posting_enabled: true,
            cause: None,
        })
    }
}

#[derive(Default)]
pub struct Mount {
    pub step_up: bool,
    pub test_partner: bool,
}

pub struct Bank {
    pub door: BankDoor,
    pub db: TestDb,
    pub people: People,
    pub identity: Identity,
    pub approvals: FakeIdentity,
}

pub fn bank() -> Option<Bank> {
    bank_with(Mount::default())
}

pub fn bank_with(m: Mount) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    Some(mount(db, m))
}

pub fn mount(db: TestDb, m: Mount) -> Bank {
    let people = People::default();
    let identity = Identity::default();
    let approvals = FakeIdentity::default();
    let door = door_over(&db, &people, &identity, &approvals, &m);
    Bank {
        door,
        db,
        people,
        identity,
        approvals,
    }
}

pub fn door_over(
    db: &TestDb,
    people: &People,
    identity: &Identity,
    approvals: &FakeIdentity,
    m: &Mount,
) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let mut w = TransfersWiring::none();
    w.recipients = Box::new(identity.clone());
    w.lock = Box::new(identity.clone());
    w.extras = Box::new(identity.clone());
    w.handles = Some(Box::new(identity.clone()));
    w.approvals = Box::new(approvals.clone());
    w.settings = Settings {
        step_up_required: m.step_up,
        producer: "svc-bank".to_owned(),
        ..Settings::default()
    };
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
    .with_partner(PartnerWiring {
        partner: m
            .test_partner
            .then(|| svc_bank::partner::TestPartner::new().unwrap()),
        freeze: Box::new(Open),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(crate::support::EmptyLedger),
        directory: Box::new(people.clone()),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: Some("50".to_owned()),
            unlock_wait_hours: Some("24".to_owned()),
        },
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables { currencies: None },
    })
    .with_transfers(w)
}

impl Bank {
    pub fn deps<T>(&self, f: impl FnOnce(&Deps<'_>) -> T) -> T {
        self.door.transfers_deps(f)
    }
    pub fn sql(&self) -> postgres::Client {
        self.db.client()
    }
    pub fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
    }
    pub fn primary(&self, user: &str, asset: &str) -> String {
        with(self.door.store(), |c| space::ensure_primary(c, user, asset))
            .unwrap()
            .id
    }
    pub fn pot(&self, user: &str, asset: &str, name: &str) -> String {
        let a = call(
            self,
            user,
            WRITE,
            "spaces.create",
            &j(&format!(r#"{{"assetId":"{asset}","name":"{name}"}}"#)),
        );
        s(&a.ok(), "id")
    }
}

pub fn person(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str(SID)),
        ("userId", Json::str(user)),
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

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.`".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

#[derive(Debug, Clone)]
pub struct Answer(pub u16, pub Json);

impl Answer {
    pub fn ok(&self) -> Json {
        assert_eq!(self.0, 200, "{}", self.1.compact());
        self.1
            .get("result")
            .and_then(|r| r.get("data"))
            .cloned()
            .unwrap_or(Json::Null)
    }
    pub fn code(&self) -> String {
        let cause = self
            .1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("cause"))
            .and_then(|c| c.get("code"));
        match (self.0, cause) {
            (200, _) => "ok".to_owned(),
            (_, Some(Json::String(c))) => c.clone(),
            _ => "none".to_owned(),
        }
    }
    pub fn trpc(&self) -> String {
        match self
            .1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("code"))
        {
            Some(Json::String(c)) => c.clone(),
            _ => String::new(),
        }
    }
    pub fn message(&self) -> String {
        match self.1.get("error").and_then(|e| e.get("message")) {
            Some(Json::String(m)) => m.clone(),
            _ => String::new(),
        }
    }
    pub fn refused(&self, code: &str) {
        assert_eq!(self.code(), code, "{}", self.1.compact());
    }
    pub fn rejected(&self) {
        assert_ne!(self.0, 200, "{}", self.1.compact());
    }
}

pub fn call(b: &Bank, user: &str, scopes: &[&str], path: &str, input: &Json) -> Answer {
    call_door(&b.door, user, scopes, path, input)
}

pub fn call_door(d: &BankDoor, user: &str, scopes: &[&str], path: &str, input: &Json) -> Answer {
    send(d, path, input, person(user, scopes))
}

pub fn call_as_service(b: &Bank, service: &str, path: &str, input: &Json) -> Answer {
    let body = input.compact();
    let headers = s2s::legacy_headers(service, INTERNAL, &body, system_seconds()).unwrap();
    send(&b.door, path, input, headers)
}

fn send(d: &BankDoor, path: &str, input: &Json, mut headers: Vec<(String, String)>) -> Answer {
    let input = input.compact();
    let kind = door::call(path).map(|c| c.kind);
    let (method, url, body) = match kind {
        Some(Kind::Query) => (
            "GET",
            format!("/trpc/{path}?input={}", encode(&input)),
            String::new(),
        ),
        _ => ("POST", format!("/trpc/{path}"), input),
    };
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = d.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-business-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap_or(Json::Null))
}

pub fn rest(b: &Bank, service: Option<&str>, url: &str, body: &str) -> (u16, Json) {
    let mut headers = vec![("content-type".to_owned(), "application/json".to_owned())];
    if let Some(s) = service {
        headers.extend(s2s::legacy_headers(s, INTERNAL, body, system_seconds()).unwrap());
    }
    let res = b.door.handle(&Request {
        method: "POST",
        url,
        headers: &headers,
        body,
    });
    (res.status, json::parse(&res.body).unwrap_or(Json::Null))
}

pub fn j(text: &str) -> Json {
    json::parse(text).unwrap()
}

pub fn s(v: &Json, key: &str) -> String {
    match v.get(key) {
        Some(Json::String(x)) => x.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

pub fn subset(actual: &Json, expected: &Json) -> bool {
    match (actual, expected) {
        (Json::Object(_), Json::Object(want)) => want
            .iter()
            .all(|(k, w)| actual.get(k).is_some_and(|a| subset(a, w))),
        (Json::Array(a), Json::Array(w)) => {
            a.len() == w.len() && a.iter().zip(w).all(|(x, y)| subset(x, y))
        }
        (a, w) => a == w,
    }
}

pub fn has(actual: &Json, expected: &str) {
    assert!(
        subset(actual, &j(expected)),
        "{} does not match {expected}",
        actual.compact()
    );
}

pub fn uuid() -> String {
    service_kit::approvals::random_uuid().unwrap()
}

#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test harness: each suite uses part of it, and a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use service_kit::approvals::{
    ConsumeError, ConsumeInput, Consumed, Facts, PrincipalBinding, random_uuid,
};
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_bank::cards::core::{self, IssueAsk};
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::terms::PartnerTerms;
use svc_bank::cards::{RankTier, Settings, Wiring as CardsWiring};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{DirError, Directory, Lookup, Lookups};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::Rules;
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::Approvals;
use svc_bank::transfers::ports::Bus;
use svc_bank::transfers::step_up::payload_hash;

use support::Money;
pub use support::TestDb;
use svc_bank::cards::NoRankTier;
use svc_bank::partner::card_holds_account;

pub const SECRET: &str = "a-bank-card-ops-db-edge-secret-long-enough";
pub const INTERNAL: &str = "a-bank-card-ops-db-internal-secret-long-ok";
pub const HOLDER: &str = "11111111-1111-4111-8111-111111111111";
pub const OTHER: &str = "22222222-2222-4222-8222-222222222222";
pub const OPERATOR: &str = "77777777-7777-4777-8777-777777777777";
pub const APPROVER: &str = "88888888-8888-4888-8888-888888888888";
pub const CUSTOMER: &[&str] = &["bank:read", "bank:write"];
pub const DESK: &[&str] = &["admin:read", "admin:treasury"];

pub fn uuid() -> String {
    random_uuid().unwrap()
}

pub fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

pub fn now() -> Instant {
    door::system_now()
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

type Issued = (BTreeMap<String, (String, String)>, usize);

#[derive(Clone, Default)]
pub struct Desk(pub Arc<Mutex<Issued>>);

impl Desk {
    pub fn issue(&self, action: &str, fields: &[(String, String)]) -> Vec<(&'static str, Json)> {
        let id = uuid();
        self.0.lock().unwrap().0.insert(
            id.clone(),
            (action.to_owned(), payload_hash(action, fields)),
        );
        vec![
            ("approvalId", Json::str(id)),
            ("operationId", Json::str(uuid())),
        ]
    }
    pub fn consumed(&self) -> usize {
        self.0.lock().unwrap().1
    }
}

impl Approvals for Desk {
    fn consume(
        &self,
        input: &ConsumeInput<'_>,
        _principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError> {
        let mut st = self.0.lock().unwrap();
        let refused = || ConsumeError::Refused("approval does not match this change".to_owned());
        let (action, hash) = st.0.remove(input.approval_id).ok_or_else(refused)?;
        if hash != input.payload_hash || input.target_id != action {
            return Err(refused());
        }
        st.1 += 1;
        Ok((
            Consumed {
                action_type: action.clone(),
                target_service: "svc-bank".to_owned(),
                target_id: action,
                status: "CONSUMED".to_owned(),
                requester_id: OPERATOR.to_owned(),
                approver_id: Some(APPROVER.to_owned()),
                approver_is_founder: Some(true),
                requester_is_founder: Some(true),
            },
            Facts {
                kind: None,
                expires_at: Instant(now().0 + 60_000).iso(),
            },
        ))
    }
}

#[derive(Default)]
pub struct BusState {
    pub sent: Vec<(String, String, Json)>,
    pub down: bool,
}

#[derive(Clone, Default)]
pub struct Recorder(pub Arc<Mutex<BusState>>);

impl Bus for Recorder {
    fn publish(&self, subject: &str, msg_id: &str, envelope: &Json) -> Result<(), String> {
        let mut st = self.0.lock().unwrap();
        if st.down {
            return Err("bus unreachable".to_owned());
        }
        st.sent
            .push((subject.to_owned(), msg_id.to_owned(), envelope.clone()));
        Ok(())
    }
}

impl Recorder {
    pub fn down(&self, down: bool) {
        self.0.lock().unwrap().down = down;
    }
    pub fn sent(&self) -> Vec<(String, String, Json)> {
        self.0.lock().unwrap().sent.clone()
    }
}

#[derive(Clone, Default)]
pub struct Posting(pub Arc<AtomicBool>);

impl Posting {
    pub fn freeze(&self, frozen: bool) {
        self.0.store(frozen, Ordering::SeqCst);
    }
}

impl Freeze for Posting {
    fn read(&self) -> Result<FreezeReading, String> {
        let frozen = self.0.load(Ordering::SeqCst);
        Ok(FreezeReading {
            posting_enabled: !frozen,
            cause: frozen.then(|| "person".to_owned()),
        })
    }
}

struct NoPeople;

/// The one person of the staff who has a name.
pub const NAMED: &str = "55555555-5555-4555-8555-555555555555";

impl Directory for NoPeople {
    fn handles_of(&self, ids: &[String]) -> Result<BTreeMap<String, String>, DirError> {
        Ok(ids
            .iter()
            .filter(|id| *id == NAMED)
            .map(|id| (id.clone(), "the-staff".to_owned()))
            .collect())
    }
    fn find_active(&self, _q: &Lookup) -> Result<Option<(String, String)>, DirError> {
        Ok(None)
    }
}

pub struct Opts {
    pub partner: Option<TestPartner>,
    /// The bank writes its book to the database, as it does on the beta.
    pub lasts: bool,
    pub issuer: Issuer,
    pub rank: Box<dyn RankTier>,
    pub settings: Settings,
}

impl Default for Opts {
    fn default() -> Opts {
        Opts {
            partner: Some(support::partner_of(&[HOLDER, OTHER])),
            lasts: false,
            issuer: Issuer::Sim(Box::new(partner_terms())),
            rank: Box::new(NoRankTier),
            settings: Settings::default(),
        }
    }
}

pub fn partner_terms() -> PartnerTerms {
    PartnerTerms {
        custody_mode: Some("partner_holds".to_owned()),
        balances: Some(vec![
            ("USDT".to_owned(), "100".to_owned()),
            ("USDC".to_owned(), "500".to_owned()),
            ("BTC".to_owned(), "1".to_owned()),
        ]),
        spend_from: Some(vec!["USDT".to_owned(), "USDC".to_owned(), "BTC".to_owned()]),
        ..PartnerTerms::nothing_reported()
    }
}

pub struct Kit {
    pub db: TestDb,
    pub desk: Desk,
    pub bus: Recorder,
    pub posting: Posting,
    pub door: BankDoor,
    pub lock: support::OwnersLock,
    pub ledger: support::OurLedger,
}

impl Kit {
    pub fn money(&self) -> Money<'_> {
        Money(self.door.partner().partner.as_ref().unwrap())
    }
    /// What the partner's open card holds take together.
    pub fn held(&self, asset: &str) -> String {
        format_amount(
            self.money()
                .0
                .lock()
                .book
                .amount(&card_holds_account(asset)),
        )
    }
}

pub fn kit(o: Opts) -> Option<Kit> {
    with_settings(o, BTreeMap::new())
}

pub fn with_settings(o: Opts, settings: BTreeMap<String, String>) -> Option<Kit> {
    with_clock(o, settings, door::system_now)
}

pub fn with_clock(
    o: Opts,
    settings: BTreeMap<String, String>,
    clock: fn() -> Instant,
) -> Option<Kit> {
    let db = TestDb::new_migrated()?;
    let desk = Desk::default();
    let bus = Recorder::default();
    let posting = Posting::default();
    let mut env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    env.extend(settings);
    let lock = support::OwnersLock::default();
    let ledger = support::OurLedger::default();
    let mut transfers = support::open_accounts();
    transfers.lock = Box::new(lock.clone());
    transfers.approvals = Box::new(desk.clone());
    transfers.bus = Box::new(bus.clone());
    let door = BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: clock,
        store: db.store(),
    })
    .unwrap()
    .with_partner(PartnerWiring {
        partner: if o.lasts {
            let pool = service_kit::pg::Pool::new(&db.url, 1);
            let book = svc_bank::partner::journal::Postgres(pool);
            o.partner.map(|p| p.with_journal(Box::new(book)))
        } else {
            o.partner
        },
        freeze: Box::new(posting.clone()),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(ledger.clone()),
        directory: Box::new(NoPeople),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: None,
            unlock_wait_hours: None,
        },
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables { currencies: None },
    })
    .with_transfers(transfers)
    .with_cards(CardsWiring {
        issuer: o.issuer,
        rank: o.rank,
        holds: Default::default(),
        settings: o.settings,
    });
    Some(Kit {
        db,
        desk,
        bus,
        posting,
        door,
        lock,
        ledger,
    })
}

pub fn principal(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    principal_in(user, scopes, "99999999-9999-4999-8999-999999999999")
}
/// The same person in another session, as on another phone.
pub fn principal_in(user: &str, scopes: &[&str], sid: &str) -> Vec<(String, String)> {
    principal_of(user, scopes, sid, sid)
}
/// A session of a sign-in. Loading the page again begins the next session of the same one.
pub fn principal_of(
    user: &str,
    scopes: &[&str],
    sign_in: &str,
    sid: &str,
) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str(sid)),
        ("fam", Json::str(sign_in)),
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
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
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
        let data = self.1.get("error").and_then(|e| e.get("data"));
        match (
            self.0,
            data.and_then(|d| d.get("cause"))
                .and_then(|c| c.get("code")),
            data.and_then(|d| d.get("code")),
        ) {
            (200, _, _) => "ok".to_owned(),
            (_, Some(Json::String(c)), _) | (_, None, Some(Json::String(c))) => c.clone(),
            (status, _, _) => panic!("no refusal code: {status} {}", self.1.compact()),
        }
    }
    pub fn message(&self) -> String {
        match self.1.get("error").and_then(|e| e.get("message")) {
            Some(Json::String(m)) => m.clone(),
            _ => String::new(),
        }
    }
}

pub fn call(k: &Kit, user: &str, scopes: &[&str], path: &str, input: &Json) -> Answer {
    call_as(k, principal(user, scopes), path, input)
}
pub fn call_as(k: &Kit, mut headers: Vec<(String, String)>, path: &str, input: &Json) -> Answer {
    let input = input.compact();
    let (method, url, body) = match door::call(path).map(|c| c.kind) {
        Some(Kind::Query) => (
            "GET",
            format!("/trpc/{path}?input={}", encode(&input)),
            String::new(),
        ),
        _ => ("POST", format!("/trpc/{path}"), input),
    };
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let res = k.door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-card-ops-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn binding(path: &str) -> (&'static str, &'static [&'static str]) {
    match path {
        "ops.cardAuthorize" => (
            "bank.card_authorize",
            &["cardId", "authorizationRef", "amount"],
        ),
        "ops.cardCapture" => (
            "bank.card_capture",
            &["cardId", "authorizationRef", "amount"],
        ),
        "ops.cardReverse" => ("bank.card_reverse", &["cardId", "authorizationRef"]),
        "ops.cardResumeSettlement" => (
            "bank.card_resume_settlement",
            &["cardId", "authorizationRef"],
        ),
        other => panic!("{other} takes no approval"),
    }
}

pub fn op(k: &Kit, path: &str, fields: &[(&str, Json)]) -> Answer {
    let (action, keys) = binding(path);
    let bound: Vec<(String, String)> = keys
        .iter()
        .filter_map(|key| {
            fields.iter().find(|(f, _)| f == key).map(|(_, v)| match v {
                Json::String(s) => ((*key).to_owned(), s.clone()),
                other => ((*key).to_owned(), other.compact()),
            })
        })
        .collect();
    let mut all: Vec<(String, Json)> = fields
        .iter()
        .map(|(k, v)| ((*k).to_owned(), v.clone()))
        .collect();
    for (k2, v) in k.desk.issue(action, &bound) {
        all.push((k2.to_owned(), v));
    }
    call(k, OPERATOR, DESK, path, &Json::Object(all))
}

pub fn authorize(k: &Kit, card: &str, reference: &str, amount: &str) -> Answer {
    op(
        k,
        "ops.cardAuthorize",
        &[
            ("cardId", Json::str(card)),
            ("authorizationRef", Json::str(reference)),
            ("amount", Json::str(amount)),
        ],
    )
}

pub fn authorize_with(
    k: &Kit,
    card: &str,
    reference: &str,
    amount: &str,
    extra: &[(&str, Json)],
) -> Answer {
    let mut fields = vec![
        ("cardId", Json::str(card)),
        ("authorizationRef", Json::str(reference)),
        ("amount", Json::str(amount)),
    ];
    fields.extend(extra.iter().cloned());
    op(k, "ops.cardAuthorize", &fields)
}

pub fn capture(k: &Kit, card: &str, reference: &str, amount: &str) -> Answer {
    op(
        k,
        "ops.cardCapture",
        &[
            ("cardId", Json::str(card)),
            ("authorizationRef", Json::str(reference)),
            ("amount", Json::str(amount)),
        ],
    )
}

pub fn reverse(k: &Kit, card: &str, reference: &str) -> Answer {
    op(
        k,
        "ops.cardReverse",
        &[
            ("cardId", Json::str(card)),
            ("authorizationRef", Json::str(reference)),
        ],
    )
}

pub fn resume(k: &Kit, card: &str, reference: &str) -> Answer {
    op(
        k,
        "ops.cardResumeSettlement",
        &[
            ("cardId", Json::str(card)),
            ("authorizationRef", Json::str(reference)),
        ],
    )
}

pub fn partner_set(k: &Kit, user: &str, fields: &[(&str, &str)]) {
    let input = Json::Object(
        fields
            .iter()
            .map(|(k2, v)| ((*k2).to_owned(), Json::str(*v)))
            .collect(),
    );
    let a = call(k, user, CUSTOMER, "testPartner.set", &input);
    assert_eq!(a.0, 200, "{}", a.1.compact());
}

#[derive(Default)]
pub struct CardAsk {
    pub user: Option<&'static str>,
    pub asset: Option<&'static str>,
    pub limit: Option<&'static str>,
}

pub fn issue(k: &Kit, ask: CardAsk) -> String {
    let card_id = uuid();
    k.door
        .cards_deps(now(), |d| {
            core::issue(
                d,
                &IssueAsk {
                    card_id: card_id.clone(),
                    user_id: ask.user.unwrap_or(HOLDER).to_owned(),
                    asset_id: ask.asset.unwrap_or("USDT").to_owned(),
                    per_authorization_limit: amt(ask.limit.unwrap_or("1000")),
                },
            )
        })
        .unwrap();
    card_id
}

pub fn set_status(k: &Kit, card: &str, status: &str) {
    k.door
        .cards_deps(now(), |d| core::set_status(d, card, status, None))
        .unwrap();
}

pub fn text(j: &Json, key: &str) -> String {
    s(j, key)
}

pub fn row(k: &Kit, sql: &str) -> Vec<Option<String>> {
    let r = k.db.client().query(sql, &[]).unwrap();
    let Some(r) = r.first() else {
        return Vec::new();
    };
    (0..r.len())
        .map(|i| r.get::<_, Option<String>>(i))
        .collect()
}

pub fn count(k: &Kit, sql: &str) -> i64 {
    k.db.count(sql)
}

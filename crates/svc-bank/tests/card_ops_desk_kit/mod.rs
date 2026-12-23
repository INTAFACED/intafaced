#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test kit: a failure is the point"
)]

use std::collections::BTreeMap;
use std::sync::Mutex;

use service_kit::approvals::random_uuid;
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::parse_amount;
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::{Instant, js_date};
use svc_bank::cards::core::{IssueAsk, issue};
use svc_bank::cards::issuer::Issuer;
use svc_bank::cards::terms::PartnerTerms;
use svc_bank::cards::{Deps, Settings, Wiring as CardsWiring};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::Wiring as SpacesWiring;
use svc_bank::transfers::Wiring as TransfersWiring;

use crate::support::TestDb;

pub const SECRET: &str = "a-bank-card-ops-desk-edge-secret-long-ok";
pub const INTERNAL: &str = "a-bank-card-ops-desk-internal-secret-ok";
pub const OPERATOR: &str = "77777777-7777-4777-8777-777777777777";

pub fn uuid() -> String {
    random_uuid().unwrap()
}

pub fn at(iso: &str) -> Instant {
    js_date(iso).unwrap()
}

pub fn sim(terms: PartnerTerms) -> Issuer {
    Issuer::Sim(Box::new(terms))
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

pub struct Setup {
    pub issuer: Issuer,
    pub test_partner: bool,
    pub now: fn() -> Instant,
}

impl Default for Setup {
    fn default() -> Setup {
        Setup {
            issuer: sim(PartnerTerms::nothing_reported()),
            test_partner: false,
            now: door::system_now,
        }
    }
}

pub struct Bank {
    pub door: BankDoor,
    pub db: TestDb,
}

fn door_on(db: &TestDb, s: Setup) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: s.now,
        store: db.store(),
    })
    .unwrap()
    .with_partner(PartnerWiring {
        partner: s.test_partner.then(|| TestPartner::new().unwrap()),
        freeze: Box::new(Open),
        custody_layer: "off".to_owned(),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring::none())
    .with_transfers(TransfersWiring::none())
    .with_cards(CardsWiring {
        issuer: s.issuer,
        rank: Box::new(svc_bank::cards::NoRankTier),
        holds: Mutex::default(),
        settings: Settings::default(),
    })
}

pub fn bank_with(s: Setup) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let door = door_on(&db, s);
    Some(Bank { door, db })
}

pub fn bank() -> Option<Bank> {
    bank_with(Setup::default())
}

impl Bank {
    pub fn rewired(&self, s: Setup) -> BankDoor {
        door_on(&self.db, s)
    }

    pub fn deps<T>(&self, f: impl FnOnce(&Deps<'_>) -> T) -> T {
        self.door.cards_deps(self.door.now(), f)
    }

    pub fn card(&self, user: &str, asset: &str, per: &str) -> String {
        let id = uuid();
        self.deps(|d| {
            issue(
                d,
                &IssueAsk {
                    card_id: id.clone(),
                    user_id: user.to_owned(),
                    asset_id: asset.to_owned(),
                    per_authorization_limit: parse_amount(per).unwrap(),
                },
            )
        })
        .unwrap();
        id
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
        ("sid", Json::str("99999999-9999-4999-8999-999999999999")),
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
}

pub fn call_on(door: &BankDoor, user: &str, scopes: &[&str], path: &str, input: &Json) -> Answer {
    let input = input.compact();
    let mut headers = person(user, scopes);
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
    let res = door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-card-ops-desk-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

pub fn call(b: &Bank, user: &str, scopes: &[&str], path: &str, input: &Json) -> Answer {
    call_on(&b.door, user, scopes, path, input)
}

pub fn rest(
    door: &BankDoor,
    method: &str,
    path: &str,
    body: Option<&Json>,
    service: Option<&str>,
    peer: &str,
) -> (u16, Json) {
    let body = body.map(Json::compact).unwrap_or_default();
    let mut headers: Vec<(String, String)> = Vec::new();
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    if let Some(s) = service {
        headers.extend(s2s::legacy_headers(s, INTERNAL, &body, system_seconds()).unwrap());
    }
    let res = door.handle_from(
        &Request {
            method,
            url: path,
            headers: &headers,
            body: &body,
        },
        "req-card-ops-desk-rest",
        peer,
    );
    (
        res.status,
        json::parse(&res.body).unwrap_or_else(|_| Json::str(res.body.clone())),
    )
}

pub fn obj(fields: &[(&str, Json)]) -> Json {
    Json::Object(
        fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

pub fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

pub fn arr(j: &Json, key: &str) -> Vec<Json> {
    match j.get(key) {
        Some(Json::Array(v)) => v.clone(),
        other => panic!("{key}: {other:?}"),
    }
}

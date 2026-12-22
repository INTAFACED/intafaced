#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading, NotWired};
use svc_bank::partner::router::Wiring;

use crate::support::TestDb;

const SECRET: &str = "a-bank-partner-db-edge-secret-long-enough-0";
const INTERNAL: &str = "a-bank-partner-db-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";

#[derive(Clone)]
enum Reading {
    Read(bool, Option<&'static str>),
    Unreadable,
    NotWired,
}

#[derive(Clone)]
struct Set(Arc<Mutex<Reading>>);

impl Set {
    fn to(&self, r: Reading) {
        *self.0.lock().unwrap() = r;
    }
}

impl Freeze for Set {
    fn read(&self) -> Result<FreezeReading, String> {
        match self.0.lock().unwrap().clone() {
            Reading::Read(posting_enabled, cause) => Ok(FreezeReading {
                posting_enabled,
                cause: cause.map(str::to_owned),
            }),
            Reading::Unreadable => Err("svc-ledger /health did not answer".to_owned()),
            Reading::NotWired => NotWired.read(),
        }
    }
}

struct Bank {
    door: BankDoor,
    freeze: Set,
}

fn bank(db: &TestDb, age_open: bool) -> Bank {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let freeze = Set(Arc::new(Mutex::new(Reading::Read(true, None))));
    let door = BankDoor::new(DoorConfig {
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
    .with_partner(Wiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(freeze.clone()),
        custody_layer: "off".to_owned(),
        cash_legs: None,
        pay_in: None,
    })
    .with_test_age(age_open);
    Bank { door, freeze }
}

fn person(user: &str) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(vec![Json::str("bank:read"), Json::str("bank:write")]),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str("33333333-3333-4333-8333-333333333333")),
        ("userId", Json::str(user)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, SECRET, "GB").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "GB".to_owned()),
    ]
}

fn send(
    b: &Bank,
    method: &str,
    url: &str,
    body: &str,
    mut headers: Vec<(String, String)>,
) -> (u16, Json) {
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let res = b.door.handle_from(
        &Request {
            method,
            url,
            headers: &headers,
            body,
        },
        "req-partner-db",
        "127.0.0.1",
    );
    (res.status, json::parse(&res.body).unwrap())
}

fn mutate(b: &Bank, user: &str, path: &str, input: &str) -> (u16, Json) {
    send(b, "POST", &format!("/trpc/{path}"), input, person(user))
}

fn code(answer: &(u16, Json)) -> String {
    let cause = answer
        .1
        .get("error")
        .and_then(|e| e.get("data"))
        .and_then(|d| d.get("cause"))
        .and_then(|c| c.get("code"));
    match (answer.0, cause) {
        (200, _) => "ok".to_owned(),
        (_, Some(Json::String(c))) => c.clone(),
        (status, _) => panic!("no refusal code: {status} {}", answer.1.compact()),
    }
}

fn partner_held(b: &Bank, user: &str) {
    assert_eq!(
        mutate(b, user, "testPartner.set", r#"{"custody":"off"}"#).0,
        200
    );
    let fund = format!(r#"{{"fundId":"fund-{user}","assetId":"EUR","amount":"100"}}"#);
    assert_eq!(mutate(b, user, "testPartner.fund", &fund).0, 200);
}

fn spend(b: &Bank, user: &str, id: &str, amount: &str) -> String {
    let input =
        format!(r#"{{"spendId":"{id}","assetId":"EUR","amount":"{amount}","kind":"payment"}}"#);
    code(&mutate(b, user, "testPartner.spend", &input))
}

fn book(b: &Bank, user: &str) -> (usize, String) {
    let account = format!(r#"{{"account":{{"venueId":"test-partner-bank","owner":"{user}"}}}}"#);
    let (status, moves) = send(b, "POST", "/test-partner/moves", &account, Vec::new());
    assert_eq!(status, 200);
    let Some(Json::Array(moves)) = moves.get("value") else {
        panic!("moves")
    };
    let (_, balances) = send(b, "POST", "/test-partner/balances", &account, Vec::new());
    let Some(Json::Array(rows)) = balances.get("value") else {
        panic!("balances")
    };
    let eur = rows
        .iter()
        .find(|r| r.get("asset") == Some(&Json::str("EUR")))
        .and_then(|r| r.get("total"))
        .map_or_else(|| "none".to_owned(), Json::compact);
    (moves.len(), eur)
}

fn stop(db: &TestDb, partner: &str, kinds: &[&str]) {
    let kinds: Vec<String> = kinds.iter().map(|k| (*k).to_owned()).collect();
    db.client()
        .execute(
            "INSERT INTO bank.partner_stops (partner_id, stopped_kinds, revision, reason, approved_by) \
             VALUES ($1, $2, 1, 'TEST wrong instructions seen', 'approver-2') \
             ON CONFLICT (partner_id) DO UPDATE SET stopped_kinds = EXCLUDED.stopped_kinds",
            &[&partner, &kinds],
        )
        .unwrap();
}

fn db() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

#[test]
fn test_partner_spend_obeys_the_posting_freeze_and_refuses_a_person_with_no_money_at_the_partner() {
    let Some(db) = db() else { return };
    let b = bank(&db, false);
    partner_held(&b, ADA);
    for state in [
        Reading::Read(false, Some("person")),
        Reading::Unreadable,
        Reading::NotWired,
    ] {
        b.freeze.to(state);
        assert_eq!(
            spend(&b, ADA, "spend-frozen-1", "30"),
            "bank.posting_frozen"
        );
    }
    b.freeze.to(Reading::Read(true, None));
    assert_eq!(book(&b, ADA), (1, "\"100\"".to_owned()));
    assert_eq!(spend(&b, ADA, "spend-frozen-1", "30"), "ok");
    assert_eq!(book(&b, ADA), (2, "\"70\"".to_owned()));
    assert_eq!(spend(&b, BOB, "spend-none-1", "30"), "bank.no_partner_bank");
}

#[test]
fn the_operators_partner_stop_refuses_a_partner_move_while_posting_is_enabled_moving_nothing_lifted_the_same_move_is_made_once()
 {
    let Some(db) = db() else { return };
    let b = bank(&db, false);
    partner_held(&b, ADA);
    stop(&db, "test-partner", &["card_capture", "bank_move"]);
    assert_eq!(spend(&b, ADA, "move-stopped", "20"), "bank.partner_stopped");
    assert_eq!(book(&b, ADA), (1, "\"100\"".to_owned()));
    stop(&db, "test-partner", &[]);
    stop(&db, "other-partner", &["bank_move"]);
    stop(&db, "test-partner", &["card_hold"]);
    assert_eq!(spend(&b, ADA, "move-stopped", "20"), "ok");
    assert_eq!(spend(&b, ADA, "move-stopped", "20"), "ok");
    assert_eq!(book(&b, ADA), (2, "\"80\"".to_owned()));
    b.freeze.to(Reading::Read(false, Some("person")));
    assert_eq!(
        spend(&b, ADA, "move-stopped-frozen", "5"),
        "bank.posting_frozen"
    );
    db.client()
        .batch_execute("ALTER TABLE bank.partner_stops RENAME TO partner_stops_moved")
        .unwrap();
    b.freeze.to(Reading::Read(true, None));
    let unreadable = spend(&b, ADA, "move-stop-unreadable", "5");
    db.client()
        .batch_execute("ALTER TABLE bank.partner_stops_moved RENAME TO partner_stops")
        .unwrap();
    assert_eq!(unreadable, "bank.partner_stop_unreadable");
    assert_eq!(book(&b, ADA), (2, "\"80\"".to_owned()));
}

fn signed(service: &str, body: &str) -> Vec<(String, String)> {
    s2s::legacy_headers(service, INTERNAL, body, system_seconds()).unwrap()
}

#[test]
fn a_usage_payment_already_made_is_answered_as_made_while_the_posting_freeze_is_on() {
    let Some(db) = db() else { return };
    let b = bank(&db, false);
    partner_held(&b, ADA);
    let body = format!(
        r#"{{"action":"collect","userId":"{ADA}","assetId":"EUR","amount":"10","chargeKey":"agent.usage:s1:frozen-replay-1"}}"#
    );
    let pay = |body: &str| {
        send(
            &b,
            "POST",
            "/internal/agents/usage-payment",
            body,
            signed("svc-agents", body),
        )
    };
    let (status, first) = pay(&body);
    assert_eq!(status, 200, "{}", first.compact());
    assert_eq!(
        first.get("ok"),
        Some(&Json::Bool(true)),
        "{}",
        first.compact()
    );
    assert_eq!(book(&b, ADA), (2, "\"90\"".to_owned()));

    b.freeze.to(Reading::Read(false, Some("person")));
    let (status, replay) = pay(&body);
    assert_eq!(status, 200, "{}", replay.compact());
    assert_eq!(replay, first, "{}", replay.compact());
    assert_eq!(book(&b, ADA), (2, "\"90\"".to_owned()));

    let other = body.replace("frozen-replay-1", "frozen-replay-2");
    let (status, refused) = pay(&other);
    assert_eq!(status, 200, "{}", refused.compact());
    assert_eq!(
        refused.get("reason"),
        Some(&Json::str("posting_frozen")),
        "{}",
        refused.compact()
    );
    assert_eq!(book(&b, ADA), (2, "\"90\"".to_owned()));

    let changed = body.replace(r#""amount":"10""#, r#""amount":"11""#);
    let (status, _) = pay(&changed);
    assert_eq!(status, 503);
    assert_eq!(book(&b, ADA), (2, "\"90\"".to_owned()));
}

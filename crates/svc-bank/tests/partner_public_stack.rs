//! The TEST partner on a stack people reach on a public name (the hosted beta, intafaced#12422): a person's own session
//! may read their TEST partner switches but never fund their TEST balance or flip a switch, so nobody tops up past the
//! grant the stack gave them. The stack's own tools fund and set through the loopback TEST door, signed as a service.
//! On a builder or CI stack (`BANK_TEST_PARTNER_WRITES` unset) a person's journey still funds and sets as before.
//! No database: the TEST partner's book is in memory.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::NotWired;
use svc_bank::partner::router::Wiring;

const SECRET: &str = "a-bank-public-stack-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-public-stack-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";

/// A TEST partner door; `writes` is `BANK_TEST_PARTNER_WRITES` (`None` on a builder or CI stack).
fn bank(writes: Option<&str>) -> BankDoor {
    let mut env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    if let Some(w) = writes {
        env.insert("BANK_TEST_PARTNER_WRITES".to_owned(), w.to_owned());
    }
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: door::system_now,
        store: svc_bank::db::Store::Down("no database".to_owned()),
    })
    .unwrap()
    .with_partner(Wiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(NotWired),
        custody_layer: "off".to_owned(),
        cash_legs: None,
        pay_in: None,
    })
}

/// A person's own session, as the edge signs it: `bank:read` and `bank:write`, verified to `full`.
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

fn signed(service: &str, body: &str) -> Vec<(String, String)> {
    s2s::legacy_headers(service, INTERNAL, body, system_seconds()).unwrap()
}

fn send(
    b: &BankDoor,
    url: &str,
    body: &str,
    mut headers: Vec<(String, String)>,
    peer: &str,
) -> (u16, Json) {
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = b.handle_from(
        &Request {
            method: "POST",
            url,
            headers: &headers,
            body,
        },
        "req-public-stack",
        peer,
    );
    (res.status, json::parse(&res.body).unwrap())
}

fn mutate(b: &BankDoor, path: &str, input: &str) -> (u16, Json) {
    send(b, &format!("/trpc/{path}"), input, person(ADA), "127.0.0.1")
}

/// The refusal's own code (`cause.code`), or `ok`.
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

/// What the TEST partner's own book holds for ADA in `asset`, read on loopback.
fn held(b: &BankDoor, asset: &str) -> String {
    let account = format!(r#"{{"account":{{"venueId":"test-partner-bank","owner":"{ADA}"}}}}"#);
    let (status, balances) = send(
        b,
        "/test-partner/balances",
        &account,
        Vec::new(),
        "127.0.0.1",
    );
    assert_eq!(status, 200, "{}", balances.compact());
    let Some(Json::Array(rows)) = balances.get("value") else {
        panic!("balances: {}", balances.compact())
    };
    rows.iter()
        .find(|r| r.get("asset") == Some(&Json::str(asset)))
        .and_then(|r| r.get("total"))
        .map_or_else(|| "none".to_owned(), Json::compact)
}

/// The stack's own tool paying TEST money into ADA's partner balance (`beta-invited`'s grant).
fn tool_fund(
    b: &BankDoor,
    fund_id: &str,
    amount: &str,
    headers: Vec<(String, String)>,
    peer: &str,
) -> (u16, Json) {
    let body =
        format!(r#"{{"owner":"{ADA}","fundId":"{fund_id}","assetId":"USDC","amount":"{amount}"}}"#);
    let headers = if headers.is_empty() {
        signed("local-test-stack", &body)
    } else {
        headers
    };
    send(b, "/test-partner/fund", &body, headers, peer)
}

#[test]
fn on_a_public_stack_a_persons_session_cannot_fund_or_switch_their_own_test_partner() {
    let b = bank(Some("tools"));
    let fund = code(&mutate(
        &b,
        "testPartner.fund",
        r#"{"fundId":"more-money","assetId":"USDC","amount":"1000000"}"#,
    ));
    assert_eq!(fund, "bank.test_partner_tools_only");
    assert_eq!(held(&b, "USDC"), "none", "nothing was paid in");
    assert_eq!(
        code(&mutate(&b, "testPartner.set", r#"{"custody":"off"}"#)),
        "bank.test_partner_tools_only"
    );
    assert_eq!(
        code(&mutate(
            &b,
            "testPartner.spend",
            r#"{"spendId":"spend-one","assetId":"USDC","amount":"1","kind":"payment"}"#
        )),
        "bank.test_partner_tools_only"
    );
    // Reading their own switches stays theirs.
    let read = b.handle_from(
        &Request {
            method: "GET",
            url: "/trpc/testPartner.switches",
            headers: &person(ADA),
            body: "",
        },
        "req-public-stack",
        "127.0.0.1",
    );
    assert_eq!(read.status, 200, "{}", read.body);
}

#[test]
fn on_a_public_stack_the_stacks_own_tool_pays_the_grant_once_per_fund_id() {
    let b = bank(Some("tools"));
    let (status, answer) = tool_fund(&b, "beta:grant:v1", "1000", Vec::new(), "127.0.0.1");
    assert_eq!(status, 200, "{}", answer.compact());
    assert_eq!(answer.get("balance"), Some(&Json::str("1000")));
    assert_eq!(held(&b, "USDC"), r#""1000""#);
    // The same grant again is the same grant, not a second one.
    let (again, _) = tool_fund(&b, "beta:grant:v1", "1000", Vec::new(), "127.0.0.1");
    assert_eq!(again, 200);
    assert_eq!(held(&b, "USDC"), r#""1000""#);
    // The tool's switch: the person's money held at the TEST partner.
    let body = format!(r#"{{"owner":"{ADA}","custody":"off"}}"#);
    let (set, switches) = send(
        &b,
        "/test-partner/set",
        &body,
        signed("local-test-stack", &body),
        "127.0.0.1",
    );
    assert_eq!(set, 200, "{}", switches.compact());
    assert_eq!(switches.get("custody"), Some(&Json::str("off")));
}

#[test]
fn the_tool_door_refuses_an_unsigned_an_edge_signed_or_an_off_loopback_caller() {
    let b = bank(Some("tools"));
    let body =
        format!(r#"{{"owner":"{ADA}","fundId":"tool-door-x","assetId":"USDC","amount":"5"}}"#);
    let (unsigned, _) = send(
        &b,
        "/test-partner/fund",
        &body,
        vec![("x-nothing".to_owned(), String::new())],
        "127.0.0.1",
    );
    assert_eq!(unsigned, 401);
    let (edge_signed, _) = tool_fund(
        &b,
        "tool-door-x",
        "5",
        signed("svc-edge", &body),
        "127.0.0.1",
    );
    assert_eq!(edge_signed, 401);
    let (far, _) = tool_fund(&b, "tool-door-x", "5", Vec::new(), "203.0.113.9");
    assert_eq!(far, 403);
    assert_eq!(held(&b, "USDC"), "none");
}

#[test]
fn on_a_builder_or_ci_stack_a_persons_journey_still_funds_and_switches_their_own_test_partner() {
    let b = bank(None);
    assert_eq!(
        code(&mutate(&b, "testPartner.set", r#"{"custody":"off"}"#)),
        "ok"
    );
    assert_eq!(
        code(&mutate(
            &b,
            "testPartner.fund",
            r#"{"fundId":"journey-1","assetId":"USDC","amount":"100"}"#
        )),
        "ok"
    );
    assert_eq!(held(&b, "USDC"), r#""100""#);
}

#[test]
fn an_unknown_writes_setting_refuses_to_start() {
    let mut env: BTreeMap<String, String> = BTreeMap::new();
    env.insert("APP_ENV".to_owned(), "test".to_owned());
    env.insert("BANK_TEST_PARTNER_WRITES".to_owned(), "everyone".to_owned());
    let err = BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth::unwired(),
        env,
        now: door::system_now,
        store: svc_bank::db::Store::Down("no database".to_owned()),
    })
    .err()
    .expect("refused");
    assert!(err.contains("BANK_TEST_PARTNER_WRITES"), "{err}");
}

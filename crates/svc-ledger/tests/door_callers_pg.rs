#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::sync::Arc;

use service_kit::json::Json;
use service_kit::s2s::Mode;
use support::TestDb;
use support::door::{Kit, Setup, migrated};
use support::operator::{Shared, bearer, call, code, door_config, stub, treasury};
use svc_ledger::door::{DOOR_CALLERS, LedgerDoor, ROUTES};
use svc_ledger::errors::{CALLER_FORBIDDEN, UNAUTHENTICATED};
use svc_ledger::freeze::MemoryBus;

const SERVICES: [&str; 14] = [
    "svc-academy",
    "svc-agents",
    "svc-bank",
    "svc-campaigns",
    "svc-identity",
    "svc-market",
    "svc-matching",
    "svc-mining-pool",
    "svc-ops",
    "svc-p2p",
    "svc-pay",
    "svc-tax",
    "svc-token",
    "svc-trade",
];

/// Written out by hand, not read from the code: a service added to a door has to be added here too.
/// `svc-market` left the code and `svc-pay` no longer books or reads money. Both can still have a key, and that key
/// opens no door.
fn admits(door: &str, service: &str) -> bool {
    match door {
        "post" => !["svc-market", "svc-matching", "svc-pay", "svc-tax"].contains(&service),
        "postRecipe" => ![
            "svc-market",
            "svc-matching",
            "svc-mining-pool",
            "svc-pay",
            "svc-tax",
        ]
        .contains(&service),
        "balance" | "balances" | "txById" | "history" | "historyPage" | "assetsList"
        | "assetsGet" => ![
            "svc-academy",
            "svc-campaigns",
            "svc-market",
            "svc-ops",
            "svc-pay",
        ]
        .contains(&service),
        "txByKey" => !["svc-market", "svc-pay"].contains(&service),
        "holdingsHistory" => service == "svc-bank",
        "restoreWatermark"
        | "reconciliationEvaluations"
        | "transactionsExist"
        | "operatorReverse" => service == "svc-ops",
        other => panic!("say here who may call {other}"),
    }
}

#[test]
fn each_service_door_admits_only_the_services_named_here() {
    let Some(db) = migrated() else { return };
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &SERVICES,
            custody_on: false,
        },
    );
    let json = [("content-type".to_owned(), "application/json".to_owned())];
    for (door, _) in DOOR_CALLERS {
        let path = format!("/trpc/{door}");
        let (status, body) = k.send_with(&path, "{}", &json);
        assert_eq!(status, 401, "nobody at {door}");
        assert!(body.compact().contains(UNAUTHENTICATED), "{door}");
        for service in SERVICES {
            let (status, body) = k.keyed(service, &path, &Json::Object(Vec::new()));
            let refused = status == 403 && body.compact().contains(CALLER_FORBIDDEN);
            assert_eq!(
                refused,
                !admits(door, service),
                "{service} at {door}: {status} {}",
                body.compact()
            );
        }
    }
}

#[test]
fn a_call_with_a_body_no_rule_takes_is_refused_as_bad_input() {
    let Some(db) = migrated() else { return };
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &SERVICES,
            custody_on: true,
        },
    );
    for (door, _) in DOOR_CALLERS {
        let service = SERVICES.into_iter().find(|s| admits(door, s)).unwrap();
        let (status, body) = k.keyed(service, &format!("/trpc/{door}"), &Json::int(7));
        assert_eq!(status, 400, "{door}: {}", body.compact());
    }
    let door = LedgerDoor::new(door_config(
        &db,
        Arc::new(MemoryBus::default()),
        Box::new(Shared(stub(Some("a second founder"), Some(true)))),
    ))
    .unwrap();
    for (method, path, _) in OPERATOR_DOORS {
        if method == "GET" {
            continue;
        }
        let (status, body) = call(&door, method, path, treasury(), "7");
        assert_eq!(status, 400, "{path}: {}", body.compact());
    }
}

/// The scopes that may look something up: treasury and compliance hold `admin:read` too.
const READERS: [&str; 3] = ["admin:read", "admin:treasury", "admin:compliance"];

/// The operator doors, and the scopes that open each one.
const OPERATOR_DOORS: [(&str, &str, &[&str]); 16] = [
    ("GET", "/operator/transactions", &READERS),
    (
        "GET",
        "/operator/transactions/22222222-2222-4222-8222-222222222222",
        &READERS,
    ),
    (
        "GET",
        "/operator/trace?businessKey=deposit:test:1",
        &READERS,
    ),
    ("GET", "/operator/accounts", &READERS),
    ("GET", "/operator/stats", &READERS),
    ("GET", "/operator/freeze", &["admin:treasury"]),
    ("GET", "/operator/assets", &["admin:treasury"]),
    (
        "GET",
        "/operator/reconciliation/controls",
        &["admin:treasury", "admin:compliance"],
    ),
    ("POST", "/operator/freeze", &["admin:treasury"]),
    ("POST", "/operator/unfreeze", &["admin:treasury"]),
    ("POST", "/operator/reconcile", &["admin:treasury"]),
    ("POST", "/operator/assets/apply-edit", &["admin:treasury"]),
    (
        "POST",
        "/operator/reconciliation/controls",
        &["admin:treasury"],
    ),
    (
        "POST",
        "/operator/reconciliation/controls/update",
        &["admin:treasury"],
    ),
    (
        "POST",
        "/operator/reconciliation/controls/run",
        &["admin:treasury"],
    ),
    (
        "POST",
        "/operator/reconciliation/controls/runs",
        &["admin:treasury", "admin:compliance"],
    ),
];

#[test]
fn every_operator_door_wants_a_token_its_scope_and_a_second_factor() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let door = LedgerDoor::new(door_config(
        &db,
        Arc::new(MemoryBus::default()),
        Box::new(Shared(stub(None, None))),
    ))
    .unwrap();
    let operator = ROUTES
        .iter()
        .filter(|r| r.path.starts_with("/operator/"))
        .count();
    assert_eq!(operator, OPERATOR_DOORS.len(), "name the new door here too");
    for (method, path, opens) in OPERATOR_DOORS {
        let body = if method == "POST" { "{}" } else { "" };
        let ask = |auth: Option<String>| {
            let (status, body) = call(&door, method, path, auth, body);
            (status, code(&body).unwrap_or_default().to_owned())
        };
        let refused = |status: u16, code: &str| (status, code.to_owned());
        assert_eq!(ask(None), refused(401, "token.invalid"), "{path}: nobody");
        assert_eq!(
            ask(Some("Bearer x.y.z".to_owned())),
            refused(401, "token.invalid"),
            "{path}: a bad token"
        );
        for scope in [
            "bank:read",
            "admin:read",
            "admin:treasury",
            "admin:compliance",
        ] {
            if !opens.contains(&scope) {
                assert_eq!(
                    ask(Some(bearer(&[scope], true))),
                    refused(403, "scope.denied"),
                    "{path}: {scope}"
                );
                continue;
            }
            // A compliance session reads the controls without one: `SESSION_MFA_SCOPES` does not hold its scope.
            let reads_controls = scope == "admin:compliance" && path.contains("/controls");
            if !reads_controls {
                assert_eq!(
                    ask(Some(bearer(&[scope], false))),
                    refused(401, "mfa.required"),
                    "{path}: {scope} without a second factor"
                );
            }
            if method == "GET" || reads_controls {
                let (status, code) = ask(Some(bearer(&[scope], !reads_controls)));
                assert!(![401, 403].contains(&status), "{path}: {status} {code}");
            }
        }
    }
}

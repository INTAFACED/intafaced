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
use support::operator::{Shared, bearer, call, code, door_config, stub};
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

/// The services in `LEFT` left the code, or no longer book or read money (`svc-identity`, `svc-p2p`, `svc-pay`). They can
/// still have a key, and that key opens no door.
const LEFT: [&str; 11] = [
    "svc-academy",
    "svc-agents",
    "svc-campaigns",
    "svc-identity",
    "svc-market",
    "svc-matching",
    "svc-mining-pool",
    "svc-p2p",
    "svc-pay",
    "svc-tax",
    "svc-token",
];

/// Written out by hand, not read from the code: a service added to a door has to be added here too.
fn admits(door: &str, service: &str) -> bool {
    if LEFT.contains(&service) {
        return false;
    }
    match door {
        "post" | "postRecipe" => matches!(service, "svc-trade" | "svc-bank"),
        "balance" | "balances" | "txById" | "history" | "historyPage" | "assetsList"
        | "assetsGet" => service != "svc-ops",
        "txByKey" => true,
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

/// Catches: a service, or whoever got hold of its key, that reads books which are none of its business. By hand too, for the same reason.
#[test]
fn a_reader_sees_only_the_owners_named_here() {
    let Some(db) = migrated() else { return };
    let readers = ["svc-bank", "svc-trade"];
    let k = Kit::new(
        &db,
        &Setup {
            mode: Some(Mode::Keypair),
            services: &readers,
        },
    );
    let all: &[&str] = &readers;
    for (owner_type, owner_id, may) in [
        ("user", "0a000000-0000-4000-8000-000000000001", all),
        ("subaccount", "0a000000-0000-4000-8000-000000000002", all),
        (
            "treasury",
            "partner-fee-receivable:shop-partner",
            &["svc-bank"],
        ),
        ("treasury", "venue-builder-fee:v", &["svc-trade"]),
        ("treasury", "venue-builder-account:v", &["svc-trade"]),
        ("treasury", "treasury-wallet:w", &["svc-trade"]),
        ("treasury", "partner-reserve:p", &[]),
        ("treasury", "charge-receivable:bank.u-1", &[]),
        ("treasury", "venue-builder-feeling:v", &[]),
        ("house", "fees:builder", &[]),
        ("house", "rewards-engine", &[]),
    ] {
        let fields = [
            ("ownerType", owner_type),
            ("ownerId", owner_id),
            ("assetId", "USDC"),
            ("kind", "available"),
        ];
        let of = |n: usize| {
            let some = fields.into_iter().take(n);
            Json::Object(some.map(|(k, v)| (k.to_owned(), Json::str(v))).collect())
        };
        let account = Json::obj([
            ("account", of(4)),
            ("from", Json::str("2026-01-01T00:00:00.000Z")),
            ("to", Json::str("2026-01-02T00:00:00.000Z")),
        ]);
        for (door, body) in [
            ("balance", of(4)),
            ("balances", of(2)),
            ("historyPage", of(4)),
            ("history", account.clone()),
        ] {
            for reader in readers {
                let (status, said) = k.keyed(reader, &format!("/trpc/{door}"), &body);
                let expected = if may.contains(&reader) { 200 } else { 403 };
                assert_eq!(
                    status,
                    expected,
                    "{reader} at {door} of {owner_id}: {}",
                    said.compact()
                );
            }
        }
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
    ("GET", "/operator/freeze", &["admin:treasury", "ledger:ops"]),
    ("GET", "/operator/assets", &["admin:treasury"]),
    (
        "GET",
        "/operator/reconciliation/controls",
        &["admin:treasury", "admin:compliance"],
    ),
    (
        "POST",
        "/operator/freeze",
        &["admin:treasury", "ledger:ops"],
    ),
    (
        "POST",
        "/operator/unfreeze",
        &["admin:treasury", "ledger:ops"],
    ),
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
            "ledger:ops",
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

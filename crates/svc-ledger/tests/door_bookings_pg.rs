#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;
use service_kit::json::Json;
use service_kit::s2s::{Mode, legacy_headers, system_seconds};
use support::TestDb;
use support::door::{Kit, SECRET, Setup, fx, fx_list, migrated};
use svc_ledger::errors::{CALLER_FORBIDDEN, CALLER_UNBOUND, UNAUTHENTICATED};

const BUYBACK: [&str; 3] = [
    "buybackOrderHold",
    "buybackOrderHoldRelease",
    "buybackTakerFill",
];
fn s(v: &Json, k: &str) -> String {
    match v.get(k) {
        Some(Json::String(t)) => t.clone(),
        other => panic!("{k}: {other:?} in {}", v.compact()),
    }
}

fn booked((status, body): (u16, Json)) -> Json {
    assert_eq!(status, 200, "{}", body.compact());
    body
}

fn refused((status, body): (u16, Json), want: u16, code: &str) -> Json {
    assert_eq!(status, want, "{}", body.compact());
    assert_eq!(
        body.get("code"),
        Some(&Json::str(code)),
        "{}",
        body.compact()
    );
    body
}

fn kit(db: &TestDb, mode: Option<Mode>, services: &[&str]) -> Kit {
    Kit::new(
        db,
        &Setup {
            mode,
            services,
            custody_on: true,
        },
    )
}

fn counts(k: &Kit) -> Vec<(&'static str, String, u64)> {
    k.door.posting().binding_counts()
}

fn total(k: &Kit) -> i64 {
    let mut c = postgres::Client::connect(&k.url(), postgres::NoTls).unwrap();
    c.query_one("SELECT count(*) FROM ledger.ledger_tx", &[])
        .unwrap()
        .get(0)
}

fn buyback_book(k: &Kit, set: &str, recipe: &str) {
    for p in fx_list(&["buyback", set, "book", "funded"]) {
        k.engine(&p);
    }
    if recipe != "buybackOrderHold" {
        k.engine(&fx(&["buyback", set, "book", "held"]));
    }
    if recipe == "buybackTakerFill" {
        for p in fx_list(&["buyback", set, "book", "ask"]) {
            k.engine(&p);
        }
    }
}

fn buyback_body(set: &str, recipe: &str) -> Json {
    fx(&["buyback", set, "bodies", recipe])
}

#[test]
fn buyback_no_key_proven_service_may_post_a_buyback_recipe_and_nothing_books() {
    // svc-token may post nothing at all, so the ledger refuses it at the door and names the door instead of the recipe.
    let services = ["svc-trade", "svc-campaigns", "svc-token"];
    for recipe in BUYBACK {
        for service in services {
            let Some(db) = migrated() else { return };
            let k = kit(&db, Some(Mode::Dual), &services);
            buyback_book(&k, "grant", recipe);
            let body = buyback_body("grant", recipe);
            let before = total(&k);
            let err = refused(k.keyed(service, "/trpc/post", &body), 403, CALLER_FORBIDDEN);
            assert!(
                s(&err, "message").contains(service),
                "{recipe} {service}: {}",
                err.compact()
            );
            let named = if service == "svc-token" {
                "may not call post"
            } else {
                recipe
            };
            assert!(
                s(&err, "message").contains(named),
                "{recipe} {service}: {}",
                err.compact()
            );
            assert_eq!(total(&k), before, "{recipe} {service}");
        }
    }
}

#[test]
fn key_required_dual_refuses_a_shared_secret_buyback_and_counts_it() {
    for recipe in BUYBACK {
        let Some(db) = migrated() else { return };
        let k = kit(&db, Some(Mode::Dual), &["svc-trade"]);
        buyback_book(&k, "bind", recipe);
        let before = total(&k);
        refused(
            k.shared("svc-trade", "/trpc/post", &buyback_body("bind", recipe)),
            401,
            CALLER_UNBOUND,
        );
        assert_eq!(total(&k), before, "{recipe}");
        assert_eq!(
            counts(&k),
            [
                ("recipe", "svc-trade".to_owned(), 1),
                ("unbound", "svc-trade".to_owned(), 1)
            ],
            "{recipe}"
        );
    }
}

const CALLERS: [&str; 5] = [
    "svc-trade",
    "svc-campaigns",
    "svc-agents",
    "svc-bank",
    "svc-edge",
];

fn bound(mode: Option<Mode>) -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = kit(&db, mode, &CALLERS);
    k.engine(&fx(&["callerBinding", "funded"]));
    k.engine(&fx(&["callerBinding", "fundedFees"]));
    Some((db, k))
}

fn cb(name: &str) -> Json {
    fx(&["callerBinding", name])
}

#[test]
fn binding_posts_an_allowed_pair_signed_by_that_services_own_key_and_refuses_another_service_in_both_modes()
 {
    for mode in [Mode::Dual, Mode::Keypair] {
        let Some((_db, k)) = bound(Some(mode)) else {
            return;
        };
        let body = cb("budgetFund");
        booked(k.keyed("svc-trade", "/trpc/post", &body));
        assert_eq!(k.rows(&s(&body, "idempotencyKey")), 1);
        assert!(counts(&k).is_empty(), "{mode:?}: {:?}", counts(&k));

        let Some((_db, k)) = bound(Some(mode)) else {
            return;
        };
        refused(
            k.keyed("svc-campaigns", "/trpc/post", &body),
            403,
            CALLER_FORBIDDEN,
        );
        assert!(k.tx(&s(&body, "idempotencyKey")).is_none(), "{mode:?}");
    }
}

#[test]
fn binding_refuses_a_spoofed_module_on_a_body_the_caller_is_otherwise_allowed_to_shape() {
    let Some((_db, k)) = bound(Some(Mode::Keypair)) else {
        return;
    };
    let body = cb("chargeEarnTrade");
    let err = refused(
        k.keyed("svc-agents", "/trpc/post", &body),
        403,
        CALLER_FORBIDDEN,
    );
    assert!(
        s(&err, "message").contains("module trade"),
        "{}",
        err.compact()
    );
    assert!(k.tx(&s(&body, "idempotencyKey")).is_none());
}

#[test]
fn binding_keypair_refuses_the_shared_secret_before_anything_is_judged() {
    let Some((_db, k)) = bound(Some(Mode::Keypair)) else {
        return;
    };
    let body = cb("budgetFund");
    refused(
        k.shared("svc-trade", "/trpc/post", &body),
        401,
        UNAUTHENTICATED,
    );
    assert!(k.tx(&s(&body, "idempotencyKey")).is_none());
    assert!(counts(&k).is_empty(), "{:?}", counts(&k));
}

#[test]
fn binding_does_not_fall_back_to_the_shared_secret_when_a_key_signed_call_fails() {
    let Some((_db, k)) = bound(Some(Mode::Dual)) else {
        return;
    };
    let body = cb("budgetFund");
    let text = body.compact();
    let mut headers = k.keyed_headers("svc-trade", "/trpc/post", &text, "svc-bank");
    headers.extend(legacy_headers("svc-trade", SECRET, &text, system_seconds()).unwrap());
    let (status, res) = k.send_with("/trpc/post", &text, &headers);
    assert_eq!(status, 401, "{}", res.compact());
    assert!(k.tx(&s(&body, "idempotencyKey")).is_none());
}

#[test]
fn binding_refuses_a_replay_of_the_same_signed_post() {
    let Some((_db, k)) = bound(Some(Mode::Keypair)) else {
        return;
    };
    let body = cb("budgetFund");
    let text = body.compact();
    let headers = k.keyed_headers("svc-trade", "/trpc/post", &text, "svc-ledger");
    booked(k.send_with("/trpc/post", &text, &headers));
    refused(
        k.send_with("/trpc/post", &text, &headers),
        401,
        UNAUTHENTICATED,
    );
    assert_eq!(k.rows(&s(&body, "idempotencyKey")), 1);
}

#[test]
fn binding_refuses_a_call_signed_for_another_audience() {
    let Some((_db, k)) = bound(Some(Mode::Keypair)) else {
        return;
    };
    let body = cb("budgetFund");
    let text = body.compact();
    let headers = k.keyed_headers("svc-trade", "/trpc/post", &text, "svc-bank");
    let (status, res) = k.send_with("/trpc/post", &text, &headers);
    assert_eq!(status, 401, "{}", res.compact());
    assert!(k.tx(&s(&body, "idempotencyKey")).is_none());
}

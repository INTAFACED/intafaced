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
use support::door::{Kit, SECRET, Setup, fx, migrated};
use svc_ledger::errors::{CALLER_FORBIDDEN, UNAUTHENTICATED};

const WARNING: &str = "ledger caller binding violation";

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
    Kit::new(db, &Setup { mode, services })
}

fn warnings(k: &Kit) -> usize {
    k.log.text().matches(WARNING).count()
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

#[test]
fn svc_ops_reads_a_booked_key_back_but_may_not_post_and_balance_and_history_refuse_it() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, Some(Mode::Keypair), &["svc-ops"]);
    let funded = cb("funded");
    k.engine(&funded);
    let key = s(&funded, "idempotencyKey");

    let read = booked(k.keyed(
        "svc-ops",
        "/trpc/txByKey",
        &Json::obj([("idempotencyKey", Json::str(key.clone()))]),
    ));
    assert!(
        read.compact().contains(&k.tx(&key).unwrap().0),
        "{}",
        read.compact()
    );

    let before = total(&k);
    let deposit = fx(&["staffHold", "deposit"]);
    refused(
        k.keyed("svc-ops", "/trpc/post", &deposit),
        403,
        CALLER_FORBIDDEN,
    );
    assert!(k.tx(&s(&deposit, "idempotencyKey")).is_none());
    assert_eq!(total(&k), before);

    for door in ["balance", "balances", "history", "historyPage"] {
        refused(
            k.keyed(
                "svc-ops",
                &format!("/trpc/{door}"),
                &fx(&["staffHold", "read"]),
            ),
            403,
            CALLER_FORBIDDEN,
        );
    }
    assert_eq!(total(&k), before);
}

const CALLERS: [&str; 3] = ["svc-trade", "svc-agents", "svc-edge"];

fn bound(mode: Option<Mode>) -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = kit(&db, mode, &CALLERS);
    k.engine(&fx(&["callerBinding", "funded"]));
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
        let body = cb("builderFeeEarn");
        booked(k.keyed("svc-trade", "/trpc/post", &body));
        assert_eq!(k.rows(&s(&body, "idempotencyKey")), 1);
        assert!(counts(&k).is_empty(), "{mode:?}: {:?}", counts(&k));

        let Some((_db, k)) = bound(Some(mode)) else {
            return;
        };
        refused(
            k.keyed("svc-agents", "/trpc/post", &body),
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
    let mut pairs = match cb("builderFeeEarn") {
        Json::Object(p) => p,
        other => panic!("expected object, got {other:?}"),
    };
    for (key, value) in &mut pairs {
        if key == "module" {
            *value = Json::str("agents");
        }
    }
    let body = Json::Object(pairs);
    let err = refused(
        k.keyed("svc-trade", "/trpc/post", &body),
        403,
        CALLER_FORBIDDEN,
    );
    assert!(
        s(&err, "message").contains("module agents"),
        "{}",
        err.compact()
    );
    assert!(k.tx(&s(&body, "idempotencyKey")).is_none());
}

#[test]
fn binding_refuses_svc_agents_on_historical_charge_earn_agents_after_removal() {
    let Some((_db, k)) = bound(Some(Mode::Keypair)) else {
        return;
    };
    let body = cb("chargeEarnAgents");
    refused(
        k.keyed("svc-agents", "/trpc/post", &body),
        403,
        CALLER_FORBIDDEN,
    );
    assert!(k.tx(&s(&body, "idempotencyKey")).is_none());
}

#[test]
fn binding_counts_and_logs_an_off_list_key_signed_post_and_refuses_it_in_dual_mode_too() {
    let Some((_db, k)) = bound(Some(Mode::Dual)) else {
        return;
    };
    let body = cb("chargeEarnAgents");
    refused(
        k.keyed("svc-trade", "/trpc/post", &body),
        403,
        CALLER_FORBIDDEN,
    );
    assert!(k.tx(&s(&body, "idempotencyKey")).is_none());
    assert_eq!(
        counts(&k).iter().map(|c| c.2).sum::<u64>(),
        1,
        "{:?}",
        counts(&k)
    );
    assert_eq!(warnings(&k), 1, "{}", k.log.text());
}

#[test]
fn binding_keypair_refuses_the_shared_secret_before_anything_is_judged() {
    let Some((_db, k)) = bound(Some(Mode::Keypair)) else {
        return;
    };
    let body = cb("builderFeeEarn");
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
    let body = cb("builderFeeEarn");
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
    let body = cb("builderFeeEarn");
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
    let body = cb("builderFeeEarn");
    let text = body.compact();
    let headers = k.keyed_headers("svc-trade", "/trpc/post", &text, "svc-bank");
    let (status, res) = k.send_with("/trpc/post", &text, &headers);
    assert_eq!(status, 401, "{}", res.compact());
    assert!(k.tx(&s(&body, "idempotencyKey")).is_none());
}

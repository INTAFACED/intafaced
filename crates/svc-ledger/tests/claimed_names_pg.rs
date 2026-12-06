//! A service calling under the shared secret (`S2S_AUTH_MODE` unset or `off`) in production posture: the name it claims
//! is held to that service's door callers and recipe grants, as a key-signed service is. On a real Postgres, through
//! the Rust door, each case in its own throwaway database (`support`). Without a URL it skips; with
//! `REQUIRE_POSTGRES=1` it fails.
//!
//! The cases: a service posting a recipe it holds no grant for is refused and nothing is booked; a service other than
//! svc-ops calling `operatorReverse` is refused and nothing is reversed; svc-ops' own reversal and a granted post still
//! go through; outside production posture (local and test stacks) the same shared-secret post is still served, only
//! counted. TEST amounts only.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use service_kit::json::Json;
use support::TestDb;
use support::door::{Kit, Setup, migrated};
use svc_ledger::errors::CALLER_FORBIDDEN;

const SEED_KEY: &str = "test:claimed-names:seed-1";

/// No per-service keys: every caller signs with the shared secret, as a launch with S2S off runs.
const SHARED_ONLY: Setup<'static> = Setup {
    mode: None,
    services: &[],
    custody_on: false,
};

fn production() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::production(&db, &SHARED_ONLY);
    Some((db, k))
}

fn local() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::new(&db, &SHARED_ONLY);
    Some((db, k))
}

fn account(owner_type: &str, owner_id: &str, asset: &str) -> Json {
    Json::obj([
        ("ownerType", Json::str(owner_type)),
        ("ownerId", Json::str(owner_id)),
        ("assetId", Json::str(asset)),
        ("kind", Json::str("available")),
    ])
}

fn leg(account: Json, direction: &str, amount: &str) -> Json {
    Json::obj([
        ("account", account),
        ("direction", Json::str(direction)),
        ("amount", Json::str(amount)),
    ])
}

/// TEST value into the trade fee pot, booked by the engine itself (no caller), so a sweep has something to move.
fn seed(k: &Kit) -> String {
    k.engine(&Json::obj([
        ("idempotencyKey", Json::str(SEED_KEY)),
        ("module", Json::str("ledger")),
        ("reason", Json::str("test.seed")),
        (
            "entries",
            Json::Array(vec![
                leg(
                    account("treasury", "rail:local-test", "USDT"),
                    "credit",
                    "5",
                ),
                leg(account("house", "fees:trade", "USDT"), "debit", "5"),
            ]),
        ),
    ]));
    k.tx(SEED_KEY).unwrap().0
}

/// `sweepFeesToRewards` (module `token`): granted to svc-token, never to svc-mining-pool (`rewardPay` only).
fn sweep(key: &str) -> Json {
    Json::obj([
        ("idempotencyKey", Json::str(key)),
        ("module", Json::str("token")),
        ("reason", Json::str("token.fee.swept")),
        (
            "entries",
            Json::Array(vec![
                leg(account("house", "fees:trade", "USDT"), "credit", "1"),
                leg(account("house", "rewards-engine", "USDT"), "debit", "1"),
            ]),
        ),
    ])
}

fn reverse(k: &Kit, caller: &str, original: &str) -> (u16, Json) {
    k.shared(
        caller,
        "/trpc/operatorReverse",
        &Json::obj([
            ("originalTxId", Json::str(original)),
            ("ordinal", Json::str("1")),
            ("reason", Json::str("LOCAL TEST booked to the wrong pot")),
            ("caseRef", Json::str("case-1")),
        ]),
    )
}

fn code(j: &Json) -> String {
    match j.get("code") {
        Some(Json::String(v)) => v.clone(),
        _ => String::new(),
    }
}

#[test]
fn a_shared_secret_caller_posting_a_recipe_it_holds_no_grant_for_is_refused() {
    let Some((_db, k)) = production() else { return };
    seed(&k);
    let (status, body) = k.shared(
        "svc-mining-pool",
        "/trpc/post",
        &sweep("test:claimed-names:sweep-1"),
    );
    assert_eq!(status, 403, "{}", body.compact());
    assert_eq!(code(&body), CALLER_FORBIDDEN);
    assert!(
        k.tx("test:claimed-names:sweep-1").is_none(),
        "nothing booked"
    );
    assert_eq!(k.bal(&account("house", "fees:trade", "USDT")), "5");
}

#[test]
fn the_service_that_holds_the_grant_still_posts_it_under_the_shared_secret() {
    let Some((_db, k)) = production() else { return };
    seed(&k);
    let (status, body) = k.shared(
        "svc-token",
        "/trpc/post",
        &sweep("test:claimed-names:sweep-2"),
    );
    assert_eq!(status, 200, "{}", body.compact());
    assert!(k.tx("test:claimed-names:sweep-2").is_some());
}

#[test]
fn a_shared_secret_caller_other_than_svc_ops_may_not_reverse() {
    let Some((_db, k)) = production() else { return };
    let original = seed(&k);
    let (status, body) = reverse(&k, "svc-mining-pool", &original);
    assert_eq!(status, 403, "{}", body.compact());
    assert_eq!(code(&body), CALLER_FORBIDDEN);
    assert!(k.tx(&format!("ops:reversal:{original}:1")).is_none());
    assert_eq!(k.bal(&account("house", "fees:trade", "USDT")), "5");
}

#[test]
fn svc_ops_still_reverses_under_the_shared_secret() {
    let Some((_db, k)) = production() else { return };
    let original = seed(&k);
    let (status, body) = reverse(&k, "svc-ops", &original);
    assert_eq!(status, 200, "{}", body.compact());
    assert_eq!(k.bal(&account("house", "fees:trade", "USDT")), "0");
}

#[test]
fn outside_production_posture_the_shared_secret_post_is_still_served_and_counted() {
    let Some((_db, k)) = local() else { return };
    seed(&k);
    let (status, body) = k.shared(
        "svc-mining-pool",
        "/trpc/post",
        &sweep("test:claimed-names:sweep-3"),
    );
    assert_eq!(status, 200, "{}", body.compact());
    assert!(k.tx("test:claimed-names:sweep-3").is_some());
    let (status, body) = reverse(&k, "svc-mining-pool", &k.tx(SEED_KEY).unwrap().0);
    assert_ne!(code(&body), CALLER_FORBIDDEN, "{status} {}", body.compact());
}

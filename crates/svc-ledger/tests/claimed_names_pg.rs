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

const SHARED_ONLY: Setup<'static> = Setup {
    mode: None,
    services: &[],
};

fn production() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = Kit::production(&db, &SHARED_ONLY);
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

fn builder_fee_earn(fill_id: &str) -> Json {
    Json::obj([
        (
            "idempotencyKey",
            Json::str(format!(
                "builder-fee:test-venue:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:{fill_id}"
            )),
        ),
        ("module", Json::str("trade")),
        ("reason", Json::str("trade.builder_fee.earned")),
        (
            "meta",
            Json::obj([
                ("venueId", Json::str("test-venue")),
                (
                    "venueAccount",
                    Json::str("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
                ),
                ("fillId", Json::str(fill_id)),
                ("userId", Json::str("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")),
            ]),
        ),
        (
            "entries",
            Json::Array(vec![
                leg(account("house", "fees:builder", "USDT"), "debit", "1"),
                leg(
                    account("treasury", "venue-builder-fee:test-venue", "USDT"),
                    "credit",
                    "1",
                ),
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
    let key = "builder-fee:test-venue:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:claimed-1";
    let (status, body) = k.shared("svc-agents", "/trpc/post", &builder_fee_earn("claimed-1"));
    assert_eq!(status, 403, "{}", body.compact());
    assert_eq!(code(&body), CALLER_FORBIDDEN);
    assert!(k.tx(key).is_none(), "nothing booked");
    assert_eq!(k.bal(&account("house", "fees:builder", "USDT")), "0");
    let (status, body) = k.shared(
        "svc-campaigns",
        "/trpc/post",
        &builder_fee_earn("claimed-1"),
    );
    assert_eq!(status, 403, "{}", body.compact());
    assert_eq!(code(&body), CALLER_FORBIDDEN);
    assert!(k.tx(key).is_none(), "nothing booked");
}

#[test]
fn a_claimed_agents_name_cannot_post_its_former_charge() {
    let Some((_db, k)) = production() else { return };
    let charge = support::door::fx(&["callerBinding", "chargeEarnAgents"]);
    let (status, body) = k.shared("svc-agents", "/trpc/post", &charge);
    assert_eq!(
        (status, code(&body).as_str()),
        (403, CALLER_FORBIDDEN),
        "{}",
        body.compact()
    );
    assert!(k.tx("charge:earned:agents:sale-bind").is_none());
}

#[test]
fn the_service_that_holds_the_grant_still_posts_it_under_the_shared_secret() {
    let Some((_db, k)) = production() else { return };
    let key = "builder-fee:test-venue:0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:claimed-2";
    let (status, body) = k.shared("svc-trade", "/trpc/post", &builder_fee_earn("claimed-2"));
    assert_eq!(status, 200, "{}", body.compact());
    assert!(k.tx(key).is_some());
}

#[test]
fn a_shared_secret_caller_other_than_svc_ops_may_not_reverse() {
    let Some((_db, k)) = production() else { return };
    let original = seed(&k);
    let (status, body) = reverse(&k, "svc-p2p", &original);
    assert_eq!(status, 403, "{}", body.compact());
    assert_eq!(code(&body), CALLER_FORBIDDEN);
    assert!(k.tx(&format!("ops:reversal:{original}:1")).is_none());
    assert_eq!(k.bal(&account("house", "fees:trade", "USDT")), "5");
}

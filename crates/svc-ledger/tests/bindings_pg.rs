#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;
use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use support::TestDb;
use support::door::{Kit, Setup, fx, fx_list, migrated};
use svc_ledger::errors::CUSTODY_LAYER_OFF;
use svc_ledger::posting::bindings::CAMPAIGN_LOCK_UNBOUND;

fn amt(text: &str) -> Amount {
    parse_amount(text).unwrap()
}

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

fn refused((status, body): (u16, Json), code: &str) {
    assert_ne!(status, 200, "booked, expected {code}: {}", body.compact());
    assert_eq!(
        body.get("code"),
        Some(&Json::str(code)),
        "{}",
        body.compact()
    );
}

fn plain(db: &TestDb) -> Kit {
    Kit::new(
        db,
        &Setup {
            mode: None,
            services: &[],
        },
    )
}

fn cl(name: &str) -> Json {
    fx(&["campaignLock", name])
}

fn campaign_book() -> Option<(TestDb, Kit)> {
    let db = migrated()?;
    let k = plain(&db);
    for p in fx_list(&["campaignLock", "setup"]) {
        k.engine(&p);
    }
    booked(k.direct(&cl("lock0")));
    Some((db, k))
}

fn cl_account(name: &str) -> Json {
    fx(&["campaignLock", "accounts", name])
}

#[test]
fn campaign_an_unlock_would_pay_a_customer_so_it_is_refused_and_the_lock_can_still_be_forfeited() {
    let Some((_db, k)) = campaign_book() else {
        return;
    };
    booked(k.direct(&cl("lock1")));
    refused(k.direct(&cl("unlock1")), CUSTODY_LAYER_OFF);
    assert_eq!(k.bal(&cl_account("customer")), "0");
    assert_eq!(k.bal(&cl_account("pot1")), "100");
    booked(k.direct(&cl("forfeit1")));
    assert_eq!(k.bal(&cl_account("pot1")), "0");
}

#[test]
fn campaign_forfeits_the_whole_lock_back_to_the_rewards_engine_once() {
    let Some((_db, k)) = campaign_book() else {
        return;
    };
    booked(k.direct(&cl("lock2")));
    let before = k.bal(&cl_account("engine"));
    booked(k.direct(&cl("forfeit2")));
    assert_eq!(
        amt(&k.bal(&cl_account("engine"))) - amt(&before),
        amt("100")
    );
    let again = booked(k.direct(&cl("forfeit2")));
    assert_eq!(
        s(&again, "txId"),
        k.tx(&s(&cl("forfeit2"), "idempotencyKey")).unwrap().0
    );
}

#[test]
fn campaign_refuses_a_forfeit_for_a_reward_that_was_never_locked_although_another_pot_could_pay_it()
{
    let Some((_db, k)) = campaign_book() else {
        return;
    };
    refused(k.direct(&cl("forfeit1")), CAMPAIGN_LOCK_UNBOUND);
    assert_eq!(k.bal(&cl_account("pot0")), "500");
}

#[test]
fn campaign_refuses_a_partial_forfeit_so_no_remainder_is_left() {
    let Some((_db, k)) = campaign_book() else {
        return;
    };
    booked(k.direct(&cl("lock4")));
    refused(k.direct(&cl("forfeit4Part")), CAMPAIGN_LOCK_UNBOUND);
    assert_eq!(k.bal(&cl_account("pot4")), "300");
}

#[test]
fn campaign_refuses_a_key_or_a_meta_that_names_another_reward() {
    let Some((_db, k)) = campaign_book() else {
        return;
    };
    booked(k.direct(&cl("lock6")));
    refused(k.direct(&cl("forfeit6KeyOf0")), CAMPAIGN_LOCK_UNBOUND);
    refused(k.direct(&cl("forfeit6MetaOf0")), CAMPAIGN_LOCK_UNBOUND);
    refused(k.direct(&cl("lock7KeyOf8")), CAMPAIGN_LOCK_UNBOUND);
}

#[test]
fn campaign_refuses_to_lock_a_reward_reward_pay_already_paid() {
    let Some((_db, k)) = campaign_book() else {
        return;
    };
    k.engine(&cl("rewardPay9"));
    refused(k.direct(&cl("lock9")), CAMPAIGN_LOCK_UNBOUND);
    assert!(k.tx(&s(&fx(&["campaignLock", "keys"]), "lock9")).is_none());
}

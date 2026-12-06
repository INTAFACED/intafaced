//! A post that waited in the ledger's queue past the callers' in-flight wait books nothing (intafaced#12375).
//!
//! svc-trade deletes a pending order with no hold `HOLD_UNKNOWN_IN_FLIGHT_BOUND_SECONDS` (7 minutes) after its last hold
//! attempt (`services/svc-trade/src/spot/hold-outcome.ts`), and svc-bank and svc-pay wait the same 7 minutes before they
//! treat an absent key as dead. That wait is only safe if the ledger refuses a post that lands after it. Here a hold is
//! queued behind the chain-tip lock, as it is when the ledger is backed up; the door's clock runs eight minutes behind
//! the database's, so the signature it accepted was made eight minutes before the post reaches the lock (no test waits
//! eight real minutes). Without the ledger's refusal the hold commits: money held for an order svc-trade has deleted,
//! and nothing ever releases it.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use crate::support;

use service_kit::json::Json;
use service_kit::s2s::system_seconds;
use support::TestDb;
use support::door::{Kit, Setup, fx, migrated};

/// Eight minutes: past the callers' 7-minute wait.
const QUEUED_SECONDS: i64 = 8 * 60;

fn eight_minutes_ago() -> i64 {
    system_seconds() - QUEUED_SECONDS
}

fn kit(db: &TestDb, clock: fn() -> i64) -> Kit {
    Kit::with_clock(
        db,
        &Setup {
            mode: None,
            services: &[],
            custody_on: true,
        },
        clock,
    )
}

fn user_account(kind: &str, purpose: Option<&str>) -> Json {
    Json::Object(
        [
            ("ownerType", "user"),
            ("ownerId", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
            ("assetId", "USDT"),
            ("kind", kind),
        ]
        .into_iter()
        .chain(purpose.map(|p| ("purpose", p)))
        .map(|(k, v)| (k.to_owned(), Json::str(v)))
        .collect(),
    )
}

/// Holds the chain-tip lock in its own transaction until `release` is sent: every post queues behind it.
fn hold_the_lock(url: String) -> (mpsc::Sender<()>, thread::JoinHandle<()>) {
    let (locked_tx, locked_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let holder = thread::spawn(move || {
        let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
        let mut tx = c.transaction().unwrap();
        tx.query(
            "SELECT 1 FROM ledger.chain_tip WHERE id = true FOR UPDATE",
            &[],
        )
        .unwrap();
        locked_tx.send(()).unwrap();
        release_rx.recv().unwrap();
        tx.commit().unwrap();
    });
    locked_rx.recv().unwrap();
    (release_tx, holder)
}

/// Releases the lock `then` after the post is waiting on it; answers whether it ever waited.
fn release_when_queued(
    url: String,
    release: mpsc::Sender<()>,
    then: Duration,
) -> thread::JoinHandle<bool> {
    thread::spawn(move || {
        let mut c = postgres::Client::connect(&url, postgres::NoTls).unwrap();
        let mut waited = false;
        for _ in 0..200 {
            let waiting: i64 = c
                .query_one(
                    "SELECT count(*) FROM pg_stat_activity
                      WHERE datname = current_database() AND wait_event_type = 'Lock'
                        AND query LIKE '%chain_tip%FOR UPDATE%'",
                    &[],
                )
                .unwrap()
                .get(0);
            if waiting > 0 {
                waited = true;
                break;
            }
            thread::sleep(Duration::from_millis(25));
        }
        thread::sleep(then);
        release.send(()).unwrap();
        waited
    })
}

/// The post, sent while the lock is held, answered once it has waited on the lock and then `then` more.
fn queued_for(k: &Kit, body: &Json, signed_at: i64, then: Duration) -> (u16, Json) {
    let (release, holder) = hold_the_lock(k.url());
    let releaser = release_when_queued(k.url(), release, then);
    let answer = k.shared_at("svc-trade", "/trpc/post", body, signed_at);
    let waited = releaser.join().unwrap();
    holder.join().unwrap();
    assert!(waited, "the post never waited on the chain-tip lock");
    answer
}

fn queued(k: &Kit, body: &Json, signed_at: i64) -> (u16, Json) {
    queued_for(k, body, signed_at, Duration::ZERO)
}

fn refused_post_expired((status, body): (u16, Json)) {
    assert_eq!(status, 503, "{}", body.compact());
    assert_eq!(
        body.get("code"),
        Some(&Json::str("ledger.writes_blocked_post_expired")),
        "{}",
        body.compact()
    );
}

fn nothing_held(k: &Kit) {
    assert!(k.tx("order.hold:order-bind").is_none());
    assert_eq!(k.bal(&user_account("available", None)), "100");
    assert_eq!(k.bal(&user_account("hold", Some("order:order-bind"))), "0");
}

#[test]
fn an_order_hold_queued_past_the_wait_is_refused_and_holds_nothing() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, eight_minutes_ago);
    k.engine(&fx(&["callerBinding", "funded"]));
    let hold = fx(&["callerBinding", "orderHold"]);

    refused_post_expired(queued(&k, &hold, eight_minutes_ago()));
    // Nothing is held for the order svc-trade has deleted: the customer's 100 USDT stays available.
    nothing_held(&k);
}

#[test]
fn an_order_hold_queued_briefly_still_books() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, system_seconds);
    k.engine(&fx(&["callerBinding", "funded"]));
    let hold = fx(&["callerBinding", "orderHold"]);

    let (status, body) = queued(&k, &hold, system_seconds());

    assert_eq!(status, 200, "{}", body.compact());
    assert!(k.tx("order.hold:order-bind").is_some());
    assert_eq!(k.bal(&user_account("available", None)), "90");
    assert_eq!(k.bal(&user_account("hold", Some("order:order-bind"))), "10");
}

#[test]
fn a_retry_of_a_hold_that_already_booked_gets_it_back_however_old_its_signature() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, eight_minutes_ago);
    k.engine(&fx(&["callerBinding", "funded"]));
    let hold = fx(&["callerBinding", "orderHold"]);
    k.engine(&hold);
    let (booked_id, _) = k.tx("order.hold:order-bind").unwrap();

    let (status, body) = k.shared_at("svc-trade", "/trpc/post", &hold, eight_minutes_ago());

    assert_eq!(status, 200, "{}", body.compact());
    assert_eq!(body.get("txId"), Some(&Json::str(booked_id)));
    assert_eq!(k.rows("order.hold:order-bind"), 1);
}

/// Signed 297 s before it reached the door, so fresh enough there and at the lock's grant if it were checked then; it
/// waits on the lock 4 s more, and is past the 300 s bound by the time it would commit.
fn just_inside_the_door() -> i64 {
    system_seconds() - 297
}

#[test]
fn an_order_hold_fresh_when_it_arrives_but_past_the_bound_by_its_commit_is_refused() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, system_seconds);
    k.engine(&fx(&["callerBinding", "funded"]));
    let hold = fx(&["callerBinding", "orderHold"]);

    refused_post_expired(queued_for(
        &k,
        &hold,
        just_inside_the_door(),
        Duration::from_secs(4),
    ));
    nothing_held(&k);
}

#[test]
fn an_order_hold_signed_on_a_clock_running_ahead_is_refused() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, system_seconds);
    k.engine(&fx(&["callerBinding", "funded"]));
    let hold = fx(&["callerBinding", "orderHold"]);

    // The door accepts a shared-secret signature up to 300 s ahead; the ledger allows 30 s.
    refused_post_expired(k.shared_at("svc-trade", "/trpc/post", &hold, system_seconds() + 60));
    nothing_held(&k);
}

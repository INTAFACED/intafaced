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
        },
        clock,
    )
}

fn usdt(owner_type: &str, owner_id: &str) -> Json {
    Json::Object(
        [
            ("ownerType", owner_type),
            ("ownerId", owner_id),
            ("assetId", "USDT"),
            ("kind", "available"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_owned(), Json::str(v)))
        .collect(),
    )
}

fn fees() -> Json {
    usdt("house", "fees:builder")
}

fn budget() -> Json {
    usdt("module", "trade:fee-share-budget:test-venue")
}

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

fn queued_for(k: &Kit, body: &Json, signed_at: i64, then: Duration) -> (u16, Json) {
    let (release, holder) = hold_the_lock(k.url());
    let releaser = release_when_queued(k.url(), release, then);
    let answer = k.shared_at("svc-trade", "/trpc/post", body, signed_at);
    let waited = releaser.join().unwrap();
    holder.join().unwrap();
    assert!(waited, "the post never waited on the chain-tip lock");
    answer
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

fn nothing_booked(k: &Kit) {
    assert!(
        k.tx("fee-share:budget-fund:test-venue:claim-bind")
            .is_none()
    );
    assert_eq!(k.bal(&fees()), "100");
    assert_eq!(k.bal(&budget()), "0");
}

#[test]
fn a_retry_of_a_booking_that_already_booked_gets_it_back_however_old_its_signature() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, eight_minutes_ago);
    k.engine(&fx(&["callerBinding", "funded"]));
    let fund = fx(&["callerBinding", "budgetFund"]);
    k.engine(&fund);
    let (booked_id, _) = k.tx("fee-share:budget-fund:test-venue:claim-bind").unwrap();

    let (status, body) = k.shared_at("svc-trade", "/trpc/post", &fund, eight_minutes_ago());

    assert_eq!(status, 200, "{}", body.compact());
    assert_eq!(body.get("txId"), Some(&Json::str(booked_id)));
    assert_eq!(k.rows("fee-share:budget-fund:test-venue:claim-bind"), 1);
}

fn just_inside_the_door() -> i64 {
    system_seconds() - 297
}

#[test]
fn a_booking_fresh_when_it_arrives_but_past_the_bound_by_its_commit_is_refused() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, system_seconds);
    k.engine(&fx(&["callerBinding", "funded"]));
    let fund = fx(&["callerBinding", "budgetFund"]);

    refused_post_expired(queued_for(
        &k,
        &fund,
        just_inside_the_door(),
        Duration::from_secs(4),
    ));
    nothing_booked(&k);
}

#[test]
fn a_booking_signed_on_a_clock_running_ahead_is_refused() {
    let Some(db) = migrated() else { return };
    let k = kit(&db, system_seconds);
    k.engine(&fx(&["callerBinding", "funded"]));
    let fund = fx(&["callerBinding", "budgetFund"]);

    refused_post_expired(k.shared_at("svc-trade", "/trpc/post", &fund, system_seconds() + 60));
    nothing_booked(&k);
}

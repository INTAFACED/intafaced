#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use service_kit::time::Instant;
use svc_bank::door::{self};
use svc_bank::errors::Refusal;
use svc_bank::transfers::terms::{self, TermsRow};

use support::TestDb;

const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn now() -> Instant {
    door::system_now()
}

fn text(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

fn code_of(r: Refusal) -> String {
    match r {
        Refusal::Bank(e) => e.row.code.to_owned(),
        other => panic!("not a bank refusal: {other:?}"),
    }
}

fn tdb() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

fn publish_usdt(db: &TestDb) {
    db.client()
        .batch_execute(
            "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) VALUES ('USDT', 25, 100, 0)",
        )
        .unwrap();
}

fn stored(db: &TestDb) -> Vec<(String, String, String, String)> {
    db.client()
        .query(
            "SELECT asset_id, per_transfer_limit::text, daily_limit::text, fee::text FROM bank.personal_transfer_terms ORDER BY asset_id",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3)))
        .collect()
}

fn row(per: &str, daily: &str, fee: &str) -> TermsRow {
    TermsRow {
        per_transfer_limit: amt(per),
        daily_limit: amt(daily),
        fee: amt(fee),
    }
}

#[test]
fn publishes_the_figures_and_the_send_path_enforces_them() {
    let Some(db) = tdb() else { return };
    let mut c = db.client();
    let published = terms::publish(&mut c, "USDT", row("250", "1000", "0")).unwrap();
    let f = Json::Object(published.fields());
    assert_eq!(text(&f, "perTransferLimit"), "250");
    assert_eq!(text(&f, "dailyLimit"), "1000");
    assert_eq!(text(&f, "fee"), "0");
    let q = terms::quote(&mut c, ADA, "USDT", amt("10"), now())
        .unwrap()
        .json(None);
    assert_eq!(text(&q, "perTransferLimit"), "250");
    assert_eq!(text(&q, "dailyLimit"), "1000");
    assert_eq!(text(&q, "fee"), "0");
    let over = terms::assert_within_terms(&mut c, ADA, "USDT", amt("250.01"), now()).unwrap_err();
    assert_eq!(code_of(over), "bank.personal_transfer_limit_exceeded");
    terms::assert_within_terms(&mut c, ADA, "USDT", amt("250"), now()).unwrap();
}

#[test]
fn publishing_again_replaces_the_figures_for_that_asset_only() {
    let Some(db) = tdb() else { return };
    let mut c = db.client();
    terms::publish(&mut c, "USDT", row("250", "1000", "0")).unwrap();
    terms::publish(&mut c, "USDC", row("5", "5", "0")).unwrap();
    terms::publish(&mut c, "USDT", row("100", "1000", "0")).unwrap();
    let z = |n: &str| format!("{n}.000000000000000000");
    assert_eq!(
        stored(&db),
        vec![
            ("USDC".to_owned(), z("5"), z("5"), z("0")),
            ("USDT".to_owned(), z("100"), z("1000"), z("0")),
        ]
    );
}

#[test]
fn the_daily_limit_counts_what_was_posted_today_and_a_fresh_reservation_and_a_quote_leaves_out_a_stale_one()
 {
    let Some(db) = tdb() else { return };
    let mut c = db.client();
    publish_usdt(&db);
    let at = now();
    let insert = |c: &mut postgres::Client, id: &str, amount: &str, status: &str, ago_ms: i64| {
        c.execute(
            "INSERT INTO bank.personal_transfers (transfer_id, ledger_tx_id, from_user_id, from_space_id, to_user_id, asset_id, amount, status, created_at)
             VALUES ($1, CASE WHEN $5 = 'posted' THEN 'tx-' || $1 END, $2, gen_random_uuid(), $3, 'USDT', $4::text::numeric, $5,
                     timestamptz 'epoch' + $6::int8 * interval '1 millisecond')",
            &[&id, &ADA, &BOB, &amount, &status, &(at.0 - ago_ms)],
        )
        .unwrap();
    };
    let today = at.0 - terms::utc_day_start(at).0;
    let fresh = today.min(60_000) / 2;
    let stale = if today > terms::STALE_RESERVATION_MS + 1_000 {
        Some(terms::STALE_RESERVATION_MS + 500)
    } else {
        None
    };
    insert(&mut c, "spent-posted-1", "20", "posted", fresh);
    insert(&mut c, "spent-reserved-1", "30", "reserved", fresh);
    if let Some(ago) = stale {
        insert(&mut c, "spent-stale-1", "40", "reserved", ago);
    }
    let start = terms::utc_day_start(at);
    let send_view = terms::spent_today(&mut c, ADA, "USDT", start, start).unwrap();
    assert_eq!(send_view, amt(if stale.is_some() { "90" } else { "50" }));
    let q = terms::quote(&mut c, ADA, "USDT", amt("10"), at).unwrap();
    assert_eq!(q.spent_today, amt("50"));
    assert_eq!(q.remaining_today, amt("50"));
    let over = terms::assert_within_terms(&mut c, ADA, "USDT", amt("25"), at);
    if stale.is_some() {
        assert_eq!(
            code_of(over.unwrap_err()),
            "bank.personal_transfer_daily_limit_exceeded"
        );
    } else {
        over.unwrap();
    }
}

#[test]
fn quote_and_send_share_the_same_window_across_midnight() {
    let Some(db) = tdb() else { return };
    let mut c = db.client();
    publish_usdt(&db);
    let at = Instant(terms::utc_day_start(now()).0 + 60_000);
    for (id, age) in [
        ("across-midnight", 120_000_i64),
        ("one-day-old", 86_400_000),
    ] {
        c.execute(
            "INSERT INTO bank.personal_transfers (transfer_id, ledger_tx_id, from_user_id, from_space_id, to_user_id, asset_id, amount, status, created_at)
             VALUES ($1,'tx-' || $1,$2,gen_random_uuid(),$3,'USDT',80,'posted',timestamptz 'epoch' + $4::int8 * interval '1 millisecond')",
            &[&id, &ADA, &BOB, &(at.0 - age)],
        ).unwrap();
    }
    let q = terms::quote(&mut c, ADA, "USDT", amt("21"), at).unwrap();
    assert_eq!(q.remaining_today, amt("20"));
    assert!(!q.within_daily);
    terms::assert_within_terms(&mut c, ADA, "USDT", amt("20"), at).unwrap();
    assert_eq!(
        code_of(terms::assert_within_terms(&mut c, ADA, "USDT", amt("21"), at).unwrap_err()),
        "bank.personal_transfer_daily_limit_exceeded"
    );
}

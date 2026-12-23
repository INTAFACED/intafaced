#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::transfers::terms::{self, TermsRow};

use support::TestDb;

const SECRET: &str = "a-bank-transfers-terms-db-edge-secret-long-00";
const INTERNAL: &str = "a-bank-transfers-terms-db-internal-secret-long";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const CY: &str = "33333333-3333-4333-8333-333333333333";
const REASON: &str = "TEST: paying rent this month";

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn now() -> Instant {
    door::system_now()
}

fn uuid() -> String {
    service_kit::approvals::random_uuid().unwrap()
}

fn door_for(db: &TestDb) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
}

fn person(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str("44444444-4444-4444-8444-444444444444")),
        ("userId", Json::str(user)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

#[derive(Debug, Clone)]
struct Answer(u16, Json);

impl Answer {
    fn ok(&self) -> Json {
        assert_eq!(self.0, 200, "{}", self.1.compact());
        self.1
            .get("result")
            .and_then(|r| r.get("data"))
            .cloned()
            .unwrap_or(Json::Null)
    }
    fn data(&self, key: &str) -> Option<&Json> {
        self.1.get("error").and_then(|e| e.get("data"))?.get(key)
    }
    fn code(&self) -> String {
        match self.data("cause").and_then(|c| c.get("code")) {
            Some(Json::String(c)) => c.clone(),
            _ => panic!("no refusal code: {} {}", self.0, self.1.compact()),
        }
    }
    fn trpc(&self) -> String {
        match self.data("code") {
            Some(Json::String(c)) => c.clone(),
            _ => "ok".to_owned(),
        }
    }
    fn message(&self) -> String {
        match self.1.get("error").and_then(|e| e.get("message")) {
            Some(Json::String(m)) => m.clone(),
            _ => String::new(),
        }
    }
}

fn call(d: &BankDoor, user: &str, scopes: &[&str], path: &str, input: Option<&str>) -> Answer {
    let mut headers = person(user, scopes);
    let (method, url, body) = match door::call(path).map(|c| c.kind) {
        Some(Kind::Query) => (
            "GET",
            match input {
                Some(i) => format!("/trpc/{path}?input={}", encode(i)),
                None => format!("/trpc/{path}"),
            },
            String::new(),
        ),
        _ => (
            "POST",
            format!("/trpc/{path}"),
            input.unwrap_or("").to_owned(),
        ),
    };
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let res = d.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-transfers-terms-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

const RW: &[&str] = &["bank:read", "bank:write"];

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

fn increase(
    d: &BankDoor,
    user: &str,
    id: &str,
    kind: &str,
    requested: &str,
    reason: &str,
) -> Answer {
    call(
        d,
        user,
        RW,
        "limits.requestIncrease",
        Some(
            &Json::obj([
                ("requestId", Json::str(id)),
                ("assetId", Json::str("USDT")),
                ("kind", Json::str(kind)),
                ("requested", Json::str(requested)),
                ("reason", Json::str(reason)),
            ])
            .compact(),
        ),
    )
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
fn refuses_zero_or_inverted_limits_before_spending_the_approval() {
    for (per, daily) in [("0", "1000"), ("250", "0"), ("1001", "1000")] {
        let err = terms::assert_transfer_terms(amt(per), amt(daily)).unwrap_err();
        assert_eq!(code_of(err), "bank.personal_transfer_terms_invalid");
    }
}

#[test]
fn a_send_refuses_while_nothing_is_published_and_while_a_fee_is_published() {
    let Some(db) = tdb() else { return };
    let mut c = db.client();
    let blank = terms::assert_within_terms(&mut c, ADA, "USDT", amt("1"), now()).unwrap_err();
    assert_eq!(code_of(blank), "bank.personal_transfer_terms_unset");
    let unset = terms::quote(&mut c, ADA, "USDT", amt("1"), now()).unwrap_err();
    assert_eq!(code_of(unset), "bank.personal_transfer_terms_unset");
    terms::publish(&mut c, "IFC", row("10", "50", "0.25")).unwrap();
    let fee = terms::assert_within_terms(&mut c, ADA, "IFC", amt("1"), now()).unwrap_err();
    assert_eq!(code_of(fee), "bank.personal_transfer_fee_unwired");
    let q = terms::quote(&mut c, ADA, "IFC", amt("1"), now())
        .unwrap()
        .json(Some(Json::Null));
    assert_eq!(
        q.compact(),
        r#"{"assetId":"IFC","amount":"1","perTransferLimit":"10","dailyLimit":"50","spentToday":"0","remainingToday":"50","fee":"0.25","feeBlocker":"bank.personal_transfer_fee_unwired","networkFee":null,"withinPerTransfer":true,"withinDaily":true}"#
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
fn one_open_request_per_asset_and_kind_a_retry_replays_a_reused_id_with_other_terms_conflicts() {
    let Some(db) = tdb() else { return };
    publish_usdt(&db);
    let d = door_for(&db);
    let id = uuid();
    increase(&d, ADA, &id, "daily", "500", REASON).ok();
    assert_eq!(
        text(
            &increase(&d, ADA, &id, "daily", "500", REASON).ok(),
            "replayed"
        ),
        "true"
    );
    let other = increase(&d, ADA, &id, "daily", "600", REASON);
    assert_eq!(
        (other.trpc(), other.code()),
        (
            "CONFLICT".to_owned(),
            "bank.limit_request_conflict".to_owned()
        )
    );
    let open = increase(&d, ADA, &uuid(), "daily", "500", REASON);
    assert_eq!(open.trpc(), "CONFLICT");
    assert!(
        open.message().contains("already open"),
        "{}",
        open.message()
    );
    increase(&d, ADA, &uuid(), "per_transfer", "500", REASON).ok();
}

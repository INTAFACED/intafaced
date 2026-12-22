//! The `desk` slice against a real Postgres, each test in its own throwaway database (`support`). Without a URL it
//! skips; with `REQUIRE_POSTGRES=1` it fails.
//!
//! The TypeScript proofs it ports, case for case: `ledger/operator-desk.pg.test.ts` (the list's filters, cursor and
//! total; the booking record; the address search's volumes; the counts; the access log's desk actions). Then the door
//! cases of `operator-lookup-http.test.ts` and `operator-desk-http.test.ts` that need a real book: the access row
//! written first under the operator and the request, and a row that cannot be written refusing with nothing read.
//!
//! The book is seeded the way `recipes.deposit` posts (a credit to the rail boundary, a debit to the user's available
//! account), in SQL: the `posting` slice is not ported yet. TEST amounts only.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::sync::Arc;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, Mac};
use service_kit::json::{self, Json};
use service_kit::money::{format_amount, parse_amount};
use service_kit::s2s::system_seconds;
use service_kit::s2s_verify::BodyBind;
use service_kit::schema::Value;
use service_kit::server::{Door, Request};
use service_kit::telemetry::Logger;
use service_kit::time::Instant;
use service_kit::tokens::TokenConfig;
use sha2::Sha256;
use support::TestDb;
use svc_ledger::approval::{Approvals, Unwired};
use svc_ledger::clock::system_ms;
use svc_ledger::db::with_client;
use svc_ledger::desk::{self, Actor, DESK_PAGE_SIZE};
use svc_ledger::door::{DoorConfig, LedgerDoor};
use svc_ledger::freeze::MemoryBus;

const A: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OPERATOR: &str = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const UNKNOWN: &str = "99999999-9999-4999-8999-999999999999";
const USDT_DEPOSITS: usize = DESK_PAGE_SIZE + 2;
const TOKEN_SECRET: &str = "placeholder-ledger-desk-test-token-secret";

fn migrated() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

fn times(amount: &str, n: usize, sign: i128) -> String {
    format_amount(sign * parse_amount(amount).unwrap() * i128::try_from(n).unwrap())
}

fn deposit(
    db: &TestDb,
    user: &str,
    asset: &str,
    amount: &str,
    rail: &str,
    rail_ref: &str,
) -> String {
    let mut client = db.client();
    let mut c = client.transaction().unwrap();
    let account = |c: &mut postgres::Transaction<'_>, owner_type: &str, owner_id: &str| -> String {
        c.execute(
            "INSERT INTO ledger.accounts (owner_type, owner_id, asset_id, kind)
             VALUES ($1::text::ledger.owner_type, $2, $3, 'available') ON CONFLICT DO NOTHING",
            &[&owner_type, &owner_id, &asset],
        )
        .unwrap();
        c.query_one(
            "SELECT id::text FROM ledger.accounts
              WHERE owner_type = $1::text::ledger.owner_type AND owner_id = $2 AND asset_id = $3 AND kind = 'available' AND purpose = ''",
            &[&owner_type, &owner_id, &asset],
        )
        .unwrap()
        .get(0)
    };
    let rail_account = account(&mut c, "treasury", &format!("rail:{rail}"));
    let user_account = account(&mut c, "user", user);
    let key = format!("deposit:{rail}:{rail_ref}");
    let meta = Json::obj([("rail", Json::str(rail)), ("railRef", Json::str(rail_ref))]).compact();
    let id: String = c
        .query_one(
            "INSERT INTO ledger.ledger_tx (idempotency_key, module, reason, meta, hash, previous_hash)
             VALUES ($1, 'ledger', 'deposit.credited', $2::text::jsonb, md5($1), NULL) RETURNING id::text",
            &[&key, &meta],
        )
        .unwrap()
        .get(0);
    c.execute(
        "INSERT INTO ledger.ledger_posted_keys (idempotency_key, tx_id, posted_hash, posted_meta)
         SELECT idempotency_key, id, hash, meta FROM ledger.ledger_tx WHERE id = $1::text::uuid",
        &[&id],
    )
    .unwrap();
    for (acct, direction, sign) in [(&rail_account, "credit", "-"), (&user_account, "debit", "")] {
        let after: String = c
            .query_one(
                &format!(
                    "UPDATE ledger.accounts SET balance = balance + {sign}$2::text::numeric WHERE id = $1::text::uuid RETURNING balance::text"
                ),
                &[acct, &amount],
            )
            .unwrap()
            .get(0);
        c.execute(
            "INSERT INTO ledger.ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
             VALUES ($1::text::uuid, $2::text::uuid, $3, $4::text::ledger.direction, $5::text::numeric, $6::text::numeric)",
            &[&id, acct, &asset, &direction, &amount, &after],
        )
        .unwrap();
    }
    c.execute(
        "INSERT INTO ledger.ledger_tx_outbox (tx_id, payload, correlation_id) VALUES ($1::text::uuid, '{\"entries\":[]}', $1)",
        &[&id],
    )
    .unwrap();
    c.commit().unwrap();
    id
}

fn desk_book(db: &TestDb) -> (String, String) {
    let mut first = String::new();
    for i in 0..USDT_DEPOSITS {
        let id = deposit(
            db,
            if i % 2 == 0 { A } else { B },
            "USDT",
            "1.5",
            "desk-test",
            &format!("usdt-{i}"),
        );
        if i == 0 {
            first = id;
        }
    }
    (first, deposit(db, A, "BTC", "0.25", "desk-test", "btc-1"))
}

fn input(fields: &[(&str, &str)]) -> Value {
    Value::from_json(&Json::Object(
        fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), Json::str(*v)))
            .collect(),
    ))
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        other => panic!("{key} is not a string: {other:?}"),
    }
}

fn list(j: &Json, key: &str) -> Vec<Json> {
    match j.get(key) {
        Some(Json::Array(v)) => v.clone(),
        other => panic!("{key} is not a list: {other:?}"),
    }
}

fn iso_in(ms: i64) -> String {
    Instant(system_ms() + ms).iso()
}

#[test]
fn lists_newest_first_with_the_ledgers_total_and_the_cursor_walks_the_rest_without_repeating_a_row()
{
    let Some(db) = migrated() else { return };
    let (first_usdt, btc) = desk_book(&db);
    let store = db.store();
    let first = desk::list_transactions(&store, &input(&[])).unwrap();
    assert_eq!(s(&first, "total"), (USDT_DEPOSITS + 1).to_string());
    let rows = list(&first, "rows");
    assert_eq!(rows.len(), DESK_PAGE_SIZE);
    assert_eq!(s(&rows[0], "txId"), btc);
    assert_eq!(s(&rows[0], "businessKey"), "deposit:desk-test:btc-1");
    assert_eq!(
        rows[0].get("assets"),
        Some(&Json::Array(vec![Json::str("BTC")]))
    );
    assert_eq!(s(&rows[0], "postings"), "2");
    let seqs: Vec<u64> = rows.iter().map(|r| s(r, "seq").parse().unwrap()).collect();
    assert!(
        seqs.windows(2).all(|w| w[0] > w[1]),
        "newest first: {seqs:?}"
    );
    let cursor = s(&first, "nextCursor");
    assert_eq!(cursor, s(rows.last().unwrap(), "seq"));

    let second = desk::list_transactions(&store, &input(&[("before", &cursor)])).unwrap();
    assert_eq!(second.get("total"), Some(&Json::Null));
    let more = list(&second, "rows");
    assert_eq!(more.len(), USDT_DEPOSITS + 1 - DESK_PAGE_SIZE);
    assert_eq!(second.get("nextCursor"), Some(&Json::Null));
    assert_eq!(s(more.last().unwrap(), "txId"), first_usdt);
    let mut ids: Vec<String> = rows.iter().chain(&more).map(|r| s(r, "txId")).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), USDT_DEPOSITS + 1);
    store.end();
}

#[test]
fn filters_by_asset_and_by_a_half_open_time_window() {
    let Some(db) = migrated() else { return };
    let (_, btc) = desk_book(&db);
    let store = db.store();
    let only = desk::list_transactions(&store, &input(&[("assetId", "BTC")])).unwrap();
    assert_eq!(s(&only, "total"), "1");
    assert_eq!(only.get("nextCursor"), Some(&Json::Null));
    let rows = list(&only, "rows");
    assert_eq!((rows.len(), s(&rows[0], "txId")), (1, btc));
    assert_eq!(
        s(
            &desk::list_transactions(&store, &input(&[("assetId", "ETH")])).unwrap(),
            "total"
        ),
        "0"
    );

    let later = iso_in(3_600_000);
    let none = desk::list_transactions(&store, &input(&[("from", &later)])).unwrap();
    assert_eq!(
        none.compact(),
        r#"{"total":"0","rows":[],"nextCursor":null}"#
    );
    let all = desk::list_transactions(
        &store,
        &input(&[
            ("from", "2026-01-01T00:00:00Z"),
            ("to", &later),
            ("assetId", "USDT"),
        ]),
    )
    .unwrap();
    assert_eq!(s(&all, "total"), USDT_DEPOSITS.to_string());
    store.end();
}

#[test]
fn answers_each_transactions_place_in_the_log_its_booking_time_and_its_tx_posted_record() {
    let Some(db) = migrated() else { return };
    let (_, btc) = desk_book(&db);
    let store = db.store();
    let read = |id: &str| {
        with_client(store.pool().unwrap(), |c| desk::read_booking_record(c, id)).unwrap()
    };
    let booking = read(&btc).unwrap();
    let mut c = db.client();
    let seq: String = c
        .query_one(
            "SELECT seq::text FROM ledger.ledger_tx WHERE id = $1::text::uuid",
            &[&btc],
        )
        .unwrap()
        .get(0);
    assert_eq!(s(&booking, "seq"), seq);
    assert_eq!(s(&booking, "reference"), btc);
    let event = booking.get("event").unwrap();
    assert_eq!(s(event, "subject"), "intafaced.ledger.tx.posted");
    assert_eq!(event.get("publishedAt"), Some(&Json::Null));
    assert_eq!(s(&booking, "bookedAt"), s(event, "recordedAt"));
    assert_eq!(read(UNKNOWN), None);
    store.end();
}

#[test]
fn finds_accounts_by_address_prefix_with_their_volumes_and_the_balance_derived_from_them() {
    let Some(db) = migrated() else { return };
    desk_book(&db);
    let store = db.store();
    let a =
        desk::search_accounts(&store, &input(&[("prefix", &format!("user:{}", &A[..8]))])).unwrap();
    assert_eq!(a.get("nextCursor"), Some(&Json::Null));
    let accounts = list(&a, "accounts");
    let of = |asset: &str| {
        accounts
            .iter()
            .find(|r| s(r, "assetId") == asset)
            .unwrap()
            .clone()
    };
    let a_deposits = USDT_DEPOSITS.div_ceil(2);
    let usdt = of("USDT");
    assert_eq!(s(&usdt, "address"), format!("user:{A}"));
    assert_eq!(s(&usdt, "ownerType"), "user");
    assert_eq!(s(&usdt, "debits"), times("1.5", a_deposits, 1));
    assert_eq!(s(&usdt, "credits"), "0");
    assert_eq!(s(&usdt, "balance"), times("1.5", a_deposits, 1));
    assert_eq!(s(&usdt, "postings"), a_deposits.to_string());
    let btc = of("BTC");
    assert_eq!(
        (s(&btc, "debits"), s(&btc, "credits"), s(&btc, "balance")),
        ("0.25".to_owned(), "0".to_owned(), "0.25".to_owned())
    );
    assert!(accounts.iter().all(|r| s(r, "ownerId") == A));

    let rail = desk::search_accounts(&store, &input(&[("prefix", "treasury:rail:desk")])).unwrap();
    let usdt_rail = list(&rail, "accounts")
        .into_iter()
        .find(|r| s(r, "assetId") == "USDT")
        .unwrap();
    assert_eq!(s(&usdt_rail, "address"), "treasury:rail:desk-test");
    assert_eq!(s(&usdt_rail, "debits"), "0");
    assert_eq!(s(&usdt_rail, "credits"), times("1.5", USDT_DEPOSITS, 1));
    assert_eq!(s(&usdt_rail, "balance"), times("1.5", USDT_DEPOSITS, -1));

    for literal in ["treasury:%", "treasury:rail_desk"] {
        let found = desk::search_accounts(&store, &input(&[("prefix", literal)])).unwrap();
        assert_eq!(list(&found, "accounts"), Vec::<Json>::new(), "{literal}");
    }
    store.end();
}

#[test]
fn walks_a_search_past_one_page_with_its_cursor() {
    let Some(db) = migrated() else { return };
    desk_book(&db);
    let store = db.store();
    let prefix = format!("user:{}", &A[..1]);
    let all = list(
        &desk::search_accounts(&store, &input(&[("prefix", &prefix)])).unwrap(),
        "accounts",
    );
    let after = s(&all[0], "accountId");
    let next = list(
        &desk::search_accounts(&store, &input(&[("prefix", &prefix), ("after", &after)])).unwrap(),
        "accounts",
    );
    let ids = |rows: &[Json]| rows.iter().map(|r| s(r, "accountId")).collect::<Vec<_>>();
    assert_eq!(ids(&next), ids(&all[1..]));
    store.end();
}

#[test]
fn counts_the_book() {
    let Some(db) = migrated() else { return };
    desk_book(&db);
    let store = db.store();
    let stats = desk::read_stats(&store).unwrap();
    assert_eq!(s(&stats, "transactions"), (USDT_DEPOSITS + 1).to_string());
    assert_eq!(s(&stats, "postings"), (2 * (USDT_DEPOSITS + 1)).to_string());
    assert_eq!(s(&stats, "accounts"), "5");
    assert_eq!(s(&stats, "assets"), "2");
    let last: String = db
        .client()
        .query_one("SELECT max(seq)::text FROM ledger.ledger_tx", &[])
        .unwrap()
        .get(0);
    assert_eq!(s(&stats, "lastSeq"), last);
    assert!(service_kit::time::js_date(&s(&stats, "asOf")).is_some());
    store.end();
}

#[test]
fn records_the_desks_list_and_search_in_the_access_log_and_refuses_an_action_it_does_not_know() {
    let Some(db) = migrated() else { return };
    let store = db.store();
    let actor = |r| Actor {
        actor_id: OPERATOR,
        request_id: Some(r),
    };
    desk::record_lookup(
        &store,
        actor("desk-1"),
        "transactions",
        "asset=* from=* to=* before=*",
        "transactions.list",
    )
    .unwrap();
    desk::record_lookup(
        &store,
        actor("desk-2"),
        "address_prefix",
        "house:fees",
        "accounts.search",
    )
    .unwrap();
    let actions: Vec<String> = db
        .client()
        .query(
            "SELECT action FROM ledger.operator_access_log WHERE request_id IN ('desk-1', 'desk-2') ORDER BY request_id",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    assert_eq!(actions, ["transactions.list", "accounts.search"]);
    let refused = db
        .client()
        .execute(
            "INSERT INTO ledger.operator_access_log (actor_id, action, target_owner_type, target_owner_id) VALUES ($1, 'ledger.dump', 'x', 'y')",
            &[&OPERATOR],
        )
        .unwrap_err();
    assert!(format!("{refused:?}").contains("operator_access_log_action_ck"));
    assert!(matches!(
        desk::record_lookup(&store, actor("desk-3"), "x", "y", "ledger.dump"),
        Err(desk::ReadError::Unrecorded(_))
    ));
    store.end();
}

fn door(db: &TestDb, approvals: Box<dyn Approvals>) -> LedgerDoor {
    LedgerDoor::new(DoorConfig {
        internal_secret: "placeholder-desk-test-internal-secret".to_owned(),
        body_bind: BodyBind::Require,
        keys: None,
        tokens: TokenConfig {
            secret: TOKEN_SECRET.to_owned(),
            issuer: "intafaced".to_owned(),
            audience: "intafaced.api".to_owned(),
            key_id: None,
            verify_only: Vec::new(),
        },
        clock: system_seconds,
        store: db.store(),
        service_name: "svc-ledger".to_owned(),
        bus: Arc::new(MemoryBus::default()),
        approvals,
        clock_skew_bound_ms: None,
        now_ms: system_ms,
        log: Logger::new("info", Box::new(std::io::sink())),
        custody: svc_ledger::reconcile::CustodyLayer::On,
        reconcile_statement_timeout_ms: svc_ledger::reconcile::DEFAULT_STATEMENT_TIMEOUT_MS,
        posting: support::idle_posting(),
        reconciliation_sources: std::sync::Arc::new(svc_ledger::controls::sources::Unset),
    })
    .unwrap()
}

fn bearer(scopes: &[&str], mfa: bool) -> String {
    let now = system_seconds();
    let b64 = |j: Json| URL_SAFE_NO_PAD.encode(j.compact());
    let header = b64(Json::obj([
        ("alg", Json::str("HS256")),
        ("typ", Json::str("JWT")),
    ]));
    let claims = b64(Json::obj([
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("basic")),
        ("mfa", Json::Bool(mfa)),
        ("sid", Json::str("33333333-3333-4333-8333-333333333333")),
        ("sub", Json::str(OPERATOR)),
        ("iss", Json::str("intafaced")),
        ("aud", Json::str("intafaced.api")),
        ("iat", Json::int(now)),
        ("exp", Json::int(now + 900)),
        ("jti", Json::str("44444444-4444-4444-8444-444444444444")),
    ]));
    let mut mac = Hmac::<Sha256>::new_from_slice(TOKEN_SECRET.as_bytes()).unwrap();
    mac.update(format!("{header}.{claims}").as_bytes());
    let sig = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    format!("Bearer {header}.{claims}.{sig}")
}

fn founder() -> String {
    bearer(&["admin:read"], true)
}

fn call(door: &LedgerDoor, method: &str, path: &str, auth: &str, body: &str) -> (u16, Json) {
    let mut headers = vec![("authorization".to_owned(), auth.to_owned())];
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let r = door.handle_as(
        &Request {
            method,
            url: path,
            headers: &headers,
            body,
        },
        "req-7",
    );
    (r.status, json::parse(&r.body).unwrap())
}

fn access_log(db: &TestDb) -> Vec<(String, String, String, String, Option<String>)> {
    db.client()
        .query(
            "SELECT actor_id, action, target_owner_type, target_owner_id, request_id FROM ledger.operator_access_log ORDER BY id",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4)))
        .collect()
}

fn row(
    action: &str,
    owner_type: &str,
    owner_id: &str,
) -> (String, String, String, String, Option<String>) {
    (
        OPERATOR.to_owned(),
        action.to_owned(),
        owner_type.to_owned(),
        owner_id.to_owned(),
        Some("req-7".to_owned()),
    )
}

#[test]
fn each_recorded_lookup_writes_its_access_row_under_the_operator_and_the_request_then_answers() {
    let Some(db) = migrated() else { return };
    let (_, btc) = desk_book(&db);
    let d = door(&db, Box::new(Unwired));

    let (status, tx) = call(
        &d,
        "GET",
        &format!("/operator/transactions/{btc}"),
        &founder(),
        "",
    );
    assert_eq!(status, 200, "{}", tx.compact());
    assert_eq!(s(&tx, "businessKey"), "deposit:desk-test:btc-1");
    let postings = list(&tx, "postings");
    let side = |p: &Json| {
        (
            s(p, "direction"),
            s(p, "side"),
            s(p, "amount"),
            s(p, "balanceBefore"),
            s(p, "balanceAfter"),
        )
    };
    let want: Vec<(String, String, String, String, String)> = [
        ("credit", "source", "0.25", "0", "-0.25"),
        ("debit", "destination", "0.25", "0", "0.25"),
    ]
    .iter()
    .map(|(a, b, c, d2, e)| {
        (
            (*a).into(),
            (*b).into(),
            (*c).into(),
            (*d2).into(),
            (*e).into(),
        )
    })
    .collect();
    assert_eq!(postings.iter().map(side).collect::<Vec<_>>(), want);
    assert_eq!(s(tx.get("booking").unwrap(), "reference"), btc);

    let (status, traced) = call(
        &d,
        "GET",
        "/operator/trace?businessKey=%20deposit%3Adesk-test%3Abtc-1%20",
        &founder(),
        "",
    );
    assert_eq!(
        (status, traced.get("found"), s(&traced, "txId")),
        (200, Some(&Json::Bool(true)), btc.clone())
    );
    let (_, never) = call(
        &d,
        "GET",
        "/operator/trace?businessKey=deposit%3Anever",
        &founder(),
        "",
    );
    assert_eq!(
        never.compact(),
        r#"{"found":false,"businessKey":"deposit:never"}"#
    );

    let (status, page) = call(
        &d,
        "GET",
        "/operator/transactions?assetId=%20BTC%20&from=",
        &founder(),
        "",
    );
    assert_eq!((status, s(&page, "total")), (200, "1".to_owned()));
    let (status, found) = call(
        &d,
        "GET",
        "/operator/accounts?prefix=user%3Aaaaa",
        &founder(),
        "",
    );
    assert_eq!((status, list(&found, "accounts").len()), (200, 2));
    let (status, stats) = call(&d, "GET", "/operator/stats", &founder(), "");
    assert_eq!(
        (status, s(&stats, "transactions")),
        (200, (USDT_DEPOSITS + 1).to_string())
    );

    assert_eq!(
        access_log(&db),
        [
            row("transaction.read", "transaction", &btc),
            row("trace.read", "business_key", "deposit:desk-test:btc-1"),
            row("trace.read", "business_key", "deposit:never"),
            row(
                "transactions.list",
                "transactions",
                "asset=BTC from=* to=* before=*"
            ),
            row("accounts.search", "address_prefix", "user:aaaa"),
        ]
    );
    d.end();
}

#[test]
fn an_unknown_transaction_is_404_and_still_recorded() {
    let Some(db) = migrated() else { return };
    let d = door(&db, Box::new(Unwired));
    let (status, body) = call(
        &d,
        "GET",
        &format!("/operator/transactions/{UNKNOWN}"),
        &founder(),
        "",
    );
    assert_eq!(
        (status, body.compact()),
        (
            404,
            r#"{"message":"No transaction has that id.","code":"ledger.tx_not_found"}"#.to_owned()
        )
    );
    assert_eq!(
        access_log(&db),
        [row("transaction.read", "transaction", UNKNOWN)]
    );
    d.end();
}

#[test]
fn a_lookup_whose_access_row_cannot_be_written_is_refused_and_reads_nothing() {
    let Some(db) = migrated() else { return };
    let (_, btc) = desk_book(&db);
    db.client()
        .batch_execute("ALTER TABLE ledger.operator_access_log ADD CONSTRAINT desk_test_refuse CHECK (false) NOT VALID")
        .unwrap();
    let d = door(&db, Box::new(Unwired));
    let unrecorded = r#"{"message":"The lookup could not be recorded, so it was not read.","code":"ledger.lookup_unrecorded"}"#;
    for path in [
        format!("/operator/transactions/{btc}"),
        "/operator/trace?businessKey=deposit%3Adesk-test%3Abtc-1".to_owned(),
        "/operator/transactions".to_owned(),
        "/operator/accounts?prefix=user%3Aa".to_owned(),
    ] {
        let (status, body) = call(&d, "GET", &path, &founder(), "");
        assert_eq!(
            (status, body.compact()),
            (503, unrecorded.to_owned()),
            "{path}"
        );
    }
    assert_eq!(call(&d, "GET", "/operator/stats", &founder(), "").0, 200);
    d.end();
}

#[test]
fn a_recorded_read_the_ledger_cannot_answer_is_503_with_a_fixed_message_never_the_driver_text() {
    let Some(db) = migrated() else { return };
    let (_, btc) = desk_book(&db);
    db.client()
        .batch_execute("ALTER TABLE ledger.ledger_entries RENAME TO ledger_entries_gone")
        .unwrap();
    let d = door(&db, Box::new(Unwired));
    let (status, body) = call(
        &d,
        "GET",
        &format!("/operator/transactions/{btc}"),
        &founder(),
        "",
    );
    assert_eq!(
        (status, body.compact()),
        (503, r#"{"message":"The ledger could not answer this lookup. Try again.","code":"ledger.lookup_unavailable"}"#.to_owned())
    );
    assert_eq!(call(&d, "GET", "/operator/stats", &founder(), "").0, 503);
    assert_eq!(
        access_log(&db),
        [row("transaction.read", "transaction", &btc)]
    );
    d.end();
}

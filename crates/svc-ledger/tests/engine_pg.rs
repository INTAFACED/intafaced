#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;
use postgres::Client;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use std::sync::LazyLock;
use support::TestDb;
use svc_ledger::balances;
use svc_ledger::chain::{self, HashEntry, HashTx};
use svc_ledger::db::{self, Store, with_client};
use svc_ledger::errors::{self, Failure};
use svc_ledger::posting::PostError;
use svc_ledger::posting::engine::{self, Conflict, EngineOptions, Mismatch, Posted};
use svc_ledger::posting::rules::{AccountRef, PostRequest, read_post};
use svc_ledger::reconcile::{self, Chain};

// Drop-in replacement for fixtures/engine-posts.json (~65L replacing 853L JSON in crates/svc-ledger/tests/engine_pg.rs!)
fn ep_acct(ot: &str, oid: &str, asset: &str, kind: &str, purpose: Option<&str>) -> Json {
    let mut fields = vec![
        ("ownerType".to_owned(), Json::str(ot)),
        ("ownerId".to_owned(), Json::str(oid)),
        ("assetId".to_owned(), Json::str(asset)),
        ("kind".to_owned(), Json::str(kind)),
    ];
    if let Some(p) = purpose {
        fields.push(("purpose".to_owned(), Json::str(p)));
    }
    Json::Object(fields)
}

fn ep_entry(acct: Json, dir: &str, amt: &str) -> Json {
    Json::obj([
        ("account", acct),
        ("direction", Json::str(dir)),
        ("amount", Json::str(amt)),
    ])
}

fn ep_post(key: &str, module: &str, reason: &str, meta: Json, entries: Vec<Json>) -> Json {
    Json::obj([
        ("idempotencyKey", Json::str(key)),
        ("module", Json::str(module)),
        ("reason", Json::str(reason)),
        ("meta", meta),
        ("entries", Json::Array(entries)),
    ])
}

fn ep_dep(rail: &str, rref: &str, user: &str, asset: &str, amt: &str) -> Json {
    ep_post(
        &format!("deposit:{rail}:{rref}"),
        "ledger",
        "deposit.credited",
        Json::obj([("rail", Json::str(rail)), ("railRef", Json::str(rref))]),
        vec![
            ep_entry(
                ep_acct(
                    "treasury",
                    &format!("rail:{rail}"),
                    asset,
                    "available",
                    None,
                ),
                "credit",
                amt,
            ),
            ep_entry(
                ep_acct("user", user, asset, "available", None),
                "debit",
                amt,
            ),
        ],
    )
}

fn ep_hold(order_id: &str, user: &str, asset: &str, amt: &str) -> Json {
    ep_post(
        &format!("order.hold:{order_id}"),
        "trade",
        "order.hold",
        Json::obj([("orderId", Json::str(order_id))]),
        vec![
            ep_entry(
                ep_acct("user", user, asset, "available", None),
                "credit",
                amt,
            ),
            ep_entry(
                ep_acct(
                    "user",
                    user,
                    asset,
                    "hold",
                    Some(&format!("order:{order_id}")),
                ),
                "debit",
                amt,
            ),
        ],
    )
}

fn build_engine_fixture() -> Json {
    const U9: &str = "99999999-9999-4999-8999-999999999999";
    const UA: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const UB: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const U1: &str = "11111111-1111-4111-8111-111111111111";
    const U2: &str = "22222222-2222-4222-8222-222222222222";
    let sh_dep = format!("dep-sh-{UB}");
    Json::obj([
        (
            "accounts",
            Json::obj([
                ("pl.usdt", ep_acct("user", U9, "USDT", "available", None)),
                (
                    "sh.b.available",
                    ep_acct("user", UB, "USD", "available", None),
                ),
                (
                    "sh.b.confirmed",
                    ep_acct(
                        "module",
                        "ops:hold-confirm:held-funds-b",
                        "USD",
                        "available",
                        None,
                    ),
                ),
                (
                    "sh.b.held.2",
                    ep_acct("user", UB, "USD", "hold", Some("ops:hold:2")),
                ),
                ("thb.usdt", ep_acct("user", U9, "USDT", "available", None)),
                (
                    "spine.fees.usdt",
                    ep_acct("house", "fees:trade", "USDT", "available", None),
                ),
                (
                    "spine.taker.held",
                    ep_acct("user", U2, "USDT", "hold", Some("order:taker-spine-1")),
                ),
                (
                    "spine.maker.held",
                    ep_acct("user", U1, "BTC", "hold", Some("order:maker-spine-1")),
                ),
            ]),
        ),
        (
            "posts",
            Json::obj([
                (
                    "pl.legacy.first",
                    ep_dep("test", "legacy-claim", U9, "USDT", "7"),
                ),
                (
                    "pl.legacy.other",
                    ep_dep("test", "legacy-claim", U9, "USDT", "70"),
                ),
                (
                    "pl.detect.first",
                    ep_dep("test", "detect-mode", U9, "USDT", "7"),
                ),
                (
                    "pl.detect.other",
                    ep_dep("test", "detect-mode", U9, "USDT", "70"),
                ),
                ("pl.neg.deposit", ep_dep("test", "neg-1", U9, "USDT", "10")),
                (
                    "pl.conc.deposit",
                    ep_dep("test", "conc-1", U9, "USDT", "10000"),
                ),
                ("pl.conc.hold.0", ep_hold("conc-0", U9, "USDT", "10")),
                (
                    "fom.deposit",
                    ep_dep("crypto-native", "tx-om-1", UA, "USDT", "1000"),
                ),
                (
                    "sh.b.deposit",
                    ep_dep("bank-sandbox", &sh_dep, UB, "USD", "100"),
                ),
                (
                    "sh.b.place.2",
                    ep_post(
                        "ops:hold:2",
                        "ops",
                        "ops.hold.placed",
                        Json::obj([("holdNo", Json::str("2"))]),
                        vec![
                            ep_entry(
                                ep_acct("user", UB, "USD", "available", None),
                                "credit",
                                "25",
                            ),
                            ep_entry(
                                ep_acct("user", UB, "USD", "hold", Some("ops:hold:2")),
                                "debit",
                                "25",
                            ),
                        ],
                    ),
                ),
                (
                    "sh.b.release.2.1",
                    ep_post(
                        "ops:hold-release:2:1",
                        "ops",
                        "ops.hold.released",
                        Json::obj([
                            ("holdNo", Json::str("2")),
                            ("releaseNo", Json::str("1")),
                            ("cause", Json::str("approval")),
                            ("approvalId", Json::str("appr-2-1")),
                        ]),
                        vec![
                            ep_entry(
                                ep_acct("user", UB, "USD", "hold", Some("ops:hold:2")),
                                "credit",
                                "25",
                            ),
                            ep_entry(ep_acct("user", UB, "USD", "available", None), "debit", "25"),
                        ],
                    ),
                ),
                (
                    "sh.b.confirm.2.1",
                    ep_post(
                        "ops:hold-confirm:2:1",
                        "ops",
                        "ops.hold.confirmed",
                        Json::obj([
                            ("holdNo", Json::str("2")),
                            ("attempt", Json::str("1")),
                            ("approvalId", Json::str("appr-confirm-2")),
                            ("confirmAccount", Json::str("held-funds-b")),
                        ]),
                        vec![
                            ep_entry(
                                ep_acct("user", UB, "USD", "hold", Some("ops:hold:2")),
                                "credit",
                                "25",
                            ),
                            ep_entry(
                                ep_acct(
                                    "module",
                                    "ops:hold-confirm:held-funds-b",
                                    "USD",
                                    "available",
                                    None,
                                ),
                                "debit",
                                "25",
                            ),
                        ],
                    ),
                ),
                ("thb.bind-1", ep_dep("test", "bind-1", U9, "USDT", "10")),
                (
                    "thb.bind-short",
                    ep_dep("test", "bind-short", U9, "USDT", "10"),
                ),
                (
                    "thb.bind-hist",
                    ep_dep("test", "bind-hist", U9, "USDT", "10"),
                ),
                (
                    "thb.bind-meta",
                    ep_dep("test", "bind-meta", U9, "USDT", "10"),
                ),
                (
                    "thb.claim-unique",
                    ep_dep("test", "claim-unique", U9, "USDT", "1"),
                ),
                (
                    "spine.taker.deposit",
                    ep_dep("test", "spine-taker-usdt", U2, "USDT", "1000"),
                ),
                (
                    "spine.maker.deposit",
                    ep_dep("test", "spine-maker-btc", U1, "BTC", "2"),
                ),
                (
                    "spine.taker.hold",
                    ep_hold("taker-spine-1", U2, "USDT", "900"),
                ),
                ("spine.maker.hold", ep_hold("maker-spine-1", U1, "BTC", "1")),
                (
                    "spine.fill",
                    ep_post(
                        "trade.fill:spine-tip-f1",
                        "trade",
                        "trade.fill",
                        Json::obj([
                            ("fillId", Json::str("spine-tip-f1")),
                            ("takerSide", Json::str("buy")),
                            ("makerFeeBps", Json::int(10)),
                            ("takerFeeBps", Json::int(20)),
                            ("makerOrderId", Json::str("maker-spine-1")),
                            ("takerOrderId", Json::str("taker-spine-1")),
                        ]),
                        vec![
                            ep_entry(
                                ep_acct("user", U2, "USDT", "hold", Some("order:taker-spine-1")),
                                "credit",
                                "900",
                            ),
                            ep_entry(
                                ep_acct("user", U1, "USDT", "available", None),
                                "debit",
                                "899.1",
                            ),
                            ep_entry(
                                ep_acct("house", "fees:trade", "USDT", "available", None),
                                "debit",
                                "0.9",
                            ),
                            ep_entry(
                                ep_acct("user", U1, "BTC", "hold", Some("order:maker-spine-1")),
                                "credit",
                                "1",
                            ),
                            ep_entry(
                                ep_acct("user", U2, "BTC", "available", None),
                                "debit",
                                "0.998",
                            ),
                            ep_entry(
                                ep_acct("house", "fees:trade", "BTC", "available", None),
                                "debit",
                                "0.002",
                            ),
                        ],
                    ),
                ),
                ("pl.ba.deposit", ep_dep("test", "ba-1", U9, "USDT", "100")),
                ("pl.ba.hold", ep_hold("ba-o1", U9, "USDT", "30")),
            ]),
        ),
    ])
}

static FIXTURE: LazyLock<Json> = LazyLock::new(build_engine_fixture);

const CHECK_VIOLATION: &str = "23514";

const UNIQUE_VIOLATION: &str = "23505";

fn request(name: &str) -> PostRequest {
    let body = FIXTURE
        .get("posts")
        .and_then(|p| p.get(name))
        .unwrap_or_else(|| panic!("no recorded post {name}"));
    read_post(body).unwrap()
}

fn account(name: &str) -> AccountRef {
    let a = FIXTURE
        .get("accounts")
        .and_then(|p| p.get(name))
        .unwrap_or_else(|| panic!("no recorded account {name}"));
    let s = |k: &str| match a.get(k) {
        Some(Json::String(v)) => Some(v.clone()),
        _ => None,
    };
    AccountRef {
        owner_type: s("ownerType").unwrap(),
        owner_id: s("ownerId").unwrap(),
        asset_id: s("assetId").unwrap(),
        kind: s("kind").unwrap(),
        purpose: s("purpose"),
    }
}

fn options(conflict: Conflict) -> EngineOptions {
    EngineOptions {
        conflict,
        clock_skew_bound_ms: None,
        clock_ms: svc_ledger::clock::system_ms,
    }
}

struct Book {
    db: TestDb,
    store: Store,
}

fn book() -> Option<Book> {
    let db = TestDb::new_migrated()?;
    let store = db::open(&db.url, "svc-ledger", 10, false).unwrap();
    Some(Book { db, store })
}

impl Book {
    fn post_as(
        &self,
        r: &PostRequest,
        conflict: Conflict,
        seen: &mut Vec<Mismatch>,
    ) -> Result<Posted, Failure> {
        engine::post(self.store.pool().unwrap(), r, &options(conflict), seen).map_err(|e| match e {
            PostError::Refused(f) => f,
            PostError::Store(s) => panic!("a store error, not a refusal: {}", s.message),
        })
    }

    fn post_req(&self, r: &PostRequest) -> Result<Posted, Failure> {
        self.post_as(r, Conflict::Refuse, &mut Vec::new())
    }

    fn post(&self, name: &str) -> Result<Posted, Failure> {
        self.post_req(&request(name))
    }

    fn post_fails(&self, name: &str) -> bool {
        engine::post(
            self.store.pool().unwrap(),
            &request(name),
            &options(Conflict::Refuse),
            &mut Vec::new(),
        )
        .is_err()
    }

    fn bal(&self, name: &str) -> String {
        let a = account(name);
        let (_, amount) = with_client(self.store.pool().unwrap(), |c| {
            Ok(balances::balance(
                c,
                &a.owner_type,
                &a.owner_id,
                &a.asset_id,
                &a.kind,
                a.purpose(),
            ))
        })
        .unwrap()
        .unwrap();
        format_amount(amount)
    }

    fn sql(&self) -> Client {
        self.db.client()
    }

    fn chain(&self) -> Chain {
        reconcile::verify_chain(&mut self.sql(), reconcile::CHAIN_BATCH, None).unwrap()
    }

    fn balances_ok(&self) -> bool {
        reconcile::reconcile_balances(&mut self.sql()).unwrap().ok
    }

    fn tx_count(&self) -> i64 {
        self.db.count("SELECT count(*) FROM ledger.ledger_tx")
    }
}

fn code(f: &Failure) -> &str {
    match f {
        Failure::Ledger { code, .. } => code,
        Failure::InsufficientFunds { .. } => errors::INSUFFICIENT_FUNDS,
        other => panic!("not a ledger refusal: {other:?}"),
    }
}

fn insufficient(r: Result<Posted, Failure>) {
    match r {
        Err(Failure::InsufficientFunds { .. }) => {}
        other => panic!("expected InsufficientFundsError, got {other:?}"),
    }
}

fn refused(r: Result<u64, postgres::Error>) -> (String, String) {
    let e = r.expect_err("the database accepted it");
    let db = e
        .as_db_error()
        .unwrap_or_else(|| panic!("not a database refusal: {e}"));
    (
        db.code().code().to_owned(),
        db.constraint().unwrap_or("").to_owned(),
    )
}

const PL_USER: &str = "99999999-9999-4999-8999-999999999999";

#[test]
fn a_number_amount_never_reaches_the_book() {
    let Some(b) = book() else { return };
    let body = json::parse(&format!(
        r#"{{"idempotencyKey":"js-number-engine-1","module":"test","reason":"number-amount","entries":[{{"account":{{"ownerType":"user","ownerId":"{PL_USER}","assetId":"USDT","kind":"available"}},"direction":"debit","amount":10}},{{"account":{{"ownerType":"user","ownerId":"{PL_USER}","assetId":"USDT","kind":"available"}},"direction":"credit","amount":10}}]}}"#
    ))
    .unwrap();
    assert!(
        read_post(&body).is_err(),
        "a number amount is not read as money"
    );
    let posting = support::idle_posting();
    let out = svc_ledger::posting::post(&b.store, &posting, None, "dual", &body, None);
    assert!(out.is_err(), "{out:?}");
    assert_eq!(b.tx_count(), 0, "the journal stays empty");
}

#[test]
fn the_database_itself_refuses_a_negative_non_treasury_balance() {
    let Some(b) = book() else { return };
    let mut c = b.sql();
    c.execute(
        "INSERT INTO ledger.accounts (owner_type, owner_id, asset_id, kind) VALUES ('user', $1, 'BTC', 'available') ON CONFLICT DO NOTHING",
        &[&PL_USER],
    )
    .unwrap();
    let (_, constraint) = refused(c.execute(
        "UPDATE ledger.accounts SET balance = -1 WHERE owner_type = 'user' AND owner_id = $1 AND asset_id = 'BTC'",
        &[&PL_USER],
    ));
    assert_eq!(constraint, "accounts_non_negative_ck");
}

#[test]
fn the_database_itself_refuses_a_zero_amount_entry() {
    let Some(b) = book() else { return };
    let mut c = b.sql();
    c.execute(
        "INSERT INTO ledger.accounts (owner_type, owner_id, asset_id, kind) VALUES ('user', $1, 'BTC', 'available') ON CONFLICT DO NOTHING",
        &[&PL_USER],
    )
    .unwrap();
    let tx: String = c
        .query_one(
            "INSERT INTO ledger.ledger_tx (idempotency_key, module, reason, hash) VALUES ('ck-test-zero-amount', 'test', 'test', 'deadbeef') RETURNING id::text",
            &[],
        )
        .unwrap()
        .get(0);
    let account: String = c
        .query_one(
            "SELECT id::text FROM ledger.accounts WHERE owner_type = 'user' AND owner_id = $1 AND asset_id = 'BTC'",
            &[&PL_USER],
        )
        .unwrap()
        .get(0);
    let (_, constraint) = refused(c.execute(
        "INSERT INTO ledger.ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
         VALUES ($1::text::uuid, $2::text::uuid, 'BTC', 'debit', 0, 0)",
        &[&tx, &account],
    ));
    assert_eq!(constraint, "ledger_entries_positive_ck");
}

#[test]
fn a_duplicate_idempotency_key_is_refused_at_the_unique_index() {
    let Some(b) = book() else { return };
    let mut c = b.sql();
    let insert = "INSERT INTO ledger.ledger_tx (idempotency_key, module, reason, hash) VALUES ('dupe-test-key', 't', 't', $1)";
    c.execute(insert, &[&"a"]).unwrap();
    let (state, constraint) = refused(c.execute(insert, &[&"b"]));
    assert_eq!(
        (state.as_str(), constraint.as_str()),
        (UNIQUE_VIOLATION, "ledger_tx_idempotency_idx")
    );
}

/// The recorded order hold, for order `conc-<i>`.
fn order_hold(i: usize) -> PostRequest {
    let body = FIXTURE
        .get("posts")
        .and_then(|p| p.get("pl.conc.hold.0"))
        .unwrap()
        .compact()
        .replace("conc-0", &format!("conc-{i}"));
    read_post(&json::parse(&body).unwrap()).unwrap()
}

#[test]
fn balance_after_is_recorded_on_every_entry_matching_the_final_state() {
    let Some(b) = book() else { return };
    b.post("pl.ba.deposit").unwrap();
    b.post("pl.ba.hold").unwrap();
    let after: String = b
        .sql()
        .query_one(
            "SELECT e.balance_after::text FROM ledger.ledger_entries e JOIN ledger.ledger_tx t ON t.id = e.tx_id
              WHERE e.direction = 'credit' AND t.seq = (SELECT max(seq) FROM ledger.ledger_tx)",
            &[],
        )
        .unwrap()
        .get(0);
    assert_eq!(format_amount(parse_amount(&after).unwrap()), "70");
    let unset =
        b.db.count("SELECT count(*) FROM ledger.ledger_entries WHERE balance_after IS NULL");
    assert_eq!(unset, 0, "every entry carries balance_after");
}

#[test]
fn fifty_concurrent_posts_serialise_without_drift_or_a_broken_chain() {
    let Some(b) = book() else { return };
    b.post("pl.conc.deposit").unwrap();
    let outcomes: Vec<Result<Posted, Failure>> = std::thread::scope(|s| {
        let handles: Vec<_> = (0..50)
            .map(|i| {
                let b = &b;
                s.spawn(move || b.post_req(&order_hold(i)))
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for o in &outcomes {
        assert!(o.is_ok(), "{o:?}");
    }
    assert_eq!(b.bal("pl.usdt"), "9500");
    assert!(b.balances_ok());
    assert_eq!(b.chain(), Chain::Ok { length: 51 });
}

#[test]
fn a_legacy_claim_with_no_stored_digest_answers_the_original_and_new_posts_store_one() {
    let Some(b) = book() else { return };
    let first = b.post("pl.legacy.first").unwrap();
    let mut c = b.sql();
    let stored: Option<String> = c
        .query_one(
            "SELECT request_fingerprint FROM ledger.ledger_posted_keys WHERE tx_id = $1::text::uuid",
            &[&first.id],
        )
        .unwrap()
        .get(0);
    let stored = stored.expect("a new post stores its digest");
    assert!(
        stored.len() == 64
            && stored
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
        "{stored}"
    );

    c.batch_execute(
        "ALTER TABLE ledger.ledger_posted_keys DISABLE TRIGGER ledger_posted_keys_immutable",
    )
    .unwrap();
    c.execute(
        "UPDATE ledger.ledger_posted_keys SET request_fingerprint = NULL WHERE tx_id = $1::text::uuid",
        &[&first.id],
    )
    .unwrap();
    c.batch_execute(
        "ALTER TABLE ledger.ledger_posted_keys ENABLE TRIGGER ledger_posted_keys_immutable",
    )
    .unwrap();
    assert_eq!(b.post("pl.legacy.other").unwrap().id, first.id);
}

#[test]
fn detect_mode_answers_a_different_body_with_the_original_and_reports_it() {
    let Some(b) = book() else { return };
    let mut seen = Vec::new();
    let first = b
        .post_as(&request("pl.detect.first"), Conflict::Detect, &mut seen)
        .unwrap();
    let other = request("pl.detect.other");
    assert_eq!(
        b.post_as(&other, Conflict::Detect, &mut seen).unwrap().id,
        first.id
    );
    assert_eq!(
        seen,
        [Mismatch {
            idempotency_key: first.idempotency_key.clone(),
            module: other.module.clone(),
            reason: other.reason.clone(),
        }]
    );
    b.post_as(&request("pl.detect.first"), Conflict::Detect, &mut seen)
        .unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(
        code(&b.post_req(&other).unwrap_err()),
        errors::IDEMPOTENCY_CONFLICT
    );
}

#[test]
fn a_release_and_a_confirm_racing_for_the_same_remainder_exactly_one_posts() {
    let Some(b) = book() else { return };
    b.post("sh.b.deposit").unwrap();
    b.post("sh.b.place.2").unwrap();
    assert_eq!(b.bal("sh.b.available"), "75");
    let (release, confirm) = std::thread::scope(|s| {
        let r = s.spawn(|| b.post("sh.b.release.2.1"));
        let c = s.spawn(|| b.post("sh.b.confirm.2.1"));
        (r.join().unwrap(), c.join().unwrap())
    });
    assert_eq!(
        usize::from(release.is_ok()) + usize::from(confirm.is_ok()),
        1,
        "{release:?} {confirm:?}"
    );
    let released = release.is_ok();
    insufficient(if released { confirm } else { release });
    assert_eq!(b.bal("sh.b.held.2"), "0");
    assert_eq!(b.bal("sh.b.available"), if released { "100" } else { "75" });
    assert_eq!(b.bal("sh.b.confirmed"), if released { "0" } else { "25" });
}

const THB_USER: &str = "99999999-9999-4999-8999-999999999999";

fn broken_at(c: Chain, id: &str) {
    assert!(!c.ok(), "the chain stayed green");
    assert_eq!(c.broken_at(), Some(id));
}

#[test]
fn a_rewritten_key_is_refused_and_the_original_key_does_not_post_again() {
    let Some(b) = book() else { return };
    let first = b.post("thb.bind-1").unwrap();
    assert!(b.chain().ok());
    assert_eq!(b.bal("thb.usdt"), "10");

    let mut c = b.sql();
    let (state, _) = refused(c.execute(
        "UPDATE ledger.ledger_tx SET idempotency_key = 'rewritten-key' WHERE id = $1::text::uuid",
        &[&first.id],
    ));
    assert_eq!(state, CHECK_VIOLATION);
    let (state, _) = refused(c.execute(
        r#"UPDATE ledger.ledger_tx SET meta = '{"rail":"swapped"}'::jsonb WHERE id = $1::text::uuid"#,
        &[&first.id],
    ));
    assert_eq!(state, CHECK_VIOLATION);

    assert_eq!(b.post("thb.bind-1").unwrap().id, first.id);
    assert_eq!(b.bal("thb.usdt"), "10");
    assert!(b.chain().ok());

    c.batch_execute(
        "ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_key_immutable;
         ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_immutable;",
    )
    .unwrap();
    c.execute(
        "UPDATE ledger.ledger_tx SET idempotency_key = 'rewritten-key' WHERE id = $1::text::uuid",
        &[&first.id],
    )
    .unwrap();
    broken_at(b.chain(), &first.id);

    assert!(b.post_fails("thb.bind-1"));
    assert_eq!(b.bal("thb.usdt"), "10");
    assert_eq!(b.tx_count(), 1);
}

fn legacy_short_digest(c: &mut Client, tx_id: &str) -> String {
    let tx = c
        .query_one(
            "SELECT module, reason, floor(extract(epoch FROM posted_at) * 1000)::bigint, previous_hash
               FROM ledger.ledger_tx WHERE id = $1::text::uuid",
            &[&tx_id],
        )
        .unwrap();
    let rows = c
        .query(
            "SELECT account_id::text, asset_id, direction::text, amount::text
               FROM ledger.ledger_entries WHERE tx_id = $1::text::uuid ORDER BY id ASC",
            &[&tx_id],
        )
        .unwrap();
    let cols: Vec<(String, String, String, Amount)> = rows
        .iter()
        .map(|r| {
            (
                r.get(0),
                r.get(1),
                r.get(2),
                parse_amount(r.get::<_, &str>(3)).unwrap(),
            )
        })
        .collect();
    let entries: Vec<HashEntry<'_>> = cols
        .iter()
        .map(|(a, s, d, amount)| HashEntry {
            account_id: a,
            asset_id: s,
            direction: d,
            amount: *amount,
        })
        .collect();
    let (module, reason, at, previous): (String, String, i64, Option<String>) =
        (tx.get(0), tx.get(1), tx.get(2), tx.get(3));
    chain::hash_tx(
        &HashTx {
            id: tx_id,
            module: &module,
            reason: &reason,
            posted_at_ms: at,
            entries: &entries,
        },
        previous.as_deref(),
    )
    .unwrap()
}

#[test]
fn a_legacy_short_digest_does_not_launder_a_rewritten_key() {
    let Some(b) = book() else { return };
    let first = b.post("thb.bind-short").unwrap();
    assert!(b.chain().ok());
    assert_eq!(b.bal("thb.usdt"), "10");

    let mut c = b.sql();
    let legacy = legacy_short_digest(&mut c, &first.id);
    c.batch_execute(
        "ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_key_immutable;
         ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_immutable;",
    )
    .unwrap();
    c.execute(
        "UPDATE ledger.ledger_tx SET idempotency_key = 'rewritten-short-key', hash = $2 WHERE id = $1::text::uuid",
        &[&first.id, &legacy],
    )
    .unwrap();
    broken_at(b.chain(), &first.id);
    assert!(b.post_fails("thb.bind-short"));
    assert_eq!(b.bal("thb.usdt"), "10");
    assert_eq!(b.tx_count(), 1);
}

fn insert_historical_deposit(b: &Book, rail_ref: &str) -> (String, String, String) {
    let key = format!("deposit:test:{rail_ref}");
    let mut c = b.sql();
    let account = |c: &mut Client, owner_type: &str, owner: &str, balance: &str| -> String {
        c.query_one(
            "INSERT INTO ledger.accounts (owner_type, owner_id, asset_id, kind, purpose, balance)
             VALUES ($1::text::ledger.owner_type, $2, 'USDT', 'available', '', $3::text::numeric) RETURNING id::text",
            &[&owner_type, &owner, &balance],
        )
        .unwrap()
        .get(0)
    };
    let rail = account(&mut c, "treasury", "rail:test", "-10");
    let user = account(&mut c, "user", THB_USER, "10");
    let tx_id: String = c
        .query_one("SELECT gen_random_uuid()::text", &[])
        .unwrap()
        .get(0);
    let posted_at_ms = 1_775_131_200_000;
    let ten = parse_amount("10").unwrap();
    let entries = [
        HashEntry {
            account_id: &rail,
            asset_id: "USDT",
            direction: "credit",
            amount: ten,
        },
        HashEntry {
            account_id: &user,
            asset_id: "USDT",
            direction: "debit",
            amount: ten,
        },
    ];
    let legacy = chain::hash_tx(
        &HashTx {
            id: &tx_id,
            module: "ledger",
            reason: "deposit.credited",
            posted_at_ms,
            entries: &entries,
        },
        None,
    )
    .unwrap();
    let meta = format!(r#"{{"rail":"test","railRef":"{rail_ref}"}}"#);
    let mut tx = c.transaction().unwrap();
    let seq: String = tx
        .query_one(
            "INSERT INTO ledger.ledger_tx (id, idempotency_key, module, reason, meta, posted_at, hash, previous_hash)
             VALUES ($1::text::uuid, $2, 'ledger', 'deposit.credited', $3::text::jsonb, '2026-04-02T12:00:00.000Z', $4, NULL)
             RETURNING seq::text",
            &[&tx_id, &key, &meta, &legacy],
        )
        .unwrap()
        .get(0);
    for (account, direction, after) in [(&rail, "credit", "-10"), (&user, "debit", "10")] {
        tx.execute(
            "INSERT INTO ledger.ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
             VALUES ($1::text::uuid, $2::text::uuid, 'USDT', $3::text::ledger.direction, 10, $4::text::numeric)",
            &[&tx_id, account, &direction, &after],
        )
        .unwrap();
    }
    tx.execute(
        "INSERT INTO ledger.ledger_posted_keys (idempotency_key, tx_id, posted_hash, posted_meta) VALUES ($1, $2::text::uuid, $3, $4::text::jsonb)",
        &[&key, &tx_id, &legacy, &meta],
    )
    .unwrap();
    tx.execute(
        "UPDATE ledger.chain_tip SET hash = $1, seq = $2::text::bigint WHERE id = true",
        &[&legacy, &seq],
    )
    .unwrap();
    tx.commit().unwrap();
    (tx_id, key, legacy)
}

#[test]
fn a_key_rewritten_on_a_row_posted_before_the_bind_does_not_launder_through_its_claim() {
    let Some(b) = book() else { return };
    let (id, key, legacy) = insert_historical_deposit(&b, "bind-hist");
    assert!(b.chain().ok());
    let claim = b
        .sql()
        .query_one(
            "SELECT idempotency_key, posted_hash, posted_meta::text FROM ledger.ledger_posted_keys WHERE tx_id = $1::text::uuid",
            &[&id],
        )
        .unwrap();
    assert_eq!(claim.get::<_, String>(0), key);
    assert_eq!(claim.get::<_, String>(1), legacy);
    let meta = json::parse(&claim.get::<_, String>(2)).unwrap();
    assert_eq!(meta.get("rail"), Some(&Json::str("test")));
    assert_eq!(meta.get("railRef"), Some(&Json::str("bind-hist")));

    let mut c = b.sql();
    c.batch_execute(
        "ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_key_immutable;
         ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_immutable;",
    )
    .unwrap();
    c.execute(
        "UPDATE ledger.ledger_tx SET idempotency_key = 'rewritten-hist-key' WHERE id = $1::text::uuid",
        &[&id],
    )
    .unwrap();
    broken_at(b.chain(), &id);
    assert!(b.post_fails("thb.bind-hist"));
    assert_eq!(b.bal("thb.usdt"), "10");
    assert_eq!(b.tx_count(), 1);
}

#[test]
fn meta_rewritten_on_a_row_posted_before_the_bind_does_not_launder_through_its_claim() {
    let Some(b) = book() else { return };
    let (id, _, legacy) = insert_historical_deposit(&b, "bind-meta");
    assert!(b.chain().ok());
    let mut c = b.sql();
    c.batch_execute(
        "ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_key_immutable;
         ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_immutable;",
    )
    .unwrap();
    c.execute(
        r#"UPDATE ledger.ledger_tx SET meta = '{"rail":"swapped"}'::jsonb, hash = $2 WHERE id = $1::text::uuid"#,
        &[&id, &legacy],
    )
    .unwrap();
    broken_at(b.chain(), &id);
    assert_eq!(
        code(&b.post("thb.bind-meta").unwrap_err()),
        "ledger.posted_claim_mismatch"
    );
    assert_eq!(b.bal("thb.usdt"), "10");
    assert_eq!(b.tx_count(), 1);
}

#[test]
fn a_second_posted_key_for_the_same_journal_movement_is_refused() {
    let Some(b) = book() else { return };
    let tx = b.post("thb.claim-unique").unwrap();
    let (state, _) = refused(b.sql().execute(
        r#"INSERT INTO ledger.ledger_posted_keys (idempotency_key, tx_id, posted_hash, posted_meta)
           VALUES ('another-claim', $1::text::uuid, $2, '{"rail":"test","railRef":"claim-unique"}'::jsonb)"#,
        &[&tx.id, &tx.hash],
    ));
    assert_eq!(state, UNIQUE_VIOLATION);
}

#[test]
fn new_posts_write_a_v2_digest_binding_key_and_meta_even_if_claims_are_tampered_too() {
    let Some(b) = book() else { return };
    let first = b.post("thb.bind-1").unwrap();
    assert!(
        first.hash.starts_with("v2:"),
        "expected v2 digest prefix, got {}",
        first.hash
    );
    assert_eq!(
        chain::hash_version(&first.hash),
        Some(chain::HashVersion::V2)
    );
    assert!(b.chain().ok());

    let mut c = b.sql();
    c.batch_execute(
        "ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_key_immutable;
         ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_immutable;
         ALTER TABLE ledger.ledger_posted_keys DISABLE TRIGGER ledger_posted_keys_immutable;",
    )
    .unwrap();
    c.execute(
        r#"UPDATE ledger.ledger_tx SET meta = '{"rail":"test","railRef":"tampered"}'::jsonb WHERE id = $1::text::uuid"#,
        &[&first.id],
    )
    .unwrap();
    c.execute(
        r#"UPDATE ledger.ledger_posted_keys SET posted_meta = '{"rail":"test","railRef":"tampered"}'::jsonb WHERE tx_id = $1::text::uuid"#,
        &[&first.id],
    )
    .unwrap();
    broken_at(b.chain(), &first.id);

    c.execute(
        r#"UPDATE ledger.ledger_tx SET meta = '{"rail":"test","railRef":"bind-1"}'::jsonb WHERE id = $1::text::uuid"#,
        &[&first.id],
    )
    .unwrap();
    c.execute(
        r#"UPDATE ledger.ledger_posted_keys SET posted_meta = '{"rail":"test","railRef":"bind-1"}'::jsonb WHERE tx_id = $1::text::uuid"#,
        &[&first.id],
    )
    .unwrap();
    assert!(b.chain().ok());

    c.execute(
        "UPDATE ledger.ledger_tx SET idempotency_key = 'deposit:test:tampered-key' WHERE id = $1::text::uuid",
        &[&first.id],
    )
    .unwrap();
    c.execute(
        "UPDATE ledger.ledger_posted_keys SET idempotency_key = 'deposit:test:tampered-key' WHERE tx_id = $1::text::uuid",
        &[&first.id],
    )
    .unwrap();
    broken_at(b.chain(), &first.id);
}

#[test]
fn historical_v1_journal_chains_compatibly_into_new_v2_posts_and_rejects_unknown_versions() {
    let Some(b) = book() else { return };
    let (v1_id, _, v1_hash) = insert_historical_deposit(&b, "bind-hist");
    assert_eq!(chain::hash_version(&v1_hash), Some(chain::HashVersion::V1));
    assert!(b.chain().ok());

    let v2 = b.post("thb.bind-1").unwrap();
    assert_eq!(v2.previous_hash.as_deref(), Some(v1_hash.as_str()));
    assert_eq!(chain::hash_version(&v2.hash), Some(chain::HashVersion::V2));
    assert!(b.chain().ok());

    let mut c = b.sql();
    c.batch_execute(
        "ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_key_immutable;
         ALTER TABLE ledger.ledger_tx DISABLE TRIGGER ledger_tx_immutable;
         ALTER TABLE ledger.ledger_posted_keys DISABLE TRIGGER ledger_posted_keys_immutable;",
    )
    .unwrap();
    let bogus = format!("v3:{v1_hash}");
    c.execute(
        "UPDATE ledger.ledger_tx SET hash = $2 WHERE id = $1::text::uuid",
        &[&v2.id, &bogus],
    )
    .unwrap();
    c.execute(
        "UPDATE ledger.ledger_posted_keys SET posted_hash = $2 WHERE tx_id = $1::text::uuid",
        &[&v2.id, &bogus],
    )
    .unwrap();
    c.execute(
        "UPDATE ledger.chain_tip SET hash = $1 WHERE id = true",
        &[&bogus],
    )
    .unwrap();
    broken_at(b.chain(), &v2.id);
    assert_ne!(v1_id, v2.id);
}

#[test]
fn historical_chain_walk_keeps_the_sequence_prefix() {
    let Some(b) = book() else { return };
    const CUT: i64 = 1_795_000_000_001;
    type Clock = fn() -> i64;
    let posts: [(&str, Clock); 3] = [
        ("pl.neg.deposit", || CUT - 1),
        ("pl.conc.deposit", || CUT + 1),
        ("fom.deposit", || CUT),
    ];
    for (name, clock_ms) in posts {
        engine::post(
            b.store.pool().unwrap(),
            &request(name),
            &EngineOptions {
                clock_ms,
                ..options(Conflict::Refuse)
            },
            &mut Vec::new(),
        )
        .unwrap();
    }

    assert_eq!(b.chain(), Chain::Ok { length: 3 });
    let cutoff = service_kit::time::Instant(CUT).iso();
    assert_eq!(
        reconcile::verify_chain(&mut b.sql(), 1000, Some(&cutoff)).unwrap(),
        Chain::Ok { length: 1 },
    );
}

/// Catches: entries with a wrong time, which a restore to a chosen minute would sort onto the wrong side of it.
#[test]
fn a_clock_that_runs_wrong_books_nothing_and_a_right_one_does() {
    let Some(b) = book() else { return };
    let post = |clock_ms: fn() -> i64| {
        let o = EngineOptions {
            clock_skew_bound_ms: Some(5_000),
            clock_ms,
            ..options(Conflict::Refuse)
        };
        engine::post(
            b.store.pool().unwrap(),
            &request("pl.conc.deposit"),
            &o,
            &mut Vec::new(),
        )
    };
    let wrong: [fn() -> i64; 2] = [
        || svc_ledger::clock::system_ms() + 60_000,
        || svc_ledger::clock::system_ms() - 60_000,
    ];
    for clock in wrong {
        match post(clock) {
            Err(PostError::Refused(f)) => assert_eq!(code(&f), "ledger.writes_blocked_clock_skew"),
            other => panic!("not refused: {other:?}"),
        }
        assert_eq!(b.tx_count(), 0);
    }
    post(svc_ledger::clock::system_ms).unwrap();
    assert_eq!(b.tx_count(), 1);
}

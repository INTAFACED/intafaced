#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use postgres::Client;
use service_kit::json::{self, Json};
use support::TestDb;
use svc_ledger::db::Store;
use svc_ledger::desk::{self, Actor};
use svc_ledger::freeze::MemoryBus;
use svc_ledger::posting::engine::{Conflict, EngineOptions};
use svc_ledger::posting::gate::Caller;
use svc_ledger::posting::{self, Posting};

const CHECK_VIOLATION: &str = "23514";
const FK_VIOLATION: &str = "23503";
const UNIQUE_VIOLATION: &str = "23505";

fn book() -> Option<TestDb> {
    TestDb::new_migrated()
}

fn sql(db: &TestDb) -> Client {
    let mut c = db.client();
    c.batch_execute("SET search_path TO ledger, public")
        .unwrap();
    c
}

fn lit(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

fn refused<T: std::fmt::Debug>(r: Result<T, postgres::Error>) -> (String, String) {
    let e = r.expect_err("the statement was refused");
    let code = e.code().map(|c| c.code().to_owned()).unwrap_or_default();
    let message = e
        .as_db_error()
        .map_or_else(|| e.to_string(), |d| d.message().to_owned());
    (code, message)
}

fn refused_with<T: std::fmt::Debug>(r: Result<T, postgres::Error>, code: &str) -> String {
    let (got, message) = refused(r);
    assert_eq!(got, code, "{message}");
    message
}

fn count(c: &mut Client, query: &str) -> i64 {
    c.query_one(query, &[]).unwrap().get(0)
}

/// Turns 0023's balance-at-commit trigger off for a case whose raw fixtures insert one-sided entries on purpose
/// (`disableBalanceTrigger`); that trigger's own cases are the `journal_*` ones.
fn disable_balance_trigger(c: &mut Client) {
    c.batch_execute(
        "ALTER TABLE ledger.ledger_entries DISABLE TRIGGER ledger_entries_tx_must_balance",
    )
    .unwrap();
}

fn insert_tx(c: &mut impl postgres::GenericClient, key: &str) -> String {
    c.query_one(
        &format!(
            "INSERT INTO ledger.ledger_tx (idempotency_key, module, reason, hash) VALUES ({}, 'test', 'raw sql, no ledger-client', {}) RETURNING id::text",
            lit(key),
            lit(&format!("h-{key}"))
        ),
        &[],
    )
    .unwrap()
    .get(0)
}

fn account(c: &mut impl postgres::GenericClient, asset: &str) -> String {
    c.query_one(
        &format!(
            "INSERT INTO ledger.accounts (owner_type, owner_id, asset_id, kind, purpose) VALUES ('user'::ledger.owner_type, gen_random_uuid()::text, {}, 'available'::ledger.account_kind, '') RETURNING id::text",
            lit(asset)
        ),
        &[],
    )
    .unwrap()
    .get(0)
}

fn entry_sql(
    tx: &str,
    account: &str,
    asset: &str,
    direction: &str,
    amount: &str,
    after: &str,
) -> String {
    format!(
        "INSERT INTO ledger.ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after) VALUES ({}::uuid, {}::uuid, {}, {}::ledger.direction, {amount}::numeric, {after}::numeric)",
        lit(tx),
        lit(account),
        lit(asset),
        lit(direction)
    )
}

fn engine() -> Posting {
    Posting::new(
        Arc::new(MemoryBus::default()),
        "svc-ledger".to_owned(),
        true,
        EngineOptions {
            conflict: Conflict::Refuse,
            clock_skew_bound_ms: None,
            clock_ms: || 1_795_000_000_000,
        },
        false,
        None,
    )
}

fn deposit(store: &Store, p: &Posting, user: &str, amount: &str, rail_ref: &str) -> String {
    let body = json::parse(&format!(
        r#"{{"idempotencyKey":"deposit:test:{rail_ref}","module":"ledger","reason":"deposit.credited","entries":[{{"account":{{"ownerType":"treasury","ownerId":"rail:test","assetId":"USDT","kind":"available"}},"direction":"credit","amount":"{amount}"}},{{"account":{{"ownerType":"user","ownerId":"{user}","assetId":"USDT","kind":"available"}},"direction":"debit","amount":"{amount}"}}],"meta":{{"rail":"test","railRef":"{rail_ref}"}}}}"#
    ))
    .unwrap();
    let ack = posting::post(
        store,
        p,
        Some(&Caller::Legacy(Some("svc-wallet".to_owned()))),
        "dual",
        &body,
        None,
    )
    .unwrap();
    match ack.get("txId") {
        Some(Json::String(id)) => id.clone(),
        other => panic!("txId: {other:?}"),
    }
}

fn real_tx_and_account(c: &mut Client, asset: &str) -> (String, String) {
    disable_balance_trigger(c);
    static PROBE: AtomicUsize = AtomicUsize::new(0);
    let probe = PROBE.fetch_add(1, Ordering::SeqCst);
    let tx = insert_tx(c, &format!("guards-fk-probe-{probe}"));
    (tx, account(c, asset))
}

#[test]
fn guards_refuse_an_entry_whose_asset_is_not_its_accounts_asset() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let (tx, acct) = real_tx_and_account(&mut c, "USDT");
    refused_with(
        c.batch_execute(&entry_sql(&tx, &acct, "BTC", "debit", "1", "1")),
        FK_VIOLATION,
    );
}

#[test]
fn guards_an_account_cannot_be_moved_to_another_asset_while_entries_describe_it() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let (tx, acct) = real_tx_and_account(&mut c, "USDT");
    c.batch_execute(&entry_sql(&tx, &acct, "USDT", "debit", "1", "1"))
        .unwrap();
    refused_with(
        c.batch_execute(&format!(
            "UPDATE accounts SET asset_id = 'BTC' WHERE id = {}::uuid",
            lit(&acct)
        )),
        FK_VIOLATION,
    );
}

#[test]
fn guards_an_asset_holding_live_value_cannot_be_deleted() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    c.batch_execute("INSERT INTO assets (id, kind, decimals) VALUES ('ENTFK', 'crypto', 18) ON CONFLICT (id) DO NOTHING")
        .unwrap();
    let (tx, acct) = real_tx_and_account(&mut c, "ENTFK");
    c.batch_execute(&entry_sql(&tx, &acct, "ENTFK", "debit", "1", "1"))
        .unwrap();
    refused_with(
        c.batch_execute("DELETE FROM assets WHERE id = 'ENTFK'"),
        FK_VIOLATION,
    );
}

#[test]
fn guards_chain_tip_refuses_a_second_row() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(
        c.batch_execute("INSERT INTO chain_tip (id, hash, seq) VALUES (false, 'other', 1)"),
        CHECK_VIOLATION,
    );
    refused_with(
        c.batch_execute("INSERT INTO chain_tip (id, hash, seq) VALUES (true, 'other', 1)"),
        UNIQUE_VIOLATION,
    );
    assert_eq!(count(&mut c, "SELECT count(*) FROM chain_tip"), 1);
}

#[test]
fn guards_posting_freeze_refuses_a_second_row() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(
        c.batch_execute("INSERT INTO posting_freeze (id, frozen, reason, actor) VALUES (false, true, 'other', 'other')"),
        CHECK_VIOLATION,
    );
    assert_eq!(count(&mut c, "SELECT count(*) FROM posting_freeze"), 1);
}

const JOURNAL_USER: &str = "9a3b6f0e-1d2c-4e5f-8a7b-0c1d2e3f4a5b";

fn populated() -> Option<(TestDb, Store, Posting, String)> {
    let db = book()?;
    let store = db.store();
    let p = engine();
    let tx = deposit(&store, &p, JOURNAL_USER, "100", "imm-1");
    Some((db, store, p, tx))
}

#[test]
fn journal_refuses_update_of_a_ledger_entries_row() {
    let Some((db, ..)) = populated() else { return };
    let mut c = sql(&db);
    let m = refused_with(
        c.batch_execute("UPDATE ledger_entries SET amount = 999999"),
        CHECK_VIOLATION,
    );
    assert!(
        m.contains("ledger_entries is append-only: UPDATE refused"),
        "{m}"
    );
    refused_with(
        c.batch_execute("UPDATE ledger_entries SET balance_after = balance_after"),
        CHECK_VIOLATION,
    );
}

#[test]
fn journal_refuses_delete_of_a_ledger_entries_row() {
    let Some((db, _, _, tx)) = populated() else {
        return;
    };
    let mut c = sql(&db);
    let m = refused_with(
        c.batch_execute(&format!(
            "DELETE FROM ledger_entries WHERE tx_id = {}::uuid",
            lit(&tx)
        )),
        CHECK_VIOLATION,
    );
    assert!(
        m.contains("ledger_entries is append-only: DELETE refused"),
        "{m}"
    );
}

fn every_refused_write(tx: &str) -> Vec<String> {
    let id = lit(tx);
    vec![
        "UPDATE ledger_entries SET amount = 999999".to_owned(),
        "UPDATE ledger_entries SET balance_after = balance_after".to_owned(),
        format!("DELETE FROM ledger_entries WHERE tx_id = {id}::uuid"),
        "TRUNCATE ledger_entries".to_owned(),
        "TRUNCATE ledger_tx CASCADE".to_owned(),
        "TRUNCATE accounts CASCADE".to_owned(),
        format!("UPDATE ledger_tx SET hash = hash || 'x' WHERE id = {id}::uuid"),
        format!("UPDATE ledger_tx SET reason = 'edited' WHERE id = {id}::uuid"),
        format!("UPDATE ledger_tx SET posted_at = now() WHERE id = {id}::uuid"),
        format!("UPDATE ledger_tx SET previous_hash = 'x' WHERE id = {id}::uuid"),
        format!("DELETE FROM ledger_tx WHERE id = {id}::uuid"),
    ]
}

#[test]
fn journal_refuses_truncate_of_entries_and_tx_including_through_cascade_from_accounts() {
    let Some((db, ..)) = populated() else { return };
    let mut c = sql(&db);
    let m = refused_with(c.batch_execute("TRUNCATE ledger_entries"), CHECK_VIOLATION);
    assert!(
        m.contains("ledger_entries is append-only: TRUNCATE refused"),
        "{m}"
    );
    let m = refused_with(
        c.batch_execute("TRUNCATE ledger_tx CASCADE"),
        CHECK_VIOLATION,
    );
    assert!(m.contains("append-only: TRUNCATE refused"), "{m}");
    refused_with(
        c.batch_execute("TRUNCATE accounts CASCADE"),
        CHECK_VIOLATION,
    );
}

#[test]
fn journal_refuses_update_and_delete_of_any_ledger_tx_column() {
    let Some((db, _, _, tx)) = populated() else {
        return;
    };
    let mut c = sql(&db);
    for stmt in &every_refused_write(&tx)[6..] {
        let m = refused_with(c.batch_execute(stmt), CHECK_VIOLATION);
        assert!(m.contains("ledger_tx is append-only"), "{stmt}: {m}");
    }
}

fn account_pair(c: &mut Client, a: &str, b: &str) -> (String, String) {
    (account(c, a), account(c, b))
}

#[test]
fn journal_refuses_a_one_sided_transaction_at_commit_and_nothing_of_it_remains() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let (a, _) = account_pair(&mut c, "USDT", "USDT");
    let mut t = c.transaction().unwrap();
    let id = insert_tx(&mut t, "unbal-one-sided");
    t.batch_execute(&entry_sql(&id, &a, "USDT", "debit", "5", "5"))
        .unwrap();
    let m = refused_with(t.commit(), CHECK_VIOLATION);
    assert!(m.contains("does not balance: asset USDT nets to 5"), "{m}");
    assert_eq!(
        count(
            &mut c,
            "SELECT count(*) FROM ledger_tx WHERE idempotency_key = 'unbal-one-sided'"
        ),
        0
    );
}

#[test]
fn journal_refuses_two_entries_that_balance_in_amount_but_not_per_asset() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let (usdt, btc) = account_pair(&mut c, "USDT", "BTC");
    let mut t = c.transaction().unwrap();
    let id = insert_tx(&mut t, "unbal-cross-asset");
    t.batch_execute(&entry_sql(&id, &usdt, "USDT", "debit", "5", "5"))
        .unwrap();
    t.batch_execute(&entry_sql(&id, &btc, "BTC", "credit", "5", "5"))
        .unwrap();
    let m = refused_with(t.commit(), CHECK_VIOLATION);
    assert!(m.contains("does not balance"), "{m}");
}

#[test]
fn journal_refuses_unequal_amounts_in_the_same_asset() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let (a, b) = account_pair(&mut c, "USDT", "USDT");
    let mut t = c.transaction().unwrap();
    let id = insert_tx(&mut t, "unbal-unequal");
    t.batch_execute(&entry_sql(&id, &a, "USDT", "debit", "5", "5"))
        .unwrap();
    t.batch_execute(&entry_sql(
        &id,
        &b,
        "USDT",
        "credit",
        "4.999999999999999999",
        "4",
    ))
    .unwrap();
    refused_with(t.commit(), CHECK_VIOLATION);
}

fn raw_key(c: &mut Client, key: &str) -> Result<(), postgres::Error> {
    c.batch_execute(&format!(
        "INSERT INTO ledger_tx (idempotency_key, module, reason, hash) VALUES ({}, 'test', 'raw sql, no ledger-client', {})",
        lit(key),
        lit(&format!("h{key}"))
    ))
}

#[test]
fn idempotency_key_refuses_a_short_key_via_raw_sql() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    for key in ["", "x", "short", "1234567"] {
        let (code, m) = refused(raw_key(&mut c, key));
        assert_eq!(code, CHECK_VIOLATION, "{key:?}: {m}");
    }
}

#[test]
fn idempotency_key_the_empty_key_cannot_be_squatted() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(raw_key(&mut c, ""), CHECK_VIOLATION);
    assert_eq!(
        count(
            &mut c,
            "SELECT count(*) FROM ledger_tx WHERE idempotency_key = ''"
        ),
        0
    );
}

fn outbox(
    c: &mut Client,
    tx: &str,
    payload: &str,
    correlation: &str,
) -> Result<(), postgres::Error> {
    c.batch_execute(&format!(
        "INSERT INTO ledger_tx_outbox (tx_id, payload, correlation_id) VALUES ({}::uuid, {}::jsonb, {})",
        lit(tx),
        lit(payload),
        lit(correlation)
    ))
}

#[test]
fn outbox_amount_refuses_an_empty_payload_and_a_number_then_stores_the_decimal_string() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let tx: String = c
        .query_one(
            "INSERT INTO ledger_tx (idempotency_key, module, reason, hash) VALUES ('l57outbox', 'test', 'outbox amount string', 'h-l57-outbox') RETURNING id::text",
            &[],
        )
        .unwrap()
        .get(0);
    refused_with(outbox(&mut c, &tx, "{}", "l57-empty"), CHECK_VIOLATION);
    refused_with(
        outbox(&mut c, &tx, r#"{"entries":[{"amount":1}]}"#, "l57-number"),
        CHECK_VIOLATION,
    );
    outbox(&mut c, &tx, r#"{"entries":[{"amount":"1"}]}"#, "l57-string").unwrap();
    assert_eq!(
        count(
            &mut c,
            &format!(
                "SELECT count(*) FROM ledger_tx_outbox WHERE tx_id = {}::uuid",
                lit(&tx)
            )
        ),
        1
    );
}

#[test]
fn outbox_amount_checks_each_direct_entry_without_lax_jsonpath_unwrapping() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let tx: String = c
        .query_one(
            "INSERT INTO ledger_tx (idempotency_key, module, reason, hash) VALUES ('structural-outbox', 'test', 'direct entries', 'fixture-hash') RETURNING id::text",
            &[],
        )
        .unwrap()
        .get(0);
    for entry in [
        "[]",
        "[[]]",
        "{}",
        "null",
        "1",
        r#""1""#,
        r#"{"amount":[]}"#,
        r#"{"amount":{}}"#,
        r#"{"amount":null}"#,
        r#"{"amount":1}"#,
        r#"{"amount":"NaN"}"#,
        r#"{"amount":"1e3"}"#,
    ] {
        let (code, m) = refused(outbox(
            &mut c,
            &tx,
            &format!(r#"{{"entries":[{entry}]}}"#),
            "structural",
        ));
        assert_eq!(code, CHECK_VIOLATION, "{entry}: {m}");
    }
    for amount in [
        "1",
        "0.000000000000000001",
        "-123.456",
        "9007199254740993.123456789012345678",
    ] {
        outbox(
            &mut c,
            &tx,
            &format!(r#"{{"entries":[{{"amount":"{amount}"}}]}}"#),
            "decimal",
        )
        .unwrap();
        c.batch_execute(&format!(
            "DELETE FROM ledger_tx_outbox WHERE tx_id = {}::uuid",
            lit(&tx)
        ))
        .unwrap();
    }
}

const ASSET_USER: &str = "0007e7f3-2e25-4dc9-88b4-146db6d491f0";

fn open_account(asset: &str) -> String {
    format!(
        "INSERT INTO accounts (owner_type, owner_id, asset_id, kind, purpose) VALUES ('user'::owner_type, {}, {}, 'available'::account_kind, '')",
        lit(ASSET_USER),
        lit(asset)
    )
}

#[test]
fn asset_fk_refuses_an_account_in_an_asset_with_no_row_in_ledger_assets() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(c.batch_execute(&open_account("USTD")), FK_VIOLATION);
}

#[test]
fn asset_fk_refuses_an_update_that_moves_an_account_into_an_unregistered_asset() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    c.batch_execute(&open_account("ETH")).unwrap();
    refused_with(
        c.batch_execute("UPDATE accounts SET asset_id = 'ETHH' WHERE asset_id = 'ETH'"),
        FK_VIOLATION,
    );
}

#[test]
fn asset_fk_refuses_an_entry_in_an_unregistered_asset_even_on_a_valid_account() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let acct: String = c
        .query_one(
            &format!(
                "INSERT INTO accounts (owner_type, owner_id, asset_id, kind, purpose) VALUES ('user'::owner_type, {}, 'USDC', 'available'::account_kind, '') RETURNING id::text",
                lit(ASSET_USER)
            ),
            &[],
        )
        .unwrap()
        .get(0);
    let tx: String = c
        .query_one(
            &format!(
                "INSERT INTO ledger_tx (module, reason, idempotency_key, hash) VALUES ('ledger', 'asset-fk-probe', {}, 'not-a-real-chain-hash') RETURNING id::text",
                lit(&format!("asset-fk-{ASSET_USER}"))
            ),
            &[],
        )
        .unwrap()
        .get(0);
    refused_with(
        c.batch_execute(&entry_sql(&tx, &acct, "USDCC", "credit", "1", "1")),
        FK_VIOLATION,
    );
}

#[test]
fn asset_fk_refuses_deleting_an_asset_that_still_holds_balances() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    c.batch_execute(&open_account("AUD")).unwrap();
    refused_with(
        c.batch_execute("DELETE FROM assets WHERE id = 'AUD'"),
        FK_VIOLATION,
    );
}

const OWNER_USER: &str = "0007e7f3-2e25-4dc9-88b4-146db6d491f0";
const MEMBER_ID: &str = "1042";

fn owner_insert(owner_type: &str, owner_id: &str) -> String {
    format!(
        "INSERT INTO accounts (owner_type, owner_id, asset_id, kind, purpose) VALUES ({}::owner_type, {}, 'USDT', 'available'::account_kind, '')",
        lit(owner_type),
        lit(owner_id)
    )
}

#[test]
fn owner_space_refuses_a_vendored_bigint_member_id_in_a_user_account() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(
        c.batch_execute(&owner_insert("user", MEMBER_ID)),
        CHECK_VIOLATION,
    );
}

#[test]
fn owner_space_refuses_an_uppercase_uuid() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(
        c.batch_execute(&owner_insert("user", &OWNER_USER.to_uppercase())),
        CHECK_VIOLATION,
    );
}

#[test]
fn owner_space_refuses_a_uuid_in_a_platform_account() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(
        c.batch_execute(&owner_insert("treasury", OWNER_USER)),
        CHECK_VIOLATION,
    );
    refused_with(
        c.batch_execute(&owner_insert(
            "house",
            "a50e8400-e29b-41d4-a716-446655440000",
        )),
        CHECK_VIOLATION,
    );
}

#[test]
fn owner_space_refuses_an_update_that_moves_an_account_into_the_wrong_space() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    c.batch_execute(&owner_insert("user", OWNER_USER)).unwrap();
    refused_with(
        c.batch_execute(&format!(
            "UPDATE accounts SET owner_id = {} WHERE owner_id = {}",
            lit(MEMBER_ID),
            lit(OWNER_USER)
        )),
        CHECK_VIOLATION,
    );
}

const LOCK_USER: &str = "0007e7f3-2e25-4dc9-88b4-146db6d491f0";

fn kind_with_purpose(kind: &str, purpose: &str) -> String {
    format!(
        "INSERT INTO accounts (owner_type, owner_id, asset_id, kind, purpose) VALUES ('user'::owner_type, {}, 'USDT', {}::account_kind, {})",
        lit(LOCK_USER),
        lit(kind),
        lit(purpose)
    )
}

fn lock_kinds(c: &mut Client) -> Vec<String> {
    c.query(
        "SELECT k::text FROM unnest(enum_range(NULL::ledger.account_kind)) AS k",
        &[],
    )
    .unwrap()
    .iter()
    .map(|r| r.get::<_, String>(0))
    .filter(|k| k != "available")
    .collect()
}

#[test]
fn lock_purpose_refuses_every_unpurposed_lock_kind_via_raw_sql() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    for kind in lock_kinds(&mut c) {
        let (code, m) = refused(c.batch_execute(&kind_with_purpose(&kind, "")));
        assert_eq!(code, CHECK_VIOLATION, "{kind}: {m}");
    }
}

#[test]
fn lock_purpose_refuses_a_legacy_stamp() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(
        c.batch_execute(&kind_with_purpose(
            "collateral",
            &format!("legacy:{LOCK_USER}"),
        )),
        CHECK_VIOLATION,
    );
}

#[test]
fn lock_purpose_refuses_whitespace_only_and_padded_purposes() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    for purpose in ["   ", "order:x ", "order:x\t", "\t\t\t"] {
        let (code, m) = refused(c.batch_execute(&kind_with_purpose("hold", purpose)));
        assert_eq!(code, CHECK_VIOLATION, "{purpose:?}: {m}");
    }
}

#[test]
fn lock_purpose_refuses_a_purpose_on_available() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    refused_with(
        c.batch_execute(&kind_with_purpose("available", "split")),
        CHECK_VIOLATION,
    );
}

const OPERATOR: &str = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const ACCESS_USER: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

fn record(
    store: &Store,
    actor: &str,
    request: &str,
    owner_type: &str,
    owner_id: &str,
    action: &str,
) {
    desk::record_lookup(
        store,
        Actor {
            actor_id: actor,
            request_id: Some(request),
        },
        owner_type,
        owner_id,
        action,
    )
    .unwrap();
}

#[test]
fn access_log_refuses_update_delete_and_truncate() {
    let Some(db) = book() else { return };
    record(
        &db.store(),
        OPERATOR,
        "req-db-2",
        "house",
        "fees",
        "owner_balances.read",
    );
    let mut c = sql(&db);
    for stmt in [
        "UPDATE operator_access_log SET actor_id = 'someone-else' WHERE request_id = 'req-db-2'",
        "DELETE FROM operator_access_log WHERE request_id = 'req-db-2'",
        "TRUNCATE operator_access_log",
    ] {
        let (_, m) = refused(c.batch_execute(stmt));
        assert!(m.contains("append-only"), "{stmt}: {m}");
    }
    assert_eq!(count(&mut c, "SELECT count(*) FROM operator_access_log"), 1);
}

#[test]
fn access_log_refuses_an_empty_actor_and_an_unknown_action() {
    let Some(db) = book() else { return };
    let empty_actor = desk::record_lookup(
        &db.store(),
        Actor {
            actor_id: "",
            request_id: None,
        },
        "user",
        ACCESS_USER,
        "owner_balances.read",
    );
    assert!(empty_actor.is_err(), "{empty_actor:?}");
    let mut c = sql(&db);
    refused_with(
        c.batch_execute("INSERT INTO operator_access_log (actor_id, action, target_owner_type, target_owner_id) VALUES ('', 'owner_balances.read', 'user', 'u')"),
        CHECK_VIOLATION,
    );
    refused_with(
        c.batch_execute("INSERT INTO operator_access_log (actor_id, action, target_owner_type, target_owner_id) VALUES ('op', 'export', 'user', 'u')"),
        CHECK_VIOLATION,
    );
    assert_eq!(count(&mut c, "SELECT count(*) FROM operator_access_log"), 0);
}

#[test]
fn guards_refuse_an_entry_in_an_asset_that_was_never_registered() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let (tx, acct) = real_tx_and_account(&mut c, "USDT");
    refused_with(
        c.batch_execute(&entry_sql(&tx, &acct, "NOTANASSET", "credit", "1", "1")),
        FK_VIOLATION,
    );
}

#[test]
fn guards_refuse_a_purpose_past_128_characters() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    let purpose = format!("loan:{}", "a".repeat(124));
    assert_eq!(purpose.chars().count(), 129);
    refused_with(
        c.batch_execute(&hold_with_purpose(&purpose)),
        CHECK_VIOLATION,
    );
}

#[test]
fn lock_purpose_refuses_unicode_white_space_pads_string_trim_strips() {
    let Some(db) = book() else { return };
    let mut c = sql(&db);
    for pad in [
        '\u{FEFF}', '\u{2028}', '\u{2029}', '\u{3000}', '\u{000B}', '\u{00A0}',
    ] {
        let (code, m) =
            refused(c.batch_execute(&kind_with_purpose("hold", &format!("order:x{pad}"))));
        assert_eq!(code, CHECK_VIOLATION, "U+{:04X}: {m}", u32::from(pad));
    }
}

fn hold_with_purpose(purpose: &str) -> String {
    format!(
        "INSERT INTO accounts (owner_type, owner_id, asset_id, kind, purpose) VALUES ('user'::owner_type, {}, 'USDT', 'hold'::account_kind, {})",
        lit(PURPOSE_USER),
        lit(purpose)
    )
}

const PURPOSE_USER: &str = "5f1e9c62-0d3a-4a7e-9b21-8c4a6f0e1d55";

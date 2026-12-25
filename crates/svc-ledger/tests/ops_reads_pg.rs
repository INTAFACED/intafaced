#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::sync::mpsc;
use std::time::Duration;

use postgres::Client;
use service_kit::json::{self, Json};
use service_kit::schema::{Outcome, Value};
use service_kit::time::Instant;
use support::TestDb;
use svc_ledger::door;
use svc_ledger::errors::{self, Failure};
use svc_ledger::ops_reads::{self, RECONCILIATION_EVALUATION_SETTLE_SECONDS};

const BOOKS: &str = include_str!("fixtures/ops-reads-books.json");
const BOUND: i64 = 50;

fn migrated() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

fn client(db: &TestDb) -> Client {
    let mut c = db.client();
    c.batch_execute("SET search_path = ledger, public").unwrap();
    c
}

fn books() -> Json {
    json::parse(BOOKS).unwrap()
}

fn s(j: &Json, k: &str) -> String {
    match j.get(k) {
        Some(Json::String(v)) => v.clone(),
        other => panic!("{k}: {other:?}"),
    }
}

fn list<'a>(j: &'a Json, k: &str) -> &'a [Json] {
    match j.get(k) {
        Some(Json::Array(v)) => v,
        other => panic!("{k}: {other:?}"),
    }
}

fn now_ms() -> i64 {
    i64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis(),
    )
    .unwrap()
}

fn pause(ms: u64) {
    std::thread::sleep(Duration::from_millis(ms));
}

struct Booked {
    id: String,
    seq: i64,
    posted_at: Instant,
}

fn book(c: &mut Client, post: &Json, key: Option<&str>) -> Booked {
    let mut tx = c.transaction().unwrap();
    let key = key.map_or_else(|| s(post, "idempotencyKey"), str::to_owned);
    let row = tx
        .query_one(
            "WITH tip AS (SELECT hash FROM chain_tip WHERE id = true FOR UPDATE)
             INSERT INTO ledger_tx (idempotency_key, module, reason, posted_at, hash, previous_hash)
             SELECT $1, $2, $3, date_trunc('milliseconds', clock_timestamp()), md5($1), (SELECT hash FROM tip)
             RETURNING id::text, seq, (extract(epoch FROM posted_at) * 1000)::int8",
            &[&key, &s(post, "module"), &s(post, "reason")],
        )
        .unwrap();
    let (id, seq, at): (String, i64, i64) = (row.get(0), row.get(1), row.get(2));
    for e in list(post, "entries") {
        let account = (
            s(e, "ownerType"),
            s(e, "ownerId"),
            s(e, "assetId"),
            s(e, "kind"),
            s(e, "purpose"),
        );
        let found = tx
            .query(
                "SELECT id::text FROM accounts WHERE owner_type = $1::text::owner_type AND owner_id = $2 AND asset_id = $3
                   AND kind = $4::text::account_kind AND purpose = $5",
                &[&account.0, &account.1, &account.2, &account.3, &account.4],
            )
            .unwrap();
        let account_id: String = match found.first() {
            Some(r) => r.get(0),
            None => tx
                .query_one(
                    "INSERT INTO accounts (owner_type, owner_id, asset_id, kind, purpose)
                     VALUES ($1::text::owner_type, $2, $3, $4::text::account_kind, $5) RETURNING id::text",
                    &[&account.0, &account.1, &account.2, &account.3, &account.4],
                )
                .unwrap()
                .get(0),
        };
        let sign = if s(e, "direction") == "debit" {
            "+"
        } else {
            "-"
        };
        tx.execute(
            &format!(
                "WITH moved AS (
                   UPDATE accounts SET balance = balance {sign} $2::text::numeric WHERE id = $1::text::uuid
                   RETURNING balance
                 )
                 INSERT INTO ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
                 SELECT $3::text::uuid, $1::text::uuid, $4, $5::text::direction, $2::text::numeric, balance FROM moved"
            ),
            &[
                &account_id,
                &s(e, "amount"),
                &id,
                &account.2,
                &s(e, "direction"),
            ],
        )
        .unwrap();
    }
    tx.execute(
        "UPDATE chain_tip SET seq = $1, hash = md5($2), updated_at = clock_timestamp() WHERE id = true",
        &[&seq, &key],
    )
    .unwrap();
    tx.commit().unwrap();
    pause(3);
    Booked {
        id,
        seq,
        posted_at: Instant(at),
    }
}

fn parsed(name: &str, input: &Json) -> Value {
    match door::parse(name, Value::from_json(input)).unwrap() {
        Outcome::Ok(v) => v,
        Outcome::Issues(i) => panic!("{name}: {i:?}"),
    }
}

fn door_answer(db: &TestDb, door: &str, body: Option<&Json>, bound: Option<i64>) -> (u16, Json) {
    let input = match body {
        Some(b) if door != "restoreWatermark" => parsed(door, b),
        _ => Value::Undefined,
    };
    match ops_reads::answer(
        door,
        &db.store(),
        &input,
        body,
        bound,
        RECONCILIATION_EVALUATION_SETTLE_SECONDS,
        now_ms,
    ) {
        Ok(j) => (200, j),
        Err(e) => errors::http_error(&e),
    }
}

fn deposit(c: &mut Client, n: u32) -> Booked {
    let posts = books();
    book(
        c,
        posts.get("deposit").unwrap(),
        Some(&format!("deposit:crypto-native:tx-wm-{n}")),
    )
}

#[test]
fn restore_answers_the_genesis_tip_before_any_post_and_the_newest_seq_at_or_before_the_cut_off_after()
 {
    let Some(db) = migrated() else { return };
    let store = db.store();
    let mut c = client(&db);
    let before = Instant(now_ms());
    pause(70);
    let genesis = ops_reads::restore_watermark_as_of(&store, before, Some(BOUND)).unwrap();
    assert_eq!((genesis.position.as_str(), genesis.integrity), ("0", None));

    deposit(&mut c, 1);
    deposit(&mut c, 2);
    pause(70);
    let cut_off = Instant(now_ms());
    pause(70);
    let at_cut = ops_reads::restore_watermark_as_of(&store, cut_off, Some(BOUND)).unwrap();
    let live_at_cut = ops_reads::restore_watermark(&mut c).unwrap();
    assert_eq!(at_cut.position, live_at_cut.position);
    assert_eq!(at_cut.integrity, live_at_cut.integrity);
    let hash: String = c
        .query_one(
            "SELECT hash FROM ledger_tx WHERE seq = $1::text::int8",
            &[&at_cut.position],
        )
        .unwrap()
        .get(0);
    assert_eq!(at_cut.integrity.as_deref(), Some(hash.as_str()));

    deposit(&mut c, 3);
    let newest = deposit(&mut c, 4);
    let live = ops_reads::restore_watermark(&mut c).unwrap();
    assert_eq!(live.position, newest.seq.to_string());
    assert!(live.position.parse::<i64>().unwrap() > at_cut.position.parse::<i64>().unwrap());
    let again = ops_reads::restore_watermark_as_of(&store, cut_off, Some(BOUND)).unwrap();
    assert_eq!(again.position, at_cut.position);
    assert_eq!(again.integrity, at_cut.integrity);
    assert_ne!(live.integrity, at_cut.integrity);
    assert_eq!(again.last_write_at, live.last_write_at);
    assert_eq!(live.last_write_at, Some(newest.posted_at.iso()));
}

#[test]
fn restore_refuses_a_cut_off_not_yet_past_the_bound_and_any_cut_off_while_the_bound_is_blank() {
    let Some(db) = migrated() else { return };
    let store = db.store();
    let code = |r: Result<ops_reads::Watermark, Failure>| match r {
        Err(Failure::Ledger { code, .. }) => code,
        other => panic!("{other:?}"),
    };
    let future = Instant(now_ms() + 60_000);
    assert_eq!(
        code(ops_reads::restore_watermark_as_of(
            &store,
            future,
            Some(BOUND)
        )),
        "ledger.restore_asof_unanswerable"
    );
    assert_eq!(
        code(ops_reads::restore_watermark_as_of(
            &store,
            Instant(now_ms()),
            Some(BOUND)
        )),
        "ledger.restore_asof_unanswerable"
    );
    assert_eq!(
        code(ops_reads::restore_watermark_as_of(
            &store,
            Instant(now_ms() - 60_000),
            None
        )),
        "ledger.skew_bound_unset"
    );
    let (status, body) = door_answer(
        &db,
        "restoreWatermark",
        Some(&Json::obj([("asOf", Json::str(future.iso()))])),
        Some(BOUND),
    );
    assert_eq!(
        (status, s(&body, "code").as_str()),
        (409, "ledger.restore_asof_unanswerable")
    );
    let (status, body) = door_answer(
        &db,
        "restoreWatermark",
        Some(&Json::obj([("asOf", Json::str("2026-01-01T00:00:00Z"))])),
        None,
    );
    assert_eq!(
        (status, s(&body, "code").as_str()),
        (409, "ledger.skew_bound_unset")
    );
}

#[test]
fn restore_waits_out_a_post_holding_the_chain_tip_so_a_post_in_flight_is_counted() {
    let Some(db) = migrated() else { return };
    let cut_off = Instant(now_ms() - 1000);
    let (locked_tx, locked_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let url = db.url.clone();
    let holder = std::thread::spawn(move || {
        let mut c = Client::connect(&url, postgres::NoTls).unwrap();
        c.batch_execute("SET search_path = ledger, public").unwrap();
        let mut tx = c.transaction().unwrap();
        tx.query("SELECT seq FROM chain_tip WHERE id = true FOR UPDATE", &[])
            .unwrap();
        locked_tx.send(()).unwrap();
        release_rx.recv().unwrap();
        tx.commit().unwrap();
    });
    locked_rx.recv().unwrap();
    let (done_tx, done_rx) = mpsc::channel();
    let store = db.store();
    let reader = std::thread::spawn(move || {
        let r = ops_reads::restore_watermark_as_of(&store, cut_off, Some(BOUND));
        done_tx.send(()).unwrap();
        r
    });
    assert!(
        done_rx.recv_timeout(Duration::from_millis(200)).is_err(),
        "the read waits while a post holds the tip"
    );
    release_tx.send(()).unwrap();
    holder.join().unwrap();
    let at = reader.join().unwrap().unwrap();
    assert!(at.position.bytes().all(|b| b.is_ascii_digit()) && !at.position.is_empty());
}

#[test]
fn restore_answers_live_for_an_empty_body_as_of_the_instant_for_as_of_echoed_and_refuses_a_bad_one()
{
    let Some(db) = migrated() else { return };
    let booked = deposit(&mut client(&db), 1);
    let ask = |body: Option<&Json>| door_answer(&db, "restoreWatermark", body, Some(BOUND));
    for body in [None, Some(Json::Null), Some(Json::Object(Vec::new()))] {
        let (status, live) = ask(body.as_ref());
        assert_eq!(status, 200);
        assert_eq!(s(&live, "service"), "ledger");
        assert_eq!(s(&live, "kind"), "chain_tip.seq");
        assert_eq!(s(&live, "position"), "1");
        assert!(live.get("asOf").is_none());
        assert!(service_kit::time::zod_datetime(&s(&live, "readAt"), true).is_some());
    }
    let cut_off = Instant(booked.posted_at.0 - 1000).iso();
    let (status, at) = ask(Some(&Json::obj([("asOf", Json::str(cut_off.clone()))])));
    assert_eq!(status, 200);
    assert_eq!(s(&at, "asOf"), cut_off);
    assert_eq!(s(&at, "position"), "0");
    assert_eq!(at.get("integrity"), Some(&Json::Null));
    let Json::Object(fields) = &at else { panic!() };
    assert_eq!(
        fields.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(),
        [
            "service",
            "kind",
            "position",
            "integrity",
            "lastWriteAt",
            "readAt",
            "asOf"
        ]
    );
    for bad in [
        Json::obj([("asOf", Json::str("yesterday"))]),
        Json::obj([
            ("asOf", Json::str(cut_off.clone())),
            ("live", Json::Bool(true)),
        ]),
        Json::str(cut_off.clone()),
        Json::Array(Vec::new()),
        Json::int(7),
    ] {
        let (status, body) = ask(Some(&bad));
        assert_eq!(status, 400, "{}", bad.compact());
        assert_eq!(s(&body, "code"), "ledger.restore_asof_invalid");
        assert_eq!(
            s(&body, "message"),
            "restore watermark: send {} or { asOf } with one instant and its offset"
        );
    }
}

#[test]
fn restore_on_a_book_without_its_tip_is_the_ledgers_own_500() {
    let Some(db) = migrated() else { return };
    client(&db).batch_execute("DELETE FROM chain_tip").unwrap();
    let (status, body) = door_answer(&db, "restoreWatermark", None, Some(BOUND));
    assert_eq!(status, 500);
    assert_eq!(s(&body, "code"), "ledger.uninitialised");
}

const SOURCES: &str = r#"{"ledger":{"asOf":"2026-01-01T00:00:00.000Z"},"outside":{"asOf":"unset"},"parity":{"asOf":"unset"}}"#;

fn control(c: &mut Client) -> String {
    c.query_one(
        "INSERT INTO reconciliation_controls (template, state, severity, account_set, schedule, tolerance, defined_by, defined_reason)
         VALUES ('outside_balance', 'active', 'critical',
                 '{\"mode\":\"query\",\"assetId\":\"USDT\",\"ownerIdPrefix\":\"abcdefab-8888-4888-8888-\"}'::jsonb,
                 '{\"cadence\":\"daily\",\"hour\":0,\"minute\":0}'::jsonb, '{\"default\":\"0\"}'::jsonb,
                 'operator-1', 'the feed test')
         RETURNING id::text",
        &[],
    )
    .unwrap()
    .get(0)
}

fn run(c: &mut Client, control_id: &str, n: u32) -> String {
    c.query_one(
        "INSERT INTO reconciliation_control_runs (control_id, operation_id, fingerprint, status, phase, error_code, as_of, read_at,
                                                  margin, sources, evidence, outside_side, period_start, period_end,
                                                  actor_id, reason, finished_at)
         VALUES ($1::text::uuid, $2, $2, 'UNSET', 'outside', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'unset',
                 $3::text::jsonb, '{\"accounts\":[],\"assets\":[{\"assetId\":\"USDT\",\"observed\":\"0\",\"expected\":\"unset\",\"difference\":\"unset\",\"tolerance\":\"0\"}],\"compared\":0}'::jsonb,
                 'unset', '2025-12-31T00:00:00Z', '2026-01-01T00:00:00Z', 'operator-1', 'the feed test',
                 clock_timestamp() - interval '1 day')
         RETURNING id::text",
        &[&control_id, &format!("op-feed-{n}"), &SOURCES],
    )
    .unwrap()
    .get(0)
}

fn feed(db: &TestDb, input: &Json) -> Result<Json, Failure> {
    ops_reads::reconciliation_evaluations(
        &mut client(db),
        &parsed("reconciliationEvaluations", input),
    )
}

fn ask(after: Json, limit: i64) -> Json {
    Json::obj([("after", after), ("limit", Json::int(limit))])
}

fn ids(page: &Json) -> Vec<String> {
    list(page, "evaluations")
        .iter()
        .map(|e| s(e.get("run").unwrap(), "id"))
        .collect()
}

#[test]
fn evaluations_feed_settled_runs_oldest_first_a_cursor_never_hands_a_row_back_started_and_unsettled_runs_wait()
 {
    let Some(db) = migrated() else { return };
    let mut c = client(&db);
    let defined = control(&mut c);
    let runs: Vec<String> = (0..5).map(|n| run(&mut c, &defined, n)).collect();
    let (first, second, started, open, fresh) = (&runs[0], &runs[1], &runs[2], &runs[3], &runs[4]);
    let set = |sql: &str, id: &str| {
        client(&db)
            .execute(
                &format!("UPDATE reconciliation_control_runs SET {sql} WHERE id = $1::text::uuid"),
                &[&id],
            )
            .unwrap();
    };
    set("finished_at = '2020-01-01T00:00:00.000001Z'", first);
    set("finished_at = '2020-01-01T00:00:00.000002Z'", second);
    set(
        "status = 'started', finished_at = '2020-01-01T00:00:00.000003Z'",
        started,
    );
    set("finished_at = NULL", open);
    set("finished_at = clock_timestamp() + interval '1 hour'", fresh);

    let page1 = feed(&db, &ask(Json::Null, 1)).unwrap();
    assert_eq!(ids(&page1), std::slice::from_ref(first));
    let e = &list(&page1, "evaluations")[0];
    let r = e.get("run").unwrap();
    assert_eq!(s(r, "controlId"), defined);
    assert_eq!(s(r, "status"), "UNSET");
    assert_eq!(s(e, "finishedAt"), "2020-01-01T00:00:00.000001Z");
    assert_eq!(
        e.get("severity").unwrap().compact(),
        r#"{"status":"set","value":"critical"}"#
    );
    assert!(r.get("accounts").is_none());
    assert_eq!(
        r.compact(),
        format!(
            r#"{{"id":"{first}","controlId":"{defined}","status":"UNSET","compared":0,"phase":{{"status":"set","value":"outside"}},"errorCode":{{"status":"unset"}},"asOf":"2026-01-01T00:00:00.000Z","readAt":"2026-01-01T00:00:00.000Z","margin":{{"status":"unset"}},"sources":{SOURCES},"outsideSide":"unset","periodStart":"2025-12-31T00:00:00.000Z","periodEnd":"2026-01-01T00:00:00.000Z","assets":[{{"assetId":"USDT","observed":"0","expected":"unset","difference":"unset","tolerance":"0"}}]}}"#
        )
    );
    assert_eq!(
        page1.get("next").unwrap().compact(),
        format!(r#"{{"finishedAt":"2020-01-01T00:00:00.000001Z","id":"{first}"}}"#)
    );

    let page2 = feed(&db, &ask(page1.get("next").unwrap().clone(), 1)).unwrap();
    assert_eq!(ids(&page2), std::slice::from_ref(second));
    assert_eq!(
        page2.get("next").unwrap().compact(),
        format!(r#"{{"finishedAt":"2020-01-01T00:00:00.000002Z","id":"{second}"}}"#)
    );

    let rest = feed(&db, &ask(page2.get("next").unwrap().clone(), 500)).unwrap();
    let rest_ids = ids(&rest);
    for id in [first, second, started, open, fresh] {
        assert!(!rest_ids.contains(id));
    }
    let order: Vec<String> = list(&rest, "evaluations")
        .iter()
        .map(|e| format!("{}|{}", s(e, "finishedAt"), s(e.get("run").unwrap(), "id")))
        .collect();
    let mut sorted = order.clone();
    sorted.sort();
    assert_eq!(order, sorted);

    set(
        &format!(
            "finished_at = clock_timestamp() - make_interval(secs => {})",
            RECONCILIATION_EVALUATION_SETTLE_SECONDS + 1
        ),
        fresh,
    );
    let settled = feed(&db, &ask(page2.get("next").unwrap().clone(), 500)).unwrap();
    assert_eq!(ids(&settled).iter().filter(|id| *id == fresh).count(), 1);
    let drained = feed(&db, &ask(settled.get("next").unwrap().clone(), 500)).unwrap();
    assert!(!ids(&drained).contains(fresh));
    let far = Json::obj([
        ("finishedAt", Json::str("2999-01-01T00:00:00.000000Z")),
        ("id", Json::str(first.clone())),
    ]);
    let empty = feed(&db, &ask(far.clone(), 5)).unwrap();
    assert_eq!(
        empty.compact(),
        Json::obj([("evaluations", Json::Array(Vec::new())), ("next", far)]).compact()
    );

    for bad in [
        ask(Json::Null, 501),
        ask(
            Json::obj([
                ("finishedAt", Json::str("yesterday")),
                ("id", Json::str(first.clone())),
            ]),
            5,
        ),
        Json::obj([("limit", Json::int(5)), ("extra", Json::int(1))]),
    ] {
        assert!(matches!(
            door::parse("reconciliationEvaluations", Value::from_json(&bad)),
            Ok(Outcome::Issues(_))
        ));
    }

    set("sources = '{}'::jsonb", first);
    let broken = feed(&db, &ask(Json::Null, 1));
    assert_eq!(broken, Err(Failure::Fault));
    assert_eq!(
        errors::http_error(&broken.unwrap_err()),
        (
            500,
            Json::obj([("message", Json::str("Ledger request failed"))])
        )
    );
    client(&db)
        .execute(
            "UPDATE reconciliation_control_runs SET sources = $2::text::jsonb WHERE id = $1::text::uuid",
            &[first, &SOURCES],
        )
        .unwrap();
    assert_eq!(
        ids(&feed(&db, &ask(Json::Null, 1)).unwrap()),
        std::slice::from_ref(first)
    );
}

#[test]
fn transactions_exist_answers_the_booked_ids_asked_lower_cased_in_the_order_asked_each_once() {
    let Some(db) = migrated() else { return };
    let mut c = client(&db);
    let a = deposit(&mut c, 1).id;
    let b = deposit(&mut c, 2).id;
    let missing = "99999999-9999-4999-8999-999999999999";
    let input = Json::obj([(
        "txIds",
        Json::Array(vec![
            Json::str(b.to_uppercase()),
            Json::str(missing),
            Json::str(a.clone()),
            Json::str(b.clone()),
        ]),
    )]);
    let (status, reply) = door_answer(&db, "transactionsExist", Some(&input), None);
    assert_eq!(status, 200);
    assert_eq!(reply.compact(), format!(r#"{{"found":["{b}","{a}"]}}"#));
}

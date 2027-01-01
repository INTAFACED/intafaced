#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};

use service_kit::json::{self, Json};
use service_kit::s2s::{self, system_seconds};
use service_kit::server::Request;
use svc_bank::db::{self, SCHEMA_MISSING, Store, with_client};
use svc_bank::door::{BankDoor, DoorConfig, ServiceAuth, system_now};
use svc_bank::migrate::MIGRATIONS;
use svc_bank::recovery::{AdvisoryLock, Lock};
use svc_bank::restore_watermark;

use crate::support;
use support::TestDb;

const INTERNAL: &str = "placeholder-bank-store-pg-internal-secret-0";

fn door(store: Store) -> BankDoor {
    BankDoor::new(DoorConfig {
        edge_secret: "placeholder-bank-store-pg-edge-secret-00000".to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: service_kit::s2s_verify::BodyBind::Require,
        },
        env: BTreeMap::new(),
        now: system_now,
        store,
    })
    .unwrap()
}

fn post(door: &BankDoor, path: &str, service: Option<&str>) -> (u16, Json) {
    let body = "{}";
    let mut headers: Vec<(String, String)> =
        vec![("content-type".to_owned(), "application/json".to_owned())];
    if let Some(s) = service {
        headers.extend(s2s::legacy_headers(s, INTERNAL, body, system_seconds()).unwrap());
    }
    let res = door.handle(&Request {
        method: "POST",
        url: path,
        headers: &headers,
        body,
    });
    (res.status, json::parse(&res.body).unwrap())
}

#[test]
fn the_schema_check_refuses_until_the_migrations_ran() {
    let Some(db) = TestDb::new() else { return };
    let store = db.store();
    assert_eq!(db::check_schema(&store), Err(SCHEMA_MISSING.to_owned()));
    db.migrated_in_place();
    assert_eq!(db::check_schema(&store), Ok(()));
    store.end();
}

#[test]
fn the_watermark_is_svc_ops_alone_and_counts_every_bank_row() {
    let Some(db) = TestDb::new() else { return };
    db.migrated_in_place();
    let d = door(db.store());

    assert_eq!(post(&d, "/internal/restore/watermark", None).0, 401);
    let (status, body) = post(&d, "/internal/restore/watermark", Some("svc-edge"));
    assert_eq!(status, 401);
    assert_eq!(body.get("code"), Some(&Json::str("bank.unauthenticated")));
    let (status, body) = post(&d, "/internal/restore/watermark", Some("svc-pay"));
    assert_eq!(status, 403);
    assert_eq!(
        body.compact(),
        r#"{"error":"caller not allowed","code":"bank.caller_forbidden"}"#
    );

    let (status, empty) = post(&d, "/internal/restore/watermark", Some("svc-ops"));
    assert_eq!(status, 200, "{}", empty.compact());
    let steps = MIGRATIONS.ups().len();
    assert_eq!(empty.get("position"), Some(&Json::str(steps.to_string())));
    assert_eq!(empty.get("lastWriteAt"), Some(&Json::Null));
    assert_eq!(empty.get("kind"), Some(&Json::str("bank.rows")));

    let mut c = db.client();
    c.batch_execute(
        "INSERT INTO bank.spaces (user_id, asset_id, name, created_at, updated_at) VALUES
           ('user-a', 'USDC', 'a', '2026-11-20T10:00:00.123456Z', '2026-11-20T10:00:00.123456Z'),
           ('user-b', 'USDC', 'b', '2026-11-21T09:30:00.5Z', '2026-11-21T09:30:00.5Z')",
    )
    .unwrap();
    let (status, read) = post(&d, "/internal/restore/watermark", Some("svc-ops"));
    assert_eq!(status, 200, "{}", read.compact());
    assert_eq!(
        read.get("position"),
        Some(&Json::str((steps + 2).to_string()))
    );
    assert_ne!(read.get("integrity"), empty.get("integrity"));
    assert_eq!(
        read.get("lastWriteAt"),
        Some(&Json::str("2026-11-21T09:30:00.500Z"))
    );

    let tables: Vec<String> = c
        .query(
            "SELECT relname::text FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'bank' AND c.relkind = 'r'",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    let counts: Vec<(String, u64)> = tables
        .into_iter()
        .map(|t| {
            let n = match t.as_str() {
                "spaces" => 2,
                "__migrations" => steps as u64,
                _ => 0,
            };
            (t, n)
        })
        .collect();
    assert_eq!(
        read.get("integrity"),
        Some(&Json::str(restore_watermark::digest_counts(&counts)))
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.spaces"), 2);

    assert_eq!(
        post(&d, "/internal/capital/partner-reserves", Some("svc-pay")).0,
        403
    );
    let (status, body) = post(&d, "/internal/capital/partner-reserves", Some("svc-ops"));
    assert_eq!(status, 200, "{}", body.compact());
    assert_eq!(body.get("partners"), Some(&Json::Array(vec![])));
    d.end();
}

#[test]
fn a_second_replica_skips_the_recovery_pass_while_the_first_holds_its_lock() {
    let Some(db) = TestDb::new() else { return };
    let first = AdvisoryLock(db::open_lock(&db.url, "svc-bank", false).unwrap());
    let second = AdvisoryLock(db::open_lock(&db.url, "svc-bank", false).unwrap());
    let inner_ran = AtomicBool::new(false);
    let mut inner = || inner_ran.store(true, Ordering::SeqCst);
    let mut seen = None;
    let mut outer = || {
        seen = Some(second.try_with(&mut inner).unwrap());
    };
    assert!(first.try_with(&mut outer).unwrap());
    assert_eq!(seen, Some(false), "the second replica did not get the lock");
    assert!(!inner_ran.load(Ordering::SeqCst));
    let mut ran = false;
    let mut body = || ran = true;
    assert!(second.try_with(&mut body).unwrap());
    assert!(ran);
    let name: String = with_client(&first.0, |c| {
        Ok(
            c.query_one("SELECT current_setting('application_name')", &[])?
                .get(0),
        )
    })
    .unwrap();
    assert_eq!(name, "svc-bank-recovery");
    first.0.end();
    second.0.end();
}

#[test]
fn thirty_five_callers_share_two_sessions_and_each_keeps_its_lock() {
    use std::sync::{Arc, Barrier, mpsc};
    use std::time::Duration;
    use svc_bank::{locks::with_lock, spaces::space};
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let store = Arc::new(db.store());
    assert_eq!(store.pool().unwrap().max(), 2);
    let together = Arc::new(Barrier::new(35));
    let (tx, rx) = mpsc::channel();
    let (start, entered) = mpsc::channel();
    let release = Arc::new((std::sync::Mutex::new(false), std::sync::Condvar::new()));
    let mut threads = vec![];
    for i in 0..35 {
        let (s, together, tx, start, release) = (
            store.clone(),
            together.clone(),
            tx.clone(),
            start.clone(),
            release.clone(),
        );
        threads.push(std::thread::spawn(move || {
            together.wait();
            let pid = with_lock(&s, "payment", &i.to_string(), || {
                let first: i32 = space::with(&s, |c| {
                    Ok(c.query_one("SELECT pg_backend_pid()", &[]).unwrap().get(0))
                })?;
                start.send(first).unwrap();
                let (_go, wait) = release
                    .1
                    .wait_timeout_while(release.0.lock().unwrap(), Duration::from_secs(10), |go| {
                        !*go
                    })
                    .unwrap();
                assert!(!wait.timed_out());
                let second: i32 = space::in_tx(&s, |tx| {
                    Ok(tx.query_one("SELECT pg_backend_pid()", &[]).unwrap().get(0))
                })?;
                assert_eq!(first, second);
                let third: i32 = with_client(s.pool().unwrap(), |c| {
                    Ok(c.query_one("SELECT pg_backend_pid()", &[])?.get(0))
                })
                .unwrap();
                assert_eq!(first, third);
                Ok(first)
            })
            .unwrap();
            tx.send(pid).unwrap();
        }));
    }
    let one = entered.recv_timeout(Duration::from_secs(8)).unwrap();
    let two = entered.recv_timeout(Duration::from_secs(8)).unwrap();
    assert_ne!(one, two);
    *release.0.lock().unwrap() = true;
    release.1.notify_all();
    for _ in 0..35 {
        let pid = rx.recv_timeout(Duration::from_secs(8)).unwrap();
        assert!(pid == one || pid == two);
    }
    for thread in threads {
        thread.join().unwrap();
    }
}

#[test]
fn a_committed_receipt_survives_the_end_of_the_lock_session() {
    use svc_bank::{locks::with_lock, spaces::space};
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let store = db.store();
    let mut other = db.client();
    let mut calls = 0;
    let receipt = with_lock(&store, "payment", "receipt", || {
        calls += 1;
        let pid: i32 = space::in_tx(&store, |tx| {
            tx.execute(
                "INSERT INTO bank.spaces (user_id,asset_id,name) VALUES ('ada','USDC','Travel')",
                &[],
            )
            .unwrap();
            Ok(tx.query_one("SELECT pg_backend_pid()", &[]).unwrap().get(0))
        })?;
        end_session(&mut other, pid);
        Ok("saved")
    });
    assert_eq!(calls, 1);
    assert_eq!(
        other
            .query_one(
                "SELECT count(*) FROM bank.spaces WHERE user_id='ada' AND name='Travel'",
                &[]
            )
            .unwrap()
            .get::<_, i64>(0),
        1
    );
    assert_eq!(receipt.unwrap(), "saved");
    assert!(!store.pool().unwrap().held_here());
    with_lock(&store, "payment", "receipt", || Ok(())).unwrap();
}

fn end_session(other: &mut postgres::Client, pid: i32) {
    // Wait for our test connection to end, without a timing assumption.
    assert!(
        other
            .query_one("SELECT pg_terminate_backend($1, 5000)", &[&pid])
            .unwrap()
            .get::<_, bool>(0)
    );
}

#[test]
fn an_idle_session_is_reused_only_while_it_answers() {
    use svc_bank::{locks::with_lock, spaces::space};
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let store = db.store();
    let read = || {
        with_lock(&store, "payment", "one", || {
            space::with(&store, |c| {
                Ok(c.query_one("SELECT pg_backend_pid()", &[])
                    .unwrap()
                    .get::<_, i32>(0))
            })
        })
        .unwrap()
    };
    let first = read();
    assert_eq!(read(), first);
    end_session(&mut db.client(), first);
    assert_ne!(read(), first);
    assert!(!store.pool().unwrap().held_here());
}

#[test]
fn the_first_journal_write_after_an_idle_disconnect_is_recorded_once() {
    use service_kit::pg::Pool;
    use svc_bank::partner::{
        AccountRef, Move,
        journal::{Entry, Journal, Kind, Postgres},
    };
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let mut book = Postgres(Pool::new(&db.url, 1));
    let pid = book
        .0
        .get()
        .unwrap()
        .client()
        .unwrap()
        .query_one("SELECT pg_backend_pid()", &[])
        .unwrap()
        .get(0);
    end_session(&mut db.client(), pid);
    let row = Entry {
        kind: Kind::Move,
        made: Move {
            id: "first".to_owned(),
            key: "transfer:one".to_owned(),
            from: AccountRef::main("ada", "USDC"),
            to: AccountRef::main("shop", "USDC"),
            amount: service_kit::money::parse_amount("15").unwrap(),
            moved_at: service_kit::time::Instant(1_700_000_000_000),
            label: svc_bank::partner::label(),
            payees: None,
            sent_to: None,
        },
        detail: Vec::new(),
    };
    book.write(1, std::slice::from_ref(&row)).unwrap();
    assert_eq!(book.from(1).unwrap(), vec![row]);
}

#[test]
fn a_broken_lock_session_is_replaced_before_the_next_payment() {
    use svc_bank::{locks::with_lock, spaces::space};
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let store = db.store();
    let mut old = 0i32;
    let failed = with_lock(&store, "payment", "first", || {
        space::with(&store, |c| {
            old = c.query_one("SELECT pg_backend_pid()", &[]).unwrap().get(0);
            // End this test's own session halfway through the operation.
            c.simple_query("SELECT pg_terminate_backend(pg_backend_pid())")
                .map_err(|e| space::pg(&e))?;
            Ok(())
        })
    });
    assert!(failed.is_err());
    let fresh: i32 = with_lock(&store, "payment", "first", || {
        space::with(&store, |c| {
            Ok(c.query_one("SELECT pg_backend_pid()", &[]).unwrap().get(0))
        })
    })
    .unwrap();
    assert_ne!(old, fresh);
}

#[test]
fn a_caller_waiting_on_the_same_card_has_no_session_and_checks_again_before_raising() {
    use std::sync::{atomic::AtomicUsize, mpsc};
    use std::time::Duration;
    use svc_bank::locks::{with_fresh_lock, with_lock};
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let store = db.store();
    let reads = AtomicUsize::new(0);
    let frozen = AtomicBool::new(false);
    let (started, ready) = mpsc::channel();
    let (done, other) = mpsc::channel();
    std::thread::scope(|scope| {
        let mut second = None;
        with_lock(&store, "card-notice", "first", || {
            second = Some(scope.spawn(|| {
                with_fresh_lock(
                    &store,
                    "card-notice",
                    "first",
                    || {
                        assert!(!store.pool().unwrap().held_here());
                        let before = frozen.load(Ordering::SeqCst);
                        if reads.fetch_add(1, Ordering::SeqCst) == 0 {
                            started.send(()).unwrap();
                        }
                        before
                    },
                    Ok,
                )
                .unwrap()
            }));
            ready.recv_timeout(Duration::from_secs(5)).unwrap();
            // The owner freezes while the second caller queues. A different
            // card can still use the only other session in this pool.
            frozen.store(true, Ordering::SeqCst);
            scope.spawn(|| {
                with_lock(&store, "card-notice", "other", || Ok(())).unwrap();
                done.send(()).unwrap();
            });
            other.recv_timeout(Duration::from_secs(5)).unwrap();
            Ok(())
        })
        .unwrap();
        assert!(second.unwrap().join().unwrap());
    });
    assert_eq!(reads.load(Ordering::SeqCst), 2);
}

#[test]
fn a_restart_returns_only_unwritten_daily_attempts_and_fences_late_writes() {
    use service_kit::{
        http::{Fetch, FetchError, HttpRequest, HttpResponse},
        money::parse_amount,
        pg::Pool,
        time::Instant,
    };
    use std::sync::{Arc, Mutex};
    use svc_bank::partner::{
        AccountRef, Move, TestPartner,
        day::MoneyHttp,
        journal::{Entry, Journal, Kind, Postgres},
    };
    struct Counter(Arc<Mutex<Vec<String>>>);
    impl Fetch for Counter {
        fn fetch(&self, request: &HttpRequest) -> Result<HttpResponse, FetchError> {
            assert!(request.url.ends_with("/day/back"));
            self.0.lock().unwrap().push(request.body.clone().unwrap());
            Ok(HttpResponse {
                status: 200,
                body: r#"{"ok":true}"#.to_owned(),
            })
        }
    }
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let mut c = db.client();
    let mut book = Postgres(Pool::new(&db.url, 1));
    let now = Instant(1_700_000_000_000);
    let entry = |key: &str| Entry {
        kind: Kind::Move,
        made: Move {
            id: key.to_owned(),
            key: key.to_owned(),
            from: AccountRef::main("ada", "USDC"),
            to: AccountRef::main("shop", "USDC"),
            amount: parse_amount("15").unwrap(),
            moved_at: now,
            label: svc_bank::partner::label(),
            payees: None,
            sent_to: None,
        },
        detail: Vec::new(),
    };
    c.execute("INSERT INTO bank.daily_attempts(key,user_id,tries,amount,retry_at) VALUES ('posted','ada',0,15,now()),('unsure','ada',1,15,now())",&[]).unwrap();
    let claims = c
        .query("SELECT key,attempt FROM bank.daily_attempts", &[])
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    book.write_claimed(1, &[entry("posted")], &claims).unwrap();
    let calls = Arc::new(Mutex::new(Vec::new()));
    for _ in 0..2 {
        let partner = TestPartner::new()
            .unwrap()
            .with_journal(Box::new(Postgres(Pool::new(&db.url, 1))))
            .asking(MoneyHttp::new(
                "http://money",
                s2s::CallSigner::new("svc-bank", "svc-money", INTERNAL, None),
                Box::new(Counter(Arc::clone(&calls))),
            ));
        partner.retry_shared_day(now).unwrap();
        let answers = calls.lock().unwrap();
        assert_eq!(answers.len(), 1);
        assert!(answers[0].contains("unsure~1"));
    }
    // Even reuse of the same external name after a restart cannot give
    // an old in-flight writer the right to consume a newer attempt.
    c.execute(
        "INSERT INTO bank.daily_attempts(key,user_id,tries,amount) VALUES ('unsure','ada',1,15)",
        &[],
    )
    .unwrap();
    assert!(book.write_claimed(2, &[entry("unsure")], &claims).is_err());
    assert_eq!(book.from(1).unwrap(), vec![entry("posted")]);
}

#[test]
fn an_acknowledged_autocommit_survives_disconnect_before_returning_from_the_callback() {
    use svc_bank::{locks::with_lock, spaces::space};
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let store = db.store();
    let mut other = db.client();
    let receipt = with_lock(&store, "payment", "autocommit", || {
        space::with(&store, |c| {
            let row = c.query_one(
                "INSERT INTO bank.spaces (user_id,asset_id,name) VALUES ('ada','USDC','Travel') RETURNING pg_backend_pid(),id::text",
                &[],
            ).map_err(|e| space::pg(&e))?;
            end_session(&mut other, row.get(0));
            Ok(row.get::<_, String>(1))
        })
    }).unwrap();
    let saved = with_lock(&store, "payment", "autocommit", || {
        space::with(&store, |c| {
            c.query_one(
                "SELECT id::text FROM bank.spaces WHERE user_id='ada' AND name='Travel'",
                &[],
            )
            .map(|r| r.get::<_, String>(0))
            .map_err(|e| space::pg(&e))
        })
    })
    .unwrap();
    assert_eq!(saved, receipt);
}

//! The migration runner against a real Postgres (`TEST_DATABASE_URL`; skips without one unless `REQUIRE_POSTGRES=1`):
//! a pending file is applied once when two runners race, and a file whose record is refused is rolled back with it.
//! Ported from the TypeScript service's `services/svc-academy/scripts/migrate.test.ts`, which held its runner to both.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use postgres::{Client, NoTls};
use service_kit::migrate::Migrations;

fn url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL")
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty());
    let required = std::env::var("REQUIRE_POSTGRES").is_ok_and(|v| v == "1");
    assert!(url.is_some() || !required, "TEST_DATABASE_URL is required");
    url
}

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

fn count(c: &mut Client, sql: &str) -> i64 {
    c.query_one(sql, &[]).unwrap().get(0)
}

#[test]
fn a_pending_file_is_applied_once_in_the_transaction_that_records_it() {
    let Some(url) = url() else { return };
    let mut admin = Client::connect(&url, NoTls).unwrap();
    let db: String = admin
        .query_one("SELECT current_database()", &[])
        .unwrap()
        .get(0);
    assert!(
        db.ends_with("_test"),
        "refusing to migrate against database {db}"
    );
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos());
    let schema = leak(format!("kit_migrate_{}_{nanos:x}", std::process::id()));
    admin
        .batch_execute(&format!("CREATE SCHEMA {schema}"))
        .unwrap();

    let once: &'static [(&'static str, &'static str)] = Box::leak(Box::new([(
        "0001_once.sql",
        leak(format!(
            "CREATE TABLE IF NOT EXISTS {schema}.runs (n int NOT NULL);
             INSERT INTO {schema}.runs (n) VALUES (1);
             SELECT pg_sleep(0.8);"
        )),
    )]));
    let set = Migrations {
        schema,
        files: once,
        default_url: "",
    };
    let racers: Vec<_> = (0..2)
        .map(|_| {
            let url = url.clone();
            std::thread::spawn(move || set.run(&url, false, &mut Vec::new()))
        })
        .collect();
    for r in racers {
        assert_eq!(r.join().unwrap(), Ok(()));
    }
    assert_eq!(
        count(&mut admin, &format!("SELECT count(*) FROM {schema}.runs")),
        1
    );
    assert_eq!(
        count(
            &mut admin,
            &format!("SELECT count(*) FROM {schema}.__migrations WHERE name = '0001_once.sql'")
        ),
        1
    );

    admin
        .batch_execute(&format!(
            "CREATE FUNCTION {schema}.refuse_record() RETURNS trigger LANGUAGE plpgsql AS $fn$
             BEGIN
               IF NEW.name = '0002_refuse.sql' THEN RAISE EXCEPTION 'refuse migration record'; END IF;
               RETURN NEW;
             END $fn$;
             CREATE TRIGGER refuse_record BEFORE INSERT ON {schema}.__migrations
               FOR EACH ROW EXECUTE FUNCTION {schema}.refuse_record();"
        ))
        .unwrap();
    let both: &'static [(&'static str, &'static str)] = Box::leak(Box::new([
        once[0],
        (
            "0002_refuse.sql",
            leak(format!("INSERT INTO {schema}.runs (n) VALUES (2);")),
        ),
    ]));
    let set = Migrations {
        schema,
        files: both,
        default_url: "",
    };
    let refused = set.run(&url, false, &mut Vec::new());
    assert!(
        refused
            .as_ref()
            .is_err_and(|e| e.contains("refuse migration record")),
        "{refused:?}"
    );
    assert_eq!(
        count(&mut admin, &format!("SELECT count(*) FROM {schema}.runs")),
        1
    );
    assert_eq!(
        count(
            &mut admin,
            &format!("SELECT count(*) FROM {schema}.__migrations WHERE name = '0002_refuse.sql'")
        ),
        0
    );
    admin
        .batch_execute(&format!("DROP SCHEMA {schema} CASCADE"))
        .unwrap();
}

/// Two `--down` runners started together reverse an applied file once: the first is held at its `↓` line, the second
/// runs meanwhile, then the first goes on. Without the lock and a second look at the record, both reverse the file
/// and the first runs its down SQL against a table already dropped (#10066).
#[test]
fn concurrent_down_runs_reverse_an_applied_file_once() {
    use std::io::{self, Write};
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::time::Duration;

    struct HoldAtReversal {
        reached: Option<Sender<()>>,
        resume: Receiver<()>,
    }

    impl Write for HoldAtReversal {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if bytes.starts_with("↓ ".as_bytes())
                && let Some(reached) = self.reached.take()
            {
                reached.send(()).unwrap();
                self.resume.recv_timeout(Duration::from_secs(15)).unwrap();
            }
            Ok(bytes.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    let Some(url) = url() else { return };
    let mut admin = Client::connect(&url, NoTls).unwrap();
    let db: String = admin
        .query_one("SELECT current_database()", &[])
        .unwrap()
        .get(0);
    assert!(
        db.ends_with("_test"),
        "refusing to migrate against database {db}"
    );
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos());
    let schema = leak(format!("kit_down_race_{}_{nanos:x}", std::process::id()));
    admin
        .batch_execute(&format!("CREATE SCHEMA {schema}"))
        .unwrap();
    let files: &'static [(&'static str, &'static str)] = Box::leak(Box::new([
        (
            "0001_items.sql",
            leak(format!("CREATE TABLE {schema}.items (id int)")),
        ),
        (
            "0001_items.down.sql",
            leak(format!("DROP TABLE {schema}.items")),
        ),
    ]));
    let set = Migrations {
        schema,
        files,
        default_url: "",
    };
    assert_eq!(set.run(&url, false, &mut io::sink()), Ok(()));

    let (reached_tx, reached_rx) = mpsc::channel();
    let (resume_tx, resume_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let results = std::thread::scope(|scope| {
        let url = &url;
        let first = scope.spawn(move || {
            set.run(
                url,
                true,
                &mut HoldAtReversal {
                    reached: Some(reached_tx),
                    resume: resume_rx,
                },
            )
        });
        reached_rx.recv_timeout(Duration::from_secs(10)).unwrap();
        let second = scope.spawn(move || {
            let result = set.run(url, true, &mut io::sink());
            let _ = done_tx.send(());
            result
        });
        // The second runner either finishes now (no lock held across the reversal) or waits on the first's lock.
        let _ = done_rx.recv_timeout(Duration::from_secs(3));
        resume_tx.send(()).unwrap();
        (first.join().unwrap(), second.join().unwrap())
    });
    let records = count(
        &mut admin,
        &format!("SELECT count(*) FROM {schema}.__migrations"),
    );
    admin
        .batch_execute(&format!("DROP SCHEMA {schema} CASCADE"))
        .unwrap();
    assert_eq!(results, (Ok(()), Ok(())));
    assert_eq!(records, 0);
}

/// A multi-file `up` run holds its per-run lock across files so a concurrent `--down` waits for the whole run to
/// finish instead of reversing file 1 before file 2 runs (#4549).
#[test]
fn a_multi_file_up_run_holds_its_lock_across_files_against_a_concurrent_down() {
    use std::io::{self, Write};
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::time::Duration;

    struct HoldBeforeSecondFile {
        reached: Option<Sender<()>>,
        resume: Receiver<()>,
    }

    impl Write for HoldBeforeSecondFile {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if bytes.starts_with("↑ 0002_".as_bytes())
                && let Some(reached) = self.reached.take()
            {
                reached.send(()).unwrap();
                self.resume.recv_timeout(Duration::from_secs(15)).unwrap();
            }
            Ok(bytes.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    let Some(url) = url() else { return };
    let mut admin = Client::connect(&url, NoTls).unwrap();
    let db: String = admin
        .query_one("SELECT current_database()", &[])
        .unwrap()
        .get(0);
    assert!(
        db.ends_with("_test"),
        "refusing to migrate against database {db}"
    );
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos());
    let schema = leak(format!("kit_run_lock_{}_{nanos:x}", std::process::id()));
    admin
        .batch_execute(&format!("CREATE SCHEMA {schema}"))
        .unwrap();
    let files: &'static [(&'static str, &'static str)] = Box::leak(Box::new([
        (
            "0001_first.sql",
            leak(format!("CREATE TABLE {schema}.items (id int PRIMARY KEY)")),
        ),
        (
            "0001_first.down.sql",
            leak(format!("DROP TABLE {schema}.items")),
        ),
        (
            "0002_second.sql",
            leak(format!("ALTER TABLE {schema}.items ADD COLUMN note text")),
        ),
        (
            "0002_second.down.sql",
            leak(format!(
                "ALTER TABLE {schema}.items DROP COLUMN IF EXISTS note"
            )),
        ),
    ]));
    let set = Migrations {
        schema,
        files,
        default_url: "",
    };

    let (reached_tx, reached_rx) = mpsc::channel();
    let (resume_tx, resume_rx) = mpsc::channel();
    let (down_done_tx, down_done_rx) = mpsc::channel();
    let (up_res, down_res, interleaved) = std::thread::scope(|scope| {
        let url = &url;
        let up = scope.spawn(move || {
            set.run(
                url,
                false,
                &mut HoldBeforeSecondFile {
                    reached: Some(reached_tx),
                    resume: resume_rx,
                },
            )
        });
        reached_rx.recv_timeout(Duration::from_secs(10)).unwrap();
        let down = scope.spawn(move || {
            let r = set.run(url, true, &mut io::sink());
            let _ = down_done_tx.send(());
            r
        });
        // If the lock were only per-file, `down` would finish now while `up` is paused before file 2.
        let interleaved = down_done_rx
            .recv_timeout(Duration::from_millis(500))
            .is_ok();
        resume_tx.send(()).unwrap();
        (up.join().unwrap(), down.join().unwrap(), interleaved)
    });
    let remaining = count(
        &mut admin,
        &format!("SELECT count(*) FROM {schema}.__migrations"),
    );
    admin
        .batch_execute(&format!("DROP SCHEMA {schema} CASCADE"))
        .unwrap();
    assert!(
        !interleaved,
        "down runner interleaved between file 1 and file 2 of an in-progress up run"
    );
    assert_eq!(up_res, Ok(()));
    assert_eq!(down_res, Ok(()));
    assert_eq!(remaining, 0);
}

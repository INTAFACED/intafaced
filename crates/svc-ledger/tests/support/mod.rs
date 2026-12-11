//! What the svc-ledger Postgres suites share: a fresh database per test on the server `TEST_DATABASE_URL_LEDGER` or
//! `TEST_DATABASE_URL` names (its admin database's name must end in `_test`). Without a URL a suite skips; with
//! `REQUIRE_POSTGRES=1` it fails.
#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test helper: each test file uses part of it, and a failure is the point"
)]

pub mod door;
pub mod operator;
/// The migrated template each test's database is copied from.
#[path = "../../../service-kit/tests/support/pg_template.rs"]
pub mod pg_template;

use std::process::Command;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

use postgres::{Client, NoTls};
use svc_ledger::db::{self, Store};
use svc_ledger::migrate;

pub fn admin_url() -> Option<String> {
    let pick = |k: &str| {
        std::env::var(k)
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
    };
    let url = pick("TEST_DATABASE_URL_LEDGER").or_else(|| pick("TEST_DATABASE_URL"));
    let required = std::env::var("REQUIRE_POSTGRES").is_ok_and(|v| v == "1");
    assert!(
        url.is_some() || !required,
        "TEST_DATABASE_URL_LEDGER or TEST_DATABASE_URL is required"
    );
    url
}

pub fn assert_test_database(c: &mut Client) {
    let name: String = c
        .query_one("SELECT current_database()", &[])
        .unwrap()
        .get(0);
    assert!(
        name.ends_with("_test"),
        "refusing: {name} is not a test database (its name must end in _test)"
    );
}

pub struct TestDb {
    pub url: String,
    admin: String,
    name: String,
}

static COUNTER: AtomicUsize = AtomicUsize::new(0);

/// The database bootstrap's part (tooling/infra/postgres-init): the extensions and the schema.
const BOOTSTRAP: &str = "CREATE EXTENSION IF NOT EXISTS \"pgcrypto\"; CREATE EXTENSION IF NOT EXISTS \"citext\"; CREATE SCHEMA IF NOT EXISTS \"ledger\"";

/// This process's migrated template (`pg_template::template`), made once.
pub fn template(admin: &str) -> &'static str {
    static NAME: OnceLock<String> = OnceLock::new();
    NAME.get_or_init(|| {
        pg_template::template(
            admin,
            "ledger",
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations"),
            env!("CARGO_BIN_EXE_svc-ledger"),
            BOOTSTRAP,
        )
    })
}

impl TestDb {
    /// A fresh, empty database: the bootstrap only, no migration.
    pub fn new() -> Option<TestDb> {
        let db = TestDb::named()?;
        let mut a = Client::connect(&db.admin, NoTls).expect("the admin database answers");
        a.batch_execute(&format!("CREATE DATABASE \"{}\"", db.name))
            .unwrap();
        let mut c = db.client();
        assert_test_database(&mut c);
        c.batch_execute(BOOTSTRAP).unwrap();
        Some(db)
    }

    /// A fresh database as `svc-ledger migrate` leaves it, copied straight from the migrated template ([`template`]):
    /// [`TestDb::new`] then every migration, without running 68 migrations for each test. Postgres's work for those
    /// took as much CPU as the tests themselves on svc-ledger's part, CI's slowest Rust job (project-state#4566).
    pub fn new_migrated() -> Option<TestDb> {
        let db = TestDb::named()?;
        pg_template::copy(&db.admin, &db.name, template(&db.admin));
        assert_test_database(&mut db.client());
        Some(db)
    }

    /// This test's database name and URL on the admin database's server; nothing is made yet.
    fn named() -> Option<TestDb> {
        let admin = admin_url()?;
        let mut a = Client::connect(&admin, NoTls).expect("the admin database answers");
        assert_test_database(&mut a);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.subsec_nanos());
        let name = format!(
            "itf_run_ledger_{}_{}_{nanos:x}_test",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        );
        let mut parsed = url::Url::parse(&admin).unwrap();
        parsed.set_path(&format!("/{name}"));
        Some(TestDb {
            admin,
            name,
            url: parsed.to_string(),
        })
    }

    pub fn client(&self) -> Client {
        Client::connect(&self.url, NoTls).unwrap()
    }

    /// `runMigrations(sql, { migrationsDir, down })` over these files.
    pub fn migrate(&self, files: &[(&str, &str)], down: bool) -> Result<String, String> {
        let mut out = Vec::new();
        migrate::apply(&mut self.client(), files, down, &mut out)
            .map(|()| String::from_utf8(out).unwrap())
    }

    /// `svc-ledger migrate [--down]`, the binary itself: its exit code and what it printed.
    pub fn binary(&self, down: bool) -> (i32, String) {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_svc-ledger"));
        cmd.arg("migrate").env("DATABASE_URL", &self.url);
        if down {
            cmd.arg("--down");
        }
        let out = cmd.output().unwrap();
        (
            out.status.code().unwrap_or(-1),
            format!(
                "{}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            ),
        )
    }

    pub fn count(&self, sql: &str) -> i64 {
        self.client().query_one(sql, &[]).unwrap().get(0)
    }

    pub fn names(&self) -> Vec<String> {
        self.client()
            .query("SELECT name FROM ledger.__migrations ORDER BY name", &[])
            .unwrap()
            .iter()
            .map(|r| r.get(0))
            .collect()
    }

    pub fn regclass(&self, name: &str) -> Option<String> {
        self.client()
            .query_one("SELECT to_regclass($1)::text", &[&name])
            .unwrap()
            .get(0)
    }

    pub fn store(&self) -> Store {
        db::open(&self.url, "svc-ledger", 2, false).unwrap()
    }
}

impl Drop for TestDb {
    fn drop(&mut self) {
        if let Ok(mut a) = Client::connect(&self.admin, NoTls) {
            let _ = a.batch_execute(&format!(
                "DROP DATABASE IF EXISTS \"{}\" WITH (FORCE)",
                self.name
            ));
        }
    }
}

/// The `posting` slice for a door whose test posts nothing: custody off, refuse mode, its own empty bus.
pub fn idle_posting() -> svc_ledger::posting::Posting {
    svc_ledger::posting::Posting::new(
        std::sync::Arc::new(svc_ledger::freeze::MemoryBus::default()),
        "svc-ledger".to_owned(),
        false,
        svc_ledger::posting::engine::EngineOptions {
            conflict: svc_ledger::posting::engine::Conflict::Refuse,
            clock_skew_bound_ms: None,
            clock_ms: || 0,
        },
        false,
        None,
    )
}

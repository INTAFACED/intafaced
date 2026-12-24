#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test helper: each test file uses part of it, and a failure is the point"
)]

pub mod books;
pub mod door;
pub mod operator;
#[path = "../../../service-kit/tests/support/pg_template.rs"]
pub mod pg_template;

use std::process::Command;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

use postgres::{Client, NoTls};
use svc_ledger::db::{self, Store};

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

const BOOTSTRAP: &str = "CREATE EXTENSION IF NOT EXISTS \"pgcrypto\"; CREATE EXTENSION IF NOT EXISTS \"citext\"; CREATE SCHEMA IF NOT EXISTS \"ledger\"";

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

    pub fn new_migrated() -> Option<TestDb> {
        let db = TestDb::named()?;
        pg_template::copy(&db.admin, &db.name, template(&db.admin));
        assert_test_database(&mut db.client());
        Some(db)
    }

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

    pub fn migrated_in_place(&self) {
        let (code, out) = self.binary();
        assert_eq!(code, 0, "{out}");
    }

    pub fn binary(&self) -> (i32, String) {
        let out = Command::new(env!("CARGO_BIN_EXE_svc-ledger"))
            .arg("migrate")
            .env("DATABASE_URL", &self.url)
            .output()
            .unwrap();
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

pub fn idle_posting() -> svc_ledger::posting::Posting {
    svc_ledger::posting::Posting::new(
        std::sync::Arc::new(svc_ledger::freeze::MemoryBus::default()),
        "svc-ledger".to_owned(),
        svc_ledger::posting::engine::EngineOptions {
            conflict: svc_ledger::posting::engine::Conflict::Refuse,
            clock_skew_bound_ms: None,
            clock_ms: || 0,
        },
        None,
    )
}

/// Books straight in the engine, past the refusal at the door: how a test puts a customer's row on the book, which only a
/// row from before that refusal can be.
pub fn engine_post(
    store: &Store,
    p: &svc_ledger::posting::Posting,
    body: &service_kit::json::Json,
) -> svc_ledger::posting::engine::Posted {
    let r = svc_ledger::posting::rules::read_post(body).unwrap();
    svc_ledger::posting::engine::post(store.pool().unwrap(), &r, &p.engine, &mut Vec::new())
        .unwrap_or_else(|e| panic!("the engine refused {}: {e:?}", body.compact()))
}

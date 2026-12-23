#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test harness: each suite uses part of it, and a failure is the point"
)]

#[path = "../../../service-kit/tests/support/pg_template.rs"]
pub mod pg_template;

#[path = "../../../service-kit/tests/support/standin.rs"]
pub mod standin;

use std::process::Command;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

use postgres::{Client, NoTls};

use service_kit::money::Amount;
use svc_agents::db::{self, Store};
use svc_agents::metering::ports::{Collected, HeldBy, PaymentUnavailable, UsagePayment};

pub struct TestPartner<F>(pub F);

impl<F: Fn(&str, &str, Amount) -> bool + Send + Sync> UsagePayment for TestPartner<F> {
    fn read(&self, _: &str, _: &str, _: Option<&str>) -> Result<HeldBy, PaymentUnavailable> {
        Ok(HeldBy::Partner)
    }
    fn collect(
        &self,
        user_id: &str,
        _: &str,
        amount: Amount,
        charge_key: &str,
        _: Option<&str>,
    ) -> Result<Collected, PaymentUnavailable> {
        if !(self.0)(charge_key, user_id, amount) {
            return Ok(Collected::Refused("insufficient_funds".to_owned()));
        }
        Ok(Collected::Paid {
            payment_id: charge_key.replace(':', "-"),
            partner_id: "test".to_owned(),
            label: "TEST partner bank".to_owned(),
        })
    }
}

fn admin_url() -> Option<String> {
    let pick = |k: &str| {
        std::env::var(k)
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
    };
    let url = pick("TEST_DATABASE_URL_AGENTS").or_else(|| pick("TEST_DATABASE_URL"));
    let required = std::env::var("REQUIRE_POSTGRES").is_ok_and(|v| v == "1");
    assert!(
        url.is_some() || !required,
        "TEST_DATABASE_URL_AGENTS or TEST_DATABASE_URL is required"
    );
    url
}

fn assert_test_database(c: &mut Client) {
    let name: String = c
        .query_one("SELECT current_database()", &[])
        .unwrap()
        .get(0);
    assert!(
        name.ends_with("_test"),
        "refusing: {name} is not a test database (its name must end in _test)"
    );
}

const BOOTSTRAP: &str = "CREATE EXTENSION IF NOT EXISTS \"pgcrypto\"; CREATE EXTENSION IF NOT EXISTS \"citext\"; CREATE SCHEMA IF NOT EXISTS \"agents\"";

fn template(admin: &str) -> &'static str {
    static NAME: OnceLock<String> = OnceLock::new();
    NAME.get_or_init(|| {
        pg_template::template(
            admin,
            "agents",
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations"),
            env!("CARGO_BIN_EXE_svc-agents"),
            BOOTSTRAP,
        )
    })
}

/// A person's limit over all their agents. Runs still count against one that is stored; nothing in the service writes it.
pub fn user_limit(c: &mut Client, user: &str, asset: &str, caps: [&str; 3], period: &str) {
    c.execute(
        "INSERT INTO agents.user_spend_limits (user_id, asset_id, per_call, per_session, per_period, period)
         VALUES ($1, $2, $3::text::numeric, $4::text::numeric, $5::text::numeric, $6)
         ON CONFLICT (user_id) DO UPDATE
            SET asset_id = EXCLUDED.asset_id, per_call = EXCLUDED.per_call, per_session = EXCLUDED.per_session,
                per_period = EXCLUDED.per_period, period = EXCLUDED.period",
        &[&user, &asset, &caps[0], &caps[1], &caps[2], &period],
    )
    .unwrap();
}

pub struct TestDb {
    pub url: String,
    admin: String,
    name: String,
}

static COUNTER: AtomicUsize = AtomicUsize::new(0);

impl TestDb {
    pub fn new() -> Option<TestDb> {
        let admin = admin_url()?;
        let mut a = Client::connect(&admin, NoTls).expect("the admin database answers");
        assert_test_database(&mut a);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.subsec_nanos());
        let name = format!(
            "itf_run_agents_{}_{}_{nanos:x}_test",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        );
        a.batch_execute(&format!("CREATE DATABASE \"{name}\""))
            .unwrap();
        let mut parsed = url::Url::parse(&admin).unwrap();
        parsed.set_path(&format!("/{name}"));
        let db = TestDb {
            admin,
            name,
            url: parsed.to_string(),
        };
        let mut c = db.client();
        assert_test_database(&mut c);
        c.batch_execute(BOOTSTRAP).unwrap();
        Some(db)
    }

    pub fn client(&self) -> Client {
        Client::connect(&self.url, NoTls).unwrap()
    }

    pub fn binary(&self) -> (i32, String) {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_svc-agents"));
        cmd.arg("migrate").env("DATABASE_URL", &self.url);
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

    pub fn migrated_in_place(&self) {
        let (code, out) = self.binary();
        assert_eq!(code, 0, "{out}");
    }

    pub fn migrated(&self) {
        pg_template::copy(&self.admin, &self.name, template(&self.admin));
    }

    pub fn count(&self, sql: &str) -> i64 {
        self.client().query_one(sql, &[]).unwrap().get(0)
    }

    pub fn regclass(&self, name: &str) -> Option<String> {
        self.client()
            .query_one("SELECT to_regclass($1)::text", &[&name])
            .unwrap()
            .get(0)
    }

    pub fn store(&self) -> Store {
        db::open(&self.url, "svc-agents", 2, false).unwrap()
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

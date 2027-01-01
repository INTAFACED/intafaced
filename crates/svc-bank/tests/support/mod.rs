#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test harness: each suite uses part of it, and a failure is the point"
)]

#[path = "../../../service-kit/tests/support/pg_template.rs"]
pub mod pg_template;

use std::process::Command;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

use postgres::{Client, NoTls};

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;
use svc_bank::db::{self, Store};
use svc_bank::partner::{AccountRef, Move, TestPartner};
use svc_bank::spaces::ports::{Ledger, LedgerAccount, LedgerBalance, LedgerTx};

fn admin_url() -> Option<String> {
    let pick = |k: &str| {
        std::env::var(k)
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
    };
    let url = pick("TEST_DATABASE_URL");
    let required = std::env::var("REQUIRE_POSTGRES").is_ok_and(|v| v == "1");
    assert!(url.is_some() || !required, "TEST_DATABASE_URL is required");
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

const BOOTSTRAP: &str = "CREATE EXTENSION IF NOT EXISTS \"pgcrypto\"; CREATE EXTENSION IF NOT EXISTS \"citext\"; CREATE SCHEMA IF NOT EXISTS \"bank\"";

fn template(admin: &str) -> &'static str {
    static NAME: OnceLock<String> = OnceLock::new();
    NAME.get_or_init(|| {
        pg_template::template(
            admin,
            "bank",
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations"),
            env!("CARGO_BIN_EXE_svc-bank"),
            BOOTSTRAP,
        )
    })
}

pub struct TestDb {
    pub url: String,
    admin: String,
    name: String,
}

static COUNTER: AtomicUsize = AtomicUsize::new(0);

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
        db.migrated();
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
            "itf_run_bank_{}_{}_{nanos:x}_test",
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

    pub fn binary(&self) -> (i32, String) {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_svc-bank"));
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
        db::open(&self.url, "svc-bank", 2, false).unwrap()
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

/// Our own ledger as the bank meets it at launch: it answers, and nobody holds anything in it.
pub struct EmptyLedger;

impl Ledger for EmptyLedger {
    fn balance(&self, _: &LedgerAccount) -> Result<Amount, String> {
        Ok(Amount::ZERO)
    }
    fn balances(&self, _: &str, _: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(Vec::new())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        Err("no registry".to_owned())
    }
    fn tx_by_id(&self, _: &str) -> Result<Option<LedgerTx>, String> {
        Ok(None)
    }
    fn tx_by_key(&self, _: &str) -> Result<Option<LedgerTx>, String> {
        Ok(None)
    }
}

/// A ledger that books our own money under one key once, as svc-ledger does. `silent`: it books, and its answer gets lost.
#[derive(Clone, Default)]
pub struct OurLedger(pub std::sync::Arc<std::sync::Mutex<Booked>>);
#[derive(Default)]
pub struct Booked {
    /// The key, the asset, where it lies, and how much: below zero went back.
    pub posts: Vec<(String, String, String, Amount)>,
    pub silent: bool,
    pub down: bool,
}
impl Ledger for OurLedger {
    fn balance(&self, of: &LedgerAccount) -> Result<Amount, String> {
        let book = self.0.lock().unwrap();
        if book.down {
            return Err("no answer".to_owned());
        }
        let at = of.owner_id.trim_start_matches("partner-fee-receivable:");
        let sum: i128 = book
            .posts
            .iter()
            .filter(|(_, asset, place, _)| *asset == of.asset_id && place == at)
            .map(|(_, _, _, amount)| amount.scaled())
            .sum();
        Ok(Amount::from_scaled(-sum))
    }
    fn balances(&self, _: &str, _: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(Vec::new())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        Err("no registry".to_owned())
    }
    fn tx_by_id(&self, _: &str) -> Result<Option<LedgerTx>, String> {
        Ok(None)
    }
    fn tx_by_key(&self, _: &str) -> Result<Option<LedgerTx>, String> {
        Ok(None)
    }
    fn post_recipe(&self, recipe: &str, input: Json) -> Result<LedgerTx, String> {
        let read = |name: &str| match input.get(name) {
            Some(Json::String(s)) => s.clone(),
            _ => panic!("{recipe} without {name}"),
        };
        let (place, asset) = (read("partnerId"), read("assetId"));
        let amount = service_kit::money::parse_amount(&read("amount"))?;
        let (key, signed) = match recipe {
            "partnerShareEarn" => (format!("earned:{place}:{}", read("paymentId")), amount),
            "partnerShareReturn" => (
                format!("returned:{place}:{}", read("refundId")),
                Amount::from_scaled(-amount.scaled()),
            ),
            other => return Err(format!("no recipe {other}")),
        };
        let mut book = self.0.lock().unwrap();
        if book.down {
            return Err("no answer".to_owned());
        }
        let was = book.posts.iter().find(|post| post.0 == key).cloned();
        match was {
            Some(was) if was.1 == asset && was.3 == signed => {}
            Some(_) => return Err("ledger.idempotency_conflict".to_owned()),
            None => book.posts.push((key.clone(), asset.clone(), place, signed)),
        }
        if book.silent {
            return Err("no answer".to_owned());
        }
        let leg = |direction: &str| svc_bank::spaces::ports::TxEntry {
            account_id: direction.to_owned(),
            asset_id: asset.clone(),
            direction: direction.to_owned(),
            amount,
        };
        Ok(LedgerTx {
            id: format!("tx:{key}"),
            key,
            posted_at: service_kit::time::Instant(0),
            entries: vec![leg("debit"), leg("credit")],
        })
    }
}

/// A TEST partner bank that holds the money of these people.
pub fn partner_of(users: &[&str]) -> TestPartner {
    let partner = TestPartner::new().unwrap();
    for user in users {
        switch(&partner, user, |s| "off".clone_into(&mut s.custody));
    }
    partner
}

pub fn switch(
    partner: &TestPartner,
    user: &str,
    change: impl FnOnce(&mut svc_bank::partner::switches::Switches),
) {
    let mut state = partner.lock();
    let mut now = state.board.get(user);
    change(&mut now);
    state.board.set(user, now);
}

/// What the TEST partner holds and moved, as the suites read it.
#[derive(Clone, Copy)]
pub struct Money<'a>(pub &'a TestPartner);

impl Money<'_> {
    pub fn account(user: &str, space: Option<&str>, asset: &str) -> AccountRef {
        AccountRef {
            user_id: user.to_owned(),
            asset_id: asset.to_owned(),
            space_id: space.map(str::to_owned),
        }
    }

    pub fn fund(&self, user: &str, space: Option<&str>, asset: &str, amount: &str) {
        self.0
            .lock()
            .book
            .add(
                &Money::account(user, space, asset),
                parse_amount(amount).unwrap(),
            )
            .unwrap();
    }

    pub fn holds(&self, user: &str, space: Option<&str>, asset: &str) -> String {
        format_amount(
            self.0
                .lock()
                .book
                .amount(&Money::account(user, space, asset)),
        )
    }

    /// USDT in a person's own account.
    pub fn available(&self, user: &str) -> String {
        self.holds(user, None, "USDT")
    }

    /// USDT in one space, whoever owns it.
    pub fn pot(&self, space: &str) -> String {
        let state = self.0.lock();
        let held = state
            .book
            .accounts()
            .iter()
            .find(|(a, _)| a.space_id.as_deref() == Some(space) && a.asset_id == "USDT");
        format_amount(held.map_or(Amount::ZERO, |(_, amount)| *amount))
    }

    /// Every move under a key that starts like this, oldest first.
    pub fn moves(&self, prefix: &str) -> Vec<Move> {
        let mut out = self.0.lock().book.moves_with_prefix_in_period(
            prefix,
            Instant(i64::MIN),
            Instant(i64::MAX),
        );
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }

    pub fn keys(&self) -> Vec<String> {
        self.moves("").into_iter().map(|m| m.key).collect()
    }

    pub fn posts(&self) -> usize {
        self.0.lock().book.moves_held()
    }

    /// What everybody holds together, for one asset: a move never changes it.
    pub fn total(&self, asset: &str) -> String {
        let state = self.0.lock();
        let mut sum = Amount::ZERO;
        for (account, amount) in state.book.accounts() {
            if account.asset_id == asset {
                sum += *amount;
            }
        }
        format_amount(sum)
    }

    pub fn down(&self, user: &str, down: bool) {
        switch(self.0, user, |s| s.down = down);
    }

    /// The partner makes the next move and its answer never arrives.
    pub fn lose_next_reply(&self, user: &str) {
        switch(self.0, user, |s| "lost".clone_into(&mut s.next_reply));
    }
}

/// The owner's freeze and security lock, as a test turns them.
#[derive(Clone, Default)]
pub struct OwnersLock(pub std::sync::Arc<svc_bank::transfers::ports::MemoryIdentity>);

impl svc_bank::transfers::ports::SecurityLock for OwnersLock {
    fn read(
        &self,
        user_id: &str,
    ) -> Result<svc_bank::transfers::ports::LockState, svc_bank::errors::Refusal> {
        svc_bank::transfers::ports::SecurityLock::read(&*self.0, user_id)
    }
}

/// Everything of a transfer unset, with accounts that nobody has shut.
pub fn open_accounts() -> svc_bank::transfers::Wiring {
    svc_bank::transfers::Wiring {
        lock: Box::<OwnersLock>::default(),
        ..svc_bank::transfers::Wiring::none()
    }
}

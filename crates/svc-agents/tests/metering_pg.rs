#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use postgres::{Client, NoTls};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::pg::Pool;
use service_kit::s2s::CallSigner;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_agents::db::{self, Store};
use svc_agents::door::{AgentsDoor, DoorConfig, ServiceAuth};
use svc_agents::errors::AgentError;
use svc_agents::metering::Metering;
use svc_agents::metering::meter::{self, MeterError, UsageInput};
use svc_agents::metering::ports::{
    Bus, Collected, HeldBy, Ledger, LedgerError, PaymentUnavailable, Recipe, UsagePayment,
};
use svc_agents::metering::pricing::{self, ModelPrice, UsageGroup, charge_key_for};
use svc_agents::metering::{settle, spend};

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
        "refusing: {name} is not a test database"
    );
}

static COUNTER: AtomicUsize = AtomicUsize::new(0);

struct TestDb {
    url: String,
    admin: String,
    name: String,
}

impl TestDb {
    fn new() -> Option<TestDb> {
        let admin = admin_url()?;
        let mut a = Client::connect(&admin, NoTls).expect("the admin database answers");
        assert_test_database(&mut a);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.subsec_nanos());
        let name = format!(
            "itf_run_agents_meter_{}_{}_{nanos:x}_test",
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
        c.batch_execute(
            "CREATE EXTENSION IF NOT EXISTS \"pgcrypto\"; CREATE EXTENSION IF NOT EXISTS \"citext\"; CREATE SCHEMA IF NOT EXISTS \"agents\"",
        )
        .unwrap();
        let mut sink = Vec::new();
        svc_agents::migrate::run(&db.url, &mut sink).unwrap();
        Some(db)
    }

    fn client(&self) -> Client {
        let mut c = Client::connect(&self.url, NoTls).unwrap();
        c.batch_execute("SET search_path = agents, public").unwrap();
        c
    }

    fn store(&self) -> Store {
        db::open(&self.url, "svc-agents-metering-test", 6, false).unwrap()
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

macro_rules! db_or_skip {
    () => {
        match TestDb::new() {
            Some(db) => db,
            None => {
                eprintln!("skipped: no TEST_DATABASE_URL");
                return;
            }
        }
    };
}

#[derive(Default)]
struct Book {
    by_key: BTreeMap<String, String>,
    journal: Vec<Recipe>,
    house: Amount,
    receivable: BTreeMap<String, Amount>,
    reserve: BTreeMap<String, Amount>,
    available: BTreeMap<String, Amount>,
}

#[derive(Default, Clone)]
struct FakeLedger(Arc<Mutex<Book>>, Gate);

#[derive(Default, Clone)]
struct Gate(Arc<(Mutex<(usize, usize)>, std::sync::Condvar)>);

impl Gate {
    fn hold(&self, n: usize) {
        *self.0.0.lock().unwrap() = (n, 0);
    }
    fn pass(&self) {
        let (lock, cv) = &*self.0;
        let mut g = lock.lock().unwrap();
        if g.0 == 0 {
            return;
        }
        g.1 += 1;
        cv.notify_all();
        let _ = cv
            .wait_timeout_while(g, std::time::Duration::from_secs(5), |g| g.1 < g.0)
            .unwrap();
    }
}

impl FakeLedger {
    fn deposit(&self, user: &str, amount: Amount) {
        *self
            .0
            .lock()
            .unwrap()
            .available
            .entry(user.to_owned())
            .or_default() += amount;
    }
    fn reasons(&self) -> Vec<&'static str> {
        self.0
            .lock()
            .unwrap()
            .journal
            .iter()
            .map(|r| match r {
                Recipe::FeeCharge { .. } => "agents.usage.metered",
                Recipe::ChargeEarn { .. } => "charge.earned",
                Recipe::ChargeCollect { .. } => "charge.collected",
            })
            .collect()
    }
    fn house(&self) -> Amount {
        self.0.lock().unwrap().house
    }
    fn receivable(&self, who: &str) -> Amount {
        self.0
            .lock()
            .unwrap()
            .receivable
            .get(who)
            .copied()
            .unwrap_or(Amount::ZERO)
    }
    fn reserve(&self, partner: &str) -> Amount {
        self.0
            .lock()
            .unwrap()
            .reserve
            .get(partner)
            .copied()
            .unwrap_or(Amount::ZERO)
    }
    fn available(&self, user: &str) -> Amount {
        self.0
            .lock()
            .unwrap()
            .available
            .get(user)
            .copied()
            .unwrap_or(Amount::ZERO)
    }
    fn tx_of(&self, key: &str) -> Option<String> {
        self.0.lock().unwrap().by_key.get(key).cloned()
    }
}

impl Ledger for FakeLedger {
    fn post_recipe(&self, recipe: &Recipe) -> Result<String, LedgerError> {
        self.1.pass();
        let mut b = self.0.lock().unwrap();
        let key = recipe.idempotency_key();
        if let Some(tx) = b.by_key.get(&key) {
            return Ok(tx.clone());
        }
        match recipe {
            Recipe::FeeCharge {
                user_id, amount, ..
            } => {
                let have = b.available.get(user_id).copied().unwrap_or(Amount::ZERO);
                if have < *amount {
                    return Err(LedgerError {
                        code: Some("ledger.insufficient_funds".to_owned()),
                        message: format!(
                            "Insufficient funds: requested {}",
                            format_amount(*amount)
                        ),
                    });
                }
                *b.available.entry(user_id.clone()).or_default() -= *amount;
                b.house += *amount;
            }
            Recipe::ChargeEarn {
                user_id, per_unit, ..
            } => {
                b.house += *per_unit;
                *b.receivable.entry(user_id.clone()).or_default() -= *per_unit;
            }
            Recipe::ChargeCollect {
                user_id,
                partner_id,
                amount,
                ..
            } => {
                *b.receivable.entry(user_id.clone()).or_default() += *amount;
                *b.reserve.entry(partner_id.clone()).or_default() -= *amount;
            }
        }
        let tx = format!("tx-{}", b.journal.len() + 1);
        b.by_key.insert(key, tx.clone());
        b.journal.push(recipe.clone());
        Ok(tx)
    }
}

struct DoorState {
    balance: Amount,
    held_by: HeldBy,
    refuse: Option<&'static str>,
    lose_next_reply: bool,
    read_fails: bool,
    collects: usize,
    businesses: Vec<Option<String>>,
    payments: BTreeMap<String, (String, Amount)>,
}

#[derive(Clone)]
struct PartnerDoor(Arc<Mutex<DoorState>>);

impl PartnerDoor {
    fn new(balance: Amount) -> PartnerDoor {
        PartnerDoor(Arc::new(Mutex::new(DoorState {
            balance,
            held_by: HeldBy::Partner,
            refuse: None,
            lose_next_reply: false,
            read_fails: false,
            collects: 0,
            businesses: Vec::new(),
            payments: BTreeMap::new(),
        })))
    }
    fn with<T>(&self, f: impl FnOnce(&mut DoorState) -> T) -> T {
        f(&mut self.0.lock().unwrap())
    }
}

impl UsagePayment for PartnerDoor {
    fn read(&self, _: &str, _: &str, business: Option<&str>) -> Result<HeldBy, PaymentUnavailable> {
        self.with(|s| {
            s.businesses.push(business.map(str::to_owned));
            if s.read_fails {
                return Err(PaymentUnavailable);
            }
            Ok(s.held_by.clone())
        })
    }
    fn collect(
        &self,
        _: &str,
        _: &str,
        amount: Amount,
        charge_key: &str,
        business: Option<&str>,
    ) -> Result<Collected, PaymentUnavailable> {
        self.with(|s| {
            s.collects += 1;
            s.businesses.push(business.map(str::to_owned));
            if !s.payments.contains_key(charge_key) {
                if let Some(r) = s.refuse {
                    return Ok(Collected::Refused(r.to_owned()));
                }
                if s.balance < amount {
                    return Ok(Collected::Refused("insufficient_funds".to_owned()));
                }
                s.balance -= amount;
                let id = format!("test-partner-move-{}", s.payments.len() + 1);
                s.payments.insert(charge_key.to_owned(), (id, amount));
            }
            if s.lose_next_reply {
                s.lose_next_reply = false;
                return Ok(Collected::Refused("reply_lost".to_owned()));
            }
            Ok(Collected::Paid {
                payment_id: s.payments[charge_key].0.clone(),
                partner_id: "test".to_owned(),
                label: "TEST partner bank".to_owned(),
            })
        })
    }
}

#[derive(Default, Clone)]
struct FakeBus(Arc<Mutex<Vec<(String, String, Json)>>>);

impl Bus for FakeBus {
    fn publish(&self, subject: &str, msg_id: &str, envelope: &Json) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .push((subject.to_owned(), msg_id.to_owned(), envelope.clone()));
        Ok(())
    }
}

type WindowRow = (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
);

const USER: &str = "33333333-3333-4333-8333-333333333333";
const OTHER: &str = "35353535-3535-4535-8535-353535353535";
const BUSINESS: &str = "44444444-4444-4444-8444-444444444444";
const ASSET: &str = "USDT";
const SECRET: &str = "an-agents-metering-test-edge-secret-long-enough";
const SERVICE_SECRET: &str = "an-agents-metering-test-service-secret-long";

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn price() -> ModelPrice {
    ModelPrice {
        input_per_million: amt("3"),
        output_per_million: amt("15"),
    }
}

fn now() -> Instant {
    svc_agents::door::system_now()
}

struct World {
    db: TestDb,
    store: Store,
    m: Metering,
    ledger: FakeLedger,
    door: PartnerDoor,
    bus: FakeBus,
}

impl World {
    fn new(db: TestDb, payment: PartnerDoor, enabled: bool) -> World {
        let ledger = FakeLedger::default();
        let bus = FakeBus::default();
        let mut m = Metering::unwired(ASSET, 60);
        m.enabled = enabled;
        m.ledger = Box::new(ledger.clone());
        m.payment = Box::new(payment.clone());
        m.bus = Box::new(bus.clone());
        World {
            store: db.store(),
            db,
            m,
            ledger,
            door: payment,
            bus,
        }
    }

    fn pool(&self) -> &Pool {
        self.store.pool().unwrap()
    }

    fn open(&self, user: &str) -> String {
        self.db
            .client()
            .query_one(
                "INSERT INTO agents.agent_sessions (user_id, agent_id, guardrail, guardrail_version)
                 VALUES ($1::text, 'probe', '{\"limits\":{}}'::jsonb, 1) RETURNING id::text",
                &[&user],
            )
            .unwrap()
            .get(0)
    }

    fn record(
        &self,
        session: &str,
        request: &str,
        input: u64,
        output: u64,
        at: Instant,
    ) -> Result<String, MeterError> {
        db::transaction_retrying(
            self.pool(),
            postgres::IsolationLevel::ReadCommitted,
            1,
            |tx| {
                meter::record(
                    &self.m,
                    tx,
                    &UsageInput {
                        session_id: session,
                        request_id: request,
                        task: "plan",
                        provider_id: "primary",
                        model: "reasoning-lg",
                        input_tokens: input,
                        output_tokens: output,
                        price: price(),
                        at,
                    },
                )
                .map(|r| r.window_id)
                .map_err(Fail)
            },
        )
        .map_err(|f| f.0)
    }

    fn ran(&self, user: &str) -> (String, String) {
        let session = self.open(user);
        let window = self.record(&session, "r-1", 1200, 300, now()).unwrap();
        (session, window)
    }

    fn settle(&self, session: &str, window: &str) -> Result<meter::Settlement, MeterError> {
        settle::settle_window(&self.m, self.pool(), session, window, now())
    }

    fn pending(&self, session: &str, window: &str) -> Amount {
        meter::pending_cost(self.pool(), session, window).unwrap()
    }

    fn window_row(&self, session: &str) -> WindowRow {
        let r = self
            .db
            .client()
            .query_one(
                "SELECT charge_tx_id, paid_by, payment_ref, payment_label, owed_by_business
                   FROM agents.usage_windows WHERE session_id = $1::text::uuid",
                &[&session],
            )
            .unwrap();
        (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4))
    }

    fn count(&self, sql: &str, session: &str) -> i64 {
        self.db.client().query_one(sql, &[&session]).unwrap().get(0)
    }
}

struct Fail(MeterError);

impl From<svc_agents::db::StoreError> for Fail {
    fn from(e: svc_agents::db::StoreError) -> Fail {
        Fail(MeterError::Store(e))
    }
}

impl svc_agents::db::Retryable for Fail {
    fn store(&self) -> Option<&svc_agents::db::StoreError> {
        match &self.0 {
            MeterError::Store(s) => Some(s),
            _ => None,
        }
    }
}

fn owed_reason(r: Result<meter::Settlement, MeterError>) -> String {
    match r {
        Err(MeterError::Agent(AgentError { code, message, .. })) => {
            assert_eq!(code, "agents.window_unpaid");
            message.rsplit(": ").next().unwrap().to_owned()
        }
        other => panic!("expected the window owed, got {other:?}"),
    }
}

fn partner_world(balance: &str) -> Option<World> {
    Some(World::new(
        TestDb::new()?,
        PartnerDoor::new(amt(balance)),
        true,
    ))
}

fn custodial_world() -> Option<World> {
    let door = PartnerDoor::new(Amount::ZERO);
    door.with(|s| s.held_by = HeldBy::Ledger);
    let w = World::new(TestDb::new()?, door, true);
    w.ledger.deposit(USER, amt("1000"));
    w.ledger.deposit(OTHER, amt("1000"));
    Some(w)
}

macro_rules! world_or_skip {
    ($w:expr) => {
        match $w {
            Some(w) => w,
            None => {
                eprintln!("skipped: no TEST_DATABASE_URL");
                return;
            }
        }
    };
}

#[test]
fn a_partner_window_earns_once_is_paid_once_and_collected_once_however_many_times_it_is_settled() {
    let w = world_or_skip!(partner_world("10"));
    let (session, window) = w.ran(USER);
    let first = w.settle(&session, &window).unwrap();
    let again = w.settle(&session, &window).unwrap();
    let amount = first.amount;
    assert!(amount > Amount::ZERO);
    assert!(first.settled);
    assert!(!again.settled);
    assert_eq!(again.amount, amount);
    assert_eq!(
        w.door.with(|s| (s.balance, s.payments.len())),
        (amt("10") - amount, 1)
    );
    assert_eq!(w.ledger.house(), amount);
    assert_eq!(w.ledger.receivable(USER), Amount::ZERO);
    assert_eq!(w.ledger.reserve("test"), -amount);
    assert_eq!(
        w.ledger.available(USER),
        Amount::ZERO,
        "no customer balance in our book"
    );
    assert_eq!(w.ledger.reasons(), ["charge.earned", "charge.collected"]);
    let (tx, paid_by, payment_ref, label, _) = w.window_row(&session);
    assert!(tx.is_some());
    assert_eq!(
        (paid_by.as_deref(), payment_ref.as_deref(), label.as_deref()),
        (
            Some("partner"),
            Some("test-partner-move-1"),
            Some("TEST partner bank")
        )
    );
    assert!(
        w.ledger
            .tx_of(&format!("charge:earned:agents:{session}.{window}"))
            .is_some()
    );
    assert!(
        w.ledger
            .tx_of(&format!(
                "charge:collected:partner-reserve:test:{ASSET}:test-partner-move-1"
            ))
            .is_some()
    );
}

#[test]
fn a_lost_partner_answer_is_asked_again_under_the_same_key_one_payment_one_collect() {
    let w = world_or_skip!(partner_world("10"));
    let (session, window) = w.ran(USER);
    w.door.with(|s| s.lose_next_reply = true);
    assert_eq!(owed_reason(w.settle(&session, &window)), "reply_lost");
    let done = w.settle(&session, &window).unwrap();
    assert!(done.settled);
    assert_eq!(
        w.door.with(|s| (s.payments.len(), s.balance)),
        (1, amt("10") - done.amount)
    );
    assert_eq!(w.ledger.reasons(), ["charge.earned", "charge.collected"]);
}

#[test]
fn a_crash_after_the_collect_and_before_the_record_resumes_to_the_same_posts_nothing_twice() {
    let w = world_or_skip!(partner_world("10"));
    let (session, window) = w.ran(USER);
    w.db.client()
        .batch_execute(
            "CREATE FUNCTION agents.test_fault_record_charge() RETURNS trigger LANGUAGE plpgsql AS $$
             BEGIN
               IF OLD.charge_tx_id IS NULL AND NEW.charge_tx_id IS NOT NULL THEN
                 RAISE EXCEPTION 'crash before recording charge receipt';
               END IF;
               RETURN NEW;
             END $$;
             CREATE TRIGGER test_fault_record_charge
               BEFORE UPDATE ON agents.usage_windows
               FOR EACH ROW EXECUTE FUNCTION agents.test_fault_record_charge();",
        )
        .unwrap();
    let crashed = w.settle(&session, &window).unwrap_err();
    assert!(
        format!("{crashed:?}").contains("crash before recording charge receipt"),
        "{crashed:?}"
    );
    assert_eq!(w.door.with(|s| s.payments.len()), 1);
    assert_eq!(w.ledger.reasons(), ["charge.earned", "charge.collected"]);
    w.db.client()
        .batch_execute(
            "DROP TRIGGER test_fault_record_charge ON agents.usage_windows;
             DROP FUNCTION agents.test_fault_record_charge();",
        )
        .unwrap();
    assert!(w.settle(&session, &window).unwrap().settled);
    assert_eq!(w.door.with(|s| s.payments.len()), 1);
    assert_eq!(w.ledger.reasons(), ["charge.earned", "charge.collected"]);
}

#[test]
fn with_no_payment_method_the_window_is_earned_and_owed_and_no_partner_is_asked() {
    let w = world_or_skip!(partner_world("10"));
    w.door.with(|s| s.held_by = HeldBy::None);
    let (session, window) = w.ran(USER);
    assert_eq!(
        owed_reason(w.settle(&session, &window)),
        "no_payment_method"
    );
    assert_eq!(w.door.with(|s| s.collects), 0);
    assert_eq!(w.ledger.receivable(USER), -w.pending(&session, &window));
}

#[test]
fn an_unread_payment_method_posts_nothing_and_the_window_stays_sealed_and_unpaid() {
    let w = world_or_skip!(partner_world("10"));
    let (session, window) = w.ran(USER);
    w.door.with(|s| s.read_fails = true);
    assert_eq!(
        w.settle(&session, &window),
        Err(MeterError::PaymentUnavailable)
    );
    assert!(w.ledger.reasons().is_empty());
    assert_eq!(w.window_row(&session).0, None);
    assert_eq!(
        meter::open_windows(w.pool(), &session).unwrap(),
        vec![window]
    );
}

fn team(w: &World) -> (String, String) {
    let session = w.open(USER);
    w.db.client()
        .execute(
            "INSERT INTO agents.team_sessions (session_id, business_id, member_user_id, own_agent_id)
             VALUES ($1::text::uuid, $2::text::uuid, $3::text, 'own-test')",
            &[&session, &BUSINESS, &USER],
        )
        .unwrap();
    let window = w.record(&session, "team-r-1", 1200, 300, now()).unwrap();
    (session, window)
}

#[test]
fn a_team_run_is_owed_by_the_business_naming_the_member_and_collected_once_from_the_business() {
    let w = world_or_skip!(partner_world("10"));
    let (session, window) = team(&w);
    let first = w.settle(&session, &window).unwrap();
    let again = w.settle(&session, &window).unwrap();
    let amount = first.amount;
    assert!(amount > Amount::ZERO && !again.settled);
    assert_eq!(
        w.door.with(|s| s.businesses.clone()),
        vec![Some(BUSINESS.to_owned()), Some(BUSINESS.to_owned())],
        "svc-bank is asked for the business's payment method, once, never the member's"
    );
    assert_eq!(
        w.door.with(|s| (s.payments.len(), s.balance)),
        (1, amt("10") - amount)
    );
    let journal = w.ledger.0.lock().unwrap().journal.clone();
    assert!(
        matches!(&journal[0], Recipe::ChargeEarn { user_id, member_user_id: Some(m), .. } if user_id == BUSINESS && m == USER)
    );
    assert!(
        matches!(&journal[1], Recipe::ChargeCollect { user_id, payment_id, .. } if user_id == BUSINESS && payment_id == "test-partner-move-1")
    );
    assert_eq!(journal.len(), 2);
    assert_eq!(w.ledger.house(), amount);
    assert_eq!(
        (w.ledger.receivable(BUSINESS), w.ledger.receivable(USER)),
        (Amount::ZERO, Amount::ZERO)
    );
    assert_eq!(w.ledger.available(USER), Amount::ZERO);
    assert_eq!(w.ledger.reserve("test"), -amount);
    let row = w.window_row(&session);
    assert_eq!(
        (row.4.as_deref(), row.1.as_deref()),
        (Some(BUSINESS), Some("partner"))
    );
}

#[test]
fn token_counts_are_summed_across_calls_and_rounded_once_not_once_per_call() {
    let w = world_or_skip!(custodial_world());
    let session = w.open(USER);
    let at = now();
    let window = w.record(&session, "r-a", 7, 3, at).unwrap();
    w.record(&session, "r-b", 11, 5, at).unwrap();
    let s = w.settle(&session, &window).unwrap();
    let once = pricing::window_cost(&[UsageGroup {
        input_tokens: 18,
        output_tokens: 8,
        price: price(),
    }])
    .unwrap();
    let per_call = pricing::token_cost(7, amt("3")).unwrap()
        + pricing::token_cost(3, amt("15")).unwrap()
        + pricing::token_cost(11, amt("3")).unwrap()
        + pricing::token_cost(5, amt("15")).unwrap();
    assert_eq!(s.amount, once);
    assert!(s.amount <= per_call);
}

#[test]
fn two_settles_of_one_window_at_once_post_one_charge_and_only_one_reports_it() {
    let w = world_or_skip!(custodial_world());
    let (session, window) = w.ran(USER);
    w.ledger.1.hold(2);
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| w.settle(&session, &window).unwrap());
        let b = s.spawn(|| w.settle(&session, &window).unwrap());
        (a.join().unwrap(), b.join().unwrap())
    });
    assert_eq!(
        a.charge_tx_id, b.charge_tx_id,
        "the ledger key keeps one charge"
    );
    assert_eq!(
        u8::from(a.settled) + u8::from(b.settled),
        1,
        "only the one that records the id settles"
    );
    assert_eq!(w.ledger.reasons(), ["agents.usage.metered"]);
    assert_eq!(w.ledger.house(), a.amount);
    assert_eq!(
        w.count(
            "SELECT count(*) FROM agents.agent_actions WHERE session_id = $1::text::uuid AND kind = 'usage_settlement'",
            &session
        ),
        1
    );
    assert_eq!(w.bus.0.lock().unwrap().len(), 1);
}

#[test]
fn metering_off_settle_posts_nothing_for_windows_left_from_metering_on() {
    let mut w = world_or_skip!(custodial_world());
    let (session, window) = w.ran(USER);
    w.m.enabled = false;
    let attempt = w.settle(&session, &window).unwrap();
    assert!(!attempt.settled);
    assert_eq!((attempt.amount, attempt.charge_tx_id), (Amount::ZERO, None));
    assert_eq!(attempt.charge_key, charge_key_for(&session, &window));
    assert_eq!(w.ledger.available(USER), amt("1000"));
    assert_eq!(w.ledger.house(), Amount::ZERO);
    assert_eq!(
        meter::open_windows(w.pool(), &session).unwrap(),
        vec![window.clone()]
    );
    assert!(!meter::is_sealed(w.pool(), &session, &window).unwrap());
    let all = settle::settle_session(&w.m, w.pool(), &session, now()).unwrap();
    assert!(!all.is_empty());
    assert!(
        all.iter()
            .all(|r| !r.settled && r.amount == Amount::ZERO && r.charge_tx_id.is_none())
    );
    assert_eq!(w.ledger.house(), Amount::ZERO);
    assert!(w.bus.0.lock().unwrap().is_empty());
}

#[test]
fn a_free_window_seals_with_no_charge_logs_it_free_and_publishes_nothing() {
    let w = world_or_skip!(custodial_world());
    let session = w.open(USER);
    let window = w.record(&session, "r-0", 0, 0, now()).unwrap();
    let s = w.settle(&session, &window).unwrap();
    assert!(s.settled);
    assert_eq!((s.amount, s.charge_tx_id), (Amount::ZERO, None));
    assert!(w.ledger.reasons().is_empty());
    assert!(meter::open_windows(w.pool(), &session).unwrap().is_empty());
    assert_eq!(
        w.count(
            "SELECT count(*) FROM agents.agent_actions WHERE session_id = $1::text::uuid AND user_message_key = 'agents.usage.free'",
            &session
        ),
        1
    );
    assert!(w.bus.0.lock().unwrap().is_empty());
}

fn caps(call: &str, session: &str, period_cap: &str, key: &str) -> spend::SetInput {
    let some = |s: &str| Some(s.to_owned());
    spend::SetInput {
        asset_id: some("IFC"),
        per_call: some(call),
        per_session: some(session),
        per_period: some(period_cap),
        period: some("week"),
        idempotency_key: some(key),
    }
}

#[test]
fn the_same_key_with_another_body_is_refused_and_the_stored_cap_stays() {
    let db = db_or_skip!();
    let store = db.store();
    let pool = store.pool().unwrap();
    spend::set(pool, USER, &caps("2", "3", "4", "set-caps")).unwrap();
    match spend::set(pool, USER, &caps("9", "3", "4", "set-caps")) {
        Err(spend::SpendError::Agent(a)) => assert_eq!(a.code, "agents.spend_idempotency_conflict"),
        other => panic!("expected a conflict, got {other:?}"),
    }
    assert_eq!(spend::get(pool, USER).unwrap().unwrap().per_call, amt("2"));
}

struct Caller<'a> {
    user: &'a str,
    scopes: &'a [&'a str],
    kid: Option<&'a str>,
}

fn person(user: &str) -> Caller<'_> {
    Caller {
        user,
        scopes: &["agents:read", "agents:execute", "identity:write"],
        kid: None,
    }
}

fn principal(c: &Caller<'_>) -> Vec<(String, String)> {
    let mut fields = vec![
        ("sub", Json::str(c.user)),
        ("userId", Json::str(c.user)),
        ("sid", Json::str("22222222-2222-4222-8222-222222222222")),
        (
            "scopes",
            Json::Array(c.scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(false)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ];
    if let Some(kid) = c.kid {
        fields.push(("kid", Json::str(kid)));
    }
    let raw = Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()).compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

fn door_of(w: World) -> (AgentsDoor, FakeLedger, TestDb) {
    let env: BTreeMap<String, String> = [
        ("APP_ENV", "test"),
        ("NODE_ENV", "test"),
        ("INTAFACED_SCREENING_FAIL_CLOSED", "off"),
        ("INTAFACED_UNSIGNED_SANCTIONS_ROWS", "off"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let World {
        db,
        store,
        m,
        ledger,
        ..
    } = w;
    let door = AgentsDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(SERVICE_SECRET.to_owned()),
            keys: None,
        },
        env,
        now,
        store,
        gateway: svc_agents::gateway::desk::GatewaySlice::unwired("USDC"),
        ready: svc_agents::gateway::readiness::ReadyInput::unwired(),
        metering: m,
        runtime: svc_agents::runtime::Runtime::unwired(),
        ops: svc_agents::ops::Ops::unwired(),
        background: svc_agents::background::Settings::default(),
        advisors: svc_agents::advisors::Advisors::unwired(),
        own: svc_agents::own::Own::unwired(),
        team: svc_agents::team::Team::unwired(),
    })
    .unwrap();
    (door, ledger, db)
}

fn query(door: &AgentsDoor, path: &str, input: &Json, headers: &[(String, String)]) -> (u16, Json) {
    let enc: String = input
        .compact()
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    let url = format!("/trpc/{path}?input={enc}");
    let res = door.handle(&Request {
        method: "GET",
        url: &url,
        headers,
        body: "",
    });
    (res.status, json::parse(&res.body).unwrap())
}

fn mutate(
    door: &AgentsDoor,
    path: &str,
    input: &Json,
    mut headers: Vec<(String, String)>,
) -> (u16, Json) {
    let body = input.compact();
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let url = format!("/trpc/{path}");
    let res = door.handle(&Request {
        method: "POST",
        url: &url,
        headers: &headers,
        body: &body,
    });
    (res.status, json::parse(&res.body).unwrap())
}

fn data(answer: &(u16, Json)) -> Json {
    assert_eq!(answer.0, 200, "{}", answer.1.compact());
    answer
        .1
        .get("result")
        .and_then(|r| r.get("data"))
        .cloned()
        .unwrap()
}

fn error_of(answer: &(u16, Json)) -> (u16, String, Option<String>) {
    let e = answer.1.get("error").unwrap();
    let message = match e.get("message") {
        Some(Json::String(m)) => m.clone(),
        _ => String::new(),
    };
    let cause = match e
        .get("data")
        .and_then(|d| d.get("cause"))
        .and_then(|c| c.get("code"))
    {
        Some(Json::String(c)) => Some(c.clone()),
        _ => None,
    };
    (answer.0, message, cause)
}

#[test]
fn only_the_person_sets_a_cap_and_no_hold_is_a_public_call() {
    let db = db_or_skip!();
    let (door, _, _db) = door_of(World::new(db, PartnerDoor::new(Amount::ZERO), true));
    let raise = Json::obj([
        ("idempotencyKey", Json::str("agent-raise")),
        ("assetId", Json::str("IFC")),
        ("perCall", Json::str("9")),
        ("perSession", Json::str("9")),
        ("perPeriod", Json::str("9")),
        ("period", Json::str("day")),
    ]);
    let refused = |c: Caller<'_>| mutate(&door, "spend.limits.set", &raise, principal(&c)).0;
    assert_eq!(
        refused(Caller {
            user: USER,
            scopes: &["agents:execute"],
            kid: None
        }),
        403
    );
    assert_eq!(
        refused(Caller {
            user: USER,
            scopes: &["agents:execute", "agents:read"],
            kid: None
        }),
        403
    );
    assert_eq!(
        refused(Caller {
            user: USER,
            scopes: &["agents:read", "identity:write", "agents:execute"],
            kid: Some("66666666-6666-4666-8666-666666666666"),
        }),
        403
    );
    assert_eq!(
        spend::get(door.store().pool().unwrap(), USER).unwrap(),
        None
    );
    for hold in [
        "spend.reserve",
        "spend.commit",
        "spend.release",
        "spend.limits.release",
    ] {
        assert!(
            svc_agents::door::call(hold).is_none(),
            "{hold} is not a call"
        );
    }
}

#[test]
fn usage_current_reads_the_callers_own_session_and_nobody_elses() {
    let w = world_or_skip!(custodial_world());
    let session = w.open(USER);
    let window = w.record(&session, "r-1", 1200, 300, now()).unwrap();
    let pending = w.pending(&session, &window);
    let (door, _, _db) = door_of(w);
    let input = Json::obj([("sessionId", Json::str(session.clone()))]);
    let answer = data(&query(
        &door,
        "usage.current",
        &input,
        &principal(&person(USER)),
    ));
    assert_eq!(answer.get("windowId"), Some(&Json::str(window)));
    assert_eq!(
        answer.get("pending"),
        Some(&Json::str(format_amount(pending)))
    );
    assert_eq!(
        answer.get("sessionTotal"),
        Some(&Json::str(format_amount(pending)))
    );
    assert_eq!(answer.get("assetId"), Some(&Json::str(ASSET)));
    assert_eq!(
        error_of(&query(
            &door,
            "usage.current",
            &input,
            &principal(&person(OTHER))
        )),
        (404, "agents.refused.session_closed".to_owned(), None)
    );
    let unknown = Json::obj([(
        "sessionId",
        Json::str("99999999-9999-4999-8999-999999999999"),
    )]);
    assert_eq!(
        error_of(&query(
            &door,
            "usage.current",
            &unknown,
            &principal(&person(USER))
        ))
        .0,
        404
    );
}

fn signed_as(service: &str, path: &str, body: &str) -> Vec<(String, String)> {
    CallSigner::new(service, "svc-agents", SERVICE_SECRET, None)
        .sign(body, "POST", &format!("/trpc/{path}"), "application/json")
        .unwrap()
}

#[test]
fn usage_settle_is_svc_agents_own_sweep_and_charges_once() {
    let w = world_or_skip!(custodial_world());
    let (session, window) = w.ran(USER);
    let expected = w.pending(&session, &window);
    let (door, ledger, _db) = door_of(w);
    let input = Json::obj([
        ("sessionId", Json::str(session.clone())),
        ("windowId", Json::str(window.clone())),
    ]);
    let body = input.compact();
    let trade = mutate(
        &door,
        "usage.settle",
        &input,
        signed_as("svc-trade", "usage.settle", &body),
    );
    assert_eq!(trade.0, 403);
    assert_eq!(ledger.house(), Amount::ZERO);
    let first = data(&mutate(
        &door,
        "usage.settle",
        &input,
        signed_as("svc-agents", "usage.settle", &body),
    ));
    assert_eq!(
        first.compact(),
        Json::obj([
            ("amount", Json::str(format_amount(expected))),
            ("assetId", Json::str(ASSET)),
            ("chargeKey", Json::str(charge_key_for(&session, &window))),
            ("settled", Json::Bool(true)),
        ])
        .compact()
    );
    let again = data(&mutate(
        &door,
        "usage.settle",
        &input,
        signed_as("svc-agents", "usage.settle", &body),
    ));
    assert_eq!(again.get("settled"), Some(&Json::Bool(false)));
    assert_eq!(ledger.house(), expected);
    let whole = Json::obj([("sessionId", Json::str(session.clone()))]);
    let all = data(&mutate(
        &door,
        "usage.settleSession",
        &whole,
        signed_as("svc-agents", "usage.settleSession", &whole.compact()),
    ));
    assert_eq!(
        all.compact(),
        format!(r#"{{"assetId":"{ASSET}","settlements":[]}}"#)
    );
    let missing = Json::obj([
        ("sessionId", Json::str(session)),
        ("windowId", Json::str("2020-01-01#0000")),
    ]);
    assert_eq!(
        error_of(&mutate(
            &door,
            "usage.settle",
            &missing,
            signed_as("svc-agents", "usage.settle", &missing.compact())
        )),
        (
            400,
            "agents.error.window_sealed".to_owned(),
            Some("agents.window_not_found".to_owned())
        )
    );
}

fn today() -> String {
    now().iso()[0..10].to_owned()
}

fn reviewed_session(w: &World, user: &str, refusals: usize) -> String {
    let (session, window) = w.ran(user);
    let mut c = w.db.client();
    for n in 0..=refusals {
        let (status, code) = if n == 0 {
            ("executed", None)
        } else {
            ("refused", Some("agents.refused.task_not_allowed"))
        };
        c.execute(
            "INSERT INTO agents.agent_actions (session_id, user_id, agent_id, sequence, kind, status, refusal_code,
                                               user_message_key, hash)
             VALUES ($1::text::uuid, $2::text, 'probe', $3::text::int, 'completion', $4::text::agents.action_status,
                     $5::text, 'agents.test', md5($1::text || $3::text))",
            &[&session, &user, &(n + 100).to_string(), &status, &code],
        )
        .unwrap();
    }
    w.settle(&session, &window).unwrap();
    session
}

fn sealed_sum(w: &World, user: &str) -> Amount {
    let t: String = w
        .db
        .client()
        .query_one(
            "SELECT coalesce(sum(w.charged_amount), 0)::text FROM agents.usage_windows w
               JOIN agents.agent_sessions s ON s.id = w.session_id WHERE s.user_id = $1::text AND w.sealed_at IS NOT NULL",
            &[&user],
        )
        .unwrap()
        .get(0);
    amt(&t)
}

#[test]
fn the_dashboard_equals_the_stored_rows_and_test_runs_stay_out_unless_asked_for() {
    let w = world_or_skip!(custodial_world());
    reviewed_session(&w, USER, 3);
    reviewed_session(&w, USER, 1);
    reviewed_session(&w, OTHER, 5);
    let mut c = w.db.client();
    let agent: String = c
        .query_one(
            "INSERT INTO agents.own_agents (owner_id, template, name, create_key) VALUES ($1::text, 'blank', 'TEST helper', 'review:me')
             RETURNING id::text",
            &[&USER],
        )
        .unwrap()
        .get(0);
    c.execute(
        "INSERT INTO agents.own_agent_test_runs (agent_id, owner_id, request_id, request_key, kind, tool, input_json, checks_json, effect_json)
         VALUES ($1::text::uuid, $2::text, 'r1', 'agents:test-run:r1', 'dry_run', 'trade.quote', '{}', '[]', '{}')",
        &[&agent, &USER],
    )
    .unwrap();
    let counts: BTreeMap<String, i64> = c
        .query("SELECT status::text, count(*) FROM agents.agent_actions WHERE user_id = $1::text GROUP BY 1", &[&USER])
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let sealed = sealed_sum(&w, USER);
    let (door, _, _db) = door_of(w);
    let me = principal(&person(USER));
    let range = |test: bool| {
        let mut f = vec![("from", Json::str(today())), ("to", Json::str(today()))];
        if test {
            f.push(("includeTest", Json::Bool(true)));
        }
        Json::Object(f.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
    };
    let live = data(&query(&door, "analytics.summary", &range(false), &me));
    let totals = live.get("totals").unwrap();
    let n = |k: &str| counts.get(k).copied().unwrap_or(0);
    assert_eq!(live.get("includesTest"), Some(&Json::Bool(false)));
    assert_eq!(totals.get("sessions"), Some(&Json::int(2)));
    assert_eq!(
        totals.get("actions"),
        Some(&Json::int(n("executed") + n("refused") + n("failed")))
    );
    assert_eq!(totals.get("executed"), Some(&Json::int(n("executed"))));
    assert_eq!(totals.get("refused"), Some(&Json::int(4)));
    assert_eq!(totals.get("testRuns"), Some(&Json::Null));
    let days = match live.get("days") {
        Some(Json::Array(d)) => d.clone(),
        _ => panic!(),
    };
    assert_eq!(days.len(), 1);
    assert_eq!(days[0].get("day"), Some(&Json::str(today())));
    let spend = match totals.get("spend") {
        Some(Json::Array(s)) => s.clone(),
        _ => panic!(),
    };
    assert_eq!(spend.len(), 1);
    let spent = match spend[0].get("amount") {
        Some(Json::String(a)) => amt(a),
        _ => panic!(),
    };
    assert_eq!(spent, sealed);
    assert!(spent > Amount::ZERO);
    let with_test = data(&query(&door, "analytics.summary", &range(true), &me));
    assert_eq!(
        with_test.get("totals").unwrap().get("testRuns"),
        Some(&Json::int(1))
    );
}

#[test]
fn usage_by_agent_user_and_task_each_add_up_to_the_sealed_windows() {
    let w = world_or_skip!(custodial_world());
    reviewed_session(&w, USER, 0);
    reviewed_session(&w, USER, 0);
    reviewed_session(&w, OTHER, 0);
    let total = sealed_sum(&w, USER);
    let (door, _, _db) = door_of(w);
    let me = principal(&person(USER));
    let usage = data(&query(
        &door,
        "usage.summary",
        &Json::obj([("limit", Json::int(500))]),
        &me,
    ));
    let rows = |k: &str| match usage.get(k) {
        Some(Json::Array(a)) => a.clone(),
        _ => panic!("{k}"),
    };
    let add = |rs: &[Json]| -> Amount {
        rs.iter()
            .map(|r| match r.get("amount") {
                Some(Json::String(a)) => amt(a),
                _ => panic!(),
            })
            .sum()
    };
    assert_eq!(usage.get("windowCount"), Some(&Json::int(2)));
    assert_eq!(add(&rows("windows")), total);
    assert_eq!(add(&rows("total")), total);
    assert_eq!(rows("total").len(), 1);
    for k in ["byAgent", "byUser", "byTask"] {
        assert_eq!(add(&rows(k)), total, "{k}");
    }
    assert_eq!(rows("byUser")[0].get("key"), Some(&Json::str(USER)));
    assert_eq!(rows("byUser")[0].get("windows"), Some(&Json::int(2)));
    assert_eq!(rows("byTask")[0].get("key"), Some(&Json::str("plan")));
    assert!(
        rows("windows")
            .iter()
            .all(|r| r.get("state") == Some(&Json::str("settled")))
    );
    let page = data(&query(
        &door,
        "usage.summary",
        &Json::obj([("limit", Json::int(1))]),
        &me,
    ));
    assert_eq!(
        match page.get("windows") {
            Some(Json::Array(a)) => a.len(),
            _ => 0,
        },
        1
    );
    assert_eq!(page.get("total"), usage.get("total"));
}

#[test]
fn retry_publishes_a_settlement_lost_before_bus_acceptance() {
    struct FailOnce(AtomicUsize, FakeBus);

    impl Bus for FailOnce {
        fn publish(&self, subject: &str, key: &str, envelope: &Json) -> Result<(), String> {
            if self.0.fetch_add(1, Ordering::SeqCst) == 0 {
                return Err("TEST bus unavailable before publish".to_owned());
            }
            self.1.publish(subject, key, envelope)
        }
    }

    let mut w = world_or_skip!(custodial_world());
    w.m.bus = Box::new(FailOnce(AtomicUsize::new(0), w.bus.clone()));
    let (session, window) = w.ran(USER);

    let _first = w.settle(&session, &window);
    assert!(w.bus.0.lock().unwrap().is_empty());
    let owed: i64 = w
        .db
        .client()
        .query_one(
            "SELECT count(*) FROM agents.event_outbox WHERE published_at IS NULL AND last_error IS NOT NULL",
            &[],
        )
        .unwrap()
        .get(0);
    assert_eq!(
        owed, 1,
        "the refused event stays owed in the outbox with its error"
    );
    w.settle(&session, &window).unwrap();

    assert_eq!(w.ledger.reasons(), ["agents.usage.metered"]);
    assert_eq!(w.bus.0.lock().unwrap().len(), 1);
    w.settle(&session, &window).unwrap();
    assert_eq!(w.bus.0.lock().unwrap().len(), 1);
    let (subject, key, _) = w.bus.0.lock().unwrap()[0].clone();
    assert_eq!(subject, settle::USAGE_SETTLED);
    assert_eq!(key, charge_key_for(&session, &window));
}

#[test]
fn a_business_owed_team_window_is_not_the_members_personal_unpaid_window() {
    let w = world_or_skip!(partner_world("10"));
    let (team_session, window) = team(&w);
    w.door.with(|s| s.refuse = Some("insufficient_funds"));
    assert_eq!(
        owed_reason(w.settle(&team_session, &window)),
        "insufficient_funds"
    );
    let owed_by_business = w.pending(&team_session, &window);
    assert_eq!(
        (w.ledger.receivable(BUSINESS), w.ledger.receivable(USER)),
        (-owed_by_business, Amount::ZERO)
    );
    assert_eq!(w.window_row(&team_session).4.as_deref(), Some(BUSINESS));
    let mine = meter::unpaid_windows(w.pool(), USER).unwrap();
    assert!(
        mine.is_empty(),
        "business-owed team window listed as the member's own unpaid window: {mine:?}"
    );
    let business_owes = meter::payer_unpaid_windows(w.pool(), USER, &team_session).unwrap();
    assert_eq!(
        business_owes,
        vec![(team_session.clone(), window.clone(), owed_by_business)],
        "a team run is still held back by what its business owes"
    );
}

#[test]
fn retry_collects_the_asset_the_window_was_sealed_in() {
    let mut w = world_or_skip!(partner_world("10"));
    let (session, window) = w.ran(USER);
    w.door.with(|s| s.refuse = Some("insufficient_funds"));
    assert_eq!(
        owed_reason(w.settle(&session, &window)),
        "insufficient_funds"
    );

    w.m.fee_asset_id = "TEST-OTHER".to_owned();
    w.door.with(|s| s.refuse = None);
    assert!(w.settle(&session, &window).unwrap().settled);

    let assets: Vec<String> = w
        .ledger
        .0
        .lock()
        .unwrap()
        .journal
        .iter()
        .filter_map(|recipe| match recipe {
            Recipe::ChargeEarn { asset_id, .. } | Recipe::ChargeCollect { asset_id, .. } => {
                Some(asset_id.clone())
            }
            _ => None,
        })
        .collect();
    assert_eq!(assets, [ASSET, ASSET]);
    let announced: String =
        w.db.client()
            .query_one(
                "SELECT envelope::jsonb->'payload'->>'assetId' FROM agents.event_outbox",
                &[],
            )
            .unwrap()
            .get(0);
    assert_eq!(announced, ASSET);
}

#[test]
fn ambiguous_concurrent_retry_retains_the_original_immutable_receipt() {
    let mut w = world_or_skip!(custodial_world());
    let (session, window) = w.ran(USER);
    let pool_url = w.db.url.clone();
    let session_for_hook = session.clone();
    let window_for_hook = window.clone();

    struct RacingLedger {
        pool_url: String,
        session: String,
        window: String,
    }
    impl Ledger for RacingLedger {
        fn post_recipe(&self, _recipe: &Recipe) -> Result<String, LedgerError> {
            let mut c = Client::connect(&self.pool_url, NoTls).unwrap();
            c.execute(
                "UPDATE agents.usage_windows SET charge_tx_id = 'tx-original', paid_by = 'ledger'
                  WHERE session_id = $1::text::uuid AND window_id = $2::text AND charge_tx_id IS NULL",
                &[&self.session, &self.window],
            )
            .unwrap();
            Ok("tx-racer".to_owned())
        }
    }

    w.m.ledger = Box::new(RacingLedger {
        pool_url,
        session: session_for_hook,
        window: window_for_hook,
    });
    let res = w.settle(&session, &window).unwrap();
    assert!(!res.settled);
    assert_eq!(res.charge_tx_id.as_deref(), Some("tx-original"));
    assert_eq!(w.window_row(&session).0.as_deref(), Some("tx-original"));
}

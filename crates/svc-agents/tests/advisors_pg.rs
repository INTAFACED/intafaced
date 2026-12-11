#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::pg::Pool;
use service_kit::time::Instant;
use support::TestDb;
use svc_agents::advisors::coach_run::{
    Answered, COACH_RUN_LEASE_MS, Charge, CoachAsk, CoachResult, PgRunStore, RunRow, RunStore,
    coach_guardrail, run_coach_answer,
};
use svc_agents::advisors::grounding::{Grounding, Lesson};
use svc_agents::advisors::journal_coach::{
    AfterLossPattern, AfterLossTrade, JournalAsk, run_journal_coach,
};
use svc_agents::boot::{BootAgent, register_agents};
use svc_agents::db::{Store, StoreError};
use svc_agents::door::system_now;
use svc_agents::gateway::Gateway;
use svc_agents::gateway::providers::{MockOptions, MockProvider, Provider};
use svc_agents::gateway::routing::parse_routing_table;
use svc_agents::metering::Metering;
use svc_agents::metering::ports::{Bus, Ledger, LedgerError, Recipe};
use svc_agents::runtime::guardrails::serialise_guardrail;
use svc_agents::runtime::{Rt, RunError, Runtime};

const USER: &str = "66666666-6666-4666-8666-666666666666";
const FEE: &str = "IFC";
const ASK: &str = "TEST: why does position size matter more than entry?";
const TABLE: &str = r#"{"routes":[{"task":"coach.answer","providerId":"primary","model":"test-engine","maxOutputTokens":64,
  "price":{"inputPerMillion":"1000","outputPerMillion":"1000"}}]}"#;

fn spine() -> Grounding {
    let l = |slug: &str, title: &str| Lesson {
        slug: slug.to_owned(),
        title: title.to_owned(),
    };
    Grounding {
        items: vec![
            l("foundations-risk-first", "Risk first"),
            l(
                "foundations-position-sizing",
                "Position sizing without inventing numbers",
            ),
            l(
                "foundations-invalidation-first",
                "Invalidation before entry",
            ),
        ],
        licensed_library_imported: false,
    }
}

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Default, Clone)]
struct FakeLedger {
    accounts: Arc<Mutex<BTreeMap<String, Amount>>>,
    by_key: Arc<Mutex<BTreeMap<String, String>>>,
    frozen: Arc<AtomicBool>,
}

impl FakeLedger {
    fn balance(&self, account: &str) -> String {
        format_amount(
            self.accounts
                .lock()
                .unwrap()
                .get(account)
                .copied()
                .unwrap_or(Amount::ZERO),
        )
    }
    fn house(&self) -> String {
        self.balance(&format!("house:fees:agents:{FEE}"))
    }
    fn available(&self) -> String {
        self.balance(&format!("user:{USER}:available:{FEE}"))
    }
}

impl Ledger for FakeLedger {
    fn post_recipe(&self, recipe: &Recipe) -> Result<String, LedgerError> {
        if self.frozen.load(Ordering::SeqCst) {
            return Err(LedgerError {
                code: Some("ledger.frozen".to_owned()),
                message: "Postings are frozen".to_owned(),
            });
        }
        let key = recipe.idempotency_key();
        let mut by_key = self.by_key.lock().unwrap();
        if let Some(tx) = by_key.get(&key) {
            return Ok(tx.clone());
        }
        let Recipe::FeeCharge {
            user_id,
            module,
            asset_id,
            amount,
            ..
        } = recipe
        else {
            panic!("this suite books only the custodial fee charge");
        };
        let mut acc = self.accounts.lock().unwrap();
        let from = format!("user:{user_id}:available:{asset_id}");
        if acc.get(&from).copied().unwrap_or(Amount::ZERO) < *amount {
            return Err(LedgerError {
                code: Some("ledger.insufficient_funds".to_owned()),
                message: "Insufficient funds".to_owned(),
            });
        }
        *acc.entry(from).or_default() -= *amount;
        *acc.entry(format!("house:fees:{module}:{asset_id}"))
            .or_default() += *amount;
        let tx = format!("tx-{}", by_key.len() + 1);
        by_key.insert(key, tx.clone());
        Ok(tx)
    }
}

struct MemoryBus;

impl Bus for MemoryBus {
    fn publish(&self, _: &str, _: &str, _: &service_kit::json::Json) -> Result<(), String> {
        Ok(())
    }
}

struct World {
    _db: TestDb,
    store: Store,
    ledger: FakeLedger,
    gateway: Gateway,
    m: Metering,
    rt: Runtime,
}

impl World {
    fn new() -> Option<World> {
        let db = TestDb::new()?;
        svc_agents::migrate::run(&db.url, false, &mut Vec::new()).unwrap();
        let store = db.store();
        let g = coach_guardrail("10").unwrap();
        register_agents(
            &store,
            &[BootAgent {
                agent_id: g.agent_id.clone(),
                version: i32::try_from(g.version).unwrap(),
                guardrail: serialise_guardrail(&g),
                enabled: true,
            }],
        )
        .unwrap();
        let ledger = FakeLedger::default();
        ledger
            .accounts
            .lock()
            .unwrap()
            .insert(format!("user:{USER}:available:{FEE}"), amt("100"));
        let mut m = Metering::unwired(FEE, 60);
        m.enabled = true;
        m.ledger = Box::new(ledger.clone());
        m.bus = Box::new(MemoryBus);
        let provider: Arc<dyn Provider> = Arc::new(MockProvider::new(
            MockOptions {
                id: Some("primary".to_owned()),
                ..MockOptions::default()
            },
            system_now,
        ));
        let mut rt = Runtime::unwired();
        rt.spend = false;
        Some(World {
            gateway: Gateway::new(vec![provider], parse_routing_table(TABLE).unwrap()),
            store,
            _db: db,
            ledger,
            m,
            rt,
        })
    }

    fn pool(&self) -> &Pool {
        self.store.pool().unwrap()
    }

    fn ask_with(&self, store: &dyn RunStore, lease_now: Instant) -> Result<CoachResult, RunError> {
        let x = Rt {
            rt: &self.rt,
            pool: self.pool(),
            gateway: &self.gateway,
            m: &self.m,
            now: system_now(),
        };
        run_coach_answer(
            &x,
            store,
            &spine(),
            &CoachAsk {
                user_id: USER,
                request_id: "coach:db:0001",
                question: ASK,
                lesson_slug: Some("foundations-risk-first"),
            },
            lease_now,
        )
    }

    fn ask(&self) -> CoachResult {
        self.ask_with(&PgRunStore(self.pool()), system_now())
            .unwrap()
    }

    fn later(&self) -> CoachResult {
        self.ask_with(
            &PgRunStore(self.pool()),
            Instant(system_now().0 + COACH_RUN_LEASE_MS + 1),
        )
        .unwrap()
    }

    fn windows(&self) -> Vec<(Option<String>, Option<String>, Option<String>)> {
        self._db
            .client()
            .query(
                "SELECT charge_key, charged_amount::text, charge_tx_id FROM agents.usage_windows ORDER BY opened_at",
                &[],
            )
            .unwrap()
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2)))
            .collect()
    }

    fn row(&self) -> Vec<(String, String, Option<String>)> {
        self._db
            .client()
            .query(
                "SELECT run_key, status, billed_amount::text FROM agents.coach_runs WHERE user_id = $1",
                &[&USER],
            )
            .unwrap()
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2)))
            .collect()
    }
}

fn billed(r: &CoachResult) -> String {
    match r {
        CoachResult::Answered {
            charge: Charge::Settled(b),
            ..
        } => b.clone(),
        other => panic!("not a settled answer: {other:?}"),
    }
}

#[test]
fn answers_once_charges_its_window_once_and_a_retry_returns_the_stored_answer() {
    let Some(w) = World::new() else { return };
    let first = w.ask();
    let paid = billed(&first);
    let CoachResult::Answered {
        session_id,
        replayed,
        ..
    } = &first
    else {
        panic!("answered");
    };
    assert!(!replayed);
    assert!(amt(&paid) > Amount::ZERO);
    assert_eq!(w.ledger.house(), paid);
    assert_eq!(w.ledger.available(), format_amount(amt("100") - amt(&paid)));

    let again = w.ask();
    let mut expected = first.clone();
    if let CoachResult::Answered { replayed, .. } = &mut expected {
        *replayed = true;
    }
    assert_eq!(again, expected);
    assert_eq!(w.ledger.house(), paid);
    let rows = w.windows();
    assert_eq!(rows.len(), 1);
    assert_eq!(format_amount(amt(rows[0].1.as_deref().unwrap())), paid);

    let stored = w.row();
    assert_eq!(stored.len(), 1);
    assert_eq!(
        stored[0].0,
        format!("agents:run:{session_id}:coach:db:0001")
    );
    assert_eq!(stored[0].1, "answered");
    assert_eq!(format_amount(amt(stored[0].2.as_deref().unwrap())), paid);
}

struct Crashing<'a>(PgRunStore<'a>);

impl RunStore for Crashing<'_> {
    fn find(&self, u: &str, r: &str) -> Result<Option<RunRow>, StoreError> {
        self.0.find(u, r)
    }
    fn claim(&self, u: &str, r: &str, s: &str, k: &str, d: &str) -> Result<bool, StoreError> {
        self.0.claim(u, r, s, k, d)
    }
    fn answer(&self, _: &str, _: &str, _: &Answered<'_>) -> Result<bool, StoreError> {
        Err(StoreError::new("crash before the answer was stored", None))
    }
    fn charged(&self, s: &str) -> Result<Amount, StoreError> {
        self.0.charged(s)
    }
    fn settled(&self, u: &str, r: &str, b: &str) -> Result<(), StoreError> {
        self.0.settled(u, r, b)
    }
    fn lost(&self, u: &str, r: &str) -> Result<(), StoreError> {
        self.0.lost(u, r)
    }
    fn drop_running(&self, u: &str, r: &str) -> Result<(), StoreError> {
        self.0.drop_running(u, r)
    }
}

#[test]
fn a_crash_after_the_engine_ran_neither_double_bills_nor_drops_the_charge() {
    let Some(w) = World::new() else { return };
    let crashed = w.ask_with(&Crashing(PgRunStore(w.pool())), system_now());
    match crashed {
        Err(RunError::Store(e)) => assert_eq!(e.message, "crash before the answer was stored"),
        other => panic!("expected the crash, got {other:?}"),
    }
    assert_eq!(w.ledger.house(), "0");

    assert_eq!(w.ask(), CoachResult::Refused("agents.run_in_progress"));
    assert_eq!(w.ledger.house(), "0");

    assert_eq!(w.later(), CoachResult::Refused("agents.request_id_replay"));
    let charged = w.ledger.house();
    assert!(amt(&charged) > Amount::ZERO);
    assert_eq!(w.later(), CoachResult::Refused("agents.request_id_replay"));
    assert_eq!(w.ledger.house(), charged);

    let rows = w.windows();
    assert_eq!(rows.len(), 1);
    assert!(rows[0].2.is_some());
    let usage: i64 = w
        ._db
        .client()
        .query_one("SELECT count(*)::bigint FROM agents.usage_records", &[])
        .unwrap()
        .get(0);
    assert_eq!(usage, 1);
}

#[test]
fn during_a_posting_freeze_the_charge_keeps_its_row_and_settles_once_after() {
    let Some(w) = World::new() else { return };
    w.ledger.frozen.store(true, Ordering::SeqCst);
    let first = w.ask();
    let CoachResult::Answered { charge, .. } = &first else {
        panic!("answered");
    };
    assert_eq!(*charge, Charge::Unpaid("ledger.frozen".to_owned()));
    assert_eq!(w.ledger.house(), "0");
    let held = w.windows();
    assert_eq!(held.len(), 1);
    assert!(held[0].2.is_none());
    let row = w.row();
    assert_eq!((row[0].1.as_str(), row[0].2.as_deref()), ("answered", None));

    w.ledger.frozen.store(false, Ordering::SeqCst);
    let again = w.ask();
    let charged = w.ledger.house();
    assert!(amt(&charged) > Amount::ZERO);
    assert_eq!(billed(&again), charged);
    w.ask();
    assert_eq!(w.ledger.house(), charged);
    assert!(w.windows()[0].2.is_some());
}

fn after_loss(trades: &[&str]) -> AfterLossPattern {
    AfterLossPattern {
        window_minutes: 20,
        trades: trades
            .iter()
            .map(|id| AfterLossTrade {
                trade_id: (*id).to_owned(),
                symbol: "XJRN-PERP".to_owned(),
                opened_at: "2026-12-11T10:00:00.000Z".to_owned(),
                loss_closed_at: "2026-12-11T09:55:00.000Z".to_owned(),
                r_multiple: Some("-1.9".to_owned()),
            })
            .collect(),
        total_r: Some("-1.9".to_owned()),
        cool_down_minutes: None,
    }
}

fn ask_journal(w: &World, question: &str, pattern: &AfterLossPattern) -> CoachResult {
    let x = Rt {
        rt: &w.rt,
        pool: w.pool(),
        gateway: &w.gateway,
        m: &w.m,
        now: system_now(),
    };
    run_journal_coach(
        &x,
        &PgRunStore(w.pool()),
        &JournalAsk {
            user_id: USER,
            request_id: "journal-coach:db:0001",
            question,
            pattern,
        },
        system_now(),
    )
    .unwrap()
}

#[test]
fn the_journal_coach_answers_from_the_trades_it_read_charges_once_and_refuses_a_trade_call() {
    let Some(w) = World::new() else { return };
    let trades = after_loss(&["fill-a", "fill-b"]);
    assert_eq!(
        ask_journal(&w, "Should I buy BTC now?", &trades),
        CoachResult::Refused("agents.advice_forbidden")
    );
    assert!(w.row().is_empty());

    let first = ask_journal(&w, "Why do I keep losing after a loss?", &trades);
    let paid = billed(&first);
    let CoachResult::Answered {
        citations,
        next_lesson,
        engine,
        ..
    } = &first
    else {
        panic!("answered");
    };
    assert_eq!(
        citations
            .iter()
            .map(|c| c.slug.as_str())
            .collect::<Vec<_>>(),
        ["fill-a", "fill-b"]
    );
    assert_eq!(next_lesson, &None);
    assert_eq!(engine, "sandbox");
    assert_eq!(w.ledger.house(), paid);

    let again = ask_journal(&w, "Why do I keep losing after a loss?", &trades);
    assert!(matches!(
        again,
        CoachResult::Answered { replayed: true, .. }
    ));
    assert_eq!(w.ledger.house(), paid);
    assert_eq!(w.windows().len(), 1);

    assert_eq!(
        ask_journal(
            &w,
            "Why do I keep losing after a loss?",
            &after_loss(&["fill-a"])
        ),
        CoachResult::Refused("agents.request_id_replay")
    );
    assert_eq!(w.ledger.house(), paid);
}

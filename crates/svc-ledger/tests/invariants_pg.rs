//! I12, the Postgres half of the ledger's invariants (intafaced#14571), searched on a real database: the engine's tip
//! lock, `ledger_posted_keys`' replay, the sign rule a balance keeps, `reconcile_balances` and `verify_chain` over the
//! book the search wrote. `invariants.rs` holds the pure half at a million cases; a case costs about 8 ms here on a CI
//! runner (10,000 took past 60 s on #14591's first run), so this one draws `LEDGER_PG_INVARIANT_CASES` (default 5,000)
//! to stay inside the invariant files' 60 s, a failure naming its seed, worker and case index. A million cases on one
//! book run nightly in `ledger-pg-search.yml`, each night on a new seed (`LEDGER_PG_INVARIANT_SEED`). Its own throwaway
//! database (`support`): without a URL it skips; with `REQUIRE_POSTGRES=1` (CI) it fails.
//!
//! Each worker owns its people and its own-funds wallet, so whatever order the tip lock lets their posts through, each
//! worker's outcomes are its model's: the shared accounts (a fee pot that only gains, a reserve of either sign) take any
//! order. Each case is one of: a fresh post of one to three recipe shapes (a deposit, a withdrawal, a transfer, a hold,
//! its release to the same or another owner, a fee, a reserve funding), booked or refused for funds exactly as the
//! model's leg-by-leg replay says; a retry of a booked key with its same body, answered with the original; a booked key
//! with a different body, refused; a malformed post, refused. A refusal leaves no row. After the search: every
//! account's balance is the model's, no balance breaks its sign rule, `reconcile_balances` finds no drift, the chain
//! verifies at exactly the booked length, every asset sums to zero, and one key row stands per booked post.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::cast_possible_truncation,
    clippy::cast_possible_wrap,
    reason = "a test: a failure is the point"
)]

use crate::invariants::Rng;
use crate::support::TestDb;

use std::collections::HashMap;

use service_kit::money::{Amount, format_amount, parse_amount};
use svc_ledger::db::{self, Store};
use svc_ledger::errors::{self, Failure};
use svc_ledger::migrate::FILES;
use svc_ledger::posting::PostError;
use svc_ledger::posting::engine::{self, Conflict, EngineOptions};
use svc_ledger::posting::rules::{AccountRef, Direction, Entry, PostRequest};
use svc_ledger::reconcile::{self, Chain};

const WORKERS: u64 = 4;
const SEED: u64 = 0x1463_0012;
const ASSETS: [&str; 2] = ["USDC", "BTC"];
const LOCKS: [&str; 4] = ["hold", "escrow", "stake", "collateral"];
/// One hundredth of a unit, scaled.
const CENT: i128 = 10_000_000_000_000_000;

fn cases() -> u64 {
    std::env::var("LEDGER_PG_INVARIANT_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(5_000)
        .max(5_000)
}

/// The search's seed: `LEDGER_PG_INVARIANT_SEED` (decimal, or hex after `0x`), else the fixed one CI's short run uses.
fn seed() -> u64 {
    std::env::var("LEDGER_PG_INVARIANT_SEED").map_or(SEED, |v| {
        let v = v.trim();
        v.strip_prefix("0x")
            .map_or_else(|| v.parse(), |h| u64::from_str_radix(h, 16))
            .unwrap_or_else(|_| panic!("LEDGER_PG_INVARIANT_SEED={v:?} is not a u64"))
    })
}

fn acct(
    owner_type: &str,
    owner_id: &str,
    asset: &str,
    kind: &str,
    purpose: Option<&str>,
) -> AccountRef {
    AccountRef {
        owner_type: owner_type.to_owned(),
        owner_id: owner_id.to_owned(),
        asset_id: asset.to_owned(),
        kind: kind.to_owned(),
        purpose: purpose.map(str::to_owned),
    }
}

fn leg(account: AccountRef, direction: Direction, scaled: i128) -> Entry {
    Entry {
        account,
        direction,
        amount: Amount::from_scaled(scaled),
    }
}

/// The model's key for an account: the same five parts the book keys on, written out here.
fn model_key(a: &AccountRef) -> String {
    format!(
        "{}|{}|{}|{}|{}",
        a.owner_type,
        a.owner_id,
        a.asset_id,
        a.kind,
        a.purpose.as_deref().unwrap_or("")
    )
}

/// The sign rule, from the launch money model: an own-funds wallet is held at or below zero, a reserve may take
/// either sign, every other account stays at or above zero.
fn ref_allowed(owner_type: &str, owner_id: &str, balance: i128) -> bool {
    if owner_type == "treasury" && owner_id.starts_with("treasury-wallet:") {
        balance <= 0
    } else {
        owner_type == "treasury" || balance >= 0
    }
}

/// One worker: its people, its wallet, its model of every account it moved, and what it booked.
struct Worker {
    t: u64,
    users: [String; 3],
    wallet: String,
    model: HashMap<String, (AccountRef, i128)>,
    booked: Vec<PostRequest>,
}

impl Worker {
    fn new(t: u64) -> Worker {
        Worker {
            t,
            users: [1, 2, 3].map(|u| format!("{t:08x}-{u}{u}{u}{u}-4{u}{u}{u}-8{u}{u}{u}-{u}{u}{u}{u}{u}{u}{u}{u}{u}{u}{u}{u}")),
            wallet: format!("treasury-wallet:w{t}"),
            model: HashMap::new(),
            booked: Vec::new(),
        }
    }

    fn avail(&self, u: usize, asset: &str) -> AccountRef {
        acct("user", &self.users[u], asset, "available", None)
    }

    /// One recipe shape: `(gains, gives, amount)`, the gaining leg a debit and the giving leg a credit.
    fn shape(&self, rng: &mut Rng, out: &mut Vec<Entry>) {
        let asset = *rng.pick(&ASSETS);
        let x = (rng.below(5_000) as i128 + 1) * CENT;
        let u = rng.below(3) as usize;
        let v = rng.below(3) as usize;
        let lock = acct(
            "user",
            &self.users[u],
            asset,
            rng.pick(&LOCKS),
            Some(&format!("order:{}", rng.below(2))),
        );
        let (gains, gives) = match rng.below(8) {
            0 => (
                self.avail(u, asset),
                acct("treasury", &self.wallet, asset, "available", None),
            ),
            1 => (
                acct("treasury", &self.wallet, asset, "available", None),
                self.avail(u, asset),
            ),
            2 => (self.avail(v, asset), self.avail(u, asset)),
            3 => (lock, self.avail(u, asset)),
            4 => (self.avail(u, asset), lock),
            5 => (
                acct("house", "fees:trade", asset, "available", None),
                self.avail(u, asset),
            ),
            6 => (
                self.avail(u, asset),
                acct("treasury", "reserve:main", asset, "available", None),
            ),
            // A lock released into another person's available balance: valid, and reversible only by a recipe.
            _ => (self.avail(v, asset), lock),
        };
        out.push(leg(gains, Direction::Debit, x));
        out.push(leg(gives, Direction::Credit, x));
    }

    fn request(&self, i: u64, entries: Vec<Entry>) -> PostRequest {
        PostRequest {
            idempotency_key: format!("invariant12:{}:{i}", self.t),
            module: "trade".to_owned(),
            reason: "invariant.search".to_owned(),
            entries,
            meta: None,
            correlation_id: None,
            signed_at_s: None,
        }
    }

    /// The model's replay, leg by leg as the engine checks them: the balances after, or none when a leg breaks its
    /// sign rule.
    fn replay(&self, r: &PostRequest) -> Option<HashMap<String, (AccountRef, i128)>> {
        let mut next = HashMap::new();
        for e in &r.entries {
            let k = model_key(&e.account);
            let (_, b) = next.entry(k.clone()).or_insert_with(|| {
                self.model
                    .get(&k)
                    .cloned()
                    .unwrap_or((e.account.clone(), 0))
            });
            *b += e.delta().scaled();
            if !ref_allowed(&e.account.owner_type, &e.account.owner_id, *b) {
                return None;
            }
        }
        Some(next)
    }

    fn case(&mut self, store: &Store, i: u64, rng: &mut Rng) -> Result<(), String> {
        let post = |r: &PostRequest| post(store, r);
        match rng.below(100) {
            // A retry of a booked key with its same body: the original, no new row.
            0..15 if !self.booked.is_empty() => {
                let r = self.booked[rng.below(self.booked.len() as u64) as usize].clone();
                let before = self.booked.len();
                let tx = post(&r).map_err(|f| {
                    format!("a same-body retry of {} refused: {f:?}", r.idempotency_key)
                })?;
                if tx != r.idempotency_key || self.booked.len() != before {
                    return Err(format!(
                        "a same-body retry of {} answered {tx}",
                        r.idempotency_key
                    ));
                }
                Ok(())
            }
            // A booked key with a different body: refused.
            15..25 if !self.booked.is_empty() => {
                let mut r = self.booked[rng.below(self.booked.len() as u64) as usize].clone();
                if rng.chance(50) {
                    r.reason = "invariant.other".to_owned();
                } else {
                    for e in &mut r.entries {
                        e.amount = Amount::from_scaled(e.amount.scaled() * 2);
                    }
                }
                match post(&r) {
                    Err(Some(code)) if code == errors::IDEMPOTENCY_CONFLICT => Ok(()),
                    got => Err(format!(
                        "a different body under {} answered {got:?}",
                        r.idempotency_key
                    )),
                }
            }
            // A malformed post: unbalanced, a zero leg, or a lock funded by another owner.
            25..35 => {
                let mut entries = Vec::new();
                self.shape(rng, &mut entries);
                let asset = entries[0].account.asset_id.clone();
                let want = match rng.below(3) {
                    0 => {
                        entries[0].amount = Amount::from_scaled(entries[0].amount.scaled() + CENT);
                        errors::UNBALANCED
                    }
                    1 => {
                        entries.push(leg(self.avail(0, &asset), Direction::Debit, 0));
                        errors::INVALID_ENTRY
                    }
                    _ => {
                        entries = vec![
                            leg(
                                acct("user", &self.users[0], &asset, "hold", Some("order:x")),
                                Direction::Debit,
                                CENT,
                            ),
                            leg(self.avail(1, &asset), Direction::Credit, CENT),
                        ];
                        errors::INVALID_ENTRY
                    }
                };
                let r = self.request(i, entries);
                match post(&r) {
                    Err(Some(code)) if code == want => Ok(()),
                    got => Err(format!(
                        "a malformed post answered {got:?}, not {want}: {r:?}"
                    )),
                }
            }
            // A fresh post: booked exactly when the model's replay keeps every sign rule.
            _ => {
                let mut entries = Vec::new();
                for _ in 0..=rng.below(3) {
                    self.shape(rng, &mut entries);
                }
                let r = self.request(i, entries);
                match (self.replay(&r), post(&r)) {
                    (Some(next), Ok(_)) => {
                        self.model.extend(next);
                        self.booked.push(r);
                        Ok(())
                    }
                    (None, Err(Some(code))) if code == errors::INSUFFICIENT_FUNDS => Ok(()),
                    (expected, got) => Err(format!(
                        "booked={} but the engine answered {got:?}: {r:?}",
                        expected.is_some()
                    )),
                }
            }
        }
    }
}

/// The engine's answer: the booked key, or the refusal's code (none for a store error).
fn post(store: &Store, r: &PostRequest) -> Result<String, Option<String>> {
    let options = EngineOptions {
        conflict: Conflict::Refuse,
        clock_skew_bound_ms: None,
        clock_ms: svc_ledger::clock::system_ms,
    };
    match engine::post(store.pool().unwrap(), r, &options, &mut Vec::new()) {
        Ok(p) => Ok(p.idempotency_key),
        Err(PostError::Refused(Failure::Ledger { code, .. })) => Err(Some(code)),
        Err(PostError::Refused(Failure::InsufficientFunds { .. })) => {
            Err(Some(errors::INSUFFICIENT_FUNDS.to_owned()))
        }
        Err(other) => {
            eprintln!("{other:?}");
            Err(None)
        }
    }
}

#[test]
fn the_book_a_concurrent_search_writes_reconciles_verifies_and_matches_its_model() {
    let Some(db) = TestDb::new() else { return };
    db.migrate(&FILES, false).unwrap();
    // Waiting on the disk at each commit proves nothing here (no crash is drawn) and would cost most of the budget:
    // this throwaway database alone commits without it, as CI's server does for every database.
    db.client()
        .batch_execute(
            "DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET synchronous_commit = off', current_database()); END $$",
        )
        .unwrap();
    let store = db::open(&db.url, "svc-ledger", WORKERS as usize + 2, false).unwrap();
    let n = cases();
    let seed = seed();
    let started = std::time::Instant::now();
    let workers: Vec<Worker> = std::thread::scope(|s| {
        let handles: Vec<_> = (0..WORKERS)
            .map(|t| {
                let store = &store;
                s.spawn(move || {
                    let mut w = Worker::new(t);
                    let mut i = t;
                    while i < n {
                        let mut rng = Rng::new(seed ^ i.wrapping_mul(0x9E37_79B9_7F4A_7C15));
                        if let Err(why) = w.case(store, i, &mut rng) {
                            panic!(
                                "I12: counterexample at seed {seed:#x} worker {t} case {i}: {why}"
                            );
                        }
                        i += WORKERS;
                    }
                    w
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });

    let mut model: HashMap<String, i128> = HashMap::new();
    let mut booked = 0usize;
    for w in &workers {
        booked += w.booked.len();
        for (k, (_, b)) in &w.model {
            *model.entry(k.clone()).or_default() += b;
        }
    }
    // The shared accounts' model is the sum of each worker's moves on them; a fresh worker model starts at zero.
    let mut c = db.client();
    let rows = c
        .query(
            "SELECT owner_type::text, owner_id, asset_id, kind::text, COALESCE(purpose, ''), balance::text
               FROM ledger.accounts",
            &[],
        )
        .unwrap();
    for row in &rows {
        let (t, id): (String, String) = (row.get(0), row.get(1));
        let k = format!(
            "{t}|{id}|{}|{}|{}",
            row.get::<_, String>(2),
            row.get::<_, String>(3),
            row.get::<_, String>(4)
        );
        let balance = parse_amount(&row.get::<_, String>(5)).unwrap().scaled();
        assert!(
            ref_allowed(&t, &id, balance),
            "{k} holds {balance}, past its sign rule"
        );
        let want = model.remove(&k).unwrap_or(0);
        assert_eq!(
            balance,
            want,
            "{k}: the book holds {} and the model {}",
            format_amount(Amount::from_scaled(balance)),
            format_amount(Amount::from_scaled(want))
        );
    }
    assert!(
        model.values().all(|b| *b == 0),
        "accounts the model moved are missing from the book: {model:?}"
    );
    let drift = reconcile::reconcile_balances(&mut c).unwrap();
    assert!(drift.ok, "{:?}", drift.drift);
    assert_eq!(
        reconcile::verify_chain(&mut c, reconcile::CHAIN_BATCH, None).unwrap(),
        Chain::Ok {
            length: booked as i64
        }
    );
    for (asset, total) in reconcile::totals_by_asset(&mut c).unwrap() {
        assert_eq!(total, "0", "{asset} sums to {total}");
    }
    assert_eq!(
        db.count("SELECT count(*) FROM ledger.ledger_tx"),
        booked as i64
    );
    assert_eq!(
        db.count("SELECT count(*) FROM ledger.ledger_posted_keys"),
        booked as i64
    );
    assert!(booked as u64 >= n / 4, "too few booked: {booked} of {n}");
    eprintln!(
        "I12 Postgres book: {n} cases at seed {seed:#x}, {booked} booked, {} accounts, in {:.2} s on {WORKERS} workers",
        rows.len(),
        started.elapsed().as_secs_f64()
    );
}

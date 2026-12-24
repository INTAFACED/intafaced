use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::db::{Store, StoreError, with_client};
use crate::freeze::{self, Command, FreezeRelay};
use crate::status::{FreezeState, read_freeze};

pub const CHAIN_TIP_MISSING: &str =
    "chain_tip is missing — run migrations before starting svc-ledger";
pub const CUSTODY_LAYER_OPEN_BALANCES: &str = "ledger.custody_layer_open_balances";
pub const STARTUP_FREEZE_REASON: &str = "LEDGER_POSTING_ENABLED=false at startup";
pub const STARTUP_FREEZE_ACTOR: &str = "env:LEDGER_POSTING_ENABLED";
pub const OUTBOX_RECOVER_MS: u64 = 5_000;
pub const OUTBOX_IDLE_MAX_MS: u64 = 30_000;
pub const OUTBOX_ROUNDS: usize = 20;

static OUTBOX_WAKE: OnceLock<(Mutex<u64>, Condvar)> = OnceLock::new();

fn outbox_signal() -> &'static (Mutex<u64>, Condvar) {
    OUTBOX_WAKE.get_or_init(|| (Mutex::new(0), Condvar::new()))
}

pub fn outbox_epoch() -> u64 {
    *outbox_signal()
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub fn wake_outbox() {
    let (lock, cv) = outbox_signal();
    let mut epoch = lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    *epoch = epoch.wrapping_add(1);
    cv.notify_all();
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum OutboxWait {
    Stopped,
    Elapsed,
    Woken,
}

pub fn wait_outbox(
    every: Duration,
    stop: &AtomicBool,
    wakeable: bool,
    seen: &mut u64,
) -> OutboxWait {
    let step = Duration::from_millis(500);
    let started = Instant::now();
    let (lock, cv) = outbox_signal();
    loop {
        if stop.load(Ordering::SeqCst) {
            return OutboxWait::Stopped;
        }
        let elapsed = started.elapsed();
        if elapsed >= every {
            return OutboxWait::Elapsed;
        }
        let chunk = step.min(every.saturating_sub(elapsed));
        if wakeable {
            let guard = lock
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if *guard != *seen {
                *seen = *guard;
                return OutboxWait::Woken;
            }
            let (guard, _) = cv
                .wait_timeout(guard, chunk)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if *guard != *seen {
                *seen = *guard;
                return OutboxWait::Woken;
            }
        } else {
            std::thread::sleep(chunk);
        }
    }
}

pub fn chain_tip(store: &Store) -> Result<String, StoreError> {
    let rows = with_client(store.pool()?, |c| {
        Ok(c.query(
            "SELECT seq::text FROM ledger.chain_tip WHERE id = true",
            &[],
        )?)
    })?;
    match rows.first() {
        Some(r) => Ok(r.try_get(0)?),
        None => Err(StoreError::new(CHAIN_TIP_MISSING, None)),
    }
}

pub fn assert_no_customer_balances(store: &Store) -> Result<(), StoreError> {
    let open: i32 = with_client(store.pool()?, |c| {
        Ok(c.query_one(
            "SELECT count(*)::int AS n FROM ledger.accounts
              WHERE balance <> 0
                AND (owner_type IN ('user', 'subaccount')
                  OR (owner_type = 'module' AND (owner_id LIKE 'pay:clearing:%' OR owner_id LIKE 'pay:proceeds:%')))",
            &[],
        )?
        .try_get(0)?)
    })?;
    if open > 0 {
        return Err(StoreError::new(
            format!(
                "{open} customer account(s) still hold a balance in this book, and INTAFACED holds no customer money. \
                 This version has no recipe that could return it, so starting would strand that money: unwind it \
                 first with the version that still has them (git tag before-purge-2026-12-22)."
            ),
            Some(CUSTODY_LAYER_OPEN_BALANCES),
        ));
    }
    Ok(())
}

pub fn apply_startup_policy(
    store: &Store,
    posting_enabled: bool,
    relay: &FreezeRelay<'_>,
) -> Result<FreezeState, StoreError> {
    let state = with_client(store.pool()?, read_freeze)?;
    if posting_enabled || state.frozen {
        return Ok(state);
    }
    freeze::switch(
        store,
        relay,
        Command::Freeze {
            reason: STARTUP_FREEZE_REASON,
            actor: STARTUP_FREEZE_ACTOR,
        },
    )
}

pub trait Relay: Sync {
    fn drain(&self, store: &Store) -> Result<usize, StoreError>;
}

pub fn recover_outbox(store: &Store, relays: &[&dyn Relay]) -> Result<usize, StoreError> {
    let mut published = 0;
    for _ in 0..OUTBOX_ROUNDS {
        let mut round = 0;
        for relay in relays {
            round += relay.drain(store)?;
        }
        published += round;
        if round == 0 {
            break;
        }
    }
    Ok(published)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]
    use std::sync::Mutex;

    use super::*;

    struct Counts(Mutex<Vec<usize>>);

    impl Relay for Counts {
        fn drain(&self, _: &Store) -> Result<usize, StoreError> {
            let mut c = self.0.lock().unwrap();
            Ok(if c.is_empty() { 0 } else { c.remove(0) })
        }
    }

    #[test]
    fn recovery_runs_every_relay_until_a_round_publishes_nothing() {
        let store = Store::Down("unused".to_owned());
        let tx = Counts(Mutex::new(vec![3, 0, 1]));
        let freeze = Counts(Mutex::new(vec![0, 2]));
        assert_eq!(recover_outbox(&store, &[&tx, &freeze]).unwrap(), 6);
        assert!(tx.0.lock().unwrap().is_empty());
    }

    #[test]
    fn recovery_stops_at_twenty_rounds() {
        let store = Store::Down("unused".to_owned());
        let busy = Counts(Mutex::new(vec![1; 25]));
        assert_eq!(recover_outbox(&store, &[&busy]).unwrap(), OUTBOX_ROUNDS);
    }
}

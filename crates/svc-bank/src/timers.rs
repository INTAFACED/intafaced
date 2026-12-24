use std::cell::Cell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::door::Slice;
use crate::env::BankEnv;

const IDLE_MAX_WAIT: Duration = Duration::from_secs(5);

#[derive(Clone, Copy)]
struct TickState {
    eligible: bool,
    busy: bool,
}

thread_local! {
    static TICK: Cell<Option<TickState>> = const { Cell::new(None) };
}

struct TickGuard;

impl TickGuard {
    fn enter() -> TickGuard {
        TICK.with(|cell| {
            cell.set(Some(TickState {
                eligible: false,
                busy: false,
            }));
        });
        TickGuard
    }

    fn take(&self) -> TickState {
        TICK.with(|cell| {
            cell.get().unwrap_or(TickState {
                eligible: false,
                busy: false,
            })
        })
    }
}

impl Drop for TickGuard {
    fn drop(&mut self) {
        TICK.with(|cell| cell.set(None));
    }
}

static WAKE: OnceLock<(Mutex<u64>, Condvar)> = OnceLock::new();

fn wake_signal() -> &'static (Mutex<u64>, Condvar) {
    WAKE.get_or_init(|| (Mutex::new(0), Condvar::new()))
}

fn current_epoch() -> u64 {
    *wake_signal()
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

pub fn mark_backoff_eligible() {
    TICK.with(|cell| {
        if let Some(mut s) = cell.get() {
            s.eligible = true;
            cell.set(Some(s));
        }
    });
}

pub fn note_work() {
    TICK.with(|cell| {
        if let Some(mut s) = cell.get() {
            s.busy = true;
            cell.set(Some(s));
        }
    });
}

pub fn wake() {
    let (lock, cv) = wake_signal();
    let mut epoch = lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    *epoch = epoch.wrapping_add(1);
    cv.notify_all();
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Timer {
    pub name: &'static str,
    pub slice: Slice,
    pub every: Option<Duration>,
}

fn pay_in_wired(env: &BankEnv) -> bool {
    let set = |k: &str| {
        env.str(k)
            .is_some_and(|v| !service_kit::money::js_trim(v).is_empty())
    };
    env.str("BANK_TEST_PARTNER") == Some("test")
        && set("BANK_TEST_PAY_IN_RPC_URL")
        && set("BANK_TEST_PAY_IN_CHAIN_ID")
        && set("BANK_TEST_PAY_IN_TOKEN")
}

pub fn timers(env: &BankEnv) -> Vec<Timer> {
    vec![Timer {
        name: "TEST pay-in chain poll",
        slice: Slice::Partner,
        every: pay_in_wired(env).then_some(Duration::from_secs(1)),
    }]
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum WaitOutcome {
    Stopped,
    Elapsed,
    Woken,
}

fn wait_for(wait: Duration, stop: &AtomicBool, wakeable: bool, seen: &mut u64) -> WaitOutcome {
    let step = Duration::from_millis(500);
    let started = Instant::now();
    let (lock, cv) = wake_signal();
    loop {
        if stop.load(Ordering::SeqCst) {
            return WaitOutcome::Stopped;
        }
        let elapsed = started.elapsed();
        if elapsed >= wait {
            return WaitOutcome::Elapsed;
        }
        let chunk = step.min(wait.saturating_sub(elapsed));
        if wakeable {
            let guard = lock
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if *guard != *seen {
                *seen = *guard;
                return WaitOutcome::Woken;
            }
            let (guard, _) = cv
                .wait_timeout(guard, chunk)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if *guard != *seen {
                *seen = *guard;
                return WaitOutcome::Woken;
            }
        } else {
            std::thread::sleep(chunk);
        }
    }
}

pub fn every(
    period: Duration,
    stop: &AtomicBool,
    job: &dyn Fn() -> Result<(), String>,
    failed: &dyn Fn(&str),
) {
    let max_wait = period.max(IDLE_MAX_WAIT);
    let mut current_wait = period;
    let mut idle_streak: u32 = 0;
    let mut seen_epoch = current_epoch();
    loop {
        let wakeable = current_wait > period;
        match wait_for(current_wait, stop, wakeable, &mut seen_epoch) {
            WaitOutcome::Stopped => return,
            WaitOutcome::Woken => {
                idle_streak = 0;
                current_wait = period;
            }
            WaitOutcome::Elapsed => {}
        }
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let before_epoch = current_epoch();
        let guard = TickGuard::enter();
        let res = job();
        let state = guard.take();
        drop(guard);
        if let Err(e) = &res {
            failed(e);
        }
        if !state.eligible || state.busy || res.is_err() {
            idle_streak = 0;
            current_wait = period;
            seen_epoch = current_epoch();
        } else {
            idle_streak = idle_streak.saturating_add(1);
            if idle_streak >= 2 {
                current_wait = current_wait.saturating_mul(2).min(max_wait);
            } else {
                current_wait = period;
            }
            seen_epoch = before_epoch;
        }
    }
}

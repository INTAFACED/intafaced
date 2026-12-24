use std::cell::Cell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::door::Slice;
use crate::env::AgentsEnv;

const IDLE_MAX_WAIT: Duration = Duration::from_secs(45);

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

/// Marks the currently running timer tick as eligible for adaptive idle backoff.
/// No-op when called outside `timers::every` (e.g. direct calls in tests).
pub fn mark_backoff_eligible() {
    TICK.with(|cell| {
        if let Some(mut s) = cell.get() {
            s.eligible = true;
            cell.set(Some(s));
        }
    });
}

/// Records that the currently running timer tick observed or processed work,
/// keeping the timer at its base cadence.
pub fn note_work() {
    TICK.with(|cell| {
        if let Some(mut s) = cell.get() {
            s.busy = true;
            cell.set(Some(s));
        }
    });
}

/// Wakes any backed-off timer immediately when new work is written.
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
    pub at_boot: bool,
}

fn ms(env: &AgentsEnv, key: &str) -> Option<u64> {
    env.int(key).and_then(|n| u64::try_from(n).ok())
}

pub fn timers(env: &AgentsEnv) -> Vec<Timer> {
    let step = ms(env, "AGENTS_BACKGROUND_STEP_MS");
    let session_runs = step.filter(|_| env.int("AGENTS_SESSION_RUN_MAX_STEPS").is_some());
    vec![
        Timer {
            name: "route table sync",
            slice: Slice::Gateway,
            every: Some(Duration::from_secs(30)),
            at_boot: false,
        },
        Timer {
            name: "transcript purge",
            slice: Slice::Ops,
            every: Some(Duration::from_secs(60 * 60)),
            at_boot: true,
        },
        Timer {
            name: "unpublished sweep",
            slice: Slice::OwnBuilder,
            every: Some(Duration::from_secs(60)),
            at_boot: true,
        },
        Timer {
            name: "alert evaluation",
            slice: Slice::Ops,
            every: Some(Duration::from_secs(60)),
            at_boot: false,
        },
        Timer {
            name: "own background test runs",
            slice: Slice::OwnRuns,
            every: step.map(Duration::from_millis),
            at_boot: false,
        },
        Timer {
            name: "schedule workers",
            slice: Slice::OwnRuns,
            every: ms(env, "AGENTS_SCHEDULE_TICK_MS").map(Duration::from_millis),
            at_boot: false,
        },
        Timer {
            name: "background ticker",
            slice: Slice::Background,
            every: session_runs.map(|s| Duration::from_millis(s.min(500))),
            at_boot: false,
        },
        Timer {
            name: "run webhooks",
            slice: Slice::Webhooks,
            every: Some(Duration::from_secs(1)),
            at_boot: false,
        },
    ]
}

pub fn schedule_workers(env: &AgentsEnv) -> u32 {
    env.int("AGENTS_SCHEDULE_WORKERS")
        .and_then(|n| u32::try_from(n).ok())
        .unwrap_or(1)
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
    at_boot: bool,
    stop: &AtomicBool,
    job: &dyn Fn() -> Result<(), String>,
    failed: &dyn Fn(&str),
) {
    every_with_cap(period, IDLE_MAX_WAIT, at_boot, stop, job, failed);
}

fn every_with_cap(
    period: Duration,
    idle_cap: Duration,
    at_boot: bool,
    stop: &AtomicBool,
    job: &dyn Fn() -> Result<(), String>,
    failed: &dyn Fn(&str),
) {
    let max_wait = period.max(idle_cap);
    let mut current_wait = period;
    let mut idle_streak: u32 = 0;
    let mut seen_epoch = current_epoch();

    let run = |current_wait: &mut Duration, idle_streak: &mut u32, seen_epoch: &mut u64| {
        let before_epoch = current_epoch();
        let guard = TickGuard::enter();
        let res = job();
        let state = guard.take();
        drop(guard);
        if let Err(e) = &res {
            failed(e);
        }
        if !state.eligible || state.busy || res.is_err() {
            *idle_streak = 0;
            *current_wait = period;
            *seen_epoch = current_epoch();
        } else {
            *idle_streak = idle_streak.saturating_add(1);
            if *idle_streak >= 2 {
                *current_wait = current_wait.saturating_mul(2).min(max_wait);
            } else {
                *current_wait = period;
            }
            *seen_epoch = before_epoch;
        }
    };

    if at_boot && !stop.load(Ordering::SeqCst) {
        run(&mut current_wait, &mut idle_streak, &mut seen_epoch);
    }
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
        run(&mut current_wait, &mut idle_streak, &mut seen_epoch);
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]
    use std::sync::Arc;
    use std::sync::atomic::AtomicUsize;

    use super::*;

    #[test]
    fn backoff_grows_when_idle_and_wakes_immediately_on_write() {
        let stop = Arc::new(AtomicBool::new(false));
        let ticks = Arc::new(AtomicUsize::new(0));
        let stop_t = Arc::clone(&stop);
        let ticks_t = Arc::clone(&ticks);
        let handle = std::thread::spawn(move || {
            every_with_cap(
                Duration::from_millis(15),
                Duration::from_millis(400),
                false,
                &stop_t,
                &|| {
                    mark_backoff_eligible();
                    ticks_t.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
                &|_| {},
            );
        });
        std::thread::sleep(Duration::from_millis(250));
        let while_idle = ticks.load(Ordering::SeqCst);
        assert!(
            (2..=7).contains(&while_idle),
            "backed-off timer should run only a few times in 250ms, ran {while_idle}"
        );
        let before_wake = ticks.load(Ordering::SeqCst);
        wake();
        std::thread::sleep(Duration::from_millis(60));
        let after_wake = ticks.load(Ordering::SeqCst);
        assert!(
            after_wake > before_wake,
            "wake() must wake backed-off timer promptly ({before_wake} -> {after_wake})"
        );
        stop.store(true, Ordering::SeqCst);
        handle.join().unwrap();
    }

    #[test]
    fn non_eligible_timers_keep_base_period() {
        let stop = Arc::new(AtomicBool::new(false));
        let ticks = Arc::new(AtomicUsize::new(0));
        let stop_t = Arc::clone(&stop);
        let ticks_t = Arc::clone(&ticks);
        let handle = std::thread::spawn(move || {
            every_with_cap(
                Duration::from_millis(15),
                Duration::from_millis(400),
                false,
                &stop_t,
                &|| {
                    ticks_t.fetch_add(1, Ordering::SeqCst);
                    Ok(())
                },
                &|_| {},
            );
        });
        std::thread::sleep(Duration::from_millis(120));
        stop.store(true, Ordering::SeqCst);
        handle.join().unwrap();
        assert!(
            ticks.load(Ordering::SeqCst) >= 4,
            "non-eligible timer must keep base period"
        );
    }
}

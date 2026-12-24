use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use crate::door::Slice;
use crate::env::AgentsEnv;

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

pub fn every(
    period: Duration,
    at_boot: bool,
    stop: &AtomicBool,
    job: &dyn Fn() -> Result<(), String>,
    failed: &dyn Fn(&str),
) {
    let run = || {
        if let Err(e) = job() {
            failed(&e);
        }
    };
    if at_boot && !stop.load(Ordering::SeqCst) {
        run();
    }
    let step = Duration::from_millis(500);
    loop {
        let started = Instant::now();
        while started.elapsed() < period {
            if stop.load(Ordering::SeqCst) {
                return;
            }
            std::thread::sleep(step.min(period.saturating_sub(started.elapsed())));
        }
        if stop.load(Ordering::SeqCst) {
            return;
        }
        run();
    }
}

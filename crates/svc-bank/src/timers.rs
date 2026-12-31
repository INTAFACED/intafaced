use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use crate::door::Slice;
use crate::env::BankEnv;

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

pub fn till_enabled(env: &BankEnv) -> bool {
    env.str("RAIL_ISSUER") == Some("stand-in") && env.str("RAIL_ISSUER_URL").is_some()
}
pub fn bank_enabled(env: &BankEnv) -> bool {
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    matches!(raw("APP_ENV"), Some("dev" | "test"))
        && raw("BANK_TEST_PARTNER") == Some("test")
        && raw("RAIL_BANK") == Some("stand-in")
}
pub fn weekly_enabled(env: &BankEnv) -> bool {
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    matches!(raw("APP_ENV"), Some("dev" | "test"))
        && raw("BANK_TEST_PARTNER") == Some("test")
        && raw("BANK_WEEKLY_PAYDAY") == Some("on")
}
pub fn timers(env: &BankEnv) -> Vec<Timer> {
    let mut timers = vec![Timer {
        name: "TEST pay-in chain poll",
        slice: Slice::Partner,
        every: pay_in_wired(env).then_some(Duration::from_secs(1)),
    }];
    if till_enabled(env) {
        timers.push(Timer {
            name: "Test till",
            slice: Slice::Cards,
            every: Some(Duration::from_secs(1)),
        });
    }
    if bank_enabled(env) {
        timers.push(Timer {
            name: "Test bank transfers",
            slice: Slice::Automations,
            every: Some(Duration::from_secs(15)),
        });
    }
    if weekly_enabled(env) {
        timers.push(Timer {
            name: "Dated bills",
            slice: Slice::Automations,
            every: Some(Duration::from_secs(15)),
        });
        timers.push(Timer {
            name: "Weekly earnings",
            slice: Slice::Automations,
            every: Some(Duration::from_secs(30)),
        });
    }
    timers
}

pub fn every(
    period: Duration,
    stop: &AtomicBool,
    job: &dyn Fn() -> Result<(), String>,
    failed: &dyn Fn(&str),
) {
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
        if let Err(e) = job() {
            failed(&e);
        }
    }
}

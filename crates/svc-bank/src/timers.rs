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

fn ms(env: &BankEnv, key: &str) -> Option<u64> {
    env.int(key).and_then(|n| u64::try_from(n).ok())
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
    vec![
        Timer {
            name: "TEST pay-in chain poll",
            slice: Slice::Partner,
            every: pay_in_wired(env).then_some(Duration::from_secs(1)),
        },
        Timer {
            name: "statement export worker",
            slice: Slice::Activity,
            every: ms(env, "BANK_STATEMENT_JOBS_INTERVAL_MS")
                .filter(|_| env.int("BANK_STATEMENT_JOBS_LEASE_MS").is_some())
                .map(Duration::from_millis),
        },
    ]
}

pub fn every(
    period: Duration,
    stop: &AtomicBool,
    job: &dyn Fn() -> Result<(), String>,
    failed: &dyn Fn(&str),
) {
    let step = Duration::from_millis(50);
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

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]
    use super::*;
    use std::sync::Mutex;
    use std::sync::atomic::AtomicUsize;

    fn env(extra: &[(&str, &str)]) -> BankEnv {
        crate::env::test_env(extra)
    }

    fn period(t: &[Timer], name: &str) -> Option<Duration> {
        t.iter().find(|t| t.name == name).unwrap().every
    }

    #[test]
    fn the_statement_worker_needs_both_its_interval_and_its_lease() {
        assert_eq!(period(&timers(&env(&[])), "statement export worker"), None);
        let interval_only = env(&[("BANK_STATEMENT_JOBS_INTERVAL_MS", "2000")]);
        assert_eq!(
            period(&timers(&interval_only), "statement export worker"),
            None
        );
        let both = env(&[
            ("BANK_STATEMENT_JOBS_INTERVAL_MS", "2000"),
            ("BANK_STATEMENT_JOBS_LEASE_MS", "30000"),
        ]);
        assert_eq!(
            period(&timers(&both), "statement export worker"),
            Some(Duration::from_millis(2000))
        );
    }

    #[test]
    fn a_timer_runs_on_its_period_and_a_failure_does_not_stop_it() {
        let stop = AtomicBool::new(false);
        let runs = AtomicUsize::new(0);
        let errors = Mutex::new(Vec::new());
        std::thread::scope(|s| {
            s.spawn(|| {
                every(
                    Duration::from_millis(40),
                    &stop,
                    &|| {
                        let n = runs.fetch_add(1, Ordering::SeqCst);
                        if n == 0 {
                            Err("tick failed".to_owned())
                        } else {
                            Ok(())
                        }
                    },
                    &|e| errors.lock().unwrap().push(e.to_owned()),
                );
            });
            while runs.load(Ordering::SeqCst) < 3 {
                std::thread::sleep(Duration::from_millis(10));
            }
            stop.store(true, Ordering::SeqCst);
        });
        assert_eq!(errors.lock().unwrap().as_slice(), ["tick failed"]);
    }
}

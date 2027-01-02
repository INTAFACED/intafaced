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
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    matches!(raw("APP_ENV"), Some("dev" | "test"))
        && raw("RAIL_ISSUER") == Some("stand-in")
        && raw("RAIL_ISSUER_URL").is_some_and(|v| !v.is_empty())
}
// When the stand-in has been removed, only the bank can finish its saved
// entries and return the remainder. No receiver or outbound call is enabled.
fn no_issuer(env: &BankEnv) -> bool {
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    matches!(raw("APP_ENV"), Some("dev" | "test"))
        && raw("BANK_TEST_PARTNER") == Some("test")
        && raw("RAIL_ISSUER").is_none_or(str::is_empty)
        && !service_kit::posture::is_production_posture(&env.raw)
}
pub fn retire_till(env: &BankEnv) -> bool {
    no_issuer(env) && !receipts_only(env)
}
pub fn receipts_only(env: &BankEnv) -> bool {
    no_issuer(env)
        && env
            .raw
            .get("RAIL_ISSUER_STATUS")
            .is_some_and(|v| v == "unavailable")
}
pub fn bank_enabled(env: &BankEnv) -> bool {
    bank_configured(&env.raw)
}
pub(crate) fn bank_configured(env: &std::collections::BTreeMap<String, String>) -> bool {
    let raw = |k: &str| env.get(k).map(String::as_str);
    matches!(raw("APP_ENV"), Some("dev" | "test"))
        && raw("BANK_TEST_PARTNER") == Some("test")
        && (raw("RAIL_BANK") == Some("stand-in")
            || (raw("RAIL_BANK").is_none_or(str::is_empty)
                && raw("RAIL_BANK_STATUS") == Some("unavailable")
                && !service_kit::posture::is_production_posture(env)))
}
/// Nobody set a partner for shops. One that is set and can't be reached, or whose key is missing, is a fault and not this.
pub(crate) fn shops_off(env: &std::collections::BTreeMap<String, String>) -> bool {
    ["RAIL_BANK", "RAIL_BANK_STATUS"]
        .iter()
        .all(|k| env.get(*k).is_none_or(String::is_empty))
}
pub fn weekly_enabled(env: &BankEnv) -> bool {
    let raw = |k: &str| env.raw.get(k).map(String::as_str);
    matches!(raw("APP_ENV"), Some("dev" | "test"))
        && raw("BANK_TEST_PARTNER") == Some("test")
        && raw("BANK_WEEKLY_PAYDAY") == Some("on")
}
/// One press brings a payday into the person's own wallet. Without it, it goes to Spending as before.
pub fn payday_to_wallet(env: &BankEnv) -> bool {
    weekly_enabled(env) && env.raw.get("BANK_PAYDAY_TO").is_some_and(|v| v == "wallet")
}
/// People's dollars lie in their own wallet, and what still comes into Spending goes there (`own_moves::home`).
pub fn dollars_at_home(env: &BankEnv) -> bool {
    payday_to_wallet(env)
        && env
            .raw
            .get("BANK_DOLLARS_IN")
            .is_some_and(|v| v == "wallet")
}
pub fn shared_day_enabled(env: &BankEnv) -> bool {
    env.str("BANK_TEST_PARTNER") == Some("test") && env.str("BANK_MONEY_URL").is_some()
}
pub fn timers(env: &BankEnv) -> Vec<Timer> {
    let mut timers = vec![Timer {
        name: "TEST pay-in chain poll",
        slice: Slice::Partner,
        every: pay_in_wired(env).then_some(Duration::from_secs(1)),
    }];
    if shared_day_enabled(env) {
        timers.push(Timer {
            name: "Shared daily amount",
            slice: Slice::Partner,
            every: Some(Duration::from_secs(10)),
        });
    }
    if till_enabled(env) || retire_till(env) {
        timers.push(Timer {
            name: "Test till",
            slice: Slice::Cards,
            every: Some(Duration::from_secs(1)),
        });
    }
    if receipts_only(env) {
        timers.push(Timer {
            name: "Card receipts",
            slice: Slice::Cards,
            every: Some(Duration::from_secs(1)),
        });
    }
    if bank_enabled(env) {
        timers.push(Timer {
            name: "Test bank transfers",
            slice: Slice::Automations,
            // Somebody stands at a till and waits for it. Everything else keeps its own, slower pace in its row.
            every: Some(Duration::from_secs(5)),
        });
    }
    if shops_off(&env.raw) {
        timers.push(Timer {
            name: "Shops switched off",
            slice: Slice::Automations,
            every: Some(Duration::from_secs(30)),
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_test_stack_can_finish_transfers_without_a_provider() {
        let mut env = BankEnv {
            json: service_kit::json::Json::Null,
            raw: Default::default(),
        };
        env.raw.insert("APP_ENV".into(), "test".into());
        env.raw.insert("BANK_TEST_PARTNER".into(), "test".into());
        assert!(!bank_enabled(&env));
        env.raw
            .insert("RAIL_BANK_STATUS".into(), "unavailable".into());
        assert!(bank_enabled(&env));
        env.raw.insert("APP_ENV".into(), "production".into());
        assert!(!bank_enabled(&env));
    }

    #[test]
    fn till_worker_uses_the_same_raw_settings_as_the_receiver() {
        let mut env = BankEnv {
            json: service_kit::json::Json::Null,
            raw: Default::default(),
        };
        let starts = |e: &BankEnv| {
            timers(e)
                .iter()
                .any(|t| t.name == "Test till" && t.every.is_some())
        };
        assert!(!starts(&env));
        for (k, v) in [
            ("APP_ENV", "test"),
            ("RAIL_ISSUER", "stand-in"),
            ("RAIL_ISSUER_URL", "http://127.0.0.1:14526"),
        ] {
            env.raw.insert(k.into(), v.into());
        }
        assert!(starts(&env));
        assert!(!retire_till(&env));
        env.raw.remove("RAIL_ISSUER");
        env.raw.insert("BANK_TEST_PARTNER".into(), "test".into());
        assert!(retire_till(&env));
        assert!(starts(&env));
        assert!(!till_enabled(&env));
        env.raw
            .insert("RAIL_ISSUER_STATUS".into(), "unavailable".into());
        assert!(!retire_till(&env));
        assert!(!starts(&env));
        assert!(timers(&env).iter().any(|t| t.name == "Card receipts"));
        env.raw.remove("RAIL_ISSUER_STATUS");
        env.raw.insert("RAIL_ISSUER".into(), "stand-in".into());
        env.raw.insert("APP_ENV".into(), "production".into());
        assert!(!starts(&env));
    }
}

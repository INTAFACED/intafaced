pub mod catalog;
pub mod designs;
pub mod enrolment;
pub mod honesty;
pub mod issue_rules;
pub mod perks;
pub mod progress;
pub mod service;
pub mod sql;
pub mod verify_rate;
pub mod xp;

use service_kit::json::Json;
use service_kit::time::Instant;

use crate::ports::Ports;

pub struct State {
    pub limiter: verify_rate::Limiter,
    pub clock: fn() -> Instant,
}

impl State {
    pub fn new(clock: fn() -> Instant) -> State {
        State {
            limiter: verify_rate::Limiter::default(),
            clock,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Owner {
    pub issued_rows: Option<i64>,
    pub sweep_seconds: Option<i64>,
    pub verify_rate: Option<verify_rate::Rate>,
}

#[allow(
    clippy::cast_possible_truncation,
    reason = "env validation admits only whole numbers in a small range"
)]
fn int(settings: &Json, key: &str) -> Option<i64> {
    match settings.get(key) {
        Some(Json::Number(n)) if n.is_finite() => Some(*n as i64),
        _ => None,
    }
}

impl Owner {
    pub fn from_settings(settings: &Json) -> Owner {
        Owner {
            issued_rows: int(settings, "ACADEMY_CERT_ISSUED_ROWS"),
            sweep_seconds: int(settings, "ACADEMY_CERT_ISSUE_SWEEP_SECONDS"),
            verify_rate: verify_rate::Rate::from_settings(settings),
        }
    }
}

pub fn producer(settings: &Json) -> String {
    match settings.get("SERVICE_NAME") {
        Some(Json::String(s)) => s.clone(),
        _ => "svc-academy".to_owned(),
    }
}

pub fn with_certs<T>(
    store: &crate::db::Store,
    ports: &Ports,
    settings: &Json,
    clock: fn() -> Instant,
    f: impl FnOnce(&service::Certs<'_>) -> T,
) -> T {
    let owner = Owner::from_settings(settings);
    let publisher = xp::BusPublisher {
        bus: &*ports.bus,
        producer: producer(settings),
        clock,
    };
    let certs = service::Certs {
        store,
        catalog: catalog::production(),
        xp: &publisher,
        host_rights: &*ports.host_rights,
        sweep_running: owner.sweep_seconds.is_some(),
        issued_rows: owner.issued_rows,
        wall: clock,
    };
    f(&certs)
}

pub fn sweep(
    store: &crate::db::Store,
    ports: &Ports,
    settings: &Json,
    clock: fn() -> Instant,
) -> Result<i64, crate::errors::Refusal> {
    with_certs(store, ports, settings, clock, |certs| {
        certs.issue_due_certificates(clock().0)
    })
}

pub fn settle_needing(
    store: &crate::db::Store,
    ports: &Ports,
    settings: &Json,
    clock: fn() -> Instant,
    user_id: &str,
    requirement: &str,
    now: i64,
) {
    with_certs(store, ports, settings, clock, |certs| {
        certs.settle_certificates_needing(user_id, requirement, now);
    });
}

use service_kit::json::Json;
use service_kit::nats::{ConsumerSpec, Envelope};
use service_kit::pg::Pool;

use crate::own::automation::{AutoRuns, SUBJECT_PREFIX, TriggerEvent, deliver_trigger_event};
use crate::own::freeze_applied::{
    on_self_freeze_applied, on_staff_account_frozen, on_support_account_frozen,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Taken {
    pub event: &'static str,
    pub service: &'static str,
    pub entity: &'static str,
    pub verb: &'static str,
    pub version: i64,
    pub durable: &'static str,
}

impl Taken {
    pub fn subject(&self) -> String {
        format!(
            "{SUBJECT_PREFIX}.{}.{}.{}",
            self.service, self.entity, self.verb
        )
    }

    pub fn spec(&self, prefix: &str) -> ConsumerSpec {
        ConsumerSpec::new(
            self.service,
            prefix,
            &self.subject(),
            self.version,
            self.durable,
        )
    }
}

pub const SELF_FREEZE_APPLIED: Taken = Taken {
    event: "selfFreezeApplied",
    service: "identity",
    entity: "self_freeze",
    verb: "frozen",
    version: 1,
    durable: "agents-identity-self-freeze-frozen",
};

pub const SUPPORT_ACCOUNT_FROZEN: Taken = Taken {
    event: "supportAccountFrozen",
    service: "identity",
    entity: "support_account_freeze",
    verb: "frozen",
    version: 1,
    durable: "agents-identity-support-account-freeze-frozen",
};

pub const STAFF_ACCOUNT_FROZEN: Taken = Taken {
    event: "staffAccountFrozen",
    service: "identity",
    entity: "staff_account_freeze",
    verb: "frozen",
    version: 1,
    durable: "agents-identity-staff-account-freeze-frozen",
};

pub const FILL_SETTLED: Taken = Taken {
    event: "fillSettled",
    service: "trade",
    entity: "fill",
    verb: "settled",
    version: 1,
    durable: "agents-own-trigger-fill-settled",
};

pub const TAKEN: [Taken; 4] = [
    SELF_FREEZE_APPLIED,
    SUPPORT_ACCOUNT_FROZEN,
    STAFF_ACCOUNT_FROZEN,
    FILL_SETTLED,
];

fn field<'a>(payload: &'a Json, k: &str) -> Result<&'a str, String> {
    match payload.get(k) {
        Some(Json::String(s)) if !s.trim().is_empty() => Ok(s),
        _ => Err(format!("payload: {k} is missing")),
    }
}

pub fn on_self_freeze(pool: &Pool, env: &Envelope) -> Result<(), String> {
    for k in ["userId", "freezeId", "since"] {
        field(&env.payload, k)?;
    }
    on_self_freeze_applied(pool, &env.payload)
        .map(|_| ())
        .map_err(|e| format!("self-freeze not applied: {e:?}"))
}

pub fn on_support_freeze(pool: &Pool, env: &Envelope) -> Result<(), String> {
    for k in ["userId", "freezeId", "since"] {
        field(&env.payload, k)?;
    }
    on_support_account_frozen(pool, &env.payload)
        .map(|_| ())
        .map_err(|e| format!("support account freeze not applied: {e:?}"))
}

pub fn on_staff_freeze(pool: &Pool, env: &Envelope) -> Result<(), String> {
    for k in ["userId", "freezeId", "since"] {
        field(&env.payload, k)?;
    }
    on_staff_account_frozen(pool, &env.payload)
        .map(|_| ())
        .map_err(|e| format!("staff account freeze not applied: {e:?}"))
}

pub fn on_fill_settled(runs: &AutoRuns<'_>, env: &Envelope) -> Result<(), String> {
    let p = &env.payload;
    deliver_trigger_event(
        runs,
        &TriggerEvent {
            subject: &env.subject,
            user_id: field(p, "userId")?,
            event_id: field(p, "fillId")?,
            envelope_id: &env.id,
            occurred_at: field(p, "ts")?,
        },
    )
    .map(|_| ())
    .map_err(|e| format!("trigger delivery failed: {e:?}"))
}

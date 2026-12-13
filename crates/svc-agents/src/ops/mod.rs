pub mod alerts;
pub mod fleet;
pub mod log;

use service_kit::json::Json;
use service_kit::pg::Pool;
use service_kit::trpc::TrpcError;

use crate::db::{Retryable, Store, StoreError};
use crate::door::Ctx;
use crate::metering::Metering;
use crate::runtime::{self, RunError, reads};

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Ops {
    pub reasons: Option<Vec<String>>,
    pub actions_limit: Option<i64>,
    pub retention_days: Option<i64>,
    pub registry_limit: Option<i64>,
    pub spend_hold_max_age_seconds: Option<String>,
    pub baseline: PolicyBaseline,
}

impl Ops {
    pub fn unwired() -> Ops {
        Ops::default()
    }

    pub fn from_env(
        reasons: Option<&str>,
        actions_limit: Option<i64>,
        retention_days: Option<i64>,
        registry_limit: Option<i64>,
        spend_hold_max_age_seconds: Option<&str>,
        baseline: Option<&str>,
    ) -> Result<Ops, String> {
        Ok(Ops {
            reasons: parse_reasons(reasons),
            actions_limit,
            retention_days,
            registry_limit,
            spend_hold_max_age_seconds: spend_hold_max_age_seconds
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned),
            baseline: parse_policy_baseline(baseline)?,
        })
    }
}

pub fn parse_reasons(raw: Option<&str>) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for r in raw.unwrap_or("").split(',') {
        let r = service_kit::schema::js_trim(r);
        if !r.is_empty() && !out.iter().any(|o| o == r) {
            out.push(r.to_owned());
        }
    }
    (!out.is_empty()).then_some(out)
}

pub use crate::own::gates::{
    DATA_CLASSES, PolicyBaseline, RULE_CHOICES, looseness, parse_policy_baseline, stricter,
};

#[derive(Debug, Clone, PartialEq)]
pub enum OpsError {
    Refused(&'static str),
    Unavailable,
    Store(StoreError),
}

impl From<StoreError> for OpsError {
    fn from(e: StoreError) -> OpsError {
        OpsError::Store(e)
    }
}
impl From<postgres::Error> for OpsError {
    fn from(e: postgres::Error) -> OpsError {
        OpsError::Store(StoreError::from(e))
    }
}
impl Retryable for OpsError {
    fn store(&self) -> Option<&StoreError> {
        match self {
            OpsError::Store(s) => Some(s),
            _ => None,
        }
    }
}

pub fn status_of(code: &str) -> &'static str {
    match code {
        "agents.log_read_reason_unset"
        | "agents.ops_actions_limit_unset"
        | "agents.transcript_retention_unset"
        | "agents.baseline_value_unset"
        | "agents.registry_list_limit_unset"
        | "agents.spend_hold_max_age_unset" => "PRECONDITION_FAILED",
        "agents.transcript_not_kept"
        | "agents.action_not_found"
        | "agents.alert_rule_not_found"
        | "agents.agent_not_found" => "NOT_FOUND",
        "agents.log_read_request_reused"
        | "agents.alert_rule_name_taken"
        | "agents.fleet_not_quarantined"
        | "agents.fleet_already_quarantined"
        | "agents.fleet_kind_not_off"
        | "agents.fleet_kind_already_off"
        | "agents.fleet_owner_present"
        | "agents.fleet_request_reused" => "CONFLICT",
        "agents.log_read_person_only"
        | "agents.alerts_person_only"
        | "agents.fleet_person_only" => "FORBIDDEN",
        _ => "BAD_REQUEST",
    }
}

pub fn to_trpc(e: OpsError) -> TrpcError {
    match e {
        OpsError::Refused(code) => TrpcError::caused(status_of(code), code, code),
        OpsError::Unavailable => {
            TrpcError::plain("SERVICE_UNAVAILABLE", "agents.capability_unavailable")
        }
        OpsError::Store(s) => TrpcError::plain("INTERNAL_SERVER_ERROR", s.message),
    }
}

pub fn pool(store: &Store) -> Result<&Pool, OpsError> {
    store.pool().map_err(|_| OpsError::Unavailable)
}

pub fn operator<'a>(ctx: &'a Ctx<'_>) -> &'a str {
    ctx.principal.map_or("", |p| p.user_id.as_str())
}

pub fn text<'a>(ctx: &'a Ctx<'_>, key: &str) -> Option<&'a str> {
    ctx.input.get(key).as_str()
}

pub fn iso(ms: i64) -> Json {
    Json::str(service_kit::time::Instant(ms).iso())
}

pub fn handle(
    ctx: &Ctx<'_>,
    store: &Store,
    m: &Metering,
    ops: &Ops,
) -> Result<Option<Json>, TrpcError> {
    let path = ctx.call.path;
    if path == "ops.sessions" {
        return sessions(ctx, store, m).map(Some).map_err(runtime::to_trpc);
    }
    if path == "ops.reconcileSpendHolds" {
        return reconcile_spend_holds(ctx, store, ops).map(Some);
    }
    let out = if let Some(rest) = path.strip_prefix("opsLog.") {
        log::handle(rest, ctx, store, ops)
    } else if let Some(rest) = path.strip_prefix("opsAlerts.") {
        alerts::handle(rest, ctx, store, m, ops)
    } else if let Some(rest) = path.strip_prefix("fleet.") {
        fleet::handle(rest, ctx, store, ops)
    } else {
        return Err(TrpcError::plain(
            "INTERNAL_SERVER_ERROR",
            format!("svc-agents in Rust: {path} is not an ops call"),
        ));
    };
    out.map(Some).map_err(to_trpc)
}

fn sessions(ctx: &Ctx<'_>, store: &Store, m: &Metering) -> Result<Json, RunError> {
    let p = store
        .pool()
        .map_err(|_| RunError::Other("agents sql is unset".to_owned()))?;
    let limit = reads::page_limit(
        ctx.input.get("limit").as_number(),
        "agents.ops_sessions_limit_unset",
        "ops sessions",
    )?;
    let day = |key: &str| {
        text(ctx, key)
            .and_then(service_kit::time::js_date)
            .map(|i| i.iso())
    };
    let (from, to) = (day("from"), day("to"));
    reads::list_sessions(
        p,
        &reads::ListSessions {
            user_id: text(ctx, "userId"),
            agent_id: text(ctx, "agentId"),
            status: text(ctx, "status"),
            from: from.as_deref(),
            to: to.as_deref(),
            limit,
            cursor: text(ctx, "cursor"),
            fee_asset_id: &m.fee_asset_id,
        },
        true,
    )
}

fn reconcile_spend_holds(ctx: &Ctx<'_>, store: &Store, ops: &Ops) -> Result<Json, TrpcError> {
    let p = pool(store).map_err(to_trpc)?;
    let max_age = ops.spend_hold_max_age_seconds.as_deref();
    let released =
        runtime::holds::release_stale_holds(p, max_age, ctx.now).map_err(|e| match e {
            runtime::holds::HoldError::Denied(d) => {
                TrpcError::caused(status_of(d.error.code), d.error.user_key, d.error.code)
            }
            runtime::holds::HoldError::Store(s) => {
                TrpcError::plain("INTERNAL_SERVER_ERROR", s.message)
            }
        })?;
    let age = max_age.map(str::trim).unwrap_or_default();
    Ok(Json::obj([
        ("released", Json::int(released)),
        ("maxAgeSeconds", Json::str(age)),
        ("reconciledAt", Json::str(ctx.now.iso())),
    ]))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn the_reasons_are_trimmed_once_each_and_blank_is_unset() {
        assert_eq!(parse_reasons(None), None);
        assert_eq!(parse_reasons(Some(" , ,")), None);
        assert_eq!(
            parse_reasons(Some(" a ,b,a,, c")),
            Some(vec!["a".to_owned(), "b".to_owned(), "c".to_owned()])
        );
    }

    #[test]
    fn the_baseline_is_an_object_of_known_classes_and_choices() {
        assert_eq!(
            parse_policy_baseline(Some("  ")).unwrap(),
            PolicyBaseline::default()
        );
        assert_eq!(
            parse_policy_baseline(Some(r#"{"own_data":"ask_before"}"#))
                .unwrap()
                .of("own_data"),
            Some("ask_before")
        );
        assert_eq!(
            parse_policy_baseline(Some("{")).unwrap_err(),
            "AGENTS_POLICY_BASELINE is not JSON"
        );
        assert_eq!(
            parse_policy_baseline(Some("[]")).unwrap_err(),
            "AGENTS_POLICY_BASELINE must be an object"
        );
        assert!(parse_policy_baseline(Some(r#"{"x":"hand_off"}"#)).is_err());
        assert!(parse_policy_baseline(Some(r#"{"own_data":"maybe"}"#)).is_err());
    }

    #[test]
    fn the_stricter_choice_wins() {
        assert_eq!(stricter("act_on_request", "ask_before"), "ask_before");
        assert_eq!(stricter("hand_off", "act_without_asking"), "hand_off");
    }
}

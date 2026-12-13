use service_kit::json::Json;
use service_kit::schema::js_trim;

use crate::approval::{operator_refuse, read_operator_id};
use crate::book::types::Reject;

pub const MISSING_EVIDENCE: &str = "missing_evidence";
pub const DELIST_POLICY_MISSING: &str = "delist_policy_missing";

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Cmd {
    pub operator_id: Option<String>,
    pub evidence: Option<String>,
    pub evidence_refs: Option<Vec<Json>>,
    pub policy_id: Option<String>,
    pub policy_version: Option<String>,
}

fn non_blank(raw: Option<&str>) -> bool {
    raw.is_some_and(|s| !js_trim(s).is_empty())
}

pub fn has_evidence(cmd: &Cmd) -> bool {
    non_blank(cmd.evidence.as_deref())
        || cmd.evidence_refs.as_ref().is_some_and(|refs| {
            refs.iter()
                .any(|r| matches!(r, Json::String(s) if !js_trim(s).is_empty()))
        })
}

pub fn evidence_refuse(cmd: &Cmd) -> Option<Reject> {
    (!has_evidence(cmd)).then(|| {
        Reject::new(
            MISSING_EVIDENCE,
            "emergency action requires authority and evidence; the engine does not invent evidence",
        )
    })
}

pub fn delist_policy_refuse(cmd: &Cmd) -> Option<Reject> {
    let has = non_blank(cmd.policy_id.as_deref()) || non_blank(cmd.policy_version.as_deref());
    (!has).then(|| {
        Reject::new(
            DELIST_POLICY_MISSING,
            "delist requires an owner policy; the engine does not invent a corporate action",
        )
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Gated {
    pub operator_id: Option<String>,
    pub rejected: Reject,
}

pub fn emergency_gate(cmd: &Cmd) -> Result<String, Gated> {
    let Some(operator_id) = read_operator_id(cmd.operator_id.as_deref()) else {
        return Err(Gated {
            operator_id: None,
            rejected: operator_refuse(),
        });
    };
    match evidence_refuse(cmd) {
        Some(rejected) => Err(Gated {
            operator_id: Some(operator_id),
            rejected,
        }),
        None => Ok(operator_id),
    }
}

pub fn delist_gate(cmd: &Cmd) -> Result<String, Gated> {
    let Some(operator_id) = read_operator_id(cmd.operator_id.as_deref()) else {
        return Err(Gated {
            operator_id: None,
            rejected: operator_refuse(),
        });
    };
    match delist_policy_refuse(cmd) {
        Some(rejected) => Err(Gated {
            operator_id: Some(operator_id),
            rejected,
        }),
        None => Ok(operator_id),
    }
}

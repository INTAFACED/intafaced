pub mod access;
pub mod approvals;
pub mod assistant;
pub mod automation;
pub mod background;
pub mod catalog;
pub mod controls;
pub mod desk;
pub mod evals;
pub mod freeze_applied;
pub mod gates;
pub mod guards;
pub mod identity;
pub mod notices;
pub mod publishing;
pub mod reviewer;
pub mod runs;
pub mod schedule_pass;
pub mod self_freeze;
pub mod sharing;
pub mod sharing_slice;
pub mod slice;
pub mod store;
pub mod test_age;
pub mod test_runs;
pub mod tool_try;

use std::sync::Arc;

use service_kit::trpc::TrpcError;

use crate::db::{Store, StoreError};
use service_kit::pg::Pool;

pub const OWN_RUN_TASK: &str = "own.run";

pub fn own_session_agent_id(id: &str) -> String {
    format!("own.{id}")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnRefusal {
    pub code: String,
    pub params: Vec<(String, String)>,
}

impl OwnRefusal {
    pub fn new(code: &str) -> OwnRefusal {
        OwnRefusal {
            code: code.to_owned(),
            params: Vec::new(),
        }
    }

    pub fn with<const N: usize>(code: &str, params: [(&str, String); N]) -> OwnRefusal {
        OwnRefusal {
            code: code.to_owned(),
            params: params.into_iter().map(|(k, v)| (k.to_owned(), v)).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OwnError {
    Refusal(OwnRefusal),
    Trpc(TrpcError),
    Thrown(String),
}

impl From<OwnRefusal> for OwnError {
    fn from(r: OwnRefusal) -> OwnError {
        OwnError::Refusal(r)
    }
}
impl From<TrpcError> for OwnError {
    fn from(t: TrpcError) -> OwnError {
        OwnError::Trpc(t)
    }
}
impl From<StoreError> for OwnError {
    fn from(e: StoreError) -> OwnError {
        OwnError::Thrown(e.message)
    }
}
impl From<postgres::Error> for OwnError {
    fn from(e: postgres::Error) -> OwnError {
        OwnError::from(StoreError::from(e))
    }
}

pub fn pool_of(store: &Store) -> Result<&Pool, OwnError> {
    match store {
        Store::Pool(p) => Ok(p),
        Store::Down(_) => Err(OwnError::Trpc(TrpcError::plain(
            "SERVICE_UNAVAILABLE",
            "agents.capability_unavailable",
        ))),
    }
}

pub fn guard(e: OwnError, code_of: fn(&str) -> Option<&'static str>) -> TrpcError {
    match e {
        OwnError::Refusal(r) => {
            let code = code_of(&r.code).unwrap_or(if r.code == "agents.own.not_found" {
                "NOT_FOUND"
            } else {
                "BAD_REQUEST"
            });
            TrpcError::caused(code, r.code.clone(), r.code)
        }
        OwnError::Trpc(t) => t,
        OwnError::Thrown(m) => TrpcError::plain("INTERNAL_SERVER_ERROR", m),
    }
}

pub fn no_mapping(_: &str) -> Option<&'static str> {
    None
}

pub fn owner_forbidden(code: &str) -> Option<&'static str> {
    code.starts_with("agents.identity.owner_")
        .then_some("FORBIDDEN")
}

pub struct Own {
    pub templates: Vec<&'static str>,
    pub assistant_model: Option<String>,
    pub baseline: gates::PolicyBaseline,
    pub reviewer_model: Option<String>,
    pub approval_ttl_seconds: Option<i64>,
    pub support_desk: Option<Box<dyn desk::SupportDesk>>,
    pub token_lifetime_minutes: Option<i64>,
    pub cadence: automation::Cadence,
    pub background: background::Settings,
    pub retention: controls::memory::Retention,
    pub linked_wallets: Option<Arc<dyn crate::navigator::onchain::ports::LinkedWallets>>,
}

impl Own {
    pub fn unwired() -> Own {
        Own {
            templates: catalog::template_ids(),
            assistant_model: None,
            baseline: gates::PolicyBaseline::default(),
            reviewer_model: None,
            approval_ttl_seconds: None,
            support_desk: None,
            token_lifetime_minutes: None,
            cadence: automation::Cadence::default(),
            background: background::Settings::default(),
            retention: controls::memory::Retention::default(),
            linked_wallets: None,
        }
    }
}

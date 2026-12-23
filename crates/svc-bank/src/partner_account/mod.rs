pub mod account_details;
pub mod closure;
pub mod deposits;
pub mod ledger;
pub mod recovery;
pub mod wire;

use std::collections::BTreeMap;

use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::server::Response;
use service_kit::time::Instant;
use service_kit::trpc::TrpcError;

use crate::db::Store;
use crate::door::{Ctx, Slice};
use crate::errors::to_trpc;

pub struct Wiring {
    pub account_details: account_details::Wiring,
    pub deposits: deposits::Wiring,
    pub recovery: recovery::Wiring,
    pub closure: closure::Wiring,
}

impl Wiring {
    pub fn from_env(env: &BTreeMap<String, String>) -> Result<Wiring, String> {
        Ok(Wiring {
            account_details: account_details::Wiring::from_env(env)?,
            deposits: deposits::Wiring::from_env(env)?,
            recovery: recovery::Wiring::from_env(env)?,
            closure: closure::Wiring::from_env(env)?,
        })
    }
}

pub struct Deps<'a> {
    pub store: &'a Store,
    pub partner: &'a crate::partner::router::Wiring,
    pub wiring: &'a Wiring,
    pub now: Instant,
}

fn fresh_reference() -> String {
    service_kit::approvals::random_uuid().unwrap_or_default()
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    if ctx.call.slice != Slice::PartnerAccount {
        return None;
    }
    let out = account_details::answer(d, ctx)
        .or_else(|| deposits::answer(d, ctx))
        .or_else(|| recovery::answer(d, ctx))?;
    Some(out.map(Some).map_err(|r| to_trpc(r, fresh_reference)))
}

pub fn closure_check(d: &Deps<'_>, body: &Value) -> Response {
    closure::job(d, "/internal/closure-check", body)
        .unwrap_or_else(|| crate::door::jobs::not_ported(Slice::PartnerAccount))
}

pub use crate::partner::refuse;

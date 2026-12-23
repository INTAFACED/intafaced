use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use service_kit::schema::Value;
use service_kit::trpc::TrpcError;

use super::service::{self as svc, NewAccount};
use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};
use crate::transfers::Deps;

pub(crate) fn amount_of(v: &Value) -> Result<Amount, Refusal> {
    parse_amount(v.as_str().unwrap_or_default()).map_err(Refusal::Other)
}

/// A business router's answer on the wire: its refusal as a tRPC error.
pub(crate) fn wire(out: Option<Result<Json, Refusal>>) -> Option<Result<Option<Json>, TrpcError>> {
    Some(out?.map(Some).map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    wire(handle(d, ctx))
}

#[allow(
    clippy::too_many_lines,
    reason = "one arm per call, as the router lists them"
)]
fn handle(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let input = &ctx.input;
    let principal = ctx.principal;
    let user = principal.map(|p| p.user_id.as_str()).unwrap_or_default();
    let text = |k: &str| input.get(k).as_str().unwrap_or_default();
    let number = |k: &str| input.get(k).as_number();
    let account_id = || text("accountId");
    Some(match ctx.call.path {
        "business.list" => svc::accounts_of(d, user, number("limit"))
            .map(|rows| Json::Array(rows.iter().map(svc::Account::json).collect())),
        "business.create" => (|| {
            let a = svc::create_account(
                d,
                &NewAccount {
                    account_id: account_id(),
                    name: text("name"),
                    asset_id: text("assetId"),
                    spend_threshold: amount_of(input.get("spendThreshold"))?,
                    creator_user_id: user,
                },
            )?;
            Ok(a.json())
        })(),
        "business.approverEligibility" => {
            svc::approver_eligibility(d, account_id(), text("userId"))
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
}

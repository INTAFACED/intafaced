use service_kit::json::Json;
use service_kit::trpc::TrpcError;

use super::{Deps, Wiring, holds, limits, personal, refunds, requests, safety, schedules, terms};
use crate::db::Store;
use crate::door::Ctx;
use crate::errors::to_trpc;
use crate::partner::router::Wiring as PartnerWiring;

pub fn answer(
    w: &Wiring,
    spaces: &crate::spaces::Wiring,
    partner: &PartnerWiring,
    store: &Store,
    ctx: &Ctx<'_>,
) -> Option<Result<Option<Json>, TrpcError>> {
    let custody = partner.custody(store);
    let d = Deps {
        store,
        ledger: spaces.ledger.as_ref(),
        custody: &custody,
        partner,
        spaces,
        w,
        now: ctx.now,
    };
    let out = holds::answer(&d, ctx)
        .or_else(|| safety::answer(&d, ctx))
        .or_else(|| terms::answer(&d, ctx))
        .or_else(|| limits::answer(&d, ctx))
        .or_else(|| schedules::answer(&d, ctx))
        .or_else(|| personal::answer(&d, ctx))
        .or_else(|| requests::answer(&d, ctx))
        .or_else(|| refunds::answer(&d, ctx))
        .or_else(|| crate::split_pay::answer(&d, ctx))
        .or_else(|| crate::pay_links::answer(&d, ctx))?;
    Some(out.map(Some).map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}

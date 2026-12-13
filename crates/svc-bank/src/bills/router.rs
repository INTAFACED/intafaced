use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::server::Response;
use service_kit::trpc::TrpcError;

use super::Deps;
use crate::door::Ctx;

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    super::pay::answer(d, ctx)
        .or_else(|| super::direct_debits::answer(d, ctx))
        .or_else(|| super::rail_sends::answer(d, ctx))
}

pub fn job(d: &Deps<'_>, path: &str, body: &Value) -> Option<Response> {
    super::direct_debits::job(d, path, body)
}

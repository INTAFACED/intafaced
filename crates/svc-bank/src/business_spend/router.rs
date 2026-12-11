use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::server::Response;
use service_kit::trpc::TrpcError;

use crate::door::Ctx;
use crate::transfers::Deps;

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    super::bills::router::answer(d, ctx)
        .or_else(|| super::cards::router::answer(d, ctx))
        .or_else(|| super::books::router::answer(d, ctx))
}

pub fn job(d: &Deps<'_>, path: &str, body: &Value) -> Option<Response> {
    super::bills::router::job(d, path, body)
}

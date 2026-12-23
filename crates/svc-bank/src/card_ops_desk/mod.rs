pub mod programme;
pub mod reads;
pub mod reserves;

use service_kit::json::Json;
use service_kit::schema::Value;
use service_kit::trpc::TrpcError;

use crate::cards::Deps;
use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};

pub(crate) fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

fn call(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    Some(match ctx.call.path {
        "ops.customerCards" => reads::customer_cards(
            d,
            user,
            text(input, "userId"),
            input.get("limit").as_number(),
        ),
        "ops.setCardStatus" => programme::set_card_status(d, input),
        _ => return None,
    })
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    let out = call(d, ctx)?;
    Some(out.map(Some).map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}

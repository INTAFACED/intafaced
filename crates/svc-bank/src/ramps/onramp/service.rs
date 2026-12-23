use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};

use super::Deps;
use crate::errors::Refusal;
use crate::partner::refuse;

pub fn post_deposit(
    d: &Deps<'_>,
    user_id: &str,
    asset_id: &str,
    amount: Amount,
    rail: &str,
    rail_ref: &str,
) -> Result<String, Refusal> {
    if d.partner.custody_layer != "on" {
        return Err(refuse(
            "bank.no_partner_bank",
            "No banking partner holds this money, and INTAFACED holds no customer money, so nothing was moved.",
        ));
    }
    let input = Json::obj([
        ("userId", Json::str(user_id)),
        ("assetId", Json::str(asset_id)),
        ("amount", Json::str(format_amount(amount))),
        ("rail", Json::str(rail)),
        ("railRef", Json::str(rail_ref)),
    ]);
    d.ledger
        .post_recipe("deposit", &input, &format!("deposit:{rail}:{rail_ref}"))
        .map(|tx| tx.id)
        .map_err(|f| crate::transfers::moves::post_refusal(&f))
}

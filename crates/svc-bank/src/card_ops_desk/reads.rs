use std::io::Write as _;

use service_kit::json::Json;

use crate::cards::core::{cards_list_limit, cards_page};
use crate::cards::{Card, Deps};
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::with;

fn line(fields: &[(&str, &str)]) -> std::io::Result<()> {
    let mut all = vec![
        ("level", Json::str("info")),
        ("service", Json::str("svc-bank")),
    ];
    all.extend(fields.iter().map(|(k, v)| (*k, Json::str(*v))));
    let line = Json::Object(all.into_iter().map(|(k, v)| (k.to_owned(), v)).collect());
    writeln!(std::io::stdout(), "{}", line.compact())
}

pub fn customer_cards_audit(actor: &str, owner: &str) -> Result<(), Refusal> {
    line(&[
        ("event", "bank.ops.customer_cards_read"),
        ("actorUserId", actor),
        ("ownerUserId", owner),
    ])
    .map_err(|_| {
        refuse(
            "bank.ops_audit_unavailable",
            "The read could not be recorded, so nothing was read",
        )
    })
}

pub fn customer_card(card: &Card) -> Json {
    match card.view() {
        Json::Object(fields) => Json::Object(
            fields
                .into_iter()
                .filter(|(k, _)| k != "shippingAddress")
                .collect(),
        ),
        other => other,
    }
}

pub fn customer_cards(
    d: &Deps<'_>,
    actor: &str,
    owner: &str,
    limit: Option<f64>,
) -> Result<Json, Refusal> {
    let page = cards_list_limit(limit)?;
    customer_cards_audit(actor, owner)?;
    let cards = with(d.store(), |c| cards_page(c, owner, page))?;
    Ok(Json::obj([
        ("userId", Json::str(owner)),
        (
            "cards",
            Json::Array(cards.iter().map(customer_card).collect()),
        ),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;
}

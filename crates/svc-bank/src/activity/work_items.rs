use postgres::GenericClient;
use service_kit::json::Json;
use service_kit::trpc::TrpcError;

use super::Deps;
use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};
use crate::spaces::space::{pg, with};

const MAX_ITEMS: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrozenCardRow {
    pub id: String,
    pub frozen_by: Option<String>,
}

pub fn frozen_card_item(row: &FrozenCardRow) -> Json {
    let by = row.frozen_by.as_deref();
    let by_bank = by == Some("operator");
    let mut fields = vec![
        (
            "id".to_owned(),
            Json::str(format!("card_frozen:{}", row.id)),
        ),
        ("kind".to_owned(), Json::str("card_frozen")),
        ("source".to_owned(), Json::str("bank")),
        (
            "severity".to_owned(),
            Json::str(if by_bank { "info" } else { "action" }),
        ),
        (
            "titleKey".to_owned(),
            Json::str(match by {
                Some("operator") => "bank.card.frozen_by_bank",
                Some("owner") => "bank.card.frozen_by_you",
                _ => "bank.card.frozen",
            }),
        ),
        ("link".to_owned(), Json::str("/bank/cards")),
    ];
    if let Some(who @ ("owner" | "operator")) = by {
        fields.push((
            "reasonCode".to_owned(),
            Json::str(format!("bank.card_frozen_by_{who}")),
        ));
    }
    Json::Object(fields)
}

pub fn list(c: &mut impl GenericClient, user_id: &str) -> Result<Json, Refusal> {
    let cards = c
        .query(
            "SELECT id::text, frozen_by FROM bank.cards WHERE user_id = $1 AND status = 'frozen' ORDER BY created_at, id",
            &[&user_id],
        )
        .map_err(|e| pg(&e))?
        .iter()
        .map(|r| {
            Ok(FrozenCardRow {
                id: r.try_get(0).map_err(|e| pg(&e))?,
                frozen_by: r.try_get(1).map_err(|e| pg(&e))?,
            })
        })
        .collect::<Result<Vec<FrozenCardRow>, Refusal>>()?;
    Ok(items(&cards))
}

pub fn items(cards: &[FrozenCardRow]) -> Json {
    let listed = cards.iter().take(MAX_ITEMS).map(frozen_card_item);
    Json::obj([("items", Json::Array(listed.collect()))])
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, TrpcError>> {
    if ctx.call.path != "workItems.list" {
        return None;
    }
    let p = ctx.principal?;
    let set = |v: &Option<String>| v.as_deref().is_some_and(|s| !s.is_empty());
    if set(&p.kid) || set(&p.sub_account) {
        return Some(Err(TrpcError::plain(
            "FORBIDDEN",
            "Sign in on this device to see what needs you [bank.work_items_delegated]",
        )));
    }
    let listed = with(d.store(), |c| list(c, &p.user_id));
    Some(listed.map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]

    use super::*;
}

use service_kit::json::Json;
use service_kit::money::js_trim;
use service_kit::schema::Value;

use super::text;
use crate::cards::{CARD_COLS, Card, Deps, StatusChange, note_card_status, note_status_event};
use crate::errors::Refusal;
use crate::ops_approval;
use crate::partner::refuse;
use crate::spaces::space::{in_tx, pg, with};

fn reason_too_short() -> Refusal {
    refuse(
        "bank.ops_reason_too_short",
        "An operator card change needs a reason of at least 10 characters (bank.ops_reason_too_short)",
    )
}

type Command = (String, String, String, String, Option<String>);

fn operator_command(
    c: &mut impl postgres::GenericClient,
    client_request_id: &str,
) -> Result<Option<Command>, Refusal> {
    let rows = c
        .query(
            "SELECT card_id::text, target_status, reason, result_status, frozen_by \
               FROM bank.card_operator_commands WHERE client_request_id = $1",
            &[&client_request_id],
        )
        .map_err(|e| pg(&e))?;
    Ok(rows
        .first()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4))))
}

fn answer(card_id: &str, status: &str, frozen_by: Option<&str>) -> Json {
    Json::obj([
        ("cardId", Json::str(card_id)),
        ("status", Json::str(status)),
        ("frozenBy", frozen_by.map_or(Json::Null, Json::str)),
    ])
}

fn replay(prior: &Command, card_id: &str, status: &str, reason: &str) -> Result<Json, Refusal> {
    let (prior_card, target, prior_reason, result, frozen_by) = prior;
    if prior_card != card_id || target != status || prior_reason != reason {
        return Err(refuse(
            "bank.card_command_conflict",
            "This command id was already used for a different card change",
        ));
    }
    Ok(answer(
        prior_card,
        if result == "active" {
            "active"
        } else {
            "frozen"
        },
        (frozen_by.as_deref() == Some("operator")).then_some("operator"),
    ))
}

pub fn set_card_status(d: &Deps<'_>, input: &Value) -> Result<Json, Refusal> {
    let card_id = text(input, "cardId");
    let status = text(input, "status");
    let client_request_id = text(input, "clientRequestId");
    let reason = js_trim(text(input, "reason"));
    if reason.encode_utf16().count() < 10 {
        return Err(reason_too_short());
    }
    if let Some(prior) = with(d.store(), |c| operator_command(c, client_request_id))? {
        return replay(&prior, card_id, status, reason);
    }
    ops_approval::consume(
        d.t.w.approvals.as_ref(),
        input,
        "bank.ops.setCardStatus",
        &[
            ("cardId".to_owned(), card_id.to_owned()),
            ("status".to_owned(), status.to_owned()),
        ],
    )?;
    in_tx(d.store(), |tx| {
        if let Some(raced) = operator_command(tx, client_request_id)? {
            return replay(&raced, card_id, status, reason);
        }
        let rows = tx
            .query(
                &format!("SELECT {CARD_COLS} FROM bank.cards WHERE id = $1::text::uuid FOR UPDATE"),
                &[&card_id],
            )
            .map_err(|e| pg(&e))?;
        let Some(card) = rows.first().map(Card::from_row).transpose()? else {
            return Err(refuse(
                "bank.card_not_found",
                format!("Card {card_id} not found"),
            ));
        };
        if card.status == "closed" {
            return Err(refuse(
                "bank.card_not_active",
                "A closed card cannot be reopened",
            ));
        }
        d.issuer().set_status()?;
        let frozen_by = (status == "frozen").then_some("operator");
        tx.execute(
            "UPDATE bank.cards SET status = $2::text::bank.card_status, frozen_by = $3, updated_at = now() WHERE id = $1::text::uuid",
            &[&card.id, &status, &frozen_by],
        )
        .map_err(|e| pg(&e))?;
        if card.status != status {
            note_status_event(tx, &card.id, status, "operator")?;
            note_card_status(
                tx,
                &StatusChange {
                    card_id: &card.id,
                    owner_user_id: &card.user_id,
                    actor: None,
                    status,
                },
            )?;
        }
        tx.execute(
            "INSERT INTO bank.card_operator_commands (client_request_id, card_id, target_status, reason, result_status, frozen_by) \
             VALUES ($1, $2::text::uuid, $3, $4, $5, $6)",
            &[&client_request_id, &card.id, &status, &reason, &status, &frozen_by],
        )
        .map_err(|e| pg(&e))?;
        Ok(answer(&card.id, status, frozen_by))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
}

use service_kit::money::{Amount, format_amount, parse_amount};

use super::partner_book::{self, Book, HoldAnswer, MoveAnswer, PartnerErr};
use super::settle::{Captured, PartnerCapture, Released, Resumed, ResumedRow};
use super::{Auth, Moves, reread, tell_issuer};
use crate::cards::Card;
use crate::cards::reads::{Figures, hold_key};
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{in_tx, pg, with};

pub fn key(instruction: &str, authorization_id: &str) -> String {
    format!("card.partner.{instruction}:{authorization_id}")
}

pub fn require_holds<'a>(m: &'a Moves<'_>) -> Result<Book<'a>, Refusal> {
    partner_book::book(m.d).ok_or_else(|| {
        refuse(
            "bank.card_partner_holds_unset",
            "This card money is held by the partner, but the card programme has no partner that holds authorisations. Nothing was decided.",
        )
    })
}

pub fn partner_available(m: &Moves<'_>, card: &Card) -> Result<Amount, Refusal> {
    let figures = require_holds(m)?.figures(&card.user_id, &card.asset_id)?;
    if figures.mode.is_none() {
        return Err(refuse(
            "bank.card_partner_mode_not_known",
            "The card partner has not said whether it holds the crypto or pulls from the wallet. Nothing was decided.",
        ));
    }
    let Some(available) = figures.available else {
        let from =
            m.d.issuer()
                .partner_terms()
                .ok()
                .and_then(|t| t.spend_from)
                .filter(|f| !f.is_empty());
        let spends = from.map_or(String::new(), |f| {
            format!(
                " It spends from {}; a card in one of those can be held.",
                f.join(", ")
            )
        });
        return Err(refuse(
            "bank.card_partner_balance_not_known",
            format!(
                "The card partner reports no {} balance, so nothing can be held.{spends} Nothing was decided.",
                card.asset_id
            ),
        ));
    };
    parse_amount(&available).map_err(Refusal::Other)
}

fn key_conflict(message: String) -> Refusal {
    refuse("bank.card_partner_key_conflict", message)
}

pub fn commit_partner_hold(m: &Moves<'_>, card: &Card, claimed: &Auth) -> Result<Auth, Refusal> {
    let hold_key = key("hold", &claimed.id);
    let answer = (|| -> Result<HoldAnswer, PartnerErr> {
        require_holds(m)?.hold(
            &hold_key,
            &card.user_id,
            &card.asset_id,
            &format_amount(claimed.amount),
        )
    })();
    let answer = match answer {
        Ok(a) => a,
        Err(PartnerErr::Refused(r))
            if super::code_of(&r) != Some("bank.card_partner_key_conflict") =>
        {
            let code = super::code_of(&r).unwrap_or_default().to_owned();
            return super::decide::decline_claimed(m, card, claimed, &code, true);
        }
        Err(e) => {
            if super::decide::not_asked(&e) {
                let prior = require_holds(m).ok().map(|h| h.hold_state(&hold_key));
                if let Some(Ok(None)) = prior {
                    let code = super::code_of(&e.clone().refusal())
                        .unwrap_or_default()
                        .to_owned();
                    return super::decide::decline_claimed(m, card, claimed, &code, true);
                }
            }
            return Err(e.refusal());
        }
    };
    let (hold, _) = match answer {
        HoldAnswer::Declined { reason } => {
            return super::decide::decline_claimed(m, card, claimed, &reason, true);
        }
        HoldAnswer::Approved { hold, figures } => (hold, figures),
    };
    if parse_amount(&hold.amount).ok() != Some(claimed.amount) {
        return Err(key_conflict(format!(
            "The card partner holds {} under this authorisation's key, not {}",
            hold.amount,
            format_amount(claimed.amount)
        )));
    }
    with(m.store(), |c| {
        c.execute(
            "UPDATE bank.card_authorizations SET status = 'settled', partner_hold_ref = $2, partner_mode = $3, \
               settled_at = now() WHERE id = $1::text::uuid",
            &[&claimed.id, &hold.partner_ref, &hold.mode],
        )
        .map_err(|e| pg(&e))
    })?;
    let approved = reread(m, card, &claimed.authorization_ref)?;
    tell_issuer(m);
    Ok(approved)
}

pub struct Settled {
    pub partner_ref: String,
    pub answer: Option<MoveAnswer>,
}

pub fn partner_settlement(
    m: &Moves<'_>,
    authorization: &Auth,
    sequence: i32,
    kind: &str,
    amount: Amount,
    send: impl FnOnce() -> Result<MoveAnswer, PartnerErr>,
) -> Result<Settled, Refusal> {
    let shown = format_amount(amount);
    let (id, prior_ref) = in_tx(m.store(), |tx| {
        let insert = |tx: &mut postgres::Transaction<'_>| -> Result<Option<String>, Refusal> {
            Ok(tx
                .query(
                    "INSERT INTO bank.card_settlements (authorization_id, sequence, kind, amount, money_book) \
                     VALUES ($1::text::uuid, $2, $3::text::bank.card_settlement_kind, $4::text::numeric, 'partner') \
                     ON CONFLICT (authorization_id, sequence) DO NOTHING RETURNING id::text",
                    &[&authorization.id, &sequence, &kind, &shown],
                )
                .map_err(|e| pg(&e))?
                .first()
                .map(|r| r.get(0)))
        };
        if let Some(id) = insert(tx)? {
            return Ok((id, None));
        }
        let rows = tx
            .query(
                "SELECT id::text, kind::text, amount::text, status::text, partner_ref FROM bank.card_settlements \
                  WHERE authorization_id = $1::text::uuid AND sequence = $2 FOR UPDATE",
                &[&authorization.id, &sequence],
            )
            .map_err(|e| pg(&e))?;
        let Some(prior) = rows.first() else {
            return Err(Refusal::Other("settlement claim vanished".to_owned()));
        };
        let (pid, pkind, pamount, pstatus, pref): (String, String, String, String, Option<String>) = (
            prior.get(0),
            prior.get(1),
            prior.get(2),
            prior.get(3),
            prior.get(4),
        );
        if pstatus == "rejected" {
            tx.execute(
                "DELETE FROM bank.card_settlements WHERE id = $1::text::uuid AND status = 'rejected'",
                &[&pid],
            )
            .map_err(|e| pg(&e))?;
            let again =
                insert(tx)?.ok_or_else(|| Refusal::Other("settlement claim lost".to_owned()))?;
            return Ok((again, None));
        }
        if pkind != kind {
            return Err(refuse(
                "bank.card_settlement_kind_conflict",
                format!(
                    "Settlement {sequence} on this authorisation was claimed as {pkind}, not {kind}"
                ),
            ));
        }
        if parse_amount(&pamount).ok() != Some(amount) {
            return Err(refuse(
                "bank.card_settlement_amount_conflict",
                format!(
                    "Settlement {sequence} on this authorisation was claimed for {pamount}, not {shown}"
                ),
            ));
        }
        Ok((pid, if pstatus == "settled" { pref } else { None }))
    })?;
    if let Some(partner_ref) = prior_ref {
        return Ok(Settled {
            partner_ref,
            answer: None,
        });
    }
    let answer = match send() {
        Ok(a) => a,
        Err(PartnerErr::Refused(r)) => {
            let code = super::code_of(&r).unwrap_or_default().to_owned();
            with(m.store(), |c| {
                c.execute(
                    "UPDATE bank.card_settlements SET status = 'rejected', rejection_code = $2 \
                      WHERE id = $1::text::uuid AND status = 'pending'",
                    &[&id, &code],
                )
                .map_err(|e| pg(&e))
            })?;
            return Err(r);
        }
        Err(PartnerErr::Other(r)) => return Err(r),
    };
    if parse_amount(&answer.amount).ok() != Some(amount) {
        return Err(key_conflict(format!(
            "The card partner moved {} under this {kind}'s key, not {shown}",
            answer.amount
        )));
    }
    with(m.store(), |c| {
        c.execute(
            "UPDATE bank.card_settlements SET status = 'settled', partner_ref = $2, settled_at = now() WHERE id = $1::text::uuid",
            &[&id, &answer.partner_ref],
        )
        .map_err(|e| pg(&e))
    })?;
    Ok(Settled {
        partner_ref: answer.partner_ref.clone(),
        answer: Some(answer),
    })
}

pub fn capture_partner_held(
    m: &Moves<'_>,
    card: &Card,
    authorization: &Auth,
    amount: Amount,
) -> Result<Captured, Refusal> {
    if amount <= Amount::ZERO {
        return Err(refuse(
            "bank.card_capture_exceeds_authorization",
            format!("Capture of {} is not above zero", format_amount(amount)),
        ));
    }
    let partner = require_holds(m)?;
    let hold = hold_key(&authorization.id);
    let captured = partner_settlement(m, authorization, 0, "capture", amount, || {
        partner.capture(
            &key("capture", &authorization.id),
            &hold,
            &format_amount(amount),
        )
    })?;
    let remainder = authorization.amount - amount;
    let released = if remainder > Amount::ZERO {
        Some(partner_settlement(
            m,
            authorization,
            1,
            "reversal",
            remainder,
            || partner.release(&key("release", &authorization.id), &hold),
        )?)
    } else {
        None
    };
    let figures: Option<Figures> = released
        .as_ref()
        .unwrap_or(&captured)
        .answer
        .as_ref()
        .map(|a| a.figures.clone());
    let round_up = super::settle::apply_round_up(m, card, authorization, amount, true);
    Ok(Captured {
        captured: amount,
        returned: remainder,
        capture_ledger_tx_id: None,
        reversal_ledger_tx_id: None,
        held_by: "partner",
        partner: Some(PartnerCapture {
            capture_ref: captured.partner_ref,
            release_ref: released.map(|r| r.partner_ref),
            figures,
        }),
        round_up,
    })
}

pub fn release_partner_held(m: &Moves<'_>, authorization: &Auth) -> Result<Released, Refusal> {
    let partner = require_holds(m)?;
    let hold = hold_key(&authorization.id);
    let released = partner_settlement(
        m,
        authorization,
        0,
        "reversal",
        authorization.amount,
        || partner.release(&key("release", &authorization.id), &hold),
    )?;
    let by = match &released.answer {
        Some(a) => a.by,
        None => {
            if partner
                .hold_state(&hold)
                .ok()
                .flatten()
                .is_some_and(|r| r.status == "expired")
            {
                "expiry"
            } else {
                "instruction"
            }
        }
    };
    Ok(Released {
        returned: authorization.amount,
        ledger_tx_id: None,
        partner: Some((released.partner_ref, by, released.answer.map(|a| a.figures))),
    })
}

pub fn resume_partner_held(m: &Moves<'_>, authorization: &Auth) -> Result<Resumed, Refusal> {
    let partner = require_holds(m)?;
    let hold = hold_key(&authorization.id);
    let rows: Vec<(i32, String, String)> = with(m.store(), |c| {
        Ok(c.query(
            "SELECT sequence, kind::text, amount::text FROM bank.card_settlements \
              WHERE authorization_id = $1::text::uuid AND status = 'pending' ORDER BY sequence ASC",
            &[&authorization.id],
        )
        .map_err(|e| pg(&e))?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect())
    })?;
    let mut resumed = Vec::new();
    for (sequence, kind, raw) in rows {
        let amount = parse_amount(&raw).map_err(Refusal::Other)?;
        let done = partner_settlement(m, authorization, sequence, &kind, amount, || {
            if kind == "capture" {
                partner.capture(
                    &key("capture", &authorization.id),
                    &hold,
                    &format_amount(amount),
                )
            } else {
                partner.release(&key("release", &authorization.id), &hold)
            }
        });
        resumed.push(match done {
            Ok(s) => ResumedRow {
                sequence,
                kind: kind.clone(),
                amount,
                outcome: "settled",
                ledger_tx_id: None,
                partner_ref: Some(s.partner_ref),
                reason: None,
            },
            Err(e) => ResumedRow {
                sequence,
                kind: kind.clone(),
                amount,
                outcome: "failed",
                ledger_tx_id: None,
                partner_ref: None,
                reason: Some(super::reason_of(&e)),
            },
        });
    }
    let Some(report) = partner.hold_state(&hold)? else {
        return Err(refuse(
            "bank.card_partner_hold_not_found",
            format!(
                "The card partner has no record of the hold for {}",
                authorization.authorization_ref
            ),
        ));
    };
    Ok(Resumed {
        authorization_id: authorization.id.clone(),
        resumed,
        held: parse_amount(&report.open).map_err(Refusal::Other)?,
    })
}

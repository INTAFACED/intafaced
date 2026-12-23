use service_kit::money::Amount;

use super::{Auth, Moves, code_of, require_approved};
use crate::automations::auto_invest::service::{Capture, RoundUpOutcome};
use crate::cards::Card;
use crate::cards::reads::Figures;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{pg, with};
use crate::transfers::no_partner_bank;

pub struct Captured {
    pub captured: Amount,
    pub returned: Amount,
    pub capture_ref: String,
    pub release_ref: Option<String>,
    pub figures: Option<Figures>,
    pub round_up: RoundUpOutcome,
}

pub struct Released {
    pub returned: Amount,
    pub release_ref: String,
    pub by: &'static str,
    pub figures: Option<Figures>,
}

pub struct ResumedRow {
    pub sequence: i32,
    pub kind: String,
    pub amount: Amount,
    pub outcome: &'static str,
    pub partner_ref: Option<String>,
    pub reason: Option<String>,
}

pub struct Resumed {
    pub authorization_id: String,
    pub resumed: Vec<ResumedRow>,
    pub held: Amount,
}

fn require_open(
    m: &Moves<'_>,
    card: &Card,
    authorization_ref: &str,
    kind: &str,
) -> Result<Auth, Refusal> {
    let a = require_approved(m, card, authorization_ref)?;
    let claim: Option<(String, String)> = with(m.store(), |c| {
        Ok(c.query(
            "SELECT status::text, kind::text FROM bank.card_settlements WHERE authorization_id = $1::text::uuid AND sequence = 0",
            &[&a.id],
        )
        .map_err(|e| pg(&e))?
        .first()
        .map(|r| (r.get(0), r.get(1))))
    })?;
    if let Some((status, prior)) = claim {
        if status == "settled" {
            return Err(refuse(
                "bank.card_authorization_closed",
                format!("Authorisation {authorization_ref} has already been settled"),
            ));
        }
        if status == "pending" && prior != kind {
            return Err(refuse(
                "bank.card_settlement_kind_conflict",
                format!(
                    "Authorisation {authorization_ref} has a pending {prior} on sequence 0, not a {kind}"
                ),
            ));
        }
    }
    Ok(a)
}

/// Only a hold the partner keeps can be settled: INTAFACED holds no customer money.
fn partner_held(a: Auth) -> Result<Auth, Refusal> {
    if a.held_by == "partner" {
        return Ok(a);
    }
    Err(no_partner_bank())
}

pub fn capture(
    m: &Moves<'_>,
    card_id: &str,
    authorization_ref: &str,
    amount: Amount,
) -> Result<Captured, Refusal> {
    let card = crate::cards::read_card(m.d, card_id)?;
    let a = partner_held(require_open(m, &card, authorization_ref, "capture")?)?;
    super::partner::capture_partner_held(m, &card, &a, amount)
}

pub fn reverse(m: &Moves<'_>, card_id: &str, authorization_ref: &str) -> Result<Released, Refusal> {
    let card = crate::cards::read_card(m.d, card_id)?;
    let a = partner_held(require_open(m, &card, authorization_ref, "reversal")?)?;
    super::partner::release_partner_held(m, &a)
}

pub fn resume_settlements(
    m: &Moves<'_>,
    card_id: &str,
    authorization_ref: &str,
) -> Result<Resumed, Refusal> {
    let card = crate::cards::read_card(m.d, card_id)?;
    let a = partner_held(require_approved(m, &card, authorization_ref)?)?;
    super::partner::resume_partner_held(m, &a)
}

pub fn apply_round_up(
    m: &Moves<'_>,
    card: &Card,
    authorization: &Auth,
    captured: Amount,
) -> RoundUpOutcome {
    let Some(hook) = m.round_up else {
        return RoundUpOutcome::None;
    };
    let cap = Capture {
        user_id: &card.user_id,
        asset_id: &card.asset_id,
        authorization_id: &authorization.id,
        captured,
    };
    hook(&cap).unwrap_or_else(|e| RoundUpOutcome::Refused {
        amount: Amount::ZERO,
        reason: code_of(&e)
            .unwrap_or("bank.auto_invest_run_failed")
            .to_owned(),
    })
}

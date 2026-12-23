use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};

use super::{
    Auth, Moves, code_of, custody_guard, definite_refusal, post_refusal, require_approved,
};
use crate::automations::auto_invest::service::{Capture, RoundUpOutcome};
use crate::cards::Card;
use crate::cards::reads::Figures;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::ports::LedgerAccount;
use crate::spaces::space::{in_tx, pg, with};

pub struct PartnerCapture {
    pub capture_ref: String,
    pub release_ref: Option<String>,
    pub figures: Option<Figures>,
}

pub struct Captured {
    pub captured: Amount,
    pub returned: Amount,
    pub capture_ledger_tx_id: Option<String>,
    pub reversal_ledger_tx_id: Option<String>,
    pub held_by: &'static str,
    pub partner: Option<PartnerCapture>,
    pub round_up: RoundUpOutcome,
}

pub struct Released {
    pub returned: Amount,
    pub ledger_tx_id: Option<String>,
    pub partner: Option<(String, &'static str, Option<Figures>)>,
}

pub struct ResumedRow {
    pub sequence: i32,
    pub kind: String,
    pub amount: Amount,
    pub outcome: &'static str,
    pub ledger_tx_id: Option<String>,
    pub partner_ref: Option<String>,
    pub reason: Option<String>,
}

pub struct Resumed {
    pub authorization_id: String,
    pub resumed: Vec<ResumedRow>,
    pub held: Amount,
}

pub fn hold_account(user_id: &str, asset_id: &str, authorization_id: &str) -> LedgerAccount {
    LedgerAccount {
        owner_type: "user",
        owner_id: user_id.to_owned(),
        asset_id: asset_id.to_owned(),
        kind: "hold",
        purpose: Some(format!("withdraw:{authorization_id}")),
    }
}

pub fn held_for(
    m: &Moves<'_>,
    authorization_id: &str,
    user_id: &str,
    asset_id: &str,
) -> Result<Amount, Refusal> {
    m.d.t
        .ledger
        .balance(&hold_account(user_id, asset_id, authorization_id))
        .map_err(Refusal::Other)
}

pub fn post_withdraw(
    m: &Moves<'_>,
    recipe: &str,
    card: &Card,
    authorization_id: &str,
    amount: Amount,
) -> Result<String, super::PostErr> {
    custody_guard(m).map_err(super::PostErr::Guard)?;
    let prefix = match recipe {
        "withdrawHold" => "withdraw.hold",
        "withdrawSettle" => "withdraw.settle",
        _ => "withdraw.reverse",
    };
    let input = Json::obj([
        ("userId", Json::str(card.user_id.clone())),
        ("assetId", Json::str(card.asset_id.clone())),
        ("amount", Json::str(format_amount(amount))),
        ("rail", Json::str(card.issuer.clone())),
        ("withdrawalId", Json::str(authorization_id)),
    ]);
    m.d.t
        .ledger
        .post_recipe(recipe, &input, &format!("{prefix}:{authorization_id}"))
        .map(|tx| tx.id)
        .map_err(super::PostErr::Ledger)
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

fn kind_conflict(sequence: i32, prior: &str, kind: &str) -> Refusal {
    refuse(
        "bank.card_settlement_kind_conflict",
        format!("Settlement {sequence} on this authorisation was claimed as {prior}, not {kind}"),
    )
}

pub fn settlement(
    m: &Moves<'_>,
    authorization: &Auth,
    sequence: i32,
    kind: &str,
    amount: Amount,
    post: impl FnOnce() -> Result<String, super::PostErr>,
) -> Result<String, Refusal> {
    let shown = format_amount(amount);
    struct Claim {
        claimed: bool,
        id: String,
        ledger_tx_id: Option<String>,
        amount: Amount,
        kind: String,
    }
    let claim = in_tx(m.store(), |tx| {
        let insert = "INSERT INTO bank.card_settlements (authorization_id, sequence, kind, amount) \
                      VALUES ($1::text::uuid, $2, $3::text::bank.card_settlement_kind, $4::text::numeric)";
        let rows = tx
            .query(
                &format!("{insert} ON CONFLICT (authorization_id, sequence) DO NOTHING RETURNING id::text"),
                &[&authorization.id, &sequence, &kind, &shown],
            )
            .map_err(|e| pg(&e))?;
        if let Some(r) = rows.first() {
            return Ok(Claim {
                claimed: true,
                id: r.get(0),
                ledger_tx_id: None,
                amount,
                kind: kind.to_owned(),
            });
        }
        let rows = tx
            .query(
                "SELECT id::text, ledger_tx_id, amount::text, kind::text, status::text FROM bank.card_settlements \
                  WHERE authorization_id = $1::text::uuid AND sequence = $2",
                &[&authorization.id, &sequence],
            )
            .map_err(|e| pg(&e))?;
        let Some(prior) = rows.first() else {
            return Err(Refusal::Other("settlement claim vanished".to_owned()));
        };
        let (pid, ptx, pamount, pkind, pstatus): (String, Option<String>, String, String, String) = (
            prior.get(0),
            prior.get(1),
            prior.get(2),
            prior.get(3),
            prior.get(4),
        );
        let prior_amount = parse_amount(&pamount).map_err(Refusal::Other)?;
        if pkind != kind && pstatus == "rejected" && prior_amount == amount {
            let removed = tx
                .query(
                    "DELETE FROM bank.card_settlements WHERE id = $1::text::uuid AND status = 'rejected' \
                       AND kind = $2::text::bank.card_settlement_kind RETURNING id",
                    &[&pid, &pkind],
                )
                .map_err(|e| pg(&e))?;
            if removed.is_empty() {
                return Err(kind_conflict(sequence, &pkind, kind));
            }
            let inserted = tx
                .query(
                    &format!("{insert} RETURNING id::text"),
                    &[&authorization.id, &sequence, &kind, &shown],
                )
                .map_err(|e| pg(&e))?;
            let id = inserted
                .first()
                .map(|r| r.get(0))
                .ok_or_else(|| Refusal::Other("settlement claim lost".to_owned()))?;
            return Ok(Claim {
                claimed: true,
                id,
                ledger_tx_id: None,
                amount,
                kind: kind.to_owned(),
            });
        }
        Ok(Claim {
            claimed: false,
            id: pid,
            ledger_tx_id: ptx,
            amount: prior_amount,
            kind: pkind,
        })
    })?;
    if !claim.claimed && claim.kind != kind {
        return Err(kind_conflict(sequence, &claim.kind, kind));
    }
    if claim.amount != amount {
        return Err(refuse(
            "bank.card_settlement_amount_conflict",
            format!(
                "Settlement {sequence} on this authorisation was claimed for {}, not {shown}",
                format_amount(claim.amount)
            ),
        ));
    }
    if !claim.claimed
        && let Some(tx) = claim.ledger_tx_id
    {
        return Ok(tx);
    }
    let posted = match post() {
        Ok(id) => id,
        Err(super::PostErr::Ledger(f)) => {
            if definite_refusal(&f) {
                let code = f.code().unwrap_or_default().to_owned();
                with(m.store(), |c| {
                    c.execute(
                        "UPDATE bank.card_settlements SET status = 'rejected', rejection_code = $2, ledger_tx_id = NULL \
                          WHERE id = $1::text::uuid",
                        &[&claim.id, &code],
                    )
                    .map_err(|e| pg(&e))
                })?;
            }
            return Err(post_refusal(&f));
        }
        Err(super::PostErr::Guard(r)) => return Err(r),
    };
    with(m.store(), |c| {
        c.execute(
            "UPDATE bank.card_settlements SET status = 'settled', ledger_tx_id = $2, settled_at = now() WHERE id = $1::text::uuid",
            &[&claim.id, &posted],
        )
        .map_err(|e| pg(&e))
    })?;
    Ok(posted)
}

pub fn capture(
    m: &Moves<'_>,
    card_id: &str,
    authorization_ref: &str,
    amount: Amount,
) -> Result<Captured, Refusal> {
    let card = crate::cards::read_card(m.d, card_id)?;
    let authorization = require_open(m, &card, authorization_ref, "capture")?;
    if authorization.held_by == "partner" {
        return super::partner::capture_partner_held(m, &card, &authorization, amount);
    }
    if amount <= Amount::ZERO || amount > authorization.amount {
        return Err(refuse(
            "bank.card_capture_exceeds_authorization",
            format!(
                "Capture of {} exceeds the authorised {}",
                format_amount(amount),
                format_amount(authorization.amount)
            ),
        ));
    }
    let capture_tx = settlement(m, &authorization, 0, "capture", amount, || {
        post_withdraw(m, "withdrawSettle", &card, &authorization.id, amount)
    })?;
    let remainder = authorization.amount - amount;
    let reversal_tx = if remainder > Amount::ZERO {
        Some(settlement(
            m,
            &authorization,
            1,
            "reversal",
            remainder,
            || post_withdraw(m, "withdrawReverse", &card, &authorization.id, remainder),
        )?)
    } else {
        None
    };
    let round_up = apply_round_up(m, &card, &authorization, amount, false);
    Ok(Captured {
        captured: amount,
        returned: remainder,
        capture_ledger_tx_id: Some(capture_tx),
        reversal_ledger_tx_id: reversal_tx,
        held_by: "ledger",
        partner: None,
        round_up,
    })
}

pub fn reverse(m: &Moves<'_>, card_id: &str, authorization_ref: &str) -> Result<Released, Refusal> {
    let card = crate::cards::read_card(m.d, card_id)?;
    let authorization = require_open(m, &card, authorization_ref, "reversal")?;
    if authorization.held_by == "partner" {
        return super::partner::release_partner_held(m, &authorization);
    }
    let tx = settlement(
        m,
        &authorization,
        0,
        "reversal",
        authorization.amount,
        || {
            post_withdraw(
                m,
                "withdrawReverse",
                &card,
                &authorization.id,
                authorization.amount,
            )
        },
    )?;
    Ok(Released {
        returned: authorization.amount,
        ledger_tx_id: Some(tx),
        partner: None,
    })
}

pub fn resume_settlements(
    m: &Moves<'_>,
    card_id: &str,
    authorization_ref: &str,
) -> Result<Resumed, Refusal> {
    let card = crate::cards::read_card(m.d, card_id)?;
    let authorization = require_approved(m, &card, authorization_ref)?;
    if authorization.held_by == "partner" {
        return super::partner::resume_partner_held(m, &authorization);
    }
    let rows: Vec<(i32, String, String)> = with(m.store(), |c| {
        Ok(c.query(
            "SELECT sequence, kind::text, amount::text FROM bank.card_settlements \
              WHERE authorization_id = $1::text::uuid AND status <> 'settled' ORDER BY sequence ASC",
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
        let recipe = if kind == "capture" {
            "withdrawSettle"
        } else {
            "withdrawReverse"
        };
        let done = settlement(m, &authorization, sequence, &kind, amount, || {
            post_withdraw(m, recipe, &card, &authorization.id, amount)
        });
        resumed.push(match done {
            Ok(tx) => ResumedRow {
                sequence,
                kind,
                amount,
                outcome: "settled",
                ledger_tx_id: Some(tx),
                partner_ref: None,
                reason: None,
            },
            Err(e) => ResumedRow {
                sequence,
                kind,
                amount,
                outcome: "failed",
                ledger_tx_id: None,
                partner_ref: None,
                reason: Some(super::reason_of(&e)),
            },
        });
    }
    if let Some(row) = claim_lost_remainder(m, &card, &authorization)? {
        resumed.push(row);
    }
    let settled_here = resumed
        .iter()
        .find(|r| r.sequence == 0 && r.kind == "capture" && r.outcome == "settled")
        .map(|r| r.amount);
    if let Some(captured) = settled_here {
        apply_round_up(m, &card, &authorization, captured, false);
    }
    Ok(Resumed {
        authorization_id: authorization.id.clone(),
        resumed,
        held: held_for(m, &authorization.id, &card.user_id, &card.asset_id)?,
    })
}

fn claim_lost_remainder(
    m: &Moves<'_>,
    card: &Card,
    authorization: &Auth,
) -> Result<Option<ResumedRow>, Refusal> {
    let captured: Option<String> = with(m.store(), |c| {
        Ok(c.query(
            "SELECT s.amount::text FROM bank.card_settlements s \
              WHERE s.authorization_id = $1::text::uuid AND s.sequence = 0 AND s.kind = 'capture' AND s.status = 'settled' \
                AND NOT EXISTS (SELECT 1 FROM bank.card_settlements r WHERE r.authorization_id = s.authorization_id AND r.sequence = 1)",
            &[&authorization.id],
        )
        .map_err(|e| pg(&e))?
        .first()
        .map(|r| r.get(0)))
    })?;
    let Some(raw) = captured else {
        return Ok(None);
    };
    let remainder = authorization.amount - parse_amount(&raw).map_err(Refusal::Other)?;
    if remainder <= Amount::ZERO {
        return Ok(None);
    }
    let done = settlement(m, authorization, 1, "reversal", remainder, || {
        post_withdraw(m, "withdrawReverse", card, &authorization.id, remainder)
    });
    let (outcome, ledger_tx_id, reason) = match done {
        Ok(tx) => ("settled", Some(tx), None),
        Err(e) => ("failed", None, Some(super::reason_of(&e))),
    };
    Ok(Some(ResumedRow {
        sequence: 1,
        kind: "reversal".to_owned(),
        amount: remainder,
        outcome,
        ledger_tx_id,
        partner_ref: None,
        reason,
    }))
}

pub fn apply_round_up(
    m: &Moves<'_>,
    card: &Card,
    authorization: &Auth,
    captured: Amount,
    partner_held: bool,
) -> RoundUpOutcome {
    let Some(hook) = m.round_up else {
        return RoundUpOutcome::None;
    };
    let cap = Capture {
        user_id: &card.user_id,
        asset_id: &card.asset_id,
        authorization_id: &authorization.id,
        captured,
        partner_held,
    };
    hook(&cap).unwrap_or_else(|e| RoundUpOutcome::Refused {
        amount: Amount::ZERO,
        reason: code_of(&e)
            .unwrap_or("bank.auto_invest_run_failed")
            .to_owned(),
    })
}

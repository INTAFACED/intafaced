use postgres::GenericClient;
use postgres::error::SqlState;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::{Deps, Wiring};
use crate::earn::{definite_refusal, ms};
use crate::errors::Refusal;
use crate::partner::{AccountRef, MoveRequest, refuse};
use crate::spaces::space::{self, at, owner_list_limit, pg, with};
use crate::transfers::moves::{
    bank_transfer_key, booked_matches, custody_mismatch, find_primary, post_bank_transfer,
    post_refusal, resolve_for_credit, resolve_for_debit,
};

pub const DISABLED: &str = "bank.auto_invest_disabled";
pub const RUN_FAILED: &str = "bank.auto_invest_run_failed";
pub const NO_SPARE: &str = "bank.auto_invest_no_spare";
pub const OUTCOME_UNKNOWN: &str = "bank.ledger_outcome_unknown";

pub fn policy(w: &Wiring) -> Json {
    Json::obj([("enabled", Json::Bool(w.enabled))])
}

pub fn list_limit(limit: Option<f64>) -> Result<i64, Refusal> {
    owner_list_limit(
        limit,
        "bank.auto_invest_list_limit_unset",
        "autoInvest.list",
    )
}

pub fn spare_change(captured: Amount, granularity: Amount) -> Amount {
    if granularity <= Amount::ZERO || captured <= Amount::ZERO {
        return Amount::ZERO;
    }
    let rem = captured % granularity;
    if rem == Amount::ZERO {
        Amount::ZERO
    } else {
        granularity - rem
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    pub id: String,
    pub user_id: String,
    pub kind: String,
    pub asset_id: String,
    pub target_space_id: Option<String>,
    pub amount: Option<Amount>,
    pub status: String,
    pub created_at: Instant,
}

fn rule_cols() -> String {
    format!(
        "id::text, user_id, kind::text, asset_id, target_space_id::text, amount::text, status::text, {}",
        ms("created_at")
    )
}

impl Rule {
    fn from_row(r: &postgres::Row) -> Result<Rule, Refusal> {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
        Ok(Rule {
            id: s(0)?,
            user_id: s(1)?,
            kind: s(2)?,
            asset_id: s(3)?,
            target_space_id: o(4)?,
            amount: o(5)?
                .map(|a| parse_amount(&a))
                .transpose()
                .map_err(Refusal::Other)?,
            status: s(6)?,
            created_at: Instant(r.try_get(7).map_err(|e| pg(&e))?),
        })
    }

    pub fn json(&self) -> Json {
        Json::obj([
            ("id", Json::str(self.id.clone())),
            ("kind", Json::str(self.kind.clone())),
            ("assetId", Json::str(self.asset_id.clone())),
            (
                "targetSpaceId",
                self.target_space_id.clone().map_or(Json::Null, Json::str),
            ),
            (
                "amount",
                self.amount
                    .map_or(Json::Null, |a| Json::str(format_amount(a))),
            ),
            ("status", Json::str(self.status.clone())),
            ("createdAt", Json::str(self.created_at.iso())),
        ])
    }
}

fn insert_rule(
    c: &mut impl GenericClient,
    sql: &str,
    params: &[&(dyn postgres::types::ToSql + Sync)],
) -> Result<Rule, Refusal> {
    let rows = c
        .query(&format!("{sql} RETURNING {}", rule_cols()), params)
        .map_err(|e| {
            if e.code() == Some(&SqlState::UNIQUE_VIOLATION) {
                refuse(
                    "bank.auto_invest_roundup_exists",
                    "An active card round-up already exists for this asset — pause or cancel it first",
                )
            } else {
                pg(&e)
            }
        })?;
    rows.first()
        .map(Rule::from_row)
        .transpose()?
        .ok_or_else(|| Refusal::Other("auto_invest_rules insert returned no row".to_owned()))
}

pub struct RoundUpAsk<'a> {
    pub user_id: &'a str,
    pub asset_id: &'a str,
    pub granularity: Amount,
    pub target_space_id: &'a str,
}

pub fn create_round_up(d: &Deps<'_>, ask: &RoundUpAsk<'_>) -> Result<Rule, Refusal> {
    if ask.granularity <= Amount::ZERO {
        return Err(refuse(
            "bank.auto_invest_invalid_threshold",
            "A card round-up needs a positive granularity",
        ));
    }
    with(d.store(), |c| {
        own_target_space(c, ask.user_id, ask.target_space_id, ask.asset_id)?;
        space::ensure_primary(c, ask.user_id, ask.asset_id)?;
        insert_rule(
            c,
            "INSERT INTO bank.auto_invest_rules (user_id, kind, asset_id, target_space_id, amount, status) \
             VALUES ($1, 'card_roundup', $2, $3::text::uuid, $4::text::numeric, 'active')",
            &[
                &ask.user_id,
                &ask.asset_id,
                &ask.target_space_id,
                &format_amount(ask.granularity),
            ],
        )
    })
}

fn own_target_space(
    c: &mut impl GenericClient,
    user_id: &str,
    space_id: &str,
    asset_id: &str,
) -> Result<(), Refusal> {
    let s = space::get(c, space_id)?;
    if s.user_id != user_id {
        return Err(space::not_found(space_id));
    }
    if s.kind != "named" {
        return Err(refuse(
            "bank.auto_invest_target_invalid",
            "Spare change comes from the account itself, so it cannot go back into it",
        ));
    }
    if s.archived_at.is_some() {
        return Err(space::archived(&s.name));
    }
    if s.asset_id != asset_id {
        return Err(refuse(
            "bank.asset_mismatch",
            format!(
                "Round-up asset {asset_id} does not match space asset {}",
                s.asset_id
            ),
        ));
    }
    Ok(())
}

pub fn list(
    d: &Deps<'_>,
    user_id: &str,
    limit: Option<f64>,
    target_space_id: Option<&str>,
) -> Result<Vec<Rule>, Refusal> {
    let page = list_limit(limit)?;
    with(d.store(), |c| {
        let rows = c
            .query(
                &format!(
                    "SELECT {} FROM bank.auto_invest_rules WHERE user_id = $1 AND kind = 'card_roundup' \
                     AND ($2::text::uuid IS NULL OR target_space_id = $2::text::uuid) \
                     ORDER BY created_at DESC LIMIT $3",
                    rule_cols()
                ),
                &[&user_id, &target_space_id, &page],
            )
            .map_err(|e| pg(&e))?;
        rows.iter().map(Rule::from_row).collect()
    })
}

pub fn get(d: &Deps<'_>, rule_id: &str) -> Result<Rule, Refusal> {
    with(d.store(), |c| {
        let rows = c
            .query(
                &format!(
                    "SELECT {} FROM bank.auto_invest_rules WHERE id = $1::text::uuid",
                    rule_cols()
                ),
                &[&rule_id],
            )
            .map_err(|e| pg(&e))?;
        rows.first()
            .map(Rule::from_row)
            .transpose()?
            .ok_or_else(|| {
                refuse(
                    "bank.auto_invest_not_found",
                    format!("Auto-invest rule {rule_id} not found"),
                )
            })
    })
}

pub fn cancel(d: &Deps<'_>, rule_id: &str) -> Result<(), Refusal> {
    let done = with(d.store(), |c| {
        c.execute(
            "UPDATE bank.auto_invest_rules SET status = 'cancelled', updated_at = now() \
             WHERE id = $1::text::uuid AND status IN ('active', 'paused')",
            &[&rule_id],
        )
        .map_err(|e| pg(&e))
    })?;
    if done == 0 {
        return Err(refuse(
            "bank.auto_invest_inactive",
            format!("Auto-invest rule {rule_id} is not cancellable"),
        ));
    }
    Ok(())
}

fn definite_code(r: &Refusal) -> Option<String> {
    match r {
        Refusal::Bank(e) => Some(e.row.code.to_owned()),
        Refusal::Trpc(t) if t.cause.as_deref().is_some_and(definite_ledger) => t.cause.clone(),
        _ => None,
    }
}

fn claim(
    c: &mut impl GenericClient,
    rule_id: &str,
    client_run_id: &str,
    amount: Amount,
) -> Result<Option<String>, Refusal> {
    let rows = c
        .query(
            "INSERT INTO bank.auto_invest_runs (rule_id, client_run_id, status, amount) \
             VALUES ($1::text::uuid, $2, 'pending', $3::text::numeric) \
             ON CONFLICT (rule_id, client_run_id) DO NOTHING RETURNING id::text",
            &[&rule_id, &client_run_id, &format_amount(amount)],
        )
        .map_err(|e| pg(&e))?;
    Ok(rows.first().map(|r| r.get(0)))
}

fn record_skipped(
    c: &mut impl GenericClient,
    rule_id: &str,
    client_run_id: &str,
    reason: &str,
) -> Result<(), Refusal> {
    c.execute(
        "INSERT INTO bank.auto_invest_runs (rule_id, client_run_id, status, amount, rejection_code, settled_at) \
         VALUES ($1::text::uuid, $2, 'skipped', NULL, $3, now()) ON CONFLICT (rule_id, client_run_id) DO NOTHING",
        &[&rule_id, &client_run_id, &reason],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

fn reject(
    c: &mut impl GenericClient,
    run_id: &str,
    code: &str,
    now: Instant,
) -> Result<(), Refusal> {
    c.execute(
        &format!(
            "UPDATE bank.auto_invest_runs SET status = 'rejected', rejection_code = $2, settled_at = {} \
             WHERE id = $1::text::uuid AND status IN ('pending', 'rejected')",
            at("$3")
        ),
        &[&run_id, &code, &now.0],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

fn definite_ledger(code: &str) -> bool {
    definite_refusal(&crate::spaces::ports::PostFailure::Coded {
        code: code.to_owned(),
        message: String::new(),
        attempts: 1,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RoundUpOutcome {
    None,
    Skipped {
        amount: Amount,
        reason: String,
    },
    SettledSpace {
        amount: Amount,
        space_id: String,
        ledger_tx_id: String,
    },
    SettledPartner {
        amount: Amount,
        space_id: String,
        partner_move_id: String,
    },
    Refused {
        amount: Amount,
        reason: String,
    },
}

impl RoundUpOutcome {
    pub fn status(&self) -> &'static str {
        match self {
            RoundUpOutcome::None => "none",
            RoundUpOutcome::Skipped { .. } => "skipped",
            RoundUpOutcome::SettledSpace { .. } | RoundUpOutcome::SettledPartner { .. } => {
                "settled"
            }
            RoundUpOutcome::Refused { .. } => "refused",
        }
    }

    pub fn amount(&self) -> Amount {
        match self {
            RoundUpOutcome::None => Amount::ZERO,
            RoundUpOutcome::Skipped { amount, .. }
            | RoundUpOutcome::SettledSpace { amount, .. }
            | RoundUpOutcome::SettledPartner { amount, .. }
            | RoundUpOutcome::Refused { amount, .. } => *amount,
        }
    }
}

pub struct Capture<'a> {
    pub user_id: &'a str,
    pub asset_id: &'a str,
    pub authorization_id: &'a str,
    pub captured: Amount,
    pub partner_held: bool,
}

pub fn apply_round_up(d: &Deps<'_>, cap: &Capture<'_>) -> Result<RoundUpOutcome, Refusal> {
    if !d.w.auto_invest.enabled {
        return Ok(RoundUpOutcome::Skipped {
            amount: Amount::ZERO,
            reason: DISABLED.to_owned(),
        });
    }
    let rule = with(d.store(), |c| {
        let rows = c
            .query(
                &format!(
                    "SELECT {} FROM bank.auto_invest_rules WHERE user_id = $1 AND asset_id = $2 \
                     AND kind = 'card_roundup' AND status = 'active' ORDER BY created_at ASC LIMIT 1",
                    rule_cols()
                ),
                &[&cap.user_id, &cap.asset_id],
            )
            .map_err(|e| pg(&e))?;
        rows.first().map(Rule::from_row).transpose()
    })?;
    let Some(rule) = rule else {
        return Ok(RoundUpOutcome::None);
    };
    let spare = spare_change(cap.captured, rule.amount.unwrap_or_default());
    let client_run_id = format!("roundup:{}:{}", rule.id, cap.authorization_id);
    if spare <= Amount::ZERO {
        with(d.store(), |c| {
            record_skipped(c, &rule.id, &client_run_id, NO_SPARE)
        })?;
        return Ok(RoundUpOutcome::Skipped {
            amount: Amount::ZERO,
            reason: NO_SPARE.to_owned(),
        });
    }
    let claimed = with(d.store(), |c| claim(c, &rule.id, &client_run_id, spare))?;
    let run_id = match claimed {
        Some(id) => id,
        None => {
            let prior = with(d.store(), |c| {
                let rows = c
                    .query(
                        "SELECT id::text, status::text, ledger_tx_id, partner_move_id FROM bank.auto_invest_runs \
                         WHERE rule_id = $1::text::uuid AND client_run_id = $2",
                        &[&rule.id, &client_run_id],
                    )
                    .map_err(|e| pg(&e))?;
                Ok(rows.first().map(|r| {
                    (
                        r.get::<_, String>(0),
                        r.get::<_, String>(1),
                        r.get::<_, Option<String>>(2),
                        r.get::<_, Option<String>>(3),
                    )
                }))
            })?;
            match prior {
                Some((_, status, Some(tx), _))
                    if status == "settled" && rule.target_space_id.is_some() =>
                {
                    return Ok(RoundUpOutcome::SettledSpace {
                        amount: spare,
                        space_id: rule.target_space_id.clone().unwrap_or_default(),
                        ledger_tx_id: tx,
                    });
                }
                Some((_, status, _, Some(mv)))
                    if status == "settled" && rule.target_space_id.is_some() =>
                {
                    return Ok(RoundUpOutcome::SettledPartner {
                        amount: spare,
                        space_id: rule.target_space_id.clone().unwrap_or_default(),
                        partner_move_id: mv,
                    });
                }
                Some((id, status, ..)) if status == "pending" || status == "rejected" => id,
                _ => {
                    return Ok(RoundUpOutcome::Skipped {
                        amount: spare,
                        reason: RUN_FAILED.to_owned(),
                    });
                }
            }
        }
    };
    let now = d.now();
    if let Some(space_id) = rule.target_space_id.as_deref() {
        return round_up_into_space(
            d,
            &rule,
            space_id,
            &run_id,
            &client_run_id,
            spare,
            cap.partner_held,
        );
    }
    with(d.store(), |c| {
        reject(c, &run_id, "bank.space_not_found", now)
    })?;
    Ok(RoundUpOutcome::Refused {
        amount: spare,
        reason: "bank.space_not_found".to_owned(),
    })
}

fn round_up_into_space(
    d: &Deps<'_>,
    rule: &Rule,
    space_id: &str,
    run_id: &str,
    transfer_id: &str,
    spare: Amount,
    card_partner_held: bool,
) -> Result<RoundUpOutcome, Refusal> {
    let now = d.now();
    match move_into_space(
        d,
        rule,
        space_id,
        run_id,
        transfer_id,
        spare,
        card_partner_held,
    ) {
        Ok(out) => Ok(out),
        Err(r) => match definite_code(&r) {
            None => Ok(RoundUpOutcome::Refused {
                amount: spare,
                reason: OUTCOME_UNKNOWN.to_owned(),
            }),
            Some(code) => {
                with(d.store(), |c| reject(c, run_id, &code, now))?;
                Ok(RoundUpOutcome::Refused {
                    amount: spare,
                    reason: code,
                })
            }
        },
    }
}

fn move_into_space(
    d: &Deps<'_>,
    rule: &Rule,
    space_id: &str,
    run_id: &str,
    transfer_id: &str,
    spare: Amount,
    card_partner_held: bool,
) -> Result<RoundUpOutcome, Refusal> {
    let now = d.now();
    let partner = d.t.custody.bank_for(&rule.user_id);
    if card_partner_held != partner.is_some() {
        return Err(custody_mismatch());
    }
    let primary = with(d.store(), |c| {
        find_primary(c, &rule.user_id, &rule.asset_id)
    })?
    .ok_or_else(|| {
        refuse(
            "bank.space_not_found",
            format!("No {} account to round up from", rule.asset_id),
        )
    })?;
    let from = with(d.store(), |c| resolve_for_debit(c, &primary.id, now))?;
    let to = with(d.store(), |c| {
        resolve_for_credit(d.t, c, space_id, Some(&rule.user_id), None)
    })?;
    if to.user_id != rule.user_id || to.kind != "named" {
        return Err(space::not_found(space_id));
    }
    if to.asset_id != rule.asset_id {
        return Err(refuse(
            "bank.asset_mismatch",
            format!(
                "Round-up asset {} does not match space asset {}",
                rule.asset_id, to.asset_id
            ),
        ));
    }
    if let Some(p) = partner {
        return round_up_at_partner(
            d,
            &p,
            run_id,
            transfer_id,
            space_id,
            from.partner_account(),
            to.partner_account(),
            spare,
        );
    }
    if d.t.partner.custody_layer != "on" {
        return Err(refuse(
            "bank.no_partner_bank",
            "No banking partner holds this money, and INTAFACED holds no customer money, so nothing was moved.",
        ));
    }
    let from_account = from.ledger_account();
    let to_account = to.ledger_account();
    let tx = post_bank_transfer(
        d.t,
        transfer_id,
        0,
        &from_account,
        &to_account,
        spare,
        "own",
    )
    .map_err(|f| {
        if f.insufficient() {
            post_refusal(&f)
        } else if f.code().is_some_and(definite_ledger) {
            refuse_ledger(f.code().unwrap_or_default())
        } else {
            Refusal::Other(format!("svc-ledger post failed: {}", f.message()))
        }
    })?;
    if !booked_matches(d.t, &tx, &from_account, &to_account, spare)? {
        return Ok(RoundUpOutcome::Refused {
            amount: spare,
            reason: OUTCOME_UNKNOWN.to_owned(),
        });
    }
    with(d.store(), |c| {
        c.execute(
            &format!(
                "UPDATE bank.auto_invest_runs SET status = 'settled', ledger_tx_id = $2, rejection_code = NULL, \
                 settled_at = {} WHERE id = $1::text::uuid",
                at("$3")
            ),
            &[&run_id, &tx.id, &now.0],
        )
        .map_err(|e| pg(&e))
    })?;
    Ok(RoundUpOutcome::SettledSpace {
        amount: spare,
        space_id: space_id.to_owned(),
        ledger_tx_id: tx.id,
    })
}

fn refuse_ledger(code: &str) -> Refusal {
    Refusal::Trpc(service_kit::trpc::TrpcError::caused(
        "BAD_REQUEST",
        format!("svc-ledger refused: {code}"),
        code,
    ))
}

#[allow(clippy::too_many_arguments, reason = "one move's facts, each named")]
fn round_up_at_partner(
    d: &Deps<'_>,
    partner: &crate::partner::custody::Held<'_>,
    run_id: &str,
    transfer_id: &str,
    space_id: &str,
    from: AccountRef,
    to: AccountRef,
    spare: Amount,
) -> Result<RoundUpOutcome, Refusal> {
    let key = bank_transfer_key("own", transfer_id, 0);
    let moved = match partner.move_by_key(&key) {
        Some(m) => m,
        None => partner.move_(
            &MoveRequest {
                key,
                from: from.clone(),
                to: to.clone(),
                amount: spare,
                payees: None,
            },
            d.now(),
        )?,
    };
    if moved.from != from || moved.to != to || moved.amount != spare {
        return Ok(RoundUpOutcome::Refused {
            amount: spare,
            reason: OUTCOME_UNKNOWN.to_owned(),
        });
    }
    with(d.store(), |c| {
        c.execute(
            &format!(
                "UPDATE bank.auto_invest_runs SET status = 'settled', partner_move_id = $2, rejection_code = NULL, \
                 settled_at = {} WHERE id = $1::text::uuid",
                at("$3")
            ),
            &[&run_id, &moved.id, &d.now().0],
        )
        .map_err(|e| pg(&e))
    })?;
    Ok(RoundUpOutcome::SettledPartner {
        amount: spare,
        space_id: space_id.to_owned(),
        partner_move_id: moved.id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn amt(s: &str) -> Amount {
        parse_amount(s).unwrap_or_default()
    }

    #[test]
    fn spare_change_rounds_4_30_to_the_next_1_00_as_0_70() {
        assert_eq!(format_amount(spare_change(amt("4.30"), amt("1"))), "0.7");
    }

    #[test]
    fn spare_change_of_an_exact_multiple_is_zero_nothing_to_sweep() {
        assert_eq!(spare_change(amt("5"), amt("1")), Amount::ZERO);
    }

    #[test]
    fn spare_change_with_a_non_positive_granularity_is_zero_rather_than_inventing_a_unit() {
        assert_eq!(spare_change(amt("4.30"), Amount::ZERO), Amount::ZERO);
    }

    #[test]
    fn every_code_the_part_refuses_with_is_a_bank_error_code() {
        for code in [
            DISABLED,
            RUN_FAILED,
            "bank.auto_invest_not_found",
            "bank.auto_invest_inactive",
            "bank.auto_invest_invalid_threshold",
            "bank.auto_invest_roundup_exists",
            "bank.auto_invest_target_invalid",
            "bank.auto_invest_list_limit_unset",
            "bank.not_owner",
            "bank.asset_mismatch",
            "bank.no_partner_bank",
            "bank.partner_custody_mismatch",
        ] {
            assert!(
                matches!(refuse(code, "m"), Refusal::Bank(_)),
                "{code} is no BankError code"
            );
        }
    }
}

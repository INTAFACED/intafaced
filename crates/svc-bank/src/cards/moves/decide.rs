use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, js_trim, parse_amount};

use super::partner_book;
use super::{Auth, Moves, custody_guard, held_by, post_refusal, read_by_ref, reread, tell_issuer};
use crate::cards::Card;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::ports::LedgerAccount;
use crate::spaces::space::{pg, with};

#[derive(Debug, Clone, Default)]
pub struct Ask {
    pub card_id: String,
    pub authorization_ref: String,
    pub amount: Amount,
    pub merchant_category: Option<String>,
    pub merchant: Option<String>,
    pub merchant_country: Option<String>,
    pub channel: Option<String>,
    pub recurring: bool,
}

fn channel_open(card: &Card, channel: &str) -> bool {
    match channel {
        "online" => card.online,
        "contactless" => card.contactless,
        "atm" => card.atm,
        "foreign" => card.abroad,
        _ => true,
    }
}

fn approved_spend(
    m: &Moves<'_>,
    card_id: &str,
    unit: &str,
    channel: Option<&str>,
) -> Result<Amount, Refusal> {
    let now_ms = m.now().0;
    let total: String = with(m.store(), |c| {
        Ok(c.query_one(
            "SELECT COALESCE(SUM(a.amount), 0)::text \
               FROM bank.card_authorizations a \
              WHERE card_id = $1::text::uuid AND decision = 'approved' AND status <> 'rejected' \
                AND decided_at >= (date_trunc($2, to_timestamp($3::int8 / 1000.0) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') \
                AND ($4::text IS NULL OR channel = $4)",
            &[&card_id, &unit, &now_ms, &channel],
        )
        .map_err(|e| pg(&e))?
        .get(0))
    })?;
    parse_amount(&total).map_err(Refusal::Other)
}

/// A block the cardholder set, a live programme rule, a challenge policy, or an order that pays from another asset
/// first: the code that applied them is gone, so the card declines and never passes one by in silence.
fn has_a_rule_nobody_applies(m: &Moves<'_>, card: &Card) -> Result<bool, Refusal> {
    with(m.store(), |c| {
        Ok(c.query_one(
            "SELECT EXISTS (SELECT 1 FROM bank.card_controls WHERE card_id = $1::text::uuid AND lifted_at IS NULL) \
                 OR EXISTS (SELECT 1 FROM bank.card_programme_rules WHERE state = 'active') \
                 OR EXISTS (SELECT 1 FROM bank.card_programme_settings WHERE key = 'threeds') \
                 OR EXISTS (SELECT 1 FROM bank.card_pay_from_orders WHERE user_id = $2 AND asset_ids[1] <> $3)",
            &[&card.id, &card.user_id, &card.asset_id],
        )
        .map_err(|e| pg(&e))?
        .get(0))
    })
}

fn decline_reason(
    m: &Moves<'_>,
    card: &Card,
    amount: Amount,
    channel: &str,
    partner_available: Option<Amount>,
) -> Result<Option<&'static str>, Refusal> {
    // A card that settles in another asset, or that is good for a number of payments, needs code that is not here.
    let unserved = card.settlement_asset_id != card.asset_id
        || card.uses_allowed.is_some()
        || has_a_rule_nobody_applies(m, card)?;
    if card.status != "active" || card.inactive() || unserved {
        return Ok(Some("bank.card_not_active"));
    }
    if amount > card.per_authorization_limit {
        return Ok(Some("bank.card_limit_exceeded"));
    }
    if !channel_open(card, channel) {
        return Ok(Some("bank.card_channel_off"));
    }
    if let Some(limit) = card.daily_limit
        && approved_spend(m, &card.id, "day", None)? + amount > limit
    {
        return Ok(Some("bank.card_daily_limit_exceeded"));
    }
    if let Some(limit) = card.monthly_limit
        && approved_spend(m, &card.id, "month", None)? + amount > limit
    {
        return Ok(Some("bank.card_monthly_limit_exceeded"));
    }
    if channel == "atm"
        && let Some(limit) = card.cash_limit
        && approved_spend(m, &card.id, "day", Some("atm"))? + amount > limit
    {
        return Ok(Some("bank.card_cash_limit_exceeded"));
    }
    if let Some(available) = partner_available {
        return Ok((available < amount).then_some("bank.card_partner_insufficient_funds"));
    }
    let balance =
        m.d.t
            .ledger
            .balance(&LedgerAccount::user_available(
                &card.user_id,
                &card.asset_id,
            ))
            .map_err(Refusal::Other)?;
    Ok((balance < amount).then_some("ledger.insufficient_funds"))
}

fn record_decision(
    m: &Moves<'_>,
    card: &Card,
    ask: &Ask,
    channel: &str,
    decline_code: Option<&'static str>,
    held_by: &'static str,
) -> Result<Auth, Refusal> {
    let merchant = ask
        .merchant
        .as_deref()
        .map(js_trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let country = ask
        .merchant_country
        .as_deref()
        .map(|s| js_trim(s).to_uppercase())
        .filter(|s| !s.is_empty());
    let (decision, status) = if decline_code.is_none() {
        ("approved", "pending")
    } else {
        ("declined", "rejected")
    };
    with(m.store(), |c| {
        c.execute(
            "INSERT INTO bank.card_authorizations (card_id, authorization_ref, amount, merchant_category, merchant, \
               merchant_country, channel, recurring, decision, decline_code, status, money_book) \
             VALUES ($1::text::uuid, $2, $3::text::numeric, $4, $5, $6, $7, $8, $9::text::bank.card_decision, $10, \
               $11::text::bank.loan_event_status, $12) \
             ON CONFLICT (card_id, authorization_ref) DO NOTHING",
            &[
                &card.id,
                &ask.authorization_ref,
                &format_amount(ask.amount),
                &ask.merchant_category,
                &merchant,
                &country,
                &channel,
                &ask.recurring,
                &decision,
                &decline_code,
                &status,
                &held_by,
            ],
        )
        .map_err(|e| pg(&e))
    })?;
    reread(m, card, &ask.authorization_ref)
}

pub(super) fn decline_claimed(
    m: &Moves<'_>,
    card: &Card,
    claimed: &Auth,
    reason: &str,
    only_pending: bool,
) -> Result<Auth, Refusal> {
    with(m.store(), |c| {
        c.execute(
            &format!(
                "UPDATE bank.card_authorizations SET decision = 'declined', decline_code = $2, status = 'rejected' \
                  WHERE id = $1::text::uuid{}",
                if only_pending { " AND status = 'pending'" } else { "" }
            ),
            &[&claimed.id, &reason],
        )
        .map_err(|e| pg(&e))
    })?;
    let declined = reread(m, card, &claimed.authorization_ref)?;
    tell_issuer(m);
    Ok(declined)
}

fn commit_hold(m: &Moves<'_>, card: &Card, claimed: &Auth) -> Result<Auth, Refusal> {
    if claimed.held_by == "partner" {
        return super::partner::commit_partner_hold(m, card, claimed);
    }
    custody_guard(m)?;
    let input = Json::obj([
        ("userId", Json::str(card.user_id.clone())),
        ("assetId", Json::str(card.asset_id.clone())),
        ("amount", Json::str(format_amount(claimed.amount))),
        ("rail", Json::str(card.issuer.clone())),
        ("withdrawalId", Json::str(claimed.id.clone())),
    ]);
    match m.d.t.ledger.post_recipe(
        "withdrawHold",
        &input,
        &format!("withdraw.hold:{}", claimed.id),
    ) {
        Ok(tx) => {
            with(m.store(), |c| {
                c.execute(
                    "UPDATE bank.card_authorizations SET status = 'settled', hold_ledger_tx_id = $2, settled_at = now() \
                      WHERE id = $1::text::uuid",
                    &[&claimed.id, &tx.id],
                )
                .map_err(|e| pg(&e))
            })?;
        }
        Err(f) if f.insufficient() => {
            return decline_claimed(m, card, claimed, "ledger.insufficient_funds", false);
        }
        Err(f) => return Err(post_refusal(&f)),
    }
    let approved = reread(m, card, &claimed.authorization_ref)?;
    tell_issuer(m);
    Ok(approved)
}

pub fn authorize(m: &Moves<'_>, ask: &Ask) -> Result<Auth, Refusal> {
    m.d.assert_module_enabled()?;
    m.d.assert_issuer_may_mutate()?;
    let card = crate::cards::read_card(m.d, &ask.card_id)?;
    if let Some(already) = read_by_ref(m, &card.id, &ask.authorization_ref)? {
        let stranded = already.decision == "approved"
            && already.status == "pending"
            && if already.held_by == "partner" {
                already.partner_hold_ref.is_none()
            } else {
                already.hold_ledger_tx_id.is_none()
            };
        if !stranded {
            return Ok(already);
        }
        return commit_hold(m, &card, &already);
    }
    let held_by = held_by(m, &card.user_id);
    if held_by == "none" {
        return Err(refuse(
            "bank.partner_unset",
            "No partner is set to hold this money, and INTAFACED holds no customer money (the custodial layer is off). Nothing was sent or changed.",
        ));
    }
    let partner_available = if held_by == "partner" {
        Some(super::partner::partner_available(m, &card)?)
    } else {
        None
    };
    let channel = ask.channel.as_deref().unwrap_or("card-present");
    let decline = decline_reason(m, &card, ask.amount, channel, partner_available)?;
    let claimed = record_decision(m, &card, ask, channel, decline, held_by)?;
    if claimed.decision == "declined" {
        tell_issuer(m);
        return Ok(claimed);
    }
    commit_hold(m, &card, &claimed)
}

pub(super) const PARTNER_NOT_ASKED: [&str; 3] = [
    "bank.posting_frozen",
    "bank.partner_stopped",
    "bank.partner_stop_unreadable",
];

pub(super) fn not_asked(e: &partner_book::PartnerErr) -> bool {
    matches!(e, partner_book::PartnerErr::Other(r) if super::code_of(r).is_some_and(|c| PARTNER_NOT_ASKED.contains(&c)))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
}

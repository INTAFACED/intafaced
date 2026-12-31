use service_kit::money::{Amount, format_amount, js_trim, parse_amount};

use super::partner::{commit_partner_hold, partner_available};
use super::partner_book;
use super::{Auth, Moves, read_by_ref, reread, tell_issuer};
use crate::cards::Card;
use crate::errors::Refusal;
use crate::partner::{money_held_by, refuse};
use crate::spaces::space::{pg, with};
use crate::transfers::no_partner_bank;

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

pub(crate) fn approved_spend(
    m: &Moves<'_>,
    card_id: &str,
    unit: &str,
    channel: Option<&str>,
) -> Result<Amount, Refusal> {
    let now_ms = m.now().0;
    let total: String = with(m.store(), |c| {
        Ok(c.query_one(
            "SELECT (COALESCE(SUM(a.amount), 0) + COALESCE((SELECT sum(n.held::numeric+n.charged+n.excess+n.standby) * 0.01 FROM bank.purchase_status n \
                WHERE n.card_id = $1::text::uuid AND $4::text IS NULL \
                AND n.started_at >= (date_trunc($2, to_timestamp($3::int8 / 1000.0) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')),0))::text \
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

pub(crate) fn decline_reason(
    m: &Moves<'_>,
    card: &Card,
    amount: Amount,
    channel: &str,
    partner_available: Amount,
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
    Ok((partner_available < amount).then_some("bank.card_partner_insufficient_funds"))
}

fn record_decision(
    m: &Moves<'_>,
    card: &Card,
    ask: &Ask,
    channel: &str,
    decline_code: Option<&'static str>,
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
               $11::text::bank.loan_event_status, 'partner') \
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
) -> Result<Auth, Refusal> {
    with(m.store(), |c| {
        c.execute(
            "UPDATE bank.card_authorizations SET decision = 'declined', decline_code = $2, status = 'rejected' \
              WHERE id = $1::text::uuid AND status = 'pending'",
            &[&claimed.id, &reason],
        )
        .map_err(|e| pg(&e))
    })?;
    let declined = reread(m, card, &claimed.authorization_ref)?;
    tell_issuer(m);
    Ok(declined)
}

pub fn authorize(m: &Moves<'_>, ask: &Ask) -> Result<Auth, Refusal> {
    m.d.assert_module_enabled()?;
    m.d.assert_issuer_may_mutate()?;
    let id = crate::cards::read_card(m.d, &ask.card_id)?.id;
    crate::locks::with_lock(m.store(), "card-notice", &id, || decide_locked(m, ask))
}

fn decide_locked(m: &Moves<'_>, ask: &Ask) -> Result<Auth, Refusal> {
    let card = crate::cards::read_card(m.d, &ask.card_id)?;
    if let Some(already) = read_by_ref(m, &card.id, &ask.authorization_ref)? {
        let stranded = already.decision == "approved"
            && already.status == "pending"
            && already.partner_hold_ref.is_none();
        if !stranded {
            return Ok(already);
        }
        if already.held_by != "partner" {
            return Err(no_partner_bank());
        }
        return commit_partner_hold(m, &card, &already);
    }
    if money_held_by(m.d.t.partner.partner.as_ref(), &card.user_id) != "partner" {
        return Err(refuse(
            "bank.partner_unset",
            "No partner is set to hold this money, and INTAFACED holds no customer money (the custodial layer is off). Nothing was sent or changed.",
        ));
    }
    let available = partner_available(m, &card)?;
    let channel = ask.channel.as_deref().unwrap_or("card-present");
    let decline = decline_reason(m, &card, ask.amount, channel, available)?
        .or_else(|| card.shop_refusal(ask.merchant.as_deref(), ask.merchant_category.as_deref()));
    let claimed = record_decision(m, &card, ask, channel, decline)?;
    if claimed.decision == "declined" {
        tell_issuer(m);
        return Ok(claimed);
    }
    commit_partner_hold(m, &card, &claimed)
}

pub(super) const PARTNER_NOT_ASKED: [&str; 10] = [
    // The door out of Spending said no before anything moved.
    "bank.account_frozen_self",
    "bank.security_locked",
    "bank.security_lock_unavailable",
    "bank.security_lock_unset",
    "bank.partner_insufficient_funds",
    "bank.partner_balance_not_known",
    "bank.partner_unavailable",
    "bank.posting_frozen",
    "bank.partner_stopped",
    "bank.partner_stop_unreadable",
];

pub(super) fn not_asked(e: &partner_book::PartnerErr) -> bool {
    matches!(e, partner_book::PartnerErr::Other(r) if super::code_of(r).is_some_and(|c| PARTNER_NOT_ASKED.contains(&c)))
}

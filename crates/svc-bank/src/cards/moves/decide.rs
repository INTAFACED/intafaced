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

pub(crate) fn channel_open(card: &Card, channel: &str) -> bool {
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
            "WITH window_start AS (
                 SELECT CASE WHEN $2::text = 'day'
                   THEN timestamptz 'epoch' + ($3::int8 - 86400000) * interval '1 millisecond'
                   ELSE (date_trunc($2, to_timestamp($3::int8 / 1000.0) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1 microsecond'
                 END AS cutoff
               )
               SELECT (COALESCE(SUM(a.amount), 0) + COALESCE((SELECT sum(n.held::numeric+n.charged+n.excess+n.standby) * 0.01 FROM bank.purchase_status n \
                WHERE n.card_id = $1::text::uuid AND $4::text IS NULL \
                AND n.started_at > (SELECT cutoff FROM window_start)),0))::text \
               FROM bank.card_authorizations a \
              WHERE card_id = $1::text::uuid AND decision = 'approved' AND status <> 'rejected' \
                AND decided_at > (SELECT cutoff FROM window_start) \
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
pub(crate) fn has_a_rule_nobody_applies(m: &Moves<'_>, card: &Card) -> Result<bool, Refusal> {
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
    Ok(crate::cards::room::of_card(m, card, channel, partner_available)?.refuses(amount))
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
    let card = crate::cards::read_card(m.d, &ask.card_id)?;
    m.d.with_card_lock(&card, |d| {
        decide_locked(
            &Moves {
                d,
                round_up: m.round_up,
            },
            ask,
        )
    })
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

pub(super) const PARTNER_NOT_ASKED: [&str; 11] = [
    // The door out of Spending said no before anything moved.
    crate::partner::door::OVER_THE_DAY,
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

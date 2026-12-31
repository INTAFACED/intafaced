//! Owner changes are applied to exactly the version shown in the card panel.
//! A pending checkout sees all the old limits or all the new ones.
use super::{
    CARD_COLS, Card, Deps,
    core::{amount_of, text},
    moves::{Moves, decide::approved_spend, decide::decline_reason},
    own,
    purpose::Purpose,
    step_up,
};
use crate::{
    door::Ctx,
    errors::Refusal,
    locks::with_lock,
    partner::{money_held_by, refuse},
    spaces::space::{pg, with},
};
use service_kit::{
    json::Json,
    money::{Amount, format_amount},
};

fn changed() -> Refusal {
    refuse(
        "bank.card_limit_exceeded",
        "Refresh your card and check the latest limits before saving.",
    )
}
pub(super) fn change(d: &Deps<'_>, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
    let who = ctx
        .principal
        .filter(|p| p.kid.is_none() && p.sub_account.is_none())
        .ok_or_else(changed)?;
    d.assert_module_enabled()?;
    d.assert_issuer_may_mutate()?;
    if step_up::enforced(d) || d.issuer().sim_partner().is_none() {
        return Err(changed());
    }
    let input = &ctx.input;
    let id = text(input, "cardId");
    let card = own(d, &who.user_id, id)?;
    let previous = input.get("previous");
    let old = Purpose::read(previous)?;
    let new = Purpose::read(input)?;
    let cap = amount_of(text(input, "perAuthorizationLimit"))?;
    let before = amount_of(text(previous, "perAuthorizationLimit"))?;
    if !card.simulated
        || card.issuer != "card-sim"
        || card.asset_id != "USDC"
        || new.name.is_none()
        || cap <= Amount::ZERO
        || cap.scaled() % 10_000_000_000_000_000 != 0
    {
        return Err(changed());
    }
    with_lock(d.store(), "card-notice", &card.id, || {
        with(d.store(), |c| {
            let row=c.query_opt(&format!("UPDATE bank.cards SET purpose=$3,only_merchant=$4,only_category=$5,per_authorization_limit=$6::text::numeric
            WHERE id=$1::text::uuid AND user_id=$2 AND simulated AND card_type='virtual' AND status IN ('active','frozen')
            AND purpose IS NOT DISTINCT FROM $7 AND only_merchant IS NOT DISTINCT FROM $8
            AND only_category IS NOT DISTINCT FROM $9 AND per_authorization_limit=$10::text::numeric RETURNING {CARD_COLS}"),
            &[&card.id,&who.user_id,&new.name,&new.merchant,&new.category,&format_amount(cap),&old.name,&old.merchant,&old.category,&format_amount(before)]).map_err(|e|pg(&e))?.ok_or_else(changed)?;
            Ok(Card::from_row(&row)?.view())
        })
    })
}

pub(super) fn capacity(d: &Deps<'_>, card: &Card) -> Result<Json, Refusal> {
    let Some(partner) = d.t.partner.partner.as_ref() else {
        return Ok(Json::Null);
    };
    if !card.simulated
        || card.issuer != "card-sim"
        || card.asset_id != "USDC"
        || money_held_by(Some(partner), &card.user_id) != "partner"
    {
        return Ok(Json::Null);
    }
    let (spending, held) = {
        let mut state = partner.lock();
        let Some(free) = state.card_available(&card.user_id, &card.asset_id, d.now()) else {
            return Ok(Json::Null);
        };
        let open = super::network::backing::open(&state.book, &card.user_id, &card.asset_id);
        (free, open.values().copied().sum::<Amount>())
    };
    let m = Moves { d, round_up: None };
    let limit = card.per_authorization_limit;
    let mut available = spending.min(limit);
    let mut reason = if spending <= limit {
        "spending"
    } else {
        "limit"
    };
    for (period, cap) in [("day", card.daily_limit), ("month", card.monthly_limit)] {
        if let Some(cap) = cap {
            let left = (cap - approved_spend(&m, &card.id, period, None)?).max(Amount::ZERO);
            if left < available {
                available = left;
                reason = period
            }
        }
    }
    if card.status == "frozen" {
        reason = "frozen";
        available = Amount::ZERO
    } else if card.status == "closed" {
        reason = "closed";
        available = Amount::ZERO
    } else if partner.switches(&card.user_id).card_decline == "unlisted"
        || decline_reason(&m, card, Amount::ZERO, "online", spending)?.is_some()
    {
        reason = "blocked";
        available = Amount::ZERO;
    }
    // A purchase is in whole cents. Do not round a fractional penny up.
    let cent = 10_000_000_000_000_000;
    available = Amount::from_scaled(available.max(Amount::ZERO).scaled() / cent * cent);
    Ok(Json::obj([
        ("available", Json::str(format_amount(available))),
        ("limit", Json::str(format_amount(limit))),
        ("spending", Json::str(format_amount(spending))),
        ("held", Json::str(format_amount(held))),
        ("reason", Json::str(reason)),
    ]))
}

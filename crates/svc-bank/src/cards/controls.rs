//! A stale edit can only reduce a ceiling or add a restriction.
//! A pending checkout sees all the old limits or all the new ones.
use super::{
    CARD_COLS, Card, Deps,
    core::{amount_of, text},
    moves::Moves,
    own,
    purpose::Purpose,
    room::{at_a_shop, in_cents},
    step_up,
};
use crate::{
    door::Ctx,
    errors::Refusal,
    locks::with_fresh_lock,
    partner::refuse,
    spaces::space::{pg, with},
};
use service_kit::{
    json::Json,
    money::{Amount, format_amount, parse_amount},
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
    if d.issuer().sim_partner().is_none() {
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
    // A narrowing edit never needs an outside answer. A stale edit cannot
    // widen the current limits, even if the old screen suggested otherwise.
    let needs_permission = cap > before
        || (old.merchant.is_some() && old.merchant != new.merchant)
        || (old.category.is_some() && old.category != new.category);
    let apply = |permission: Option<crate::partner::custody::Observed>| {
        let current = own(d, &who.user_id, id)?;
        let merchant = current.only_merchant.as_deref();
        let category = current.only_category.as_deref();
        let name = current.purpose.as_deref();
        let current_cap = current.per_authorization_limit;
        let same = name == old.name
            && merchant == old.merchant
            && category == old.category
            && current_cap == before;
        let widens = cap > current_cap
            || (merchant.is_some() && merchant != new.merchant)
            || (category.is_some() && category != new.category);
        // Preserve a newer restriction. A stale screen may only take away
        // permission, and only if its edit was also a reduction on that screen.
        if !same
            && (widens
                || cap > before
                || (cap == before && old.merchant == new.merchant && old.category == new.category)
                || (cap == current_cap && merchant == new.merchant && category == new.category)
                || (old.merchant.is_some() && old.merchant != new.merchant)
                || (old.category.is_some() && old.category != new.category))
        {
            return Err(changed());
        }
        if widens {
            if step_up::enforced(d) {
                return Err(refuse(
                    "bank.step_up_required",
                    "Confirm before increasing what this card can spend.",
                ));
            }
            crate::transfers::ports::assert_security_lock_open(
                permission.as_ref().ok_or_else(changed)?,
                &who.user_id,
                "a higher card limit",
            )?;
        }
        with(d.store(), |c| {
            let row=c.query_opt(&format!("UPDATE bank.cards SET purpose=$3,only_merchant=$4,only_category=$5,per_authorization_limit=$6::text::numeric
            WHERE id=$1::text::uuid AND user_id=$2 AND simulated AND card_type='virtual' AND status IN ('active','frozen') AND frozen_by IS DISTINCT FROM 'operator'
            AND purpose IS NOT DISTINCT FROM $7 AND only_merchant IS NOT DISTINCT FROM $8
            AND only_category IS NOT DISTINCT FROM $9 AND per_authorization_limit=$10::text::numeric RETURNING {CARD_COLS}"),
            &[&card.id,&who.user_id,&new.name,&new.merchant,&new.category,&format_amount(cap),&name,&merchant,&category,&format_amount(current_cap)]).map_err(|e|pg(&e))?.ok_or_else(changed)?;
            Ok(Card::from_row(&row)?.view())
        })
    };
    if needs_permission {
        with_fresh_lock(
            d.store(),
            "card-notice",
            &card.id,
            || d.t.custody.observe(&who.user_id),
            |observed| apply(Some(observed)),
        )
    } else {
        crate::locks::with_lock(d.store(), "card-notice", &card.id, || apply(None))
    }
}

// "Checking" is a reserved bill whose money cannot be seen in its pot.
// Read Spending and the pots together, including moves whose SQL receipt
// hasn't caught up. An order already sent is never waiting for Spending.
fn spending_and_bills(
    d: &Deps<'_>,
    card: &Card,
    partner: &crate::partner::TestPartner,
) -> Result<Option<(Amount, Amount)>, Refusal> {
    use crate::partner::{
        AccountRef,
        door::{BILL, TRANSFER},
    };
    let now = d.now();
    let through = now.0.saturating_add(31 * 86_400_000);
    let rows = with(d.store(), |c| {
        c.query(
            "SELECT id::text,amount::text FROM bank.dated_bills
         WHERE user_id=$1 AND stage IN ('waiting','reserved') AND sent_at IS NULL
         AND due_at <= timestamptz 'epoch' + $2::bigint * interval '1 millisecond'",
            &[&card.user_id, &through],
        )
        .map_err(|e| pg(&e))
    })?;
    let mut state = partner.lock();
    let Some(spending) = state.card_available(&card.user_id, &card.asset_id, now) else {
        return Ok(None);
    };
    let mut waiting = Amount::ZERO;
    for row in rows {
        let id: &str = row.get(0);
        if [BILL, TRANSFER].iter().any(|prefix| {
            let pot = AccountRef {
                space_id: Some(format!("{prefix}{id}")),
                ..AccountRef::main(&card.user_id, &card.asset_id)
            };
            state.book.amount(&pot) > Amount::ZERO
        }) || state.book.by_key(&format!("dated-bill:{id}:pay")).is_some()
        {
            continue;
        }
        let amount = parse_amount(row.get(1)).map_err(Refusal::Other)?;
        waiting = waiting
            .checked_add(amount)
            .ok_or_else(crate::partner::partner_down)?;
    }
    Ok(Some((spending, waiting)))
}

/// How much the next purchase in the card's own country could take, by the same rules that will decide it, and what a cent more would meet.
/// `held` is what the partner keeps back for this person's cards. `null`: nobody knows.
pub(super) fn capacity(d: &Deps<'_>, card: &Card, held: Option<&String>) -> Result<Json, Refusal> {
    let Some(partner) = d.t.partner.partner.as_ref() else {
        return Ok(Json::Null);
    };
    let bank = d.t.custody.bank_for(&card.user_id);
    let Some(bank) =
        bank.filter(|_| card.simulated && card.issuer == "card-sim" && card.asset_id == "USDC")
    else {
        return Ok(Json::Null);
    };
    let (Some((spending, waiting)), Some(held)) = (spending_and_bills(d, card, partner)?, held)
    else {
        return Ok(Json::Null);
    };
    let before = match bank.card_may_hold(&card.user_id) {
        Ok(()) => None,
        Err(Refusal::Bank(b)) => Some(b.row.code),
        Err(e) => return Err(e),
    };
    let m = Moves { d, round_up: None };
    let mut best: Option<(Amount, &'static str)> = None;
    // Nobody knows where a card without a country is at home, so every shop counts as abroad.
    let home = card.residence_country.is_some();
    for online in [true, false] {
        let mut room = at_a_shop(&m, card, partner, online, home, spending)?;
        if let Some(code) = before {
            room = room.then(code);
        }
        let most = room.most();
        // A way of paying that is off says less than what stops the one that is on.
        if best.is_none_or(|b| most.0 > b.0 || b.1 == "bank.card_channel_off") {
            best = Some(most);
        }
    }
    let (mut available, mut code) = best.unwrap_or((Amount::ZERO, "bank.card_not_active"));
    // What leaves the wallet counts too, where one limit holds for both: the hold asks the same at the till. Not said is not known.
    if available > Amount::ZERO {
        let Ok(left) = partner.smaller_room(&card.user_id, available, d.now()) else {
            return Ok(Json::Null);
        };
        if left < available {
            (available, code) = (in_cents(left), crate::partner::door::OVER_THE_DAY);
        }
    }
    Ok(Json::obj([
        ("available", Json::str(format_amount(available))),
        (
            "limit",
            Json::str(format_amount(card.per_authorization_limit)),
        ),
        ("spending", Json::str(format_amount(spending))),
        ("held", Json::str(held)),
        // A bill whose money isn't set aside yet. A purchase can still take it.
        ("waiting", Json::str(format_amount(waiting))),
        ("reason", Json::str(in_a_word(code))),
        ("code", Json::str(code)),
    ]))
}

fn in_a_word(code: &str) -> &'static str {
    match code {
        "bank.card_partner_insufficient_funds" => "spending",
        "bank.card_limit_exceeded" => "limit",
        "bank.card_daily_limit_exceeded" => "day",
        "bank.card_monthly_limit_exceeded" => "month",
        crate::partner::door::OVER_THE_DAY => "leaving",
        "bank.card_channel_off" => "channel",
        "bank.card_frozen" => "frozen",
        "bank.card_closed" => "closed",
        "bank.account_frozen_self" | "bank.security_locked" => "account",
        "bank.posting_frozen" | "bank.partner_stopped" => "paused",
        _ => "blocked",
    }
}

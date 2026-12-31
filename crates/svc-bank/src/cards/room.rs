//! What a card may take next. One list of rules, in one order, decides a purchase and says beforehand how much of one would go through,
//! so the figure a person reads and the answer at the till can't differ.
use service_kit::money::Amount;

use super::Card;
use super::moves::Moves;
use super::moves::decide::{approved_spend, channel_open, has_a_rule_nobody_applies};
use crate::errors::Refusal;
use crate::partner::{TestPartner, door::OVER_THE_DAY};

const CENT: i128 = 10_000_000_000_000_000;

/// What of it a purchase can take: whole cents, and never less than nothing.
pub(crate) fn in_cents(a: Amount) -> Amount {
    Amount::from_scaled(a.max(Amount::ZERO).scaled() / CENT * CENT)
}

/// The rules a purchase has to pass: up to how much each lets through, and what it says above that.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Room(Vec<(Amount, &'static str)>);

impl Room {
    /// The first rule that this amount doesn't pass.
    pub(crate) fn refuses(&self, amount: Amount) -> Option<&'static str> {
        self.0
            .iter()
            .find(|(up_to, _)| amount > *up_to)
            .map(|(_, code)| *code)
    }

    /// The most that passes them all, in whole cents, and the rule that a cent more would meet.
    pub(crate) fn most(&self) -> (Amount, &'static str) {
        self.0
            .iter()
            .map(|(up_to, code)| (in_cents(*up_to), *code))
            .reduce(|least, next| if next.0 < least.0 { next } else { least })
            .unwrap_or((Amount::ZERO, "bank.card_not_active"))
    }

    /// Something that is asked before all of them.
    fn behind(mut self, code: &'static str) -> Room {
        self.0.insert(0, (Amount::ZERO, code));
        self
    }

    /// Something that is asked once all of them have passed.
    pub(crate) fn then(mut self, code: &'static str) -> Room {
        self.0.push((Amount::ZERO, code));
        self
    }
}

/// The card's own rules, and what is free in Spending.
pub(crate) fn of_card(
    m: &Moves<'_>,
    card: &Card,
    channel: &str,
    free: Amount,
) -> Result<Room, Refusal> {
    rules_for(m, card, channel, Some(free))
}

// With a posted hold the partner has already debited both free Spending
// and the shared daily allowance. The card's own rules still apply.
fn rules_for(
    m: &Moves<'_>,
    card: &Card,
    channel: &str,
    free: Option<Amount>,
) -> Result<Room, Refusal> {
    let mut rules = Vec::new();
    // A card that settles in another asset, or that is good for a number of payments, needs code that is not here.
    let unserved = card.settlement_asset_id != card.asset_id
        || card.uses_allowed.is_some()
        || has_a_rule_nobody_applies(m, card)?;
    if card.status != "active" || card.inactive() || unserved {
        rules.push((Amount::ZERO, "bank.card_not_active"));
    }
    rules.push((card.per_authorization_limit, "bank.card_limit_exceeded"));
    if !channel_open(card, channel) {
        rules.push((Amount::ZERO, "bank.card_channel_off"));
    }
    let cash = (channel == "atm").then_some(card.cash_limit).flatten();
    for (limit, period, only, code) in [
        (
            card.daily_limit,
            "day",
            None,
            "bank.card_daily_limit_exceeded",
        ),
        (
            card.monthly_limit,
            "month",
            None,
            "bank.card_monthly_limit_exceeded",
        ),
        (cash, "day", Some("atm"), "bank.card_cash_limit_exceeded"),
    ] {
        if let Some(limit) = limit {
            rules.push((limit - approved_spend(m, &card.id, period, only)?, code));
        }
    }
    let Some(free) = free else {
        return Ok(Room(rules));
    };
    rules.push((free, "bank.card_partner_insufficient_funds"));
    // And what may leave Spending in a day, by the card and every other way together.
    if let Some(partner) = m.d.t.partner.partner.as_ref()
        && let Some(left) = partner
            .lock()
            .day_left(&card.user_id, &card.asset_id, m.now())?
    {
        rules.push((left, OVER_THE_DAY));
    }
    Ok(Room(rules))
}

/// Everything that a shop's request meets before the money is asked for. `home`: the shop is in the card's own country.
pub(crate) fn at_a_shop(
    m: &Moves<'_>,
    card: &Card,
    partner: &TestPartner,
    online: bool,
    home: bool,
    free: impl Into<Option<Amount>>,
) -> Result<Room, Refusal> {
    let channel = if online { "online" } else { "contactless" };
    let mut room = rules_for(m, card, channel, free.into())?;
    if partner.switches(&card.user_id).card_decline == "unlisted" {
        room = room.behind("unlisted");
    }
    if !card.abroad && !home {
        room = room.behind("bank.card_channel_off");
    }
    match card.status.as_str() {
        "frozen" if card.frozen_by.as_deref() == Some("operator") => {
            room = room.behind("bank.card_operator_frozen");
        }
        "frozen" => room = room.behind("bank.card_frozen"),
        "closed" => room = room.behind("bank.card_closed"),
        _ => {}
    }
    Ok(room)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn what_is_shown_goes_through_and_a_cent_more_is_refused_for_the_same_reason() {
        const CODES: [&str; 6] = ["a", "b", "c", "d", "e", "f"];
        let mut seed = 7_u64;
        let mut next = |n: u64| {
            seed = seed
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % n
        };
        let mut held = [0_u32; 3];
        for _ in 0..5_000 {
            let rules = CODES[..usize::try_from(next(6)).unwrap() + 1]
                .iter()
                .map(|code| {
                    // Below nothing, nothing, a handful of cents with odd fractions, and plenty.
                    let left = match next(6) {
                        0 => -i128::from(next(500)) * CENT,
                        1 => 0,
                        2 => i128::from(next(5)) * CENT + i128::from(next(3)) * (CENT / 3),
                        _ => i128::from(next(100_000)) * CENT,
                    };
                    (Amount::from_scaled(left), *code)
                })
                .collect();
            let room = Room(rules);
            let (most, why) = room.most();
            assert_eq!(most.scaled() % CENT, 0);
            if most > Amount::ZERO {
                held[0] += 1;
                assert_eq!(room.refuses(most), None, "{room:?}");
            } else {
                held[1] += 1;
            }
            let more = most.checked_add(Amount::from_scaled(CENT)).unwrap();
            assert_eq!(room.refuses(more), Some(why), "{room:?}");
            held[2] += u32::from(room.behind("first").most() == (Amount::ZERO, "first"));
        }
        assert!(
            held[0] > 500 && held[1] > 500 && held[2] == 5_000,
            "{held:?}"
        );
    }
}

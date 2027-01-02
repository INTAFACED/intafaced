//! The signed TEST tool saves only this owner's open commitments. Put them back under
//! their original identities, under the same locks as funding, before any money is free.
use super::{Out, not_yet, own_move_key, plus};
use crate::automations::own_moves::partner_chain_out_account;
use crate::cards::network::backing;
use crate::cards::reads::{self, CardHoldBook, Hold, book_id};
use crate::errors::Refusal;
use crate::partner::door::set_aside_for;
use crate::partner::{AccountRef, Book, Funding, State, card_holds_account, pay_in::ASSET};
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

pub(super) const FUND: &str = "active-account:v1";

pub(super) fn save(book: &Book, holds: &CardHoldBook, user: &str, orders: &Out) -> Json {
    let dollars = |a| Json::str(format_amount(a));
    let spaces = book
        .accounts()
        .iter()
        .filter_map(|(a, value)| {
            let id = a.space_id.as_ref()?;
            (a.user_id == user && a.asset_id == ASSET && !value.is_zero())
                .then(|| Json::Array(vec![Json::str(id), dollars(*value)]))
        })
        .collect();
    let mut cards: Vec<_> = holds
        .holds
        .iter()
        .filter(|(_, h)| {
            h.drawn && h.user_id == user && h.asset_id == ASSET && h.open() > Amount::ZERO
        })
        .map(|(key, h)| {
            Json::Array(vec![
                Json::str(key),
                dollars(h.open()),
                dollars(h.captured),
                Json::int(h.expires_at.0),
                Json::str(&h.mode),
            ])
        })
        .collect();
    for (key, open) in backing::open(book, user, ASSET) {
        let expires = book
            .by_key(&key)
            .map_or(0, |entry| entry.moved_at.0.saturating_add(7 * 86_400_000));
        cards.push(Json::Array(vec![
            Json::str(key),
            dollars(open),
            dollars(Amount::ZERO),
            Json::int(expires),
            Json::str("issuer"),
        ]));
    }
    let outgoing = orders
        .opening
        .iter()
        .filter(|(id, _)| book.by_key(&own_move_key(id)).is_some())
        .map(|(id, _)| Json::str(id))
        .collect();
    Json::obj([
        ("spaces", Json::Array(spaces)),
        ("cards", Json::Array(cards)),
        ("outgoing", Json::Array(outgoing)),
        // This was read from a book that stays when its process ends.
        ("lasting", Json::Bool(book.lasts())),
    ])
}

fn text(v: &Json) -> Result<&str, Refusal> {
    match v {
        Json::String(s) if !s.is_empty() => Ok(s),
        _ => Err(not_yet()),
    }
}

fn amount(v: &Json) -> Result<Amount, Refusal> {
    parse_amount(text(v)?)
        .ok()
        .filter(|a| *a >= Amount::ZERO)
        .ok_or_else(not_yet)
}

pub(super) fn restore(
    state: &mut State,
    holds: &mut CardHoldBook,
    user: &str,
    saved: &Json,
    orders: &Out,
    now: Instant,
) -> Result<Json, Refusal> {
    if state.was_funded(user, FUND) {
        return Ok(Json::Bool(true));
    }
    // A lasting book that still knows this person has forgotten nothing, and what it says is newer than what was saved from it.
    if saved.get("lasting") == Some(&Json::Bool(true))
        && state.book.lasts()
        && state.book.holding(&AccountRef::main(user, ASSET)).is_some()
    {
        state.fund_nothing(user, FUND, ASSET, now)?;
        return Ok(Json::Bool(true));
    }
    let field = |name| saved.get(name).ok_or_else(not_yet);
    let list = |name| match field(name)? {
        Json::Array(rows) => Ok(rows),
        _ => Err(not_yet()),
    };
    // A delivery since the read changes the amount to restore. Let the next pass recalculate it.
    if amount(field("sent")?)? != orders.sent {
        return Err(not_yet());
    }
    let total = amount(field("amount")?)?;
    let main = AccountRef::main(user, ASSET);
    let mut spaces = std::collections::BTreeMap::new();
    let mut cards = std::collections::BTreeMap::new();
    let mut outgoing = std::collections::BTreeMap::new();
    let mut reserved = Amount::ZERO;
    for row in list("spaces")? {
        let Json::Array(pair) = row else {
            return Err(not_yet());
        };
        let [id, value] = pair.as_slice() else {
            return Err(not_yet());
        };
        // Use today's bill book even when the snapshot predates a reservation, release or payment.
        let account = AccountRef {
            space_id: Some(text(id)?.to_owned()),
            ..main.clone()
        };
        if set_aside_for(&account).is_some() {
            continue;
        }
        let value = amount(value)?;
        if account.key() == main.key()
            || state.book.amount(&account) != Amount::ZERO
            || spaces.insert(account.key(), (account, value)).is_some()
        {
            return Err(not_yet());
        }
        reserved = plus(reserved, value)?;
    }
    for (id, value) in &orders.bills {
        let account = AccountRef {
            space_id: Some(id.clone()),
            ..main.clone()
        };
        if state.book.amount(&account) != Amount::ZERO
            || spaces.insert(account.key(), (account, *value)).is_some()
        {
            return Err(not_yet());
        }
        reserved = plus(reserved, *value)?;
    }
    for row in list("cards")? {
        let Json::Array(parts) = row else {
            return Err(not_yet());
        };
        let [key, open, captured, expires, mode] = parts.as_slice() else {
            return Err(not_yet());
        };
        let key = text(key)?;
        let open = amount(open)?;
        let captured = amount(captured)?;
        if !(key.starts_with("card.partner.hold:")
            || backing::valid_key(key) && text(mode)? == "issuer" && captured.is_zero())
            || open.is_zero()
            || holds.holds.contains_key(key)
            || state.book.by_key(key).is_some()
        {
            return Err(not_yet());
        }
        let h = Hold {
            partner_ref: format!("TEST-card-partner:{key}"),
            user_id: user.to_owned(),
            asset_id: ASSET.to_owned(),
            mode: text(mode)?.to_owned(),
            amount: plus(open, captured)?,
            expires_at: Instant(expires.as_whole().ok_or_else(not_yet)?),
            captured,
            released: Amount::ZERO,
            expired: false,
            drawn: true,
        };
        if cards.insert(key, h).is_some() {
            return Err(not_yet());
        }
        reserved = plus(reserved, open)?;
    }
    for id in list("outgoing")? {
        let id = text(id)?;
        if let Some((_, value)) = orders.opening.iter().find(|(k, _)| k == id) {
            let key = own_move_key(id);
            if state.book.by_key(&key).is_none() {
                if outgoing.insert(key, *value).is_some() {
                    return Err(not_yet());
                }
                reserved = plus(reserved, *value)?;
            }
        }
    }
    if reserved > total {
        return Err(not_yet());
    }
    if total.is_zero() {
        state.fund_nothing(user, FUND, ASSET, now)?;
        return Ok(Json::Bool(true));
    }
    // All destinations must fit before funding makes the restore final.
    let held = cards
        .values()
        .try_fold(Amount::ZERO, |a, h| plus(a, h.open()))?;
    let leaving = outgoing
        .values()
        .try_fold(Amount::ZERO, |a, v| plus(a, *v))?;
    plus(
        state
            .book
            .amount(&crate::partner::card_holds_account(ASSET)),
        held,
    )?;
    plus(
        state.book.amount(&partner_chain_out_account(ASSET)),
        leaving,
    )?;
    if !cards.is_empty()
        && holds
            .books
            .get(&book_id(user, ASSET))
            .is_some_and(|b| !b.drawn || !b.held.is_zero())
    {
        return Err(not_yet());
    }
    state.fund(
        user,
        &Funding {
            fund_id: FUND.to_owned(),
            asset_id: ASSET.to_owned(),
            amount: total,
        },
        now,
    )?;
    for (_, (space, value)) in spaces {
        state.put_back(
            &format!("restore:{}", space.key()),
            &space,
            user,
            value,
            now,
        )?;
    }
    for (key, h) in cards {
        // It was held before. No limit of today decides about it again.
        state.put_back(key, &card_holds_account(ASSET), user, h.open(), now)?;
        if backing::valid_key(key) {
            // Already counted in the partner's book. Ordinary card expiry
            // cannot settle it. Only an issuer notice changes this hold.
            continue;
        }
        let b = holds
            .books
            .entry(book_id(user, ASSET))
            .or_insert_with(|| reads::Book {
                drawn: true,
                available: Amount::ZERO,
                held: Amount::ZERO,
                open: Default::default(),
            });
        b.held += h.open();
        b.open.insert(key.to_owned());
        holds.holds.insert(key.to_owned(), h);
    }
    for (key, value) in outgoing {
        state.put_back(&key, &partner_chain_out_account(ASSET), user, value, now)?;
    }
    Ok(Json::Bool(true))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "local TEST fixture")]
mod tests {
    use super::*;
    use crate::cards::reads::CardFunds;
    use crate::partner::{CardStep, TestPartner};
    use service_kit::json;

    #[test]
    fn issuer_reservations_need_their_own_backing_even_after_restart() {
        let orders = Out {
            bills: Vec::new(),
            sent: Amount::ZERO,
            opening: Vec::new(),
        };
        let now = Instant(10);
        let p = TestPartner::new().unwrap();
        let mut state = p.lock();
        state
            .fund(
                "a",
                &Funding {
                    fund_id: "a".into(),
                    asset_id: ASSET.into(),
                    amount: Amount::whole(50),
                },
                now,
            )
            .unwrap();
        for purchase in ["dinner", "train"] {
            state
                .card_move(
                    &backing::hold_key(purchase),
                    CardStep::Hold,
                    "a",
                    ASSET,
                    Amount::whole(10),
                    now,
                )
                .unwrap();
        }
        state
            .card_move(
                "card.partner.notice:dinner:first:card_capture",
                CardStep::Capture,
                "a",
                ASSET,
                Amount::whole(3),
                now,
            )
            .unwrap();
        let saved = save(&state.book, &CardHoldBook::default(), "a", &orders);
        assert_eq!(saved.compact().matches("604800010").count(), 2);
        let mut saved = saved;
        if let Json::Object(ref mut fields) = saved {
            fields.push(("amount".into(), Json::str("47")));
            fields.push(("sent".into(), Json::str("0")));
        }
        let restarted = TestPartner::new().unwrap();
        let mut state = restarted.lock();
        let mut holds = CardHoldBook::default();
        assert!(!backing::covers(
            &state.book,
            "a",
            ASSET,
            "dinner",
            Amount::whole(7)
        ));
        restore(&mut state, &mut holds, "a", &saved, &orders, now).unwrap();
        assert!(holds.holds.is_empty());
        assert_eq!(
            state.card_available("a", ASSET, now),
            Some(Amount::whole(30))
        );
        assert!(!backing::covers(
            &state.book,
            "a",
            ASSET,
            "dinner",
            Amount::whole(10)
        ));
        assert!(!backing::covers(
            &state.book,
            "b",
            ASSET,
            "dinner",
            Amount::whole(7)
        ));
        assert!(backing::covers(
            &state.book,
            "a",
            ASSET,
            "dinner",
            Amount::whole(7)
        ));
        state
            .card_move(
                "card.partner.notice:dinner:end:card_release",
                CardStep::Release,
                "a",
                ASSET,
                Amount::whole(7),
                now,
            )
            .unwrap();
        assert!(!backing::covers(
            &state.book,
            "a",
            ASSET,
            "dinner",
            Amount::whole(7)
        ));
        assert_eq!(
            state.card_available("a", ASSET, now),
            Some(Amount::whole(37))
        );
        assert!(backing::covers(
            &state.book,
            "a",
            ASSET,
            "train",
            Amount::whole(10)
        ));
    }

    #[test]
    fn purchases_above_a_days_limit_are_all_held_again() {
        let nothing = Out {
            bills: Vec::new(),
            sent: Amount::ZERO,
            opening: Vec::new(),
        };
        let saved = json::parse(r#"{"amount":"2000","sent":"0","spaces":[],"cards":[["card.partner.hold:a","600","0",100,"partner_holds"],["card.partner.notice:b:b:card_hold","700","0",100,"issuer"]],"outgoing":[]}"#).unwrap();
        let p = TestPartner::new().unwrap();
        let mut state = p.lock();
        restore(
            &mut state,
            &mut CardHoldBook::default(),
            "a",
            &saved,
            &nothing,
            Instant(10),
        )
        .unwrap();
        assert_eq!(
            state.book.amount(&card_holds_account(ASSET)),
            Amount::whole(1300)
        );
        assert_eq!(
            state.card_available("a", ASSET, Instant(10)),
            Some(Amount::whole(700))
        );
    }

    #[test]
    fn reservations_survive_two_starts_then_expire_or_settle_exactly_once() {
        let orders = Out {
            bills: Vec::new(),
            sent: Amount::ZERO,
            opening: vec![("trip".into(), Amount::whole(5))],
        };
        let rent = AccountRef {
            space_id: Some("rent".into()),
            ..AccountRef::main("a", ASSET)
        };
        let mut saved = json::parse(r#"{"amount":"80","sent":"0","spaces":[["rent","30"],["bills","5"]],"cards":[["card.partner.hold:a","7","0",100,"partner_holds"],["card.partner.hold:b","3","2",100,"partner_holds"]],"outgoing":["trip"]}"#).unwrap();
        let now = Instant(10);
        for _ in 0..2 {
            let p = TestPartner::new().unwrap();
            let mut holds = CardHoldBook::default();
            let mut state = p.lock();
            for _ in 0..2 {
                restore(&mut state, &mut holds, "a", &saved, &orders, now).unwrap();
            }
            assert_eq!(
                state.card_available("a", ASSET, now),
                Some(Amount::whole(30))
            );
            assert_eq!(state.card_available("b", ASSET, now), None);
            assert_eq!(state.book.amount(&rent), Amount::whole(30));
            assert_eq!(
                state.book.amount(&card_holds_account(ASSET)),
                Amount::whole(10)
            );
            assert_eq!(
                state.book.by_key(&own_move_key("trip")).unwrap().amount,
                Amount::whole(5)
            );
            assert_eq!(
                holds.holds.get("card.partner.hold:b").unwrap().captured,
                Amount::whole(2)
            );
            let mut snapshot = save(&state.book, &holds, "a", &orders);
            if let Json::Object(fields) = &mut snapshot {
                fields.push(("amount".into(), Json::str("80")));
                fields.push(("sent".into(), Json::str("0")));
            }
            saved = snapshot;
            drop(state);
            let funds = CardFunds {
                partner: Some(&p),
                lock: &crate::transfers::ports::MemoryIdentity::default(),
                now: Instant(101),
            };
            for _ in 0..2 {
                holds
                    .run_out("card.partner.hold:a", funds.now, false, &funds)
                    .unwrap();
                holds
                    .give_back(
                        &funds,
                        "card.partner.hold:b",
                        Amount::whole(3),
                        "card.partner.release:b",
                        CardStep::Release,
                    )
                    .unwrap();
            }
            assert_eq!(
                p.lock().card_available("a", ASSET, now),
                Some(Amount::whole(40))
            );
            assert_eq!(
                p.lock().book.amount(&card_holds_account(ASSET)),
                Amount::ZERO
            );
        }
    }
}

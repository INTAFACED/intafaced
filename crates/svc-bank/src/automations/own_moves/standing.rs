//! What one person has in Spending while money moves, for the stack's own tools. The TEST partner forgets its book when it
//! starts again; with these figures the beta's loop gives back exactly what lay there, and no move is lost or made twice.

mod commitments;
use crate::cards::reads::CardHoldBook;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;
use std::sync::Mutex;

use super::own_move_key;
use crate::automations::bank::orders::goes_now;
use crate::db::Store;
use crate::errors::Refusal;
use crate::partner::door::{BILL, TRANSFER};
use crate::partner::pay_in::{ASSET, PayInRail, address};
use crate::partner::{AccountRef, Book, CARD_HOLDS_OWNER, TestPartner, refuse};
use crate::spaces::space::{pg, with};

const LOOKS: usize = 5;

/// As this bank wrote it down: `sent` left Spending for good, and the moves in `opening` may still be at the partner.
#[derive(Debug, PartialEq, Eq)]
struct Out {
    sent: Amount,
    opening: Vec<(String, Amount)>,
    bills: Vec<(String, Amount)>,
}

fn out(store: &Store, user_id: &str) -> Result<Out, Refusal> {
    with(store, |c| {
        let rows = c
            .query(
                "SELECT id::text, status, amount::text FROM bank.own_moves WHERE user_id = $1 AND asset_id = $2 ORDER BY id",
                &[&user_id, &ASSET],
            )
            .map_err(|e| pg(&e))?;
        let mut all = Out {
            sent: Amount::ZERO,
            opening: Vec::new(),
            bills: Vec::new(),
        };
        for r in &rows {
            let text = |i: usize| -> Result<String, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
            let amount = parse_amount(&text(2)?).map_err(Refusal::Other)?;
            if text(1)? == "sent" {
                all.sent = plus(all.sent, amount)?;
            } else {
                all.opening.push((text(0)?, amount));
            }
        }
        // A bill may have changed since the last saved TEST snapshot. A payment leaves the
        // account for good. A reservation still belongs to this person, in its own space.
        let immediate = goes_now();
        let rows = c.query(&format!("SELECT b.id::text,b.stage,b.amount::text,coalesce({immediate},false) FROM bank.dated_bills b LEFT JOIN bank.bank_orders o ON o.id=b.id LEFT JOIN bank.bank_plans p ON p.id=o.plan WHERE b.user_id=$1 AND b.stage IN ('paid','reserved','cancelling') ORDER BY b.id FOR SHARE OF b"), &[&user_id]).map_err(|e|pg(&e))?;
        for r in rows {
            let amount = parse_amount(r.try_get::<_, &str>(2).map_err(|e| pg(&e))?)
                .map_err(Refusal::Other)?;
            if r.try_get::<_, &str>(1).map_err(|e| pg(&e))? == "paid" {
                all.sent = plus(all.sent, amount)?;
            } else {
                let pot = if r.try_get(3).map_err(|e| pg(&e))? {
                    TRANSFER
                } else {
                    BILL
                };
                all.bills.push((
                    format!("{pot}{}", r.try_get::<_, &str>(0).map_err(|e| pg(&e))?),
                    amount,
                ));
            }
        }
        Ok(all)
    })
}

fn plus(a: Amount, b: Amount) -> Result<Amount, Refusal> {
    a.checked_add(b)
        .ok_or_else(|| Refusal::Other("a sum past what the TEST book holds".to_owned()))
}

/// What the partner keeps for this person beside the free dollars: in their Spaces, and held for card payments that aren't taken yet.
fn beside(book: &Book, user_id: &str) -> Result<Amount, Refusal> {
    let mut all = Amount::ZERO;
    for (account, held) in book.accounts() {
        if account.user_id == user_id && account.asset_id == ASSET && account.space_id.is_some() {
            all = plus(all, *held)?;
        }
    }
    let less = |all: Amount, a: Amount| all.checked_sub(a).unwrap_or(all);
    for m in book.person(user_id) {
        if m.from.asset_id != ASSET {
            continue;
        }
        if m.to.user_id == CARD_HOLDS_OWNER {
            all = plus(all, m.amount)?;
            let taken = m.key.replacen(".hold:", ".capture:", 1);
            if let Some(gone) = book.by_key(&taken).filter(|gone| gone.key != m.key) {
                all = less(all, gone.amount);
            }
        } else if m.from.user_id == CARD_HOLDS_OWNER {
            all = less(all, m.amount);
        }
    }
    Ok(all)
}

fn not_yet() -> Refusal {
    refuse(
        "bank.partner_unavailable",
        "What moves in or out of Spending isn’t known this moment. Ask again in a second.",
    )
}

/// `free` is what the partner shows, `beside` lies in Spaces or is held for a card. `waiting` was paid in and isn't free yet, `leaving` was
/// taken out of `free` and hasn't reached the wallet: together they are what the person has here. `seen` is all that was paid in since this bank started, up to block `head`, and
/// `sent` all that ever left. `open`: nothing is owed to this account. It is opened, so
/// that it reads zero and not as none, and is never given anything back later.
pub fn standing(
    partner: &TestPartner,
    rail: Option<&PayInRail>,
    store: &Store,
    user_id: &str,
    cards: &Mutex<CardHoldBook>,
    request: &Json,
    now: Instant,
) -> Result<Json, Refusal> {
    let rail = rail.ok_or_else(not_yet)?;
    if let Some(saved) = request.get("restore") {
        let orders = out(store, user_id)?;
        let mut holds = cards
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        return commitments::restore(
            &mut partner.lock(),
            &mut holds,
            user_id,
            saved,
            &orders,
            now,
        );
    }
    if let Some(since) = request.get("since").and_then(Json::as_whole) {
        rail.resume(user_id, u64::try_from(since).map_err(|_| not_yet())?);
    }
    if request.get("open") == Some(&Json::Bool(true)) {
        partner
            .lock()
            .fund_nothing(user_id, commitments::FUND, ASSET, now)?;
    }
    for _ in 0..LOOKS {
        let before = out(store, user_id)?;
        let mut leaving = Amount::ZERO;
        let mut aside = Ok(Amount::ZERO);
        let mut saved = Json::Null;
        // Card operations acquire the card book before the funds. Never invert that order.
        let mut holds = cards
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        holds.adopt(Some(partner), None);
        // A book that isn't read yet shows nothing, and whoever keeps this answer would keep that nothing.
        partner.lock().sure()?;
        let read = rail.arriving(user_id, || {
            let state = partner.lock();
            leaving = before
                .opening
                .iter()
                .filter(|(id, _)| state.book.by_key(&own_move_key(id)).is_some())
                .fold(Amount::ZERO, |all, (_, a)| {
                    all.checked_add(*a).unwrap_or(all)
                });
            aside = beside(&state.book, user_id);
            saved = commitments::save(&state.book, &holds, user_id, &before);
            state.book.amount(&AccountRef::main(user_id, ASSET))
        });
        drop(holds);
        let Some((arriving, free)) = read else {
            return Err(not_yet());
        };
        // one that went on while the partner was read would be in two figures or in none
        if out(store, user_id)? != before {
            continue;
        }
        let amount = |a: Amount| Json::str(format_amount(a));
        return Ok(Json::obj([
            ("address", Json::str(address(user_id))),
            (
                "head",
                Json::int(i64::try_from(arriving.head).unwrap_or(i64::MAX)),
            ),
            (
                "since",
                Json::int(i64::try_from(arriving.since).map_err(|_| not_yet())?),
            ),
            ("commitments", saved),
            ("reservedBills", Json::Bool(!before.bills.is_empty())),
            ("free", amount(free)),
            ("beside", amount(aside?)),
            ("waiting", amount(arriving.waiting)),
            ("leaving", amount(leaving)),
            ("seen", amount(arriving.seen)),
            ("sent", amount(before.sent)),
        ]));
    }
    Err(not_yet())
}

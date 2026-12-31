use super::{
    life::{Notice, Plan, Purchase, plan},
    wire::Event,
};
use crate::{
    cards::{Card, Deps, moves::Moves, room::at_a_shop},
    errors::Refusal,
    partner::{CardStep, TestPartner},
    spaces::space::{pg, with},
};
use postgres::Row;
use service_kit::{json::Json, money::Amount};

type Answer = Result<Option<Json>, Refusal>;
pub(super) fn move_key(purchase: &str, id: &str, kind: &str) -> String {
    format!("card.partner.notice:{purchase}:{id}:{kind}")
}

fn cents(n: i64) -> Amount {
    Amount::from_scaled(i128::from(n) * 10_000_000_000_000_000)
}

fn previous(d: &Deps<'_>, e: &Event<'_>) -> Result<Option<Purchase>, Refusal> {
    with(d.store(), |c| {
        Ok(c.query_opt(
            "SELECT held,charged,returned,excess,disputed,deadline,closed,standby FROM bank.card_notices
            WHERE card_id=$1::text::uuid AND purchase=$2 AND done ORDER BY seq DESC LIMIT 1",
            &[&e.card, &e.purchase],
        )
        .map_err(|x| pg(&x))?
        .map(|r| Purchase {
            held: r.get(0),
            charged: r.get(1),
            returned: r.get(2),
            excess: r.get(3),
            disputed: r.get(4),
            deadline: r.get(5),
            closed: r.get(6), standby:r.get(7),
        }))
    })
}
fn insert(d: &Deps<'_>, e: &Event<'_>, p: Plan, reason: Option<&str>) -> Result<bool, Refusal> {
    let a = p.after;
    with(d.store(), |c| {
        Ok(c.execute(
            "INSERT INTO bank.card_notices(event_id,card_id,purchase,body,notice,reason,at_ms,
          hold,capture,release,refund,review,held,charged,returned,excess,disputed,deadline,closed,standby)
          VALUES($1,$2::text::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
          ON CONFLICT (event_id) DO NOTHING",
            &[
                &e.id,
                &e.card,
                &e.purchase,
                &e.raw,
                &e.kind,
                &reason,
                &e.at,
                &p.hold,
                &p.capture,
                &p.release,
                &p.refund,
                &p.review,
                &a.held,
                &a.charged,
                &a.returned,
                &a.excess,
                &a.disputed,
                &a.deadline,
                &a.closed, &a.standby,
            ],
        )
        .map_err(|x| pg(&x))?
            == 1)
    })
}

fn read(d: &Deps<'_>, e: &Event<'_>) -> Result<Option<Row>, Refusal> {
    with(d.store(), |c| {
        c.query_opt(
            "SELECT body,done,hold,capture,reason FROM bank.card_notices WHERE event_id=$1",
            &[&e.id],
        )
        .map_err(|x| pg(&x))
    })
}
fn answer(e: &Event<'_>, row: &Row) -> Option<Json> {
    if row.get::<_, String>(0) != e.raw || !row.get::<_, bool>(1) {
        return None;
    }
    Some(if e.kind == "ask" {
        Json::obj([("approved", Json::Bool(row.get::<_, i64>(2) > 0))])
    } else if matches!(e.event, Notice::Clear(_)) && row.get::<_, i64>(3) == 0 {
        // No customer funds were collected. A final cancellation cannot
        // be cashed in. Stand-in and unmatched amounts stay with review.
        let closed = row.get::<_, Option<String>>(4).as_deref() == Some("already_closed");
        Json::obj([
            ("received", Json::Bool(!closed)),
            ("refused", Json::Bool(closed)),
            ("captured", Json::str("0")),
            ("review", Json::Bool(true)),
        ])
    } else {
        Json::obj([("received", Json::Bool(true))])
    })
}

/// Why a hold was refused, once it is certain that nothing was taken. Otherwise the refusal itself, and the next message finishes it.
fn refused(partner: &TestPartner, key: &str, e: Refusal) -> Result<String, Refusal> {
    let state = partner.lock();
    if state.sure().is_err() || state.book.by_key(key).is_some() {
        return Err(e);
    }
    match &e {
        Refusal::Bank(b) if b.row.code == "bank.partner_insufficient_funds" => {
            Ok("insufficient".to_owned())
        }
        Refusal::Bank(b) => Ok(b.row.code.to_owned()),
        _ => Err(e),
    }
}

// Never process another message on this card until the last plan has a receipt.
// A partner key already used before an interruption gets exactly the same move.
mod retire;
pub(crate) use retire::run as recover;
// A saved hold needs an account decision taken *after* its posting. Leave
// the card lock to get it. On return only the same pending event can use it.
// Another delivery may already have finished the event in the meantime.
// Several shops can ask one card at once, and each turn then finishes somebody
// else's event first. So turns end by the clock, not after a few of them.
const TURNS: std::time::Duration = std::time::Duration::from_secs(2);
fn ordered(
    d: &Deps<'_>,
    id: &str,
    partner: &TestPartner,
    incoming: Option<&Event<'_>>,
    prepare: impl Fn(&Deps<'_>, &Card) -> Result<bool, Refusal>,
) -> Result<bool, Refusal> {
    let mut prior = crate::cards::read_card(d, id)?;
    let mut confirming: Option<String> = None;
    let started = std::time::Instant::now();
    let mut turns = 0_u32;
    while turns < 4 || started.elapsed() < TURNS {
        turns = turns.saturating_add(1);
        let mut pending = None;
        let ready = d.with_card_lock(&prior, |local| {
            let card = crate::cards::read_card(local, id)?;
            if prior.user_id != card.user_id
                || !card.simulated
                || card.issuer != "card-sim"
                || card.asset_id != "USDC"
            {
                return Ok(false);
            }
            {
                // The book restores who has Spending here. Check both under one lock.
                let state = partner.lock();
                state.sure()?;
                if !state.holds_money_for(&card.user_id) {
                    return Ok(false);
                }
            }
            let first = finish(
                local,
                &card,
                partner,
                incoming,
                confirming.as_deref(),
                card != prior,
            )?;
            let state = if first == Progress::Done {
                if !prepare(local, &card)? {
                    return Ok(false);
                }
                finish(local, &card, partner, incoming, None, false)?
            } else {
                first
            };
            match state {
                Progress::Done => Ok(true),
                Progress::Wait if incoming.is_none() => Ok(false),
                Progress::Wait if incoming.is_some_and(|e| matches!(e.event, Notice::Ask(_))) => {
                    pending = Some((card, None));
                    Ok(false)
                }
                Progress::Wait => Err(crate::partner::partner_down()),
                Progress::Observe(event) => {
                    pending = Some((card, Some(event)));
                    Ok(false)
                }
            }
        })?;
        let Some((card, event)) = pending else {
            return Ok(ready);
        };
        prior = card;
        confirming = event;
        if confirming.is_none() {
            // Another shop owns the pending answer. Give it the card lock before asking again.
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }
    Err(crate::partner::partner_down())
}

#[derive(PartialEq, Eq)]
enum Progress {
    Done,
    Wait,
    Observe(String),
}

fn finish(
    d: &Deps<'_>,
    card: &Card,
    partner: &TestPartner,
    incoming: Option<&Event<'_>>,
    confirming: Option<&str>,
    changed: bool,
) -> Result<Progress, Refusal> {
    let row = with(d.store(), |c| {
        c.query_opt(
            "SELECT event_id,hold,capture,release,refund,body,purchase,held FROM bank.card_notices
        WHERE card_id=$1::text::uuid AND NOT done",
            &[&card.id],
        )
        .map_err(|x| pg(&x))
    })?;
    let Some(row) = row else {
        return Ok(Progress::Done);
    };
    let held = d.t.custody.bank_for(&card.user_id).ok_or_else(|| {
        crate::partner::refuse(
            "bank.partner_unset",
            "No partner holds this money now, so nothing was moved.",
        )
    })?;
    let id: String = row.get(0);
    let body: String = row.get(5);
    let ask = incoming.filter(|e| {
        e.id == id
            && e.raw == body
            && e.card == card.id
            && e.cents == row.get::<_, i64>(1)
            && matches!(e.event, Notice::Ask(_))
    });
    if row.get::<_, i64>(1) > 0 && ask.is_none() {
        // Neither housekeeping nor another purchase owns the answer.
        // The issuer's final "no" ends the wait immediately.
        let declined =
            incoming.is_some_and(|e| e.purchase == id && e.event == Notice::Advice(false));
        let until = service_kit::json::parse(&body)
            .ok()
            .and_then(|v| v.get("answerBy")?.as_whole());
        if !declined && until.is_some_and(|at| at > crate::door::system_now().0) {
            return Ok(Progress::Wait);
        }
    }
    let steps = [
        ("card_hold", CardStep::Hold),
        ("card_capture", CardStep::Capture),
        ("card_release", CardStep::Release),
        ("card_refund", CardStep::Refund),
    ];
    for (i, (kind, step)) in steps.into_iter().enumerate() {
        let units: i64 = row.get(i + 1);
        if units == 0 {
            continue;
        }
        let purchase: String = row.get(6);
        let key = move_key(&purchase, &id, kind);
        // An unread book could hold this very step already. Then nothing is decided, and the next notice finishes it.
        let made = {
            let state = partner.lock();
            state.sure()?;
            state.book.by_key(&key).is_some()
        };
        if made {
            continue;
        }
        let amount = cents(units);
        if step == CardStep::Hold {
            let refused_now = match ask {
                Some(e) => decide(d, card, e, partner, false)?,
                None => Some("deadline"),
            };
            let no = if let Some(reason) = refused_now {
                Some(reason.to_owned())
            } else if ask.is_none_or(|e| e.answer_by <= crate::door::system_now().0) {
                Some("deadline".to_owned())
            } else {
                held.card_move(&key, step, &card.user_id, &card.asset_id, amount, d.now())
                    .err()
                    .map(|e| refused(partner, &key, e))
                    .transpose()?
            };
            if let Some(why) = no {
                return with(d.store(), |c| {
                    c.execute("UPDATE bank.card_notices SET hold=0, held=0,closed=true, reason=$2,done=true WHERE event_id=$1 AND NOT done",
                    &[&id,&why]).map(|_|Progress::Done).map_err(|x|pg(&x))
                });
            }
            continue;
        }
        if matches!(step, CardStep::Release | CardStep::Capture) {
            let after: i64 = row.get(7);
            let release: i64 = row.get(3);
            let expected = after
                + units
                + if step == CardStep::Capture {
                    release
                } else {
                    0
                };
            if !super::backing::covers(
                &partner.lock().book,
                &card.user_id,
                &card.asset_id,
                &purchase,
                cents(expected),
            ) {
                return Err(crate::partner::refuse(
                    "bank.partner_unset",
                    "Waiting for this purchase's reservation to be restored.",
                ));
            }
        }
        held.card_move(&key, step, &card.user_id, &card.asset_id, amount, d.now())?;
    }
    // A reservation is not the approval. Only a completed ask can be read
    // back as a yes. Once that answer is saved, later settlement is unchanged.
    if row.get::<_, i64>(1) > 0 {
        if ask.is_some() && confirming != Some(id.as_str()) {
            return Ok(Progress::Observe(id));
        }
        let reason = if let Some(e) = ask {
            let security = crate::transfers::ports::assert_security_lock_open(
                d.t.custody.lock,
                &card.user_id,
                "approving this card purchase",
            )
            .err()
            .map(|err| match err {
                Refusal::Bank(b) => b.row.code,
                _ => "bank.security_lock_unavailable",
            });
            if security.is_some() {
                security
            } else if changed {
                Some("bank.card_not_active")
            } else {
                decide(d, card, e, partner, true)?
                    .or_else(|| (e.answer_by <= crate::door::system_now().0).then_some("deadline"))
            }
        } else {
            Some("deadline")
        };
        if let Some(reason) = reason {
            // Save the decision before returning the money. If interrupted,
            // the same release is retried, even if the account is open again.
            with(d.store(), |c| {
                c.execute(
                    "UPDATE bank.card_notices SET reason=$2,release=hold,hold=0,held=0,closed=true
                  WHERE event_id=$1 AND NOT done AND hold>0",
                    &[&id, &reason],
                )
                .map(|_| ())
                .map_err(|e| pg(&e))
            })?;
            return finish(d, card, partner, incoming, None, false);
        }
    }
    with(d.store(), |c| {
        c.execute(
            "UPDATE bank.card_notices SET done=true WHERE event_id=$1",
            &[&id],
        )
        .map(|_| Progress::Done)
        .map_err(|x| pg(&x))
    })
}

fn decide(
    d: &Deps<'_>,
    card: &Card,
    e: &Event<'_>,
    partner: &TestPartner,
    posted: bool,
) -> Result<Option<&'static str>, Refusal> {
    if e.answer_by <= d.now().0 || e.answer_by > d.now().0.saturating_add(2500) {
        return Ok(Some("deadline"));
    }
    let free = {
        let mut state = partner.lock();
        if posted {
            state.sure()?;
            if state.card_restricted(&card.user_id) || state.known(&card.user_id).is_err() {
                return Ok(Some("unknown"));
            }
            if !super::backing::covers(
                &state.book,
                &card.user_id,
                &card.asset_id,
                e.purchase,
                cents(e.cents),
            ) {
                return Err(crate::partner::partner_down());
            }
            None
        } else {
            let Some(free) = state.card_available(&card.user_id, &card.asset_id, d.now()) else {
                return Ok(Some("unknown"));
            };
            Some(free)
        }
    };
    let home = card
        .residence_country
        .as_deref()
        .zip(e.country)
        .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b));
    let m = Moves { d, round_up: None };
    Ok(at_a_shop(&m, card, partner, e.online, home, free)?
        .refuses(cents(e.cents))
        .or_else(|| card.shop_refusal(e.merchant, e.category)))
}

pub(super) fn receive(d: &Deps<'_>, e: &Event<'_>) -> Answer {
    d.assert_module_enabled()?;
    d.assert_issuer_may_mutate()?;
    let Some(partner) = d.t.partner.partner.as_ref() else {
        return Ok(None);
    };
    if d.issuer().sim_partner().is_none() {
        return Ok(None);
    }
    let Some(requested) = with(d.store(), |c| crate::cards::card_or_none(c, e.card))? else {
        return Ok(None);
    };
    if requested.id != e.card {
        return Ok(None);
    }
    // Only a refund can follow a replacement, and only back through
    // cards held by the same owner. Serialize on the original purchase.
    let id = if matches!(e.event, Notice::Refund) && requested.replaces_card_id.is_some() {
        with(d.store(),|c|c.query_opt("WITH RECURSIVE family AS (
        SELECT id,replaces_card_id FROM bank.cards WHERE id=$1::text::uuid AND user_id=$2
        UNION SELECT c.id,c.replaces_card_id FROM bank.cards c JOIN family f ON c.id=f.replaces_card_id WHERE c.user_id=$2)
        SELECT f.id::text FROM family f JOIN bank.purchase_status p ON p.card_id=f.id WHERE p.purchase=$3 ORDER BY p.seq LIMIT 1",
        &[&e.card,&requested.user_id,&e.purchase]).map_err(|x|pg(&x)))?.map_or(requested.id,|r|r.get(0))
    } else {
        requested.id
    };
    let e = &Event { card: &id, ..*e };
    let ready = ordered(d, &id, partner, Some(e), |d, card| {
        if read(d, e)?.is_some() {
            return Ok(true);
        }
        let prior = previous(d, e)?;
        // The issuer keeps this event until it has a receipt. A refund can
        // arrive before the original clearing, including after a restart.
        if e.event == Notice::Refund && prior.is_none_or(|p| p.deadline == 0) {
            return Err(crate::partner::refuse(
                "bank.partner_unset",
                "Waiting for the purchase to settle.",
            ));
        }
        let mut reason = (matches!(e.event, Notice::Clear(_))
            && prior.is_some_and(|p| p.closed && p.standby == 0))
        .then_some("already_closed");
        let event = if matches!(e.event, Notice::Ask(_)) {
            reason = decide(d, card, e, partner, false)?;
            Notice::Ask(reason.is_none())
        } else {
            e.event
        };
        let Some(p) = plan(prior, event, e.cents, e.at) else {
            return Ok(false);
        };
        insert(d, e, p, reason)
    })?;
    if !ready {
        return Ok(None);
    }
    Ok(read(d, e)?.and_then(|r| answer(e, &r)))
}

//! Bills to somebody never paid before. Up to `NEW_PAYEE_FREE` in a day goes at once, all of them together. What is above that waits a day
//! from the moment it was set up, so whoever gets into an account can't empty it through a made-up landlord, not in halves either.
//! Somebody paid before is known only up to an amount (`known`). A bill above it goes by the same rule as one to somebody new.
use postgres::GenericClient;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::Deps;
use crate::transfers::ports::Pauses;

use crate::db::Store;
use crate::errors::Refusal;
use crate::partner::{NEW_PAYEE_FREE, NEW_PAYEE_WAIT_MS, door::Allowance};
use crate::spaces::space::{at, pg, with};
use crate::transfers::notices::BillToNewPayee;

/// Whether this person's recipient is known for so much: up to the largest bill to them that its owner was told of and that then waited its day,
/// and a tenth more, so that the next rent doesn't wait. A bill that went because of this never raises it. All four are SQL.
fn known(user: &str, payee: &str, amount: &str, by: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM bank.dated_bills p WHERE p.user_id={user} AND p.payee={payee} AND p.waited AND p.stage='paid' \
         AND p.sent_at<={by} AND {amount}*10<=p.amount*11)"
    )
}

/// Last possible first payment with 24 unfrozen hours behind it. Walk
/// backwards over the same union of pauses that extends a new bill's wait.
fn known_by(now: i64, pauses: &Pauses) -> i64 {
    let mut since = now.saturating_sub(NEW_PAYEE_WAIT_MS);
    let mut seen = now;
    for &(start, end) in pauses.periods.iter().rev() {
        let end = end.unwrap_or(pauses.observed).min(seen);
        if end <= since {
            break;
        }
        if start < end {
            since = since.saturating_sub(end - start);
            seen = start;
        }
    }
    since
}

/// One bill, as this rule sees it.
struct Bill {
    user: String,
    payee: String,
    amount: Amount,
    /// From here on it may leave whoever it goes to.
    free_at: i64,
    sent: bool,
    routed: bool,
}

fn read(c: &mut impl GenericClient, id: &str) -> Result<Option<Bill>, Refusal> {
    let row = c
        .query_opt(
            "SELECT user_id,payee,amount::text,floor(extract(epoch from set_up_at)*1000)::int8,sent_at IS NOT NULL,bank_routed \
             FROM bank.dated_bills WHERE id=$1::text::uuid",
            &[&id],
        )
        .map_err(|e| pg(&e))?;
    row.map(|r| {
        Ok(Bill {
            user: r.get(0),
            payee: r.get(1),
            amount: parse_amount(r.get(2)).map_err(Refusal::Other)?,
            free_at: r.get::<_, i64>(3).saturating_add(NEW_PAYEE_WAIT_MS),
            sent: r.get(4),
            routed: r.get(5),
        })
    })
    .transpose()
}

/// `None`: it may leave now. `Some(true)` beside it: only because there is room for somebody new.
fn verdict(
    c: &mut impl GenericClient,
    id: &str,
    b: &Bill,
    now: Instant,
    pauses: &Pauses,
) -> Result<(Option<Instant>, bool), Refusal> {
    if b.sent || b.free_at <= now.0 {
        return Ok((None, false));
    }
    let since = now.0.saturating_sub(NEW_PAYEE_WAIT_MS);
    let row = c
        .query_one(
            &format!(
                "SELECT {known}, \
                 (SELECT coalesce(sum(amount),0)::text FROM bank.dated_bills WHERE user_id=$1 AND early AND stage<>'cancelled' \
                  AND id IS DISTINCT FROM NULLIF($3::text,'')::uuid AND sent_at > {since_at})",
                since_at = at("$4"),
                known = known("$1", "$2", "$6::text::numeric", &at("$5"))
            ),
            &[
                &b.user,
                &b.payee,
                &id,
                &since,
                &known_by(now.0, pauses),
                &format_amount(b.amount),
            ],
        )
        .map_err(|e| pg(&e))?;
    if row.get(0) {
        return Ok((None, false));
    }
    let early = parse_amount(row.get(1)).map_err(Refusal::Other)?;
    let free = parse_amount(NEW_PAYEE_FREE).map_err(Refusal::Other)?;
    Ok(
        if early.checked_add(b.amount).is_some_and(|all| all <= free) {
            (None, true)
        } else {
            (Some(Instant(b.free_at)), false)
        },
    )
}

/// A quote reads the same history as dispatch. It does not mark a bill sent or spend any early allowance.
pub(crate) fn preview(
    d: &Deps<'_>,
    user: &str,
    payee: &str,
    amount: Amount,
    now: Instant,
) -> Result<Option<Instant>, Refusal> {
    let bill = Bill {
        user: user.to_owned(),
        payee: payee.to_owned(),
        amount,
        free_at: now.0.saturating_add(NEW_PAYEE_WAIT_MS),
        sent: false,
        routed: false,
    };
    let history = d.t.w.lock.pauses(user, now.0)?;
    with(d.store(), |c| Ok(verdict(c, "", &bill, now, &history)?.0))
}

/// A preview considers earlier reservations too. They can still be cancelled,
/// so this estimate is never used to decide a payment.
pub(super) fn planned(
    d: &Deps<'_>,
    user: &str,
    name: &str,
    amount: Amount,
    due: Instant,
    now: Instant,
) -> Result<(Option<Instant>, bool), Refusal> {
    let free_at = now.0.saturating_add(NEW_PAYEE_WAIT_MS);
    if due.0 >= free_at {
        return Ok((None, false));
    }
    let history = d.t.w.lock.pauses(user, now.0)?;
    with(d.store(), |c| {
        let row=c.query_one(&format!("SELECT 'practice-bill:'||lower(trim($1::text)),coalesce(sum(b.amount),0)::text
            FROM bank.dated_bills b WHERE b.user_id=$2 AND b.stage='reserved' AND b.sent_at IS NULL AND b.due_at<={due}
            AND b.set_up_at + interval '24 hours' > b.due_at AND b.amount<=$3::text::numeric
            AND NOT {known}",
            due=at("$4"),known=known("b.user_id","b.payee","b.amount",&at("$5"))), &[&name,&user,&NEW_PAYEE_FREE,&due.0,&known_by(due.0,&history)]).map_err(|e|pg(&e))?;
        let earlier = parse_amount(row.get(1)).map_err(Refusal::Other)?;
        let mut bill = Bill {
            user: user.to_owned(),
            payee: row.get(0),
            amount,
            free_at,
            sent: false,
            routed: false,
        };
        // Known for its own amount: then what the others take of the room for somebody new doesn't touch it.
        if verdict(c, "", &bill, due, &history)? == (None, false) {
            return Ok((None, false));
        }
        bill.amount = amount.saturating_add(earlier);
        verdict(c, "", &bill, due, &history)
    })
}

/// Serialised with the journal move. The permission itself never marks a payment sent.
pub(super) fn ready(
    tx: &mut postgres::Transaction<'_>,
    id: &str,
    now: Instant,
    pauses: &crate::transfers::ports::Pauses,
    due: i64,
    reviewed: Option<i64>,
) -> Result<Option<Allowance>, Refusal> {
    let mut bill = read(tx, id)?.ok_or_else(crate::partner::partner_down)?;
    let setup = bill.free_at - NEW_PAYEE_WAIT_MS;
    if super::dated::decide(Some(pauses), setup, due, reviewed, now.0)
        != super::dated::Decision::Ready
    {
        return Ok(None);
    }
    bill.sent = false;
    bill.free_at = super::dated::first_day(setup, pauses);
    tx.execute(
        "SELECT pg_advisory_xact_lock(hashtext('bill-new-payee:' || $1))",
        &[&bill.user],
    )
    .map_err(|e| pg(&e))?;
    let (wait, early) = verdict(tx, id, &bill, now, pauses)?;
    if wait.is_some() {
        return Ok(None);
    }
    Ok(Some(if early {
        Allowance::DatedToday
    } else if bill.routed && now.0 < setup.saturating_add(NEW_PAYEE_WAIT_MS) {
        // Even an earlier bill pot must use Spending for a bank payment
        // that leaves in its first day. A known payee stays known.
        Allowance::TransferToday
    } else if reviewed.is_some() {
        Allowance::ReviewedBill
    } else {
        Allowance::Daily
    }))
}

pub(super) fn record(
    tx: &mut postgres::Transaction<'_>,
    id: &str,
    now: Instant,
    early: bool,
) -> Result<(), Refusal> {
    tx.execute(
        &format!(
            "UPDATE bank.dated_bills SET sent_at={at}, early=$3, waited=(rang AND NOT $3 AND {at}>=set_up_at+interval '24 hours') \
             WHERE id=$1::text::uuid AND sent_at IS NULL",
            at = at("$2")
        ),
        &[&id, &now.0, &early],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

/// When a bill leaves at the earliest, if that is after its day. Only reads.
pub(crate) fn later(
    store: &Store,
    id: &str,
    free_at: i64,
    pauses: &Pauses,
    due: Instant,
    now: Instant,
) -> Result<(Option<Instant>, bool), Refusal> {
    let day = due.0.max(now.0);
    if free_at <= day {
        return Ok((None, false));
    }
    // Asked for its own day. By then today's room is free again.
    with(store, |c| {
        read(c, id)?.map_or(Ok((None, false)), |mut bill| {
            bill.free_at = free_at;
            verdict(c, id, &bill, Instant(day), pauses)
        })
    })
}

/// With what was set up for new people in the day before it, this bill is more than may go to them at once. So halves are told of too.
fn beyond_free(c: &mut impl GenericClient, id: &str, by: i64) -> Result<bool, Refusal> {
    let row = c
        .query_one(
            &format!("SELECT coalesce(sum(o.amount),0)>$2::text::numeric FROM bank.dated_bills b JOIN bank.dated_bills o \
               ON o.user_id=b.user_id AND o.stage<>'cancelled' AND o.set_up_at<=b.set_up_at \
               AND o.set_up_at>b.set_up_at-$3::int8*interval '1 millisecond' \
             WHERE b.id=$1::text::uuid AND b.stage<>'cancelled' AND NOT {} AND NOT {}",
               known("o.user_id", "o.payee", "o.amount", &at("$4")),
               known("b.user_id", "b.payee", "b.amount", &at("$4"))),
            &[&id, &NEW_PAYEE_FREE, &NEW_PAYEE_WAIT_MS, &by],
        )
        .map_err(|e| pg(&e))?;
    Ok(row.get(0))
}

/// Tells the owner of a larger bill to somebody never paid before, once, as soon as it is set up: if it wasn't them, there is a day to stop
/// it. A notice that couldn't be sent is sent the next time around.
pub(crate) fn tell(d: &Deps<'_>, only: Option<&str>) -> Result<(), Refusal> {
    let rows = with(d.store(), |c| {
        c.query(
            "SELECT id::text,label,floor(extract(epoch from due_at)*1000)::int8,user_id FROM bank.dated_bills \
             WHERE NOT told AND ($1::text IS NULL OR id=$1::text::uuid) ORDER BY set_up_at,due_at LIMIT 50",
            &[&only],
        )
        .map_err(|e| pg(&e))
    })?;
    let mut out = Ok(());
    // One notice that doesn't get through holds up no other.
    for row in rows {
        let (id, name, due): (String, String, i64) = (row.get(0), row.get(1), row.get(2));
        let history = match d.t.w.lock.pauses(row.get(3), d.now().0) {
            Ok(h) => h,
            Err(e) => {
                out = Err(e);
                continue;
            }
        };
        let told = with(d.store(), |c| {
            let Some(mut bill) = read(c, &id)? else {
                return Ok(());
            };
            let told = c
                .query_one(
                    "SELECT told FROM bank.dated_bills WHERE id=$1::text::uuid",
                    &[&id],
                )
                .map_err(|e| pg(&e))?;
            if told.get(0) {
                return Ok(());
            }
            let set_up = Instant(bill.free_at.saturating_sub(NEW_PAYEE_WAIT_MS));
            let rings = beyond_free(c, &id, known_by(set_up.0, &history))?;
            if rings {
                bill.free_at = super::dated::first_day(set_up.0, &history);
                let day = Instant(due.max(set_up.0));
                let leaves = verdict(c, &id, &bill, day, &history)?.0.unwrap_or(day);
                d.t.notices()
                    .bill_to_new_payee(&BillToNewPayee {
                        bill_id: id.clone(),
                        user_id: bill.user,
                        name,
                        amount: format_amount(bill.amount),
                        asset_id: "USDC".to_owned(),
                        leaves_at: leaves.iso(),
                        set_up_at: set_up.iso(),
                    })
                    .map_err(Refusal::Other)?;
            }
            // One notice is enough for every date of one plan, which all have its sum. Another bill of the same moment has its own.
            c.execute(
                "UPDATE bank.dated_bills b SET told=true,rang=$2 FROM bank.dated_bills a WHERE a.id=$1::text::uuid AND b.user_id=a.user_id AND b.set_up_at=a.set_up_at \
                 AND (b.id=a.id OR b.id IN (SELECT o.id FROM bank.bank_orders o JOIN bank.bank_orders s ON s.plan=o.plan WHERE s.id=a.id))",
                &[&id, &rings],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        });
        out = out.and(told);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_known_payee_has_a_whole_day_of_unpaused_time() {
        let hour = 3_600_000;
        let pauses = Pauses {
            observed: 55 * hour,
            periods: vec![
                (12 * hour, Some(16 * hour)),
                (15 * hour, Some(19 * hour)),
                (30 * hour, Some(31 * hour)),
            ],
        };
        assert_eq!(known_by(25 * hour, &pauses), -6 * hour);
        assert_eq!(known_by(32 * hour, &pauses), 0);
        assert_eq!(known_by(55 * hour, &pauses), 31 * hour);
    }
}

//! Bills to somebody never paid before. Up to `NEW_PAYEE_FREE` in a day goes at once, all of them together. What is above that waits a day
//! from the moment it was set up, so whoever gets into an account can't empty it through a made-up landlord, not in halves either.
//! That day is there so that its owner can stop it, so it runs from when they could hear of it (`hear`).
//! Somebody paid before is known only up to an amount (`known`). A bill above it goes by the same rule as one to somebody new.
use postgres::GenericClient;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::Deps;
use super::dated;
use crate::db::Store;
use crate::errors::Refusal;
use crate::partner::{NEW_PAYEE_FREE, NEW_PAYEE_WAIT_MS, door::Allowance};
use crate::spaces::space::{at, pg, with};
use crate::transfers::notices::BillToNewPayee;
use crate::transfers::ports::{OwnerHears, Pauses};

/// Whether this person's recipient is known for so much: up to the largest bill to them that its owner was told of and that then waited its day,
/// and a tenth more, so that the next rent doesn't wait. A bill that went because of this never raises it. All four are SQL.
fn known(user: &str, payee: &str, amount: &str, by: &str) -> String {
    format!(
        "EXISTS (SELECT 1 FROM bank.dated_bills p WHERE p.user_id={user} AND p.payee={payee} AND p.waited AND p.stage IN ('paid','signed') \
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

/// One bill as it is kept, before anybody asks when it may leave.
struct Kept {
    bill: Bill,
    set_up: i64,
    stops: dated::StopDay,
}

fn read(c: &mut impl GenericClient, id: &str) -> Result<Option<Kept>, Refusal> {
    let row = c
        .query_opt(
            &format!(
                "SELECT user_id,payee,amount::text,floor(extract(epoch from set_up_at)*1000)::int8,sent_at IS NOT NULL,bank_routed,{},{} \
                 FROM bank.dated_bills b WHERE id=$1::text::uuid",
                dated::START,
                dated::UNSURE
            ),
            &[&id],
        )
        .map_err(|e| pg(&e))?;
    row.map(|r| {
        let from: i64 = r.get(6);
        Ok(Kept {
            bill: Bill {
                user: r.get(0),
                payee: r.get(1),
                amount: parse_amount(r.get(2)).map_err(Refusal::Other)?,
                free_at: from.saturating_add(NEW_PAYEE_WAIT_MS),
                sent: r.get(4),
                routed: r.get(5),
            },
            set_up: r.get(3),
            stops: dated::StopDay {
                from,
                unsure: r.get(7),
            },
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
    let kept = read(tx, id)?.ok_or_else(crate::partner::partner_down)?;
    let start = kept.stops.start(now.0);
    if dated::decide(Some(pauses), start, due, reviewed, now.0) != dated::Decision::Ready {
        return Ok(None);
    }
    let (setup, mut bill) = (kept.set_up, kept.bill);
    bill.sent = false;
    bill.free_at = dated::first_day(start, pauses);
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
            "UPDATE bank.dated_bills SET sent_at={at}, early=$3, waited=(rang AND sure AND NOT $3 AND {at}>=coalesce(wait_from,set_up_at)+interval '24 hours') \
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
        read(c, id)?.map_or(Ok((None, false)), |Kept { mut bill, .. }| {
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

/// So much later than its day began its owner can hear of a bill, and it still leaves when they were told.
const LATE_MS: i64 = 120_000;
/// So long a notice can be on its way to somebody, if it goes badly.
const ON_ITS_WAY_MS: i64 = 3_600_000;
/// So many are asked about in a round.
const ASKED: i64 = 16;

/// Tells the owner of a larger bill to somebody never paid before, as soon as it is set up: if it wasn't them, there is a day to stop it. Told
/// late, it waits its whole day from then on. A notice that couldn't be sent is sent the next time around.
pub(crate) fn tell(d: &Deps<'_>, only: Option<&str>) -> Result<(), Refusal> {
    let rows = with(d.store(), |c| {
        c.query(
            "SELECT id::text,label,floor(extract(epoch from due_at)*1000)::int8,user_id FROM bank.dated_bills \
             WHERE NOT told AND stage IN ('waiting','reserved','announced') AND ($1::text IS NULL OR id=$1::text::uuid) ORDER BY set_up_at,due_at LIMIT 50",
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
            let Some(mut kept) = read(c, &id)? else {
                return Ok(());
            };
            let now = c
                .query_one(
                    "SELECT told,rang OR stage='announced',heard_at IS NOT NULL FROM bank.dated_bills WHERE id=$1::text::uuid",
                    &[&id],
                )
                .map_err(|e| pg(&e))?;
            if now.get(0) {
                return Ok(());
            }
            // One that is told of again rang before, and one out of their own wallet is only kept because it is too large to go at once.
            let rings = now.get(1) || beyond_free(c, &id, known_by(kept.set_up, &history))?;
            let mut notice = None;
            if rings {
                let late = d.now().0.saturating_sub(kept.stops.from) > LATE_MS;
                if late && !now.get::<_, bool>(2) {
                    kept.stops.from = d.now().0;
                    c.execute(
                        &format!("UPDATE bank.dated_bills SET wait_from={} WHERE id=$1::text::uuid AND NOT told", at("$2")),
                        &[&id, &kept.stops.from],
                    )
                    .map_err(|e| pg(&e))?;
                }
                let bill = &mut kept.bill;
                bill.free_at = dated::first_day(kept.stops.from, &history);
                let day = Instant(due.max(kept.stops.from));
                let leaves = verdict(c, &id, bill, day, &history)?.0.unwrap_or(day);
                let from = Instant(kept.stops.from).iso();
                d.t.notices()
                    .bill_to_new_payee(&BillToNewPayee {
                        bill_id: id.clone(),
                        user_id: bill.user.clone(),
                        name,
                        amount: format_amount(bill.amount),
                        asset_id: "USDC".to_owned(),
                        leaves_at: leaves.iso(),
                        set_up_at: from.clone(),
                    })
                    .map_err(Refusal::Other)?;
                // As svc-notify keeps it.
                notice = Some(format!("{id}:{from}"));
            }
            // One notice is enough for every date of one plan, which all have its sum. Another bill of the same moment has its own.
            c.execute(
                "UPDATE bank.dated_bills b SET told=true,rang=$2,notice=$3,wait_from=a.wait_from,sure=$4 FROM bank.dated_bills a \
                 WHERE a.id=$1::text::uuid AND NOT b.told AND b.user_id=a.user_id AND b.set_up_at=a.set_up_at \
                 AND (b.id=a.id OR b.id IN (SELECT o.id FROM bank.bank_orders o JOIN bank.bank_orders s ON s.plan=o.plan WHERE s.id=a.id))",
                &[&id, &rings, &notice, &d.t.w.hears.is_none()],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        });
        out = out.and(told);
    }
    out
}

/// What is asked about: every bill of one notice whose day would be over.
struct Asked {
    notice: String,
    user: String,
    set_up: i64,
    from: i64,
    heard: Option<i64>,
    second: bool,
}
/// What becomes of them.
enum Heard {
    /// Their owner had the whole day.
    Sure,
    /// Their owner could hear of it only since then, so the day runs from there.
    Since(i64),
    /// Nobody heard of it, or something on which they would have went just before (`true`). A new day, and a new notice.
    Again(bool),
}
impl Asked {
    fn ask(&self, by: &dyn OwnerHears) -> Result<Heard, String> {
        let since = match self.heard {
            Some(at) => at,
            None => match by.since(&self.user, &self.notice)? {
                None => return Ok(Heard::Again(self.second)),
                Some(at) if at > self.from.saturating_add(LATE_MS) => return Ok(Heard::Since(at)),
                Some(at) => at,
            },
        };
        let before = self.set_up.saturating_sub(NEW_PAYEE_WAIT_MS);
        let until = since.max(self.from).saturating_add(ON_ITS_WAY_MS);
        if !self.second && by.gone(&self.user, before, until)? {
            return Ok(Heard::Again(true));
        }
        Ok(Heard::Sure)
    }
}

/// Before a bill that rang leaves, svc-notify says whether its owner could hear of it all day long. Until it has, the bill waits: nobody could
/// have stopped it. Asked outside of every transaction, and in no order, so that some whom nobody can answer for hold up none of the others.
pub(crate) fn hear(d: &Deps<'_>) -> Result<(), Refusal> {
    let Some(by) = d.t.w.hears.as_deref() else {
        return Ok(());
    };
    let ms = |column: &str| format!("floor(extract(epoch from min({column}))*1000)::int8");
    let rows = with(d.store(), |c| {
        c.query(
            &format!(
                "SELECT notice,user_id,{},{},{},bool_or(second) FROM bank.dated_bills \
                 WHERE notice IS NOT NULL AND told AND rang AND NOT sure AND sent_at IS NULL AND stage IN ('waiting','reserved','announced') \
                   AND coalesce(wait_from,set_up_at)+interval '24 hours'<={} \
                 GROUP BY notice,user_id ORDER BY random() LIMIT {ASKED}",
                ms("set_up_at"),
                ms("coalesce(wait_from,set_up_at)"),
                ms("heard_at"),
                at("$1")
            ),
            &[&d.now().0],
        )
        .map_err(|e| pg(&e))
    })?;
    for r in rows {
        let one = Asked {
            notice: r.get(0),
            user: r.get(1),
            set_up: r.get(2),
            from: r.get(3),
            heard: r.get(4),
            second: r.get(5),
        };
        // Whoever can't say now can't say for the next one either, and payments wait behind this.
        let heard = one.ask(by).map_err(Refusal::Other)?;
        let (from, since, second) = match heard {
            Heard::Sure => (None, None, one.second),
            Heard::Since(at) => (Some(at), Some(at), one.second),
            Heard::Again(second) => (Some(d.now().0), None, second),
        };
        with(d.store(), |c| {
            c.execute(
                &format!(
                    "UPDATE bank.dated_bills SET sure=$3::int8 IS NULL,sure_at=CASE WHEN $3::int8 IS NULL THEN {} END,told=$3::int8 IS NULL,wait_from=coalesce({},wait_from), \
                     heard_at=CASE WHEN $3::int8 IS NULL THEN heard_at ELSE {} END,second=$5 \
                     WHERE user_id=$1 AND notice=$2 AND told AND NOT sure AND sent_at IS NULL AND stage IN ('waiting','reserved','announced')",
                    at("$6"),
                    at("$3"),
                    at("$4")
                ),
                &[
                    &one.user,
                    &one.notice,
                    &from,
                    &since,
                    &second,
                    &d.now().0,
                ],
            )
            .map_err(|e| pg(&e))
        })?;
    }
    Ok(())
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

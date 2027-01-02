//! A bill out of somebody's own wallet that is too large to go to somebody new at once. A signature can't wait, so the bill does: its owner hears of it
//! and can stop it for a day (`new_payee.rs`), and then one payment is signed for it, of this sum to this account. Nothing here holds or moves money.
use super::{CENT, Deps, Json, Refusal, invalid, pg, with};
use crate::automations::bank::refuse;
use crate::automations::{dated, new_payee};
use crate::spaces::space::in_tx;
use crate::transfers::ports::Pauses;
use service_kit::{money::Amount, money::format_amount};
use std::collections::HashMap;

/// So long after its day it may be paid. Then it waits anew.
const OPEN_MS: i64 = 7 * super::DAY;
/// So many of one person wait at a time.
const MOST: usize = 10;

pub(super) struct Terms<'a> {
    pub id: &'a str,
    pub user: &'a str,
    pub payee: &'a str,
    pub reference: &'a str,
    pub minor: i64,
    pub debit: i64,
}
struct Waits {
    id: String,
    payee: String,
    minor: i64,
    debit: i64,
    currency: String,
    reference: String,
    due_day: Option<String>,
    stops: dated::StopDay,
    stage: String,
    /// How its payment stands, if there is one.
    paying: Option<String>,
}
/// From when it may be paid, until when, and whether that is now.
struct Open {
    from: i64,
    until: i64,
    sure: bool,
    now: bool,
}
fn select() -> String {
    format!(
        "SELECT w.id::text,w.payee::text,w.minor,(b.amount*100)::int8,t.currency,w.reference,w.invoice_due_day::text,{},{},b.stage,
           (SELECT o.stage FROM bank.bank_orders o WHERE o.id=w.paid_by)
         FROM bank.wallet_bills w JOIN bank.dated_bills b ON b.id=w.id JOIN bank.test_payees t ON t.id=w.payee AND t.user_id=b.user_id",
        dated::START,
        dated::UNSURE
    )
}
impl Waits {
    fn row(r: &postgres::Row) -> Self {
        Self {
            id: r.get(0),
            payee: r.get(1),
            minor: r.get(2),
            debit: r.get(3),
            currency: r.get(4),
            reference: r.get(5),
            due_day: r.get(6),
            stops: dated::StopDay {
                from: r.get(7),
                unsure: r.get(8),
            },
            stage: r.get(9),
            paying: r.get(10),
        }
    }
    fn open(&self, pauses: &Pauses, now: i64) -> Open {
        let from = dated::first_day(self.stops.from, pauses);
        let until = from.saturating_add(OPEN_MS);
        let sure = !self.stops.unsure;
        Open {
            from,
            until,
            sure,
            now: sure && from <= now && now < until,
        }
    }
    /// Nothing of its payment left, or there was none.
    fn is_free(&self) -> bool {
        (self.paying.as_deref()).is_none_or(|stage| matches!(stage, "cancelled" | "returned"))
    }
    fn view(&self, open: &Open, now: i64) -> Json {
        let is_off = self.stage == "cancelled";
        let mut fields = vec![
            ("id", Json::str(&self.id)),
            ("plan", Json::str(&self.id)),
            ("payee", Json::str(&self.payee)),
            ("minor", Json::str(self.minor.to_string())),
            ("currency", Json::str(&self.currency)),
            ("debit", Json::str(self.debit.to_string())),
            ("fee", Json::str("0")),
            ("dueMs", Json::str(open.from.to_string())),
            ("leavesMs", Json::str(open.from.to_string())),
            (
                "stage",
                Json::str(if is_off { "cancelled" } else { "waiting" }),
            ),
            ("cadence", Json::str("once")),
            ("number", Json::str("1")),
            ("times", Json::str("1")),
        ];
        if !open.now && !is_off {
            let (reason, from) = if open.from > now {
                ("firstDay", Some(open.from))
            } else {
                // Its owner's day isn't confirmed yet.
                ("checking", None)
            };
            let mut wait = vec![("reason", Json::str(reason))];
            wait.extend(from.map(|at| ("fromMs", Json::str(at.to_string()))));
            fields.push(("wait", super::wallet::named(wait)));
        }
        if !self.reference.is_empty() {
            fields.push(("reference", Json::str(&self.reference)));
        }
        if let Some(day) = &self.due_day {
            fields.push(("invoiceDueDay", Json::str(day)));
        }
        if !is_off {
            fields.push((
                "toSign",
                Json::obj([
                    ("untilMs", Json::str(open.until.to_string())),
                    ("now", Json::Bool(open.now)),
                ]),
            ));
        }
        super::wallet::named(fields)
    }
}

/// Nobody else changes this bill until the step is over. How its payment stands is read after that: a statement that waited for the lock doesn't see
/// what the one before it has written elsewhere.
fn lock(tx: &mut postgres::Transaction<'_>, user: &str, id: &str) -> Result<bool, Refusal> {
    tx.query_opt(
        "SELECT 1 FROM bank.wallet_bills w JOIN bank.dated_bills b ON b.id=w.id WHERE w.id=$1::text::uuid AND b.user_id=$2 FOR UPDATE OF w,b",
        &[&id, &user],
    )
    .map(|row| row.is_some())
    .map_err(|e| pg(&e))
}

/// What waits, what may be paid now, and for a month what its owner stopped, in that order. One that is being paid has its payment in the list instead.
pub(super) fn list(d: &Deps<'_>, user: &str) -> Result<Vec<Json>, Refusal> {
    let all: Vec<Waits> = with(d.store(), |c| {
        c.query(
            &format!(
                "{} WHERE b.user_id=$1 AND (b.stage='announced' OR b.stage='cancelled' AND b.sent_at IS NULL
                   AND b.set_up_at>timestamptz 'epoch'+$2::bigint*interval '1 millisecond') ORDER BY (b.stage='announced') DESC,b.set_up_at DESC,w.id LIMIT 100",
                select()
            ),
            &[&user, &(d.now().0 - 30 * super::DAY)],
        )
        .map(|rows| rows.iter().map(Waits::row).collect())
        .map_err(|e| pg(&e))
    })?;
    if all.is_empty() {
        return Ok(Vec::new());
    }
    let now = d.now().0;
    let pauses = d.t.w.lock.pauses(user, now)?;
    Ok(all
        .iter()
        .filter(|one| one.is_free())
        .map(|one| (one, one.open(&pauses, now)))
        // Unsure, it has no end yet.
        .filter(|(one, open)| one.stage == "cancelled" || !open.sure || now < open.until)
        .map(|(one, open)| one.view(&open, now))
        .collect())
}

/// Which of these payments is of a bill that waited, and of which one.
pub(super) fn paid(d: &Deps<'_>, user: &str) -> Result<HashMap<String, String>, Refusal> {
    with(d.store(), |c| {
        c.query(
            "SELECT w.paid_by::text,w.id::text FROM bank.wallet_bills w JOIN bank.dated_bills b ON b.id=w.id WHERE b.user_id=$1 AND w.paid_by IS NOT NULL",
            &[&user],
        )
        .map(|rows| rows.iter().map(|r| (r.get(0), r.get(1))).collect())
        .map_err(|e| pg(&e))
    })
}

/// Its owner is told of it. The same call again says how it stands.
pub(super) fn announce(
    d: &Deps<'_>,
    terms: &Terms<'_>,
    name: &str,
    day: &str,
) -> Result<Json, Refusal> {
    let mut others = list(d, terms.user)?;
    let is = |one: &Json, key: &str, value: &str| one.get(key) == Some(&Json::str(value));
    if let Some(same) = others.iter().find(|one| is(one, "id", terms.id)) {
        let fits = is(same, "payee", terms.payee) && is(same, "minor", &terms.minor.to_string());
        return if fits {
            Ok(same.clone())
        } else {
            Err(invalid())
        };
    }
    others.retain(|one| is(one, "stage", "waiting"));
    if others.len() >= MOST
        || others.iter().any(|one| {
            is(one, "payee", terms.payee)
                && is(one, "minor", &terms.minor.to_string())
                && (one.get("reference").is_none() == terms.reference.is_empty())
                && (terms.reference.is_empty() || is(one, "reference", terms.reference))
        })
    {
        return Err(refuse(
            "bank.partner_move_conflict",
            "Check the existing payment first.",
        ));
    }
    let amount = format_amount(Amount::from_scaled(i128::from(terms.debit) * CENT));
    in_tx(d.store(), |tx| {
        let made = tx
            .execute(
                "INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee,set_up_at)
                 SELECT $1::text::uuid,$2,$3,$4::text::numeric,a.at,'announced',a.at,true,t.token,a.at
                 FROM bank.test_payees t CROSS JOIN (SELECT timestamptz 'epoch'+$6::bigint*interval '1 millisecond' AS at) a
                 WHERE t.id=$5::text::uuid AND t.user_id=$2 AND NOT t.shop ON CONFLICT DO NOTHING",
                &[&terms.id, &terms.user, &name, &amount, &terms.payee, &d.now().0],
            )
            .map_err(|e| pg(&e))?;
        if made != 1 {
            return Err(invalid());
        }
        tx.execute(
            "INSERT INTO bank.wallet_bills(id,payee,minor,reference,invoice_due_day) VALUES($1::text::uuid,$2::text::uuid,$3,$4,NULLIF($5::text,'')::date)",
            &[&terms.id, &terms.payee, &terms.minor, &terms.reference, &day],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })?;
    // One that doesn't get through goes out with the next round, and its day begins with it.
    let _told = new_payee::tell(d, Some(terms.id));
    (list(d, terms.user)?.into_iter())
        .find(|one| is(one, "id", terms.id))
        .ok_or_else(invalid)
}

/// The one payment of a bill that waited its day, in the step that writes it down: this sum to this account, and no other payment of it under way.
/// The dollars of a bill in other money follow its rate, by a tenth at most.
pub(super) fn claim(
    tx: &mut postgres::Transaction<'_>,
    waited: &str,
    terms: &Terms<'_>,
    pauses: &Pauses,
    now: i64,
) -> Result<(), Refusal> {
    if !lock(tx, terms.user, waited)? {
        return Err(invalid());
    }
    let row = tx
        .query_opt(
            &format!("{} WHERE w.id=$1::text::uuid", select()),
            &[&waited],
        )
        .map_err(|e| pg(&e))?
        .ok_or_else(invalid)?;
    let one = Waits::row(&row);
    let same = one.payee == terms.payee.to_ascii_lowercase()
        && one.minor == terms.minor
        && one.reference == terms.reference
        && i128::from(terms.debit) * 10 <= i128::from(one.debit) * 11;
    if one.stage != "announced" || !same || !one.is_free() || !one.open(pauses, now).now {
        return Err(invalid());
    }
    tx.execute(
        "UPDATE bank.wallet_bills SET paid_by=$2::text::uuid WHERE id=$1::text::uuid",
        &[&waited, &terms.id],
    )
    .map(|_| ())
    .map_err(|e| pg(&e))
}

/// Its payment goes on. Paid, its recipient is known up to this sum. Sent back after that, they aren't.
pub(super) fn follows(
    tx: &mut postgres::Transaction<'_>,
    order: &str,
    stage: &str,
    now: i64,
) -> Result<(), Refusal> {
    let (to, from) = match stage {
        "on_way" | "arrived" => ("signed", "announced"),
        "returned" => ("cancelled", "signed"),
        _ => return Ok(()),
    };
    tx.execute(
        "UPDATE bank.dated_bills b SET stage=$2,waited=true,sent_at=coalesce(b.sent_at,timestamptz 'epoch'+$4::bigint*interval '1 millisecond')
         FROM bank.wallet_bills w WHERE w.paid_by=$1::text::uuid AND b.id=w.id AND b.stage=$3",
        &[&order, &to, &from, &now],
    )
    .map(|_| ())
    .map_err(|e| pg(&e))
}

/// Stops it. `Some`: its payment that is under way, which has to be called off first. None of theirs: `false`.
pub(super) enum Stop {
    NotOne,
    Done,
    First(String),
}
pub(super) fn stop(d: &Deps<'_>, user: &str, id: &str) -> Result<Stop, Refusal> {
    in_tx(d.store(), |tx| {
        if !lock(tx, user, id)? {
            return Ok(Stop::NotOne);
        }
        let row = tx
            .query_one(
                "SELECT b.stage,w.paid_by::text,(SELECT o.stage FROM bank.bank_orders o WHERE o.id=w.paid_by)
                 FROM bank.wallet_bills w JOIN bank.dated_bills b ON b.id=w.id
                 WHERE w.id=$1::text::uuid",
                &[&id],
            )
            .map_err(|e| pg(&e))?;
        let (stage, payment, paying): (String, Option<String>, Option<String>) =
            (row.get(0), row.get(1), row.get(2));
        match (stage.as_str(), payment, paying.as_deref()) {
            ("cancelled", ..) => return Ok(Stop::Done),
            ("announced", _, None | Some("cancelled" | "returned")) => {}
            ("announced", Some(payment), _) => return Ok(Stop::First(payment)),
            _ => return Err(super::already_there()),
        }
        tx.execute(
            "UPDATE bank.dated_bills SET stage='cancelled' WHERE id=$1::text::uuid",
            &[&id],
        )
        .map(|_| Stop::Done)
        .map_err(|e| pg(&e))
    })
}

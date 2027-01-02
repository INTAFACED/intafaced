//! The same decision for a dated transfer and a practice bill. A committed
//! payment is recovered from its journal before considering any new action.
use super::Deps;
use crate::errors::Refusal;
use crate::partner::{MoveRequest, NEW_PAYEE_WAIT_MS, custody::Held};
use crate::transfers::ports::{Pauses, assert_holds_open};
use service_kit::{json::Json, money::Amount};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Decision {
    Ready,
    Wait,
    Unknown,
    Missed(i64),
    Expired,
}

pub(super) fn may_cancel(d: &Deps<'_>, user: &str) -> Result<(), Refusal> {
    let state = d.t.w.lock.holds(user)?;
    if state.locked || !state.self_frozen {
        assert_holds_open(&state, "cancelling a scheduled payment")?;
    }
    Ok(())
}

pub(super) fn may_send(d: &Deps<'_>, user: &str, amount: Amount) -> Result<(), Refusal> {
    super::pay_yourself::bills::may_send(d, user, amount)
}

/// From when the day runs in which its owner can stop a bill, and whether nobody has said yet that they could hear of it. Both are SQL, of `bank.dated_bills b`.
/// An answer that came late doesn't use up the time in which it leaves: the day then ends with that answer.
pub(crate) const START: &str = "floor(extract(epoch from greatest(coalesce(b.wait_from,b.set_up_at),b.sure_at-interval '24 hours'))*1000)::int8";
/// One without the key of its notice was told of by the version before this, and goes as it was told.
pub(crate) const UNSURE: &str = "(NOT b.sure AND (NOT b.told OR b.rang AND b.notice IS NOT NULL))";

/// The day in which its owner can stop a bill, as `START` and `UNSURE` read it.
pub(crate) struct StopDay {
    pub(crate) from: i64,
    pub(crate) unsure: bool,
}
impl StopDay {
    /// While nobody has said that its owner could hear of it, a bill always has an hour left: it neither leaves nor runs out.
    pub(crate) fn start(&self, now: i64) -> i64 {
        if self.unsure {
            self.from
                .max(now.saturating_sub(NEW_PAYEE_WAIT_MS - 3_600_000))
        } else {
            self.from
        }
    }
}
/// That its owner is told meanwhile makes no other bill of it: whoever locked the row goes on with the day it says now.
impl PartialEq for StopDay {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}
impl Eq for StopDay {}

/// Elapsed time excludes all pauses. A later pause cannot extend an already finished wait.
pub(super) fn first_day(setup: i64, pauses: &Pauses) -> i64 {
    let mut end = setup.saturating_add(NEW_PAYEE_WAIT_MS);
    let mut seen = setup;
    for &(start, until) in &pauses.periods {
        if start >= end {
            break;
        }
        let stop = until.unwrap_or(pauses.observed);
        let began = seen.max(start);
        if stop > began {
            end = end.saturating_add(stop - began);
        }
        seen = seen.max(stop);
    }
    end
}

pub(super) fn decide(
    history: Option<&Pauses>,
    setup: i64,
    due: i64,
    reviewed: Option<i64>,
    now: i64,
) -> Decision {
    let Some(h) = history else {
        return Decision::Unknown;
    };
    for &(start, end) in h.periods.iter().rev() {
        let Some(end) = end else {
            return Decision::Wait;
        };
        // A transfer still here when a pause starts needs a new decision,
        // even when its scheduled time was before that pause.
        if due <= now && start <= now && reviewed.unwrap_or(due).max(due) < end {
            return Decision::Missed(end);
        }
    }
    if now < due {
        return Decision::Ready;
    }
    if h.observed < due {
        return Decision::Wait;
    }
    let close = reviewed
        .unwrap_or(due)
        .saturating_add(NEW_PAYEE_WAIT_MS)
        .max(first_day(setup, h).saturating_add(3_600_000));
    if now >= close {
        Decision::Expired
    } else {
        Decision::Ready
    }
}

/// Complete external checks before taking a connection. The caller reads the
/// bill again under lock and compares it with the original, including its stage.
pub(super) struct Checks {
    pub now: service_kit::time::Instant,
    pub history: Result<Pauses, Refusal>,
    pub send: Result<(), Refusal>,
    pub observed: crate::partner::custody::Observed,
}
impl Checks {
    pub fn read(d: &Deps<'_>, user: &str, amount: Amount, sending: bool) -> Self {
        let send = if sending {
            may_send(d, user, amount)
        } else {
            Err(crate::partner::partner_down())
        };
        let history = d.t.w.lock.pauses(user, d.now().0);
        let observed = d.t.custody.observe(user);
        Self {
            now: d.now(),
            history,
            send,
            observed,
        }
    }
    pub fn status(&self, setup: i64, due: i64, reviewed: Option<i64>, now: i64) -> Decision {
        decide(self.history.as_ref().ok(), setup, due, reviewed, now)
    }
}

pub(super) fn explain(view: &mut Json, decision: Decision) {
    if let Json::Object(fields) = view {
        let why = match decision {
            Decision::Missed(end) => end.to_string(),
            Decision::Wait => "paused".to_owned(),
            Decision::Unknown => "unknown".to_owned(),
            _ => return,
        };
        fields.push(("pause".to_owned(), Json::str(why)));
    }
}
pub(super) fn dispatch(
    tx: &mut postgres::Transaction<'_>,
    checks: &Checks,
    held: &Held<'_>,
    id: &str,
    request: &MoveRequest,
    due: i64,
    reviewed: Option<i64>,
) -> Result<Option<String>, Refusal> {
    dispatch_with_reserve(tx, checks, held, id, (request, None), due, reviewed)
}

/// A missed bill can still need its reservation. Nothing is posted until the
/// same new-payee and daily decisions have cleared both legs.
pub(super) fn dispatch_with_reserve(
    tx: &mut postgres::Transaction<'_>,
    checks: &Checks,
    held: &Held<'_>,
    id: &str,
    (request, reserve): (&MoveRequest, Option<&MoveRequest>),
    due: i64,
    reviewed: Option<i64>,
) -> Result<Option<String>, Refusal> {
    let now = checks.now;
    if let Some(m) = held.move_by_key(&request.key) {
        if m.amount != request.amount || m.from != request.from || m.to != request.to {
            return Err(crate::partner::partner_down());
        }
        super::new_payee::record(tx, id, m.moved_at, held.paid_early(&m.key))?;
        return Ok(Some(m.id));
    }
    checks.send.clone()?;
    let pauses = checks.history.as_ref().map_err(Clone::clone)?;
    let Some(allowance) = super::new_payee::ready(tx, id, now, pauses, due, reviewed)? else {
        return Ok(None);
    };
    let posted = held
        .pay_dated(tx, request, reserve, now, allowance)
        .or_else(|err| {
            held.move_by_key(&request.key)
                .filter(|m| {
                    m.from == request.from && m.to == request.to && m.amount == request.amount
                })
                .ok_or(err)
        })?;
    super::new_payee::record(
        tx,
        id,
        posted.moved_at,
        allowance == crate::partner::door::Allowance::DatedToday,
    )?;
    Ok(Some(posted.id))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_freeze_pauses_the_wait_even_when_the_recipient_was_changed_later() {
        let hour = 3_600_000;
        let history = Pauses {
            observed: 40 * hour,
            periods: vec![(8 * hour, Some(11 * hour)), (30 * hour, Some(31 * hour))],
        };
        assert_eq!(first_day(0, &history), 27 * hour);
        assert_eq!(first_day(5 * hour, &history), 33 * hour);
        assert_eq!(first_day(12 * hour, &history), 37 * hour);
    }
    #[test]
    fn an_unsent_bill_needs_review_after_the_latest_pause() {
        let h = Pauses {
            observed: 500,
            periods: vec![(20, Some(21)), (100, Some(150)), (200, Some(300))],
        };
        assert_eq!(decide(Some(&h), 1, 20, None, 500), Decision::Missed(300));
        assert_eq!(decide(Some(&h), 1, 20, Some(500), 500), Decision::Ready);
        assert_eq!(decide(Some(&h), 1, 150, None, 500), Decision::Missed(300));
        assert_eq!(
            decide(Some(&h), 1, 20, Some(151), 500),
            Decision::Missed(300)
        );
        assert_eq!(decide(Some(&h), 1, 20, Some(300), 500), Decision::Ready);
        assert_eq!(decide(Some(&h), 1, 300, None, 500), Decision::Ready);
        assert_eq!(decide(Some(&h), 1, 700, None, 500), Decision::Ready);
        assert_eq!(decide(None, 1, 700, None, 500), Decision::Unknown);
        assert_eq!(first_day(1, &h), 1 + NEW_PAYEE_WAIT_MS + 151);
        assert_eq!(first_day(130, &h), 130 + NEW_PAYEE_WAIT_MS + 120);
        assert_eq!(
            decide(Some(&h), 1, 20, None, 500 + 2 * NEW_PAYEE_WAIT_MS),
            Decision::Missed(300)
        );
        assert_eq!(
            decide(Some(&h), 1, 300, None, 500 + 2 * NEW_PAYEE_WAIT_MS),
            Decision::Expired
        );
    }
}

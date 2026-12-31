//! USD cents at the issuer boundary. A clearing can exceed what the person
//! authorised. Keep the difference visible, never reach into another pocket.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct Purchase {
    pub held: i64,
    pub charged: i64,
    pub returned: i64,
    pub excess: i64,
    pub standby: i64,
    pub disputed: i64,
    pub deadline: i64,
    pub closed: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Notice {
    Ask(bool),
    Advice(bool),
    Clear(bool),
    Release,
    Refund,
    Dispute,
    Won,
    Lost,
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub(super) struct Plan {
    pub hold: i64,
    pub capture: i64,
    pub release: i64,
    pub refund: i64,
    pub review: i64,
    pub after: Purchase,
}

// The stand-in's dispute window, measured from its first clearing.
const TEST_WINDOW: i64 = 90 * 86_400_000;

pub(super) fn plan(prior: Option<Purchase>, event: Notice, cents: i64, at: i64) -> Option<Plan> {
    if !(1..=999_999_999_999_999).contains(&cents) || at <= 0 {
        return None;
    }
    let mut p = prior.unwrap_or_default();
    let mut out = Plan::default();
    match event {
        Notice::Ask(approved) if prior.is_none() => {
            if approved {
                out.hold = cents;
                p.held = cents;
            } else {
                p.closed = true;
            }
        }
        // A delayed request is answered with a refusal. It can no longer
        // reserve money for a presentation already booked by the issuer.
        Notice::Ask(_) => {}
        Notice::Advice(approved) => {
            if !approved {
                out.release = p.held;
                p.held = 0;
                p.closed = true;
                p.standby = 0;
            } else if prior.is_none() {
                p.standby = cents;
                out.review = cents;
                p.closed = true;
            }
        }
        // A final cancellation or completion cannot be reopened. Keep the
        // late presentation for review without changing the settled amount.
        Notice::Clear(_) if p.closed && p.standby == 0 => {
            out.review = cents;
        }
        Notice::Clear(last) => {
            if p.deadline == 0 {
                p.deadline = at.checked_add(TEST_WINDOW)?;
            }
            out.capture = cents.min(p.held);
            let uncovered = cents - out.capture;
            let matched = p.standby.min(uncovered);
            p.standby -= matched;
            out.review = uncovered - matched;
            p.excess = p.excess.checked_add(uncovered)?;
            p.charged = p.charged.checked_add(out.capture)?;
            p.held -= out.capture;
            if last {
                p.standby = 0;
                out.release = p.held;
                p.held = 0;
                p.closed = true;
            }
        }
        // Keep a cancellation even if it overtook the request. It must
        // never be possible to approve the same purchase afterwards.
        Notice::Release => {
            out.release = cents.min(p.held);
            p.held -= out.release;
            p.standby = p.standby.saturating_sub(cents - out.release).max(0);
            p.closed = p.held == 0;
        }
        Notice::Dispute
            if p.disputed == 0 && at <= p.deadline && cents <= p.charged - p.returned =>
        {
            p.disputed = cents;
        }
        Notice::Won | Notice::Lost if p.disputed > 0 && p.disputed == cents => {
            if event == Notice::Won {
                out.refund = cents.min(p.charged - p.returned);
                p.returned += out.refund;
                out.review = cents - out.refund;
            }
            p.disputed = 0;
        }
        Notice::Refund if p.deadline != 0 => {
            // Reduce what the programme covered first. Only return what
            // actually left Spending, including across partial refunds.
            let offset = cents.min(p.excess);
            p.excess -= offset;
            let rest = cents - offset;
            out.refund = rest.min(p.charged - p.returned);
            p.returned += out.refund;
            out.review = rest - out.refund;
        }
        _ => return None,
    }
    out.after = p;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_tip_and_a_dispute_cannot_charge_or_credit_twice() {
        let a = plan(None, Notice::Ask(true), 2000, 1).unwrap().after;
        let b = plan(Some(a), Notice::Clear(false), 750, 2).unwrap();
        assert_eq!((b.capture, b.release, b.after.held), (750, 0, 1250));
        let c = plan(Some(b.after), Notice::Clear(true), 1450, 3).unwrap();
        assert_eq!((c.capture, c.review, c.after.held), (1250, 200, 0));
        assert!(plan(Some(c.after), Notice::Dispute, 2000, TEST_WINDOW + 3).is_none());
        let d = plan(Some(c.after), Notice::Dispute, 2000, 4).unwrap().after;
        let e = plan(Some(d), Notice::Refund, 500, 5).unwrap();
        let f = plan(Some(e.after), Notice::Won, 2000, 6).unwrap();
        assert_eq!(e.refund + f.refund, 2000);
        assert_eq!((e.refund, e.after.excess, f.review), (300, 0, 300));
        assert!(plan(Some(f.after), Notice::Won, 2000, 7).is_none());
    }
    #[test]
    fn refusal_after_a_yes_returns_only_what_is_still_held() {
        let p = plan(None, Notice::Ask(true), 100, 1).unwrap().after;
        let r = plan(Some(p), Notice::Release, 30, 2).unwrap();
        let n = plan(Some(r.after), Notice::Advice(false), 100, 3).unwrap();
        assert_eq!(n.release, 70);
        let late = plan(Some(n.after), Notice::Clear(true), 100, 4).unwrap();
        assert_eq!((late.review, late.capture), (100, 0));
        assert_eq!(late.after, n.after);
        assert_eq!(
            plan(None, Notice::Advice(true), 100, 5).unwrap().review,
            100
        );
    }
    #[test]
    fn every_cent_is_explained_across_split_captures_and_reversals() {
        for cents in 1..=1000 {
            let p = plan(None, Notice::Ask(true), cents, 1).unwrap().after;
            let r = plan(Some(p), Notice::Clear(false), 1 + cents % 47, 2).unwrap();
            let c = plan(Some(r.after), Notice::Clear(true), 1 + cents % 73, 3).unwrap();
            assert_eq!(r.capture + c.capture + c.release, cents);
            assert_eq!(
                c.after.charged + c.after.excess,
                2 + cents % 47 + cents % 73
            );
            assert_eq!(c.after.held, 0);
        }
    }

    #[test]
    fn presentations_do_not_add_a_second_obligation() {
        let a = plan(None, Notice::Advice(true), 1299, 1).unwrap();
        let b = plan(Some(a.after), Notice::Clear(false), 500, 2).unwrap();
        let c = plan(Some(b.after), Notice::Clear(true), 799, 3).unwrap();
        assert_eq!(a.review + b.review + c.review, 1299);
        assert_eq!((c.after.standby, c.after.excess), (0, 1299));
        let r = plan(Some(c.after), Notice::Refund, 1299, 4).unwrap();
        assert_eq!((r.refund, r.after.excess, r.after.standby), (0, 0, 0));
    }
    #[test]
    fn release_clamps_to_open_hold_and_old_messages_cannot_reopen_it() {
        let a = plan(None, Notice::Ask(true), 2000, 1).unwrap();
        let b = plan(Some(a.after), Notice::Clear(false), 500, 2).unwrap();
        let c = plan(Some(b.after), Notice::Release, 2000, 3).unwrap();
        assert_eq!((c.release, c.after.held), (1500, 0));
        let clean = plan(Some(a.after), Notice::Release, 2000, 2).unwrap();
        let late = plan(Some(clean.after), Notice::Advice(true), 2000, 4).unwrap();
        assert_eq!((late.review, late.after), (0, clean.after));
        let clear = plan(None, Notice::Clear(true), 2000, 3).unwrap();
        let ask = plan(Some(clear.after), Notice::Ask(true), 2000, 4).unwrap();
        assert_eq!((ask.hold, ask.after), (0, clear.after));
    }
    #[test]
    fn a_later_presentation_leaves_the_original_payment_and_return_alone() {
        let hold = plan(None, Notice::Ask(true), 450, 1).unwrap().after;
        let paid = plan(Some(hold), Notice::Clear(true), 450, 2).unwrap().after;
        let late = plan(Some(paid), Notice::Clear(true), 400, 3).unwrap();
        assert_eq!((late.after, late.capture, late.review), (paid, 0, 400));
        let back = plan(Some(late.after), Notice::Refund, 450, 4).unwrap();
        assert_eq!(back.refund, 450);
    }

    #[test]
    fn a_release_that_overtakes_the_request_still_closes_the_purchase() {
        let release = plan(None, Notice::Release, 300, 2).unwrap();
        assert!(release.after.closed);
        assert_eq!(release.release, 0);
        let ask = plan(Some(release.after), Notice::Ask(true), 300, 1).unwrap();
        assert_eq!((ask.hold, ask.after.held), (0, 0));
        let clear = plan(Some(ask.after), Notice::Clear(true), 300, 3).unwrap();
        assert_eq!((clear.capture, clear.review), (0, 300));
        let control = plan(None, Notice::Ask(true), 300, 1).unwrap();
        assert_eq!(control.hold, 300);
        let clear = plan(Some(control.after), Notice::Clear(true), 300, 3).unwrap();
        assert_eq!((clear.capture, clear.review), (300, 0));
    }

    #[test]
    fn a_refunded_tip_is_not_a_second_credit() {
        for extra in [0, 200] {
            let a = plan(None, Notice::Ask(true), 2000, 1).unwrap();
            let b = plan(Some(a.after), Notice::Clear(true), 2000 + extra, 2).unwrap();
            let c = plan(Some(b.after), Notice::Refund, 200, 3).unwrap();
            assert_eq!((c.refund, c.after.excess), (200 - extra, 0));
        }
    }
}

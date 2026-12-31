//! USD cents at the issuer boundary. A clearing can exceed what the person
//! authorised. Keep the difference visible, never reach into another pocket.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct Purchase {
    pub held: i64,
    pub charged: i64,
    pub returned: i64,
    pub excess: i64,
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
        Notice::Advice(approved) => {
            if !approved {
                out.release = p.held;
                p.held = 0;
                p.closed = true;
            } else if prior.is_none() || p.closed && p.charged == 0 {
                out.review = cents;
                p.closed = true;
            }
        }
        Notice::Clear(last) => {
            if p.deadline == 0 {
                p.deadline = at.checked_add(TEST_WINDOW)?;
            }
            out.capture = cents.min(p.held);
            out.review = cents - out.capture;
            p.excess = p.excess.checked_add(out.review)?;
            p.charged = p.charged.checked_add(out.capture)?;
            p.held -= out.capture;
            if last {
                out.release = p.held;
                p.held = 0;
                p.closed = true;
            }
        }
        Notice::Release if prior.is_some() && cents <= p.held => {
            out.release = cents;
            p.held -= cents;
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
            out.refund = cents.min(p.charged - p.returned);
            p.returned += out.refund;
            let surplus = cents - out.refund;
            out.review = surplus.saturating_sub(p.excess).max(0);
            p.excess -= surplus.min(p.excess);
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
        assert_eq!(f.review, 500);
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
}

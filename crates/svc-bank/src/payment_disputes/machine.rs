//! The life of one dispute case, as a pure function of the case, who acts, what they ask and the time.
//! The store reads the case under a row lock, asks `step`, and writes what it answers; nothing here moves money.

use service_kit::time::Instant;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    AwaitingResponse,
    Contested,
    Claim,
    Decided,
    Appealed,
    Closed,
}

impl Status {
    pub const ALL: [Status; 6] = [
        Status::AwaitingResponse,
        Status::Contested,
        Status::Claim,
        Status::Decided,
        Status::Appealed,
        Status::Closed,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Status::AwaitingResponse => "awaiting_response",
            Status::Contested => "contested",
            Status::Claim => "claim",
            Status::Decided => "decided",
            Status::Appealed => "appealed",
            Status::Closed => "closed",
        }
    }

    pub fn parse(s: &str) -> Option<Status> {
        Status::ALL.into_iter().find(|v| v.name() == s)
    }

    fn live(self) -> bool {
        matches!(
            self,
            Status::AwaitingResponse | Status::Contested | Status::Claim
        )
    }
}

/// Who acts on a case: its two parties, or INTAFACED's review of an escalated claim.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Sender,
    Recipient,
    Review,
}

impl Role {
    pub fn name(self) -> &'static str {
        match self {
            Role::Sender => "sender",
            Role::Recipient => "recipient",
            Role::Review => "review",
        }
    }

    pub fn parse(s: &str) -> Option<Role> {
        [Role::Sender, Role::Recipient, Role::Review]
            .into_iter()
            .find(|r| r.name() == s)
    }
}

/// The side a decision went to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Sender,
    Recipient,
}

impl Side {
    pub fn name(self) -> &'static str {
        match self {
            Side::Sender => "sender",
            Side::Recipient => "recipient",
        }
    }

    pub fn parse(s: &str) -> Option<Side> {
        [Side::Sender, Side::Recipient]
            .into_iter()
            .find(|v| v.name() == s)
    }

    /// The party a decision went against: the one who may appeal it or accept it.
    fn loser(self) -> Role {
        match self {
            Side::Sender => Role::Recipient,
            Side::Recipient => Role::Sender,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Withdrawn,
    RecipientAccepted,
    Settled,
    ForSender,
    ForRecipient,
}

impl Outcome {
    pub const ALL: [Outcome; 5] = [
        Outcome::Withdrawn,
        Outcome::RecipientAccepted,
        Outcome::Settled,
        Outcome::ForSender,
        Outcome::ForRecipient,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Outcome::Withdrawn => "withdrawn",
            Outcome::RecipientAccepted => "recipient_accepted",
            Outcome::Settled => "settled",
            Outcome::ForSender => "for_sender",
            Outcome::ForRecipient => "for_recipient",
        }
    }

    pub fn parse(s: &str) -> Option<Outcome> {
        Outcome::ALL.into_iter().find(|v| v.name() == s)
    }

    fn of(side: Side) -> Outcome {
        match side {
            Side::Sender => Outcome::ForSender,
            Side::Recipient => Outcome::ForRecipient,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Evidence,
    Accept,
    Contest,
    Offer,
    TakeOffer,
    DeclineOffer,
    Escalate,
    Withdraw,
    AcceptDecision,
    Appeal,
    Decide(Side),
}

/// The case as the machine needs it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Case {
    pub status: Status,
    pub outcome: Option<Outcome>,
    pub decision: Option<Side>,
    pub response_due_at: Instant,
    pub appeal_due_at: Option<Instant>,
    pub appealed_by: Option<Role>,
    pub offer_pending: bool,
}

impl Case {
    /// A decided case whose appeal time has passed is closed for the side it went to, without anyone acting.
    pub fn effective(&self, now: Instant) -> Case {
        match (self.status, self.decision, self.appeal_due_at) {
            (Status::Decided, Some(side), Some(due)) if now.0 >= due.0 => Case {
                status: Status::Closed,
                outcome: Some(Outcome::of(side)),
                ..*self
            },
            _ => *self,
        }
    }
}

/// Why the machine refused, each with its own code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    NotSender,
    NotRecipient,
    NotAppellant,
    ReviewOnly,
    Closed,
    WrongState(Status),
    ResponseLate,
    NotEscalatable(Instant),
    OfferPending,
    NoOffer,
    AppealWindowClosed,
    DecisionConflict,
    TermsUnset,
}

/// What the store writes: the case after the step, the timeline's event, or nothing when the step was already taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Again,
    Next { case: Case, event: &'static str },
}

fn only(actor: Role, want: Role) -> Result<(), Refused> {
    if actor == want {
        return Ok(());
    }
    Err(match want {
        Role::Sender => Refused::NotSender,
        Role::Recipient => Refused::NotRecipient,
        Role::Review => Refused::ReviewOnly,
    })
}

fn party(actor: Role) -> Result<(), Refused> {
    if actor == Role::Review {
        return Err(Refused::NotSender);
    }
    Ok(())
}

fn closed(c: &Case) -> Result<(), Refused> {
    if c.status == Status::Closed {
        return Err(Refused::Closed);
    }
    Ok(())
}

fn next(c: &Case, event: &'static str, f: impl FnOnce(&mut Case)) -> Result<Step, Refused> {
    let mut case = *c;
    f(&mut case);
    Ok(Step::Next { case, event })
}

fn close(c: &Case, outcome: Outcome, event: &'static str) -> Result<Step, Refused> {
    next(c, event, |n| {
        n.status = Status::Closed;
        n.outcome = Some(outcome);
        n.offer_pending = false;
    })
}

/// One step. `appeal_days` is the owner's published appeal time, needed only to decide a claim.
pub fn step(
    stored: &Case,
    actor: Role,
    action: Action,
    now: Instant,
    appeal_days: Option<i64>,
) -> Result<Step, Refused> {
    let c = stored.effective(now);
    match action {
        Action::Evidence => {
            party(actor)?;
            closed(&c)?;
            if c.status == Status::Decided {
                return Err(Refused::WrongState(c.status));
            }
            next(&c, "evidence", |_| {})
        }
        Action::Accept | Action::Contest => {
            only(actor, Role::Recipient)?;
            let accept = action == Action::Accept;
            match (c.status, c.outcome) {
                (Status::Contested, _) if !accept => Ok(Step::Again),
                (Status::Closed, Some(Outcome::RecipientAccepted)) if accept => Ok(Step::Again),
                (Status::AwaitingResponse, _) if now.0 >= c.response_due_at.0 => {
                    Err(Refused::ResponseLate)
                }
                (Status::AwaitingResponse, _) if accept => {
                    close(&c, Outcome::RecipientAccepted, "accepted")
                }
                (Status::AwaitingResponse, _) => next(&c, "contested", |n| {
                    n.status = Status::Contested;
                }),
                (Status::Closed, _) => Err(Refused::Closed),
                (s, _) => Err(Refused::WrongState(s)),
            }
        }
        Action::Offer => {
            only(actor, Role::Recipient)?;
            closed(&c)?;
            if !c.status.live() {
                return Err(Refused::WrongState(c.status));
            }
            if c.offer_pending {
                return Err(Refused::OfferPending);
            }
            next(&c, "offer_made", |n| n.offer_pending = true)
        }
        Action::TakeOffer | Action::DeclineOffer => {
            only(actor, Role::Sender)?;
            closed(&c)?;
            if !c.status.live() {
                return Err(Refused::WrongState(c.status));
            }
            if !c.offer_pending {
                return Err(Refused::NoOffer);
            }
            if action == Action::TakeOffer {
                return close(&c, Outcome::Settled, "offer_accepted");
            }
            next(&c, "offer_declined", |n| n.offer_pending = false)
        }
        Action::Escalate => {
            only(actor, Role::Sender)?;
            match c.status {
                Status::Claim => Ok(Step::Again),
                Status::Contested => next(&c, "escalated", |n| n.status = Status::Claim),
                Status::AwaitingResponse if now.0 >= c.response_due_at.0 => {
                    next(&c, "escalated", |n| n.status = Status::Claim)
                }
                Status::AwaitingResponse => Err(Refused::NotEscalatable(c.response_due_at)),
                Status::Closed => Err(Refused::Closed),
                s => Err(Refused::WrongState(s)),
            }
        }
        Action::Withdraw => {
            only(actor, Role::Sender)?;
            match (c.status, c.outcome) {
                (Status::Closed, Some(Outcome::Withdrawn)) => Ok(Step::Again),
                (Status::Closed, _) => Err(Refused::Closed),
                (s, _) if s.live() => close(&c, Outcome::Withdrawn, "withdrawn"),
                (s, _) => Err(Refused::WrongState(s)),
            }
        }
        Action::AcceptDecision | Action::Appeal => {
            party(actor)?;
            let accept = action == Action::AcceptDecision;
            let Some(side) = c.decision else {
                return match c.status {
                    Status::Closed => Err(Refused::Closed),
                    s => Err(Refused::WrongState(s)),
                };
            };
            if actor != side.loser() {
                return Err(Refused::NotAppellant);
            }
            match c.status {
                Status::Decided if accept => close(&c, Outcome::of(side), "decision_accepted"),
                Status::Decided => next(&c, "appealed", |n| {
                    n.status = Status::Appealed;
                    n.appealed_by = Some(actor);
                }),
                Status::Appealed if !accept => Ok(Step::Again),
                Status::Closed
                    if accept
                        && c.outcome == Some(Outcome::of(side))
                        && c.appealed_by.is_none() =>
                {
                    Ok(Step::Again)
                }
                Status::Closed if !accept && c.appealed_by.is_none() => {
                    Err(Refused::AppealWindowClosed)
                }
                Status::Closed => Err(Refused::Closed),
                s => Err(Refused::WrongState(s)),
            }
        }
        Action::Decide(side) => {
            only(actor, Role::Review)?;
            match c.status {
                Status::Claim => {
                    let days = appeal_days.ok_or(Refused::TermsUnset)?;
                    next(&c, "decided", |n| {
                        n.status = Status::Decided;
                        n.decision = Some(side);
                        n.appeal_due_at =
                            Some(Instant(now.0.saturating_add(days.saturating_mul(DAY_MS))));
                        n.offer_pending = false;
                    })
                }
                Status::Appealed => next(&c, "final_decision", |n| {
                    n.status = Status::Closed;
                    n.decision = Some(side);
                    n.outcome = Some(Outcome::of(side));
                }),
                Status::Decided | Status::Closed if c.decision == Some(side) => Ok(Step::Again),
                Status::Decided => Err(Refused::DecisionConflict),
                Status::Closed if c.decision.is_some() => Err(Refused::DecisionConflict),
                Status::Closed => Err(Refused::Closed),
                s => Err(Refused::WrongState(s)),
            }
        }
    }
}

/// The deadline for the recipient's response, from the owner's published days.
pub fn response_due(now: Instant, response_days: i64) -> Instant {
    Instant(now.0.saturating_add(response_days.saturating_mul(DAY_MS)))
}

/// Whether a payment posted at `posted_at` may still be disputed.
pub fn within_window(posted_at: Instant, open_window_days: i64, now: Instant) -> bool {
    now.0
        < posted_at
            .0
            .saturating_add(open_window_days.saturating_mul(DAY_MS))
}

pub fn window_end(posted_at: Instant, open_window_days: i64) -> Instant {
    Instant(
        posted_at
            .0
            .saturating_add(open_window_days.saturating_mul(DAY_MS)),
    )
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic, reason = "a test")]
    use super::*;

    const NOW: Instant = Instant(1_800_000_000_000);
    const LATER: Instant = Instant(NOW.0 + 3 * DAY_MS);

    fn case(status: Status) -> Case {
        Case {
            status,
            outcome: (status == Status::Closed).then_some(Outcome::Withdrawn),
            decision: matches!(status, Status::Decided | Status::Appealed)
                .then_some(Side::Recipient),
            response_due_at: Instant(NOW.0 + DAY_MS),
            appeal_due_at: matches!(status, Status::Decided | Status::Appealed)
                .then_some(Instant(NOW.0 + 2 * DAY_MS)),
            appealed_by: (status == Status::Appealed).then_some(Role::Sender),
            offer_pending: false,
        }
    }

    fn moved(s: Result<Step, Refused>) -> (Case, &'static str) {
        match s {
            Ok(Step::Next { case, event }) => (case, event),
            other => panic!("expected a step, got {other:?}"),
        }
    }

    // Catches: a step that stores the wrong next state, side or appeal deadline (days read as hours, the deadline
    // taken from the response time); every field is a plain enum or Instant, so types accept any of them.
    #[test]
    fn a_case_runs_from_opening_through_contest_claim_decision_and_appeal_to_a_final_decision() {
        let open = case(Status::AwaitingResponse);
        let (c, e) = moved(step(&open, Role::Recipient, Action::Contest, NOW, None));
        assert_eq!((c.status, e), (Status::Contested, "contested"));
        let (c, e) = moved(step(&c, Role::Sender, Action::Escalate, NOW, None));
        assert_eq!((c.status, e), (Status::Claim, "escalated"));
        let (c, e) = moved(step(
            &c,
            Role::Review,
            Action::Decide(Side::Recipient),
            NOW,
            Some(14),
        ));
        assert_eq!(
            (c.status, c.decision, e),
            (Status::Decided, Some(Side::Recipient), "decided")
        );
        assert_eq!(c.appeal_due_at, Some(Instant(NOW.0 + 14 * DAY_MS)));
        let (c, e) = moved(step(&c, Role::Sender, Action::Appeal, NOW, None));
        assert_eq!(
            (c.status, c.appealed_by, e),
            (Status::Appealed, Some(Role::Sender), "appealed")
        );
        let (c, e) = moved(step(
            &c,
            Role::Review,
            Action::Decide(Side::Sender),
            NOW,
            None,
        ));
        assert_eq!(
            (c.status, c.outcome, c.decision, e),
            (
                Status::Closed,
                Some(Outcome::ForSender),
                Some(Side::Sender),
                "final_decision"
            )
        );
        assert_eq!(
            step(&c, Role::Recipient, Action::Appeal, NOW, None),
            Err(Refused::Closed)
        );
    }

    // Catches: a recipient answering after the owner's response time, or a retried answer refused or turned into a
    // second answer; the deadline is a runtime comparison no type or schema holds.
    #[test]
    fn the_recipient_may_accept_or_contest_only_before_the_deadline_and_a_repeat_is_the_same_answer()
     {
        let open = case(Status::AwaitingResponse);
        let (c, e) = moved(step(&open, Role::Recipient, Action::Accept, NOW, None));
        assert_eq!(
            (c.status, c.outcome, e),
            (Status::Closed, Some(Outcome::RecipientAccepted), "accepted")
        );
        assert_eq!(
            step(&c, Role::Recipient, Action::Accept, NOW, None),
            Ok(Step::Again)
        );
        assert_eq!(
            step(&c, Role::Recipient, Action::Contest, NOW, None),
            Err(Refused::Closed)
        );
        let contested = case(Status::Contested);
        assert_eq!(
            step(&contested, Role::Recipient, Action::Contest, NOW, None),
            Ok(Step::Again)
        );
        assert_eq!(
            step(&contested, Role::Recipient, Action::Accept, NOW, None),
            Err(Refused::WrongState(Status::Contested))
        );
        assert_eq!(
            step(&open, Role::Recipient, Action::Contest, LATER, None),
            Err(Refused::ResponseLate)
        );
        assert_eq!(
            step(&open, Role::Sender, Action::Accept, NOW, None),
            Err(Refused::NotRecipient)
        );
        assert_eq!(
            step(&open, Role::Review, Action::Contest, NOW, None),
            Err(Refused::NotRecipient)
        );
    }

    // Catches: a sender sending a case to review before the recipient's time to answer has ended, or the recipient
    // escalating their own case.
    #[test]
    fn the_sender_escalates_after_a_contest_or_once_the_response_time_has_passed() {
        let open = case(Status::AwaitingResponse);
        assert_eq!(
            step(&open, Role::Sender, Action::Escalate, NOW, None),
            Err(Refused::NotEscalatable(open.response_due_at))
        );
        let (c, _) = moved(step(&open, Role::Sender, Action::Escalate, LATER, None));
        assert_eq!(c.status, Status::Claim);
        assert_eq!(
            step(&c, Role::Sender, Action::Escalate, NOW, None),
            Ok(Step::Again)
        );
        assert_eq!(
            step(&open, Role::Recipient, Action::Escalate, LATER, None),
            Err(Refused::NotSender)
        );
        for s in [Status::Decided, Status::Appealed] {
            assert_eq!(
                step(&case(s), Role::Sender, Action::Escalate, NOW, None),
                Err(Refused::WrongState(s))
            );
        }
        assert_eq!(
            step(
                &case(Status::Closed),
                Role::Sender,
                Action::Escalate,
                NOW,
                None
            ),
            Err(Refused::Closed)
        );
    }

    // Catches: two live offers on one case, the recipient accepting their own offer, or an offer taken after a
    // decision; who may act is a runtime role the schema cannot see.
    #[test]
    fn one_offer_at_a_time_from_the_recipient_which_only_the_sender_takes_or_declines() {
        for s in [Status::AwaitingResponse, Status::Contested, Status::Claim] {
            let c = case(s);
            assert_eq!(
                step(&c, Role::Sender, Action::TakeOffer, NOW, None),
                Err(Refused::NoOffer)
            );
            let (o, e) = moved(step(&c, Role::Recipient, Action::Offer, NOW, None));
            assert_eq!((o.offer_pending, o.status, e), (true, s, "offer_made"));
            assert_eq!(
                step(&o, Role::Recipient, Action::Offer, NOW, None),
                Err(Refused::OfferPending)
            );
            assert_eq!(
                step(&o, Role::Sender, Action::Offer, NOW, None),
                Err(Refused::NotRecipient)
            );
            assert_eq!(
                step(&o, Role::Recipient, Action::TakeOffer, NOW, None),
                Err(Refused::NotSender)
            );
            let (d, e) = moved(step(&o, Role::Sender, Action::DeclineOffer, NOW, None));
            assert_eq!((d.offer_pending, d.status, e), (false, s, "offer_declined"));
            let (t, e) = moved(step(&o, Role::Sender, Action::TakeOffer, NOW, None));
            assert_eq!(
                (t.status, t.outcome, t.offer_pending, e),
                (
                    Status::Closed,
                    Some(Outcome::Settled),
                    false,
                    "offer_accepted"
                )
            );
        }
        for s in [Status::Decided, Status::Appealed] {
            assert_eq!(
                step(&case(s), Role::Recipient, Action::Offer, NOW, None),
                Err(Refused::WrongState(s))
            );
            let mut o = case(s);
            o.offer_pending = true;
            assert_eq!(
                step(&o, Role::Sender, Action::TakeOffer, NOW, None),
                Err(Refused::WrongState(s))
            );
        }
        assert_eq!(
            step(
                &case(Status::Closed),
                Role::Recipient,
                Action::Offer,
                NOW,
                None
            ),
            Err(Refused::Closed)
        );
    }

    // Catches: a sender withdrawing a case after review decided it against them, so the decision is lost.
    #[test]
    fn the_sender_withdraws_a_live_case_but_not_a_decided_one() {
        for s in [Status::AwaitingResponse, Status::Contested, Status::Claim] {
            let (c, e) = moved(step(&case(s), Role::Sender, Action::Withdraw, NOW, None));
            assert_eq!(
                (c.status, c.outcome, e),
                (Status::Closed, Some(Outcome::Withdrawn), "withdrawn")
            );
            assert_eq!(
                step(&c, Role::Sender, Action::Withdraw, NOW, None),
                Ok(Step::Again)
            );
            assert_eq!(
                step(&case(s), Role::Recipient, Action::Withdraw, NOW, None),
                Err(Refused::NotSender)
            );
        }
        for s in [Status::Decided, Status::Appealed] {
            assert_eq!(
                step(&case(s), Role::Sender, Action::Withdraw, NOW, None),
                Err(Refused::WrongState(s))
            );
        }
        let mut settled = case(Status::Closed);
        settled.outcome = Some(Outcome::Settled);
        assert_eq!(
            step(&settled, Role::Sender, Action::Withdraw, NOW, None),
            Err(Refused::Closed)
        );
    }

    // Catches: the winning party appealing, or waiving the other side's appeal by accepting early, or an appeal after
    // its time; the losing side is derived, not typed.
    #[test]
    fn only_the_party_a_decision_went_against_may_accept_or_appeal_it_and_only_in_time() {
        let decided = case(Status::Decided);
        assert_eq!(
            step(&decided, Role::Recipient, Action::Appeal, NOW, None),
            Err(Refused::NotAppellant)
        );
        assert_eq!(
            step(&decided, Role::Recipient, Action::AcceptDecision, NOW, None),
            Err(Refused::NotAppellant)
        );
        assert_eq!(
            step(&decided, Role::Review, Action::Appeal, NOW, None),
            Err(Refused::NotSender)
        );
        let (c, e) = moved(step(
            &decided,
            Role::Sender,
            Action::AcceptDecision,
            NOW,
            None,
        ));
        assert_eq!(
            (c.status, c.outcome, e),
            (
                Status::Closed,
                Some(Outcome::ForRecipient),
                "decision_accepted"
            )
        );
        assert_eq!(
            step(&c, Role::Sender, Action::AcceptDecision, NOW, None),
            Ok(Step::Again)
        );
        let late = Instant(NOW.0 + 2 * DAY_MS);
        assert_eq!(
            step(&decided, Role::Sender, Action::Appeal, late, None),
            Err(Refused::AppealWindowClosed)
        );
        assert_eq!(
            step(&decided, Role::Sender, Action::AcceptDecision, late, None),
            Ok(Step::Again)
        );
        let appealed = case(Status::Appealed);
        assert_eq!(
            step(&appealed, Role::Sender, Action::Appeal, NOW, None),
            Ok(Step::Again)
        );
        assert_eq!(
            step(&appealed, Role::Sender, Action::AcceptDecision, NOW, None),
            Err(Refused::WrongState(Status::Appealed))
        );
        for s in [Status::AwaitingResponse, Status::Contested, Status::Claim] {
            assert_eq!(
                step(&case(s), Role::Sender, Action::Appeal, NOW, None),
                Err(Refused::WrongState(s))
            );
        }
        assert_eq!(
            step(
                &case(Status::Closed),
                Role::Sender,
                Action::Appeal,
                NOW,
                None
            ),
            Err(Refused::Closed)
        );
    }

    // Catches: a decision nobody appeals staying open for ever, or closing for the wrong side.
    #[test]
    fn a_decided_case_closes_by_itself_for_its_side_when_the_appeal_time_ends() {
        let decided = case(Status::Decided);
        let due = decided.appeal_due_at.unwrap();
        assert_eq!(
            decided.effective(Instant(due.0 - 1)).status,
            Status::Decided
        );
        let closed = decided.effective(due);
        assert_eq!(
            (closed.status, closed.outcome),
            (Status::Closed, Some(Outcome::ForRecipient))
        );
    }

    // Catches: a party deciding its own claim, a second decision overturning the first without an appeal, or a
    // decision that invents an appeal time when the owner published none (floor 8).
    #[test]
    fn only_review_decides_a_claim_or_an_appeal_and_a_claim_needs_the_published_appeal_time() {
        let claim = case(Status::Claim);
        assert_eq!(
            step(
                &claim,
                Role::Review,
                Action::Decide(Side::Sender),
                NOW,
                None
            ),
            Err(Refused::TermsUnset)
        );
        assert_eq!(
            step(
                &claim,
                Role::Sender,
                Action::Decide(Side::Sender),
                NOW,
                Some(7)
            ),
            Err(Refused::ReviewOnly)
        );
        assert_eq!(
            step(
                &claim,
                Role::Recipient,
                Action::Decide(Side::Sender),
                NOW,
                Some(7)
            ),
            Err(Refused::ReviewOnly)
        );
        let decided = case(Status::Decided);
        assert_eq!(
            step(
                &decided,
                Role::Review,
                Action::Decide(Side::Recipient),
                NOW,
                Some(7)
            ),
            Ok(Step::Again)
        );
        assert_eq!(
            step(
                &decided,
                Role::Review,
                Action::Decide(Side::Sender),
                NOW,
                Some(7)
            ),
            Err(Refused::DecisionConflict)
        );
        let (fin, _) = moved(step(
            &case(Status::Appealed),
            Role::Review,
            Action::Decide(Side::Recipient),
            NOW,
            None,
        ));
        assert_eq!(
            step(
                &fin,
                Role::Review,
                Action::Decide(Side::Recipient),
                NOW,
                None
            ),
            Ok(Step::Again)
        );
        assert_eq!(
            step(&fin, Role::Review, Action::Decide(Side::Sender), NOW, None),
            Err(Refused::DecisionConflict)
        );
        for s in [Status::AwaitingResponse, Status::Contested] {
            assert_eq!(
                step(
                    &case(s),
                    Role::Review,
                    Action::Decide(Side::Sender),
                    NOW,
                    Some(7)
                ),
                Err(Refused::WrongState(s))
            );
        }
        assert_eq!(
            step(
                &case(Status::Closed),
                Role::Review,
                Action::Decide(Side::Sender),
                NOW,
                Some(7)
            ),
            Err(Refused::Closed)
        );
    }

    // Catches: evidence added to a decided or closed case, changing the record a decision rests on.
    #[test]
    fn evidence_comes_from_either_party_while_the_case_is_open_to_it() {
        for s in [
            Status::AwaitingResponse,
            Status::Contested,
            Status::Claim,
            Status::Appealed,
        ] {
            for who in [Role::Sender, Role::Recipient] {
                let (c, e) = moved(step(&case(s), who, Action::Evidence, NOW, None));
                assert_eq!((c, e), (case(s), "evidence"));
            }
            assert_eq!(
                step(&case(s), Role::Review, Action::Evidence, NOW, None),
                Err(Refused::NotSender)
            );
        }
        assert_eq!(
            step(
                &case(Status::Decided),
                Role::Sender,
                Action::Evidence,
                NOW,
                None
            ),
            Err(Refused::WrongState(Status::Decided))
        );
        assert_eq!(
            step(
                &case(Status::Closed),
                Role::Recipient,
                Action::Evidence,
                NOW,
                None
            ),
            Err(Refused::Closed)
        );
    }

    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn pick<T: Copy>(&mut self, xs: &[T]) -> T {
            let i = usize::try_from(self.next() % xs.len() as u64).unwrap();
            *xs.get(i).unwrap()
        }
    }

    // Catches: an order of steps no hand-written case tries that reopens a closed case, leaves an offer live on a
    // decided one, or appeals without a decision; the invariant test the floor asks of a case path.
    #[test]
    fn no_walk_of_the_machine_leaves_a_case_inconsistent_or_reopens_a_closed_one() {
        let actions = [
            Action::Evidence,
            Action::Accept,
            Action::Contest,
            Action::Offer,
            Action::TakeOffer,
            Action::DeclineOffer,
            Action::Escalate,
            Action::Withdraw,
            Action::AcceptDecision,
            Action::Appeal,
            Action::Decide(Side::Sender),
            Action::Decide(Side::Recipient),
        ];
        let roles = [Role::Sender, Role::Recipient, Role::Review];
        let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
        for _ in 0..2_000 {
            let mut c = case(Status::AwaitingResponse);
            let mut now = NOW;
            let mut was_closed: Option<Outcome> = None;
            for _ in 0..30 {
                now = Instant(
                    now.0 + i64::try_from(rng.next() % u64::try_from(DAY_MS).unwrap()).unwrap(),
                );
                let (who, what) = (rng.pick(&roles), rng.pick(&actions));
                if let Ok(Step::Next { case, .. }) = step(&c, who, what, now, Some(5)) {
                    c = case;
                }
                let e = c.effective(now);
                assert_eq!(e.status == Status::Closed, e.outcome.is_some(), "{e:?}");
                assert!(
                    !e.offer_pending || e.status.live(),
                    "an offer outlives its case: {e:?}"
                );
                if matches!(e.status, Status::Decided | Status::Appealed) {
                    assert!(e.decision.is_some() && e.appeal_due_at.is_some(), "{e:?}");
                }
                if e.status == Status::Appealed {
                    assert_eq!(e.appealed_by, e.decision.map(Side::loser), "{e:?}");
                }
                if let Some(o) = was_closed {
                    assert_eq!(
                        (e.status, e.outcome),
                        (Status::Closed, Some(o)),
                        "a closed case never reopens"
                    );
                }
                if e.status == Status::Closed {
                    was_closed = e.outcome;
                }
            }
        }
    }
}

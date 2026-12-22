//! What the support desk may do with a dispute case, as pure functions of the case, the agent and the time. The store
//! reads the facts under the case's row lock and asks here; the case's own life stays in `payment_disputes::machine`.

use service_kit::money::Amount;
use service_kit::time::Instant;

use crate::payment_disputes::machine::{Side, Status};

const HOUR_MS: i64 = 60 * 60 * 1000;

/// The most questions the desk asks on one case: a bound on what a case can grow to, not a business term.
pub const ASKS_MAX: i64 = 20;

/// Why the desk refused, each with its own code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// The agent is the sender or the recipient of the payment.
    PartyAgent,
    /// The case is not waiting for the desk's decision.
    NotOnDesk(Status),
    /// The agent who made the first decision may not make the final one on its appeal.
    SameAgent,
    /// A question to this party is still waiting for an answer.
    AskOpen,
    AskLimit,
    /// A decision above the agent's limit needs another person, not a party, to approve this agent's decision.
    SecondPerson,
    /// The case changed between the read the decision was judged (and approved) on and its row lock.
    CaseMoved,
}

/// A case is on the desk while INTAFACED's review owes it a decision: an escalated claim, or an appealed decision.
pub fn on_desk(status: Status) -> bool {
    matches!(status, Status::Claim | Status::Appealed)
}

/// No agent works a case on a payment they sent or received.
pub fn may_work(agent: &str, sender: &str, recipient: &str) -> Result<(), Refused> {
    if agent.is_empty() || agent == sender || agent == recipient {
        return Err(Refused::PartyAgent);
    }
    Ok(())
}

/// When the desk owes its decision: the owner's published hours after the case reached the desk.
pub fn due(since: Instant, sla_hours: i64) -> Instant {
    Instant(since.0.saturating_add(sla_hours.saturating_mul(HOUR_MS)))
}

pub fn overdue(due_at: Instant, now: Instant) -> bool {
    now.0 >= due_at.0
}

/// Where one question stands. It is answered by the asked party's next statement on the case.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ask {
    Open,
    Answered,
    Lapsed,
    /// The case left the desk before the party answered.
    Ended,
}

impl Ask {
    pub fn name(self) -> &'static str {
        match self {
            Ask::Open => "open",
            Ask::Answered => "answered",
            Ask::Lapsed => "lapsed",
            Ask::Ended => "ended",
        }
    }
}

pub fn ask_state(answered: bool, case_on_desk: bool, due_at: Instant, now: Instant) -> Ask {
    if answered {
        Ask::Answered
    } else if !case_on_desk {
        Ask::Ended
    } else if overdue(due_at, now) {
        Ask::Lapsed
    } else {
        Ask::Open
    }
}

/// Whether the desk may ask a party a new question: only while the case is on the desk, one open question per party,
/// and no more than `ASKS_MAX` on a case.
pub fn may_ask(status: Status, open_to_party: bool, asked: i64) -> Result<(), Refused> {
    if !on_desk(status) {
        return Err(Refused::NotOnDesk(status));
    }
    if open_to_party {
        return Err(Refused::AskOpen);
    }
    if asked >= ASKS_MAX {
        return Err(Refused::AskLimit);
    }
    Ok(())
}

/// A decision the case already holds, so the call answers it again and takes no approval.
pub fn is_replay(status: Status, decision: Option<Side>, side: Side) -> bool {
    matches!(status, Status::Decided | Status::Closed) && decision == Some(side)
}

/// The final decision on an appeal is made by an agent other than the one who made the first.
pub fn may_decide(status: Status, first_agent: Option<&str>, agent: &str) -> Result<(), Refused> {
    if status == Status::Appealed && first_agent == Some(agent) {
        return Err(Refused::SameAgent);
    }
    Ok(())
}

/// What a decision was judged on: the case's state, its decision and its amount.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Seen {
    pub status: Status,
    pub decision: Option<Side>,
    pub amount: Amount,
}

/// The decision judged again on the case read under its row lock, with the limit read in the same transaction. The
/// locked case must be the one the decision was judged and approved on, or nothing is decided; then a replay writes
/// nothing, and anything else must be on the desk and, above the limit, carry its second person. Answers whether the
/// locked case is a replay.
pub fn judge_locked(
    read: Seen,
    locked: Seen,
    side: Side,
    solo_max: Amount,
    approved: bool,
) -> Result<bool, Refused> {
    if read != locked {
        return Err(Refused::CaseMoved);
    }
    if is_replay(locked.status, locked.decision, side) {
        return Ok(true);
    }
    if !on_desk(locked.status) {
        return Err(Refused::NotOnDesk(locked.status));
    }
    if needs_second(locked.amount, solo_max) && !approved {
        return Err(Refused::SecondPerson);
    }
    Ok(false)
}

/// Whether the case's amount is above what one agent decides alone.
pub fn needs_second(amount: Amount, solo_max: Amount) -> bool {
    amount > solo_max
}

/// The approval names this agent as the one who asked, and an approver who is neither this agent nor a party.
pub fn second_person(
    agent: &str,
    requester: &str,
    approver: &str,
    sender: &str,
    recipient: &str,
) -> Result<(), Refused> {
    if requester != agent || approver == agent || approver == sender || approver == recipient {
        return Err(Refused::SecondPerson);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use service_kit::money::parse_amount;

    const A: &str = "agent-a";
    const B: &str = "agent-b";
    const S: &str = "sender";
    const R: &str = "recipient";

    // Catches: a party working, deciding or approving their own case, or an agent with no id working one.
    #[test]
    fn no_party_and_no_nameless_agent_works_a_case() {
        assert_eq!(may_work(S, S, R), Err(Refused::PartyAgent));
        assert_eq!(may_work(R, S, R), Err(Refused::PartyAgent));
        assert_eq!(may_work("", S, R), Err(Refused::PartyAgent));
        assert_eq!(may_work(A, S, R), Ok(()));
    }

    // Catches: the desk asking about, or counting as its own, a case the parties are still settling or one decided.
    #[test]
    fn only_a_claim_or_an_appeal_is_on_the_desk() {
        for s in Status::ALL {
            assert_eq!(
                on_desk(s),
                matches!(s, Status::Claim | Status::Appealed),
                "{}",
                s.name()
            );
            let asked = may_ask(s, false, 0);
            if on_desk(s) {
                assert_eq!(asked, Ok(()));
            } else {
                assert_eq!(asked, Err(Refused::NotOnDesk(s)));
            }
        }
    }

    // Catches: a second question piling on one the party has not answered, or a case asked about without bound.
    #[test]
    fn one_open_question_per_party_and_a_bound_on_the_case() {
        assert_eq!(may_ask(Status::Claim, true, 1), Err(Refused::AskOpen));
        assert_eq!(
            may_ask(Status::Claim, false, ASKS_MAX),
            Err(Refused::AskLimit)
        );
        assert_eq!(may_ask(Status::Appealed, false, ASKS_MAX - 1), Ok(()));
    }

    // Catches: an answer counted as lapsed, a lapsed question still open, or a question left open after the case moved on.
    #[test]
    fn a_question_is_answered_open_lapsed_or_ended() {
        let due_at = Instant(1_000);
        assert_eq!(
            ask_state(true, false, due_at, Instant(5_000)),
            Ask::Answered
        );
        assert_eq!(ask_state(false, false, due_at, Instant(0)), Ask::Ended);
        assert_eq!(ask_state(false, true, due_at, Instant(999)), Ask::Open);
        assert_eq!(ask_state(false, true, due_at, Instant(1_000)), Ask::Lapsed);
    }

    // Catches: the desk's due time off by a unit, or an overdue case shown as on time at its due instant.
    #[test]
    fn the_desk_owes_its_decision_the_published_hours_after_the_case_arrived() {
        let since = Instant(1_800_000_000_000);
        let d = due(since, 48);
        assert_eq!(d.0 - since.0, 48 * HOUR_MS);
        assert!(!overdue(d, Instant(d.0 - 1)));
        assert!(overdue(d, d));
    }

    // Catches: the agent of the first decision deciding the appeal of it.
    #[test]
    fn the_appeal_is_decided_by_another_agent() {
        assert_eq!(
            may_decide(Status::Appealed, Some(A), A),
            Err(Refused::SameAgent)
        );
        assert_eq!(may_decide(Status::Appealed, Some(A), B), Ok(()));
        assert_eq!(may_decide(Status::Appealed, None, A), Ok(()));
        assert_eq!(may_decide(Status::Claim, Some(A), A), Ok(()));
    }

    // Catches: a replay taking a second approval, or a decision the other way answered as a replay.
    #[test]
    fn only_the_same_decision_already_held_is_a_replay() {
        for s in Status::ALL {
            for held in [None, Some(Side::Sender), Some(Side::Recipient)] {
                let want =
                    matches!(s, Status::Decided | Status::Closed) && held == Some(Side::Sender);
                assert_eq!(
                    is_replay(s, held, Side::Sender),
                    want,
                    "{} {held:?}",
                    s.name()
                );
            }
        }
    }

    // Catches: the limit read as "at or above", so a case at exactly the limit needs a second person.
    #[test]
    fn a_case_above_the_solo_limit_needs_a_second_person_and_one_at_it_does_not() {
        let max = parse_amount("100").unwrap();
        assert!(!needs_second(parse_amount("100").unwrap(), max));
        assert!(!needs_second(
            parse_amount("99.999999999999999999").unwrap(),
            max
        ));
        assert!(needs_second(
            parse_amount("100.000000000000000001").unwrap(),
            max
        ));
    }

    // Catches: a decision written on a case that moved after the read it was judged and approved on (a no-approval
    // replay of a decided case landing on its appeal), an above-limit decision without its second person once the limit
    // is read again, or a replay that is refused or written again.
    #[test]
    fn a_decision_is_judged_again_on_the_locked_case() {
        let max = parse_amount("10").unwrap();
        let over = parse_amount("12.5").unwrap();
        let under = parse_amount("5").unwrap();
        let seen = |status, decision, amount| Seen {
            status,
            decision,
            amount,
        };
        let decided = seen(Status::Decided, Some(Side::Sender), over);
        let appealed = seen(Status::Appealed, Some(Side::Sender), over);
        let claim = seen(Status::Claim, None, over);
        assert_eq!(
            judge_locked(decided, appealed, Side::Sender, max, false),
            Err(Refused::CaseMoved)
        );
        assert_eq!(
            judge_locked(claim, appealed, Side::Recipient, max, true),
            Err(Refused::CaseMoved),
            "an approval of the claim's decision is not one of the appeal's"
        );
        assert_eq!(
            judge_locked(
                claim,
                seen(Status::Claim, None, under),
                Side::Sender,
                max,
                false
            ),
            Err(Refused::CaseMoved)
        );
        assert_eq!(
            judge_locked(decided, decided, Side::Sender, max, false),
            Ok(true)
        );
        assert_eq!(
            judge_locked(decided, decided, Side::Recipient, max, true),
            Err(Refused::NotOnDesk(Status::Decided))
        );
        assert_eq!(
            judge_locked(appealed, appealed, Side::Recipient, max, false),
            Err(Refused::SecondPerson)
        );
        assert_eq!(
            judge_locked(appealed, appealed, Side::Recipient, max, true),
            Ok(false)
        );
        let small = seen(Status::Claim, None, under);
        assert_eq!(
            judge_locked(small, small, Side::Sender, max, false),
            Ok(false)
        );
        assert_eq!(
            judge_locked(
                small,
                small,
                Side::Sender,
                parse_amount("1").unwrap(),
                false
            ),
            Err(Refused::SecondPerson),
            "a limit lowered before the lock is the one judged"
        );
    }

    // Catches: an approval someone else asked for, an agent approving themself, or a party approving their own case.
    #[test]
    fn the_second_person_is_neither_the_agent_nor_a_party_and_approves_this_agent() {
        assert_eq!(second_person(A, A, B, S, R), Ok(()));
        for (requester, approver) in [(B, "c"), (A, A), (A, S), (A, R)] {
            assert_eq!(
                second_person(A, requester, approver, S, R),
                Err(Refused::SecondPerson),
                "{requester} {approver}"
            );
        }
    }

    // Catches: any order of asks, answers, decisions and appeals that lets a party, or the first decider on its own
    // appeal, decide; that leaves more than one open question to a party; or that asks past the bound.
    #[test]
    fn a_random_walk_of_the_desk_keeps_its_rules() {
        let mut seed: u64 = 0x5eed_d15b_u64;
        let mut next = |n: u64| {
            seed = seed
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % n
        };
        let agents = [A, B, S, R];
        for _ in 0..2_000 {
            let mut status = Status::Claim;
            let mut open = [false, false];
            let mut asked = 0_i64;
            let mut first: Option<&str> = None;
            for _ in 0..30 {
                let agent = agents[usize::try_from(next(4)).unwrap()];
                let party = usize::try_from(next(2)).unwrap();
                match next(4) {
                    0 => {
                        let ok = may_work(agent, S, R)
                            .and_then(|()| may_ask(status, open[party], asked));
                        if ok.is_ok() {
                            assert!(on_desk(status) && !open[party] && asked < ASKS_MAX);
                            assert!(agent != S && agent != R);
                            open[party] = true;
                            asked += 1;
                        }
                    }
                    1 => open[party] = false,
                    2 => {
                        let ok =
                            may_work(agent, S, R).and_then(|()| may_decide(status, first, agent));
                        if ok.is_ok() && on_desk(status) {
                            assert!(agent != S && agent != R);
                            if status == Status::Appealed {
                                assert_ne!(
                                    first,
                                    Some(agent),
                                    "the first decider decided its appeal"
                                );
                                status = Status::Closed;
                            } else {
                                first = Some(agent);
                                status = Status::Decided;
                            }
                            open = [false, false];
                        }
                    }
                    _ => {
                        if status == Status::Decided {
                            status = Status::Appealed;
                        }
                    }
                }
                assert!(asked <= ASKS_MAX);
                assert!(on_desk(status) || open == [false, false]);
            }
        }
    }
}

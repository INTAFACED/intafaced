use service_kit::money::{Amount, format_amount};

use crate::errors::Refusal;
use crate::partner::refuse;
use crate::transfers::moves;

pub const KEY_SPACE: &str = "p2p";

pub fn refund_id(transfer_id: &str, sequence: i64) -> String {
    format!("refund:{transfer_id}:{sequence}")
}

pub fn ledger_key(transfer_id: &str, sequence: i64) -> String {
    moves::bank_transfer_key(KEY_SPACE, transfer_id, sequence)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Booked {
    pub sequence: i64,
    pub amount: Amount,
    pub ask_id: Option<String>,
    pub note: Option<String>,
    pub posted: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IssueAsk<'a> {
    pub sequence: i64,
    pub amount: Amount,
    pub ask_id: Option<&'a str>,
    pub note: Option<&'a str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Replay,
    Reserve,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hold {
    None,
    Open,
    Returned,
}

impl Hold {
    pub fn of(state: Option<&str>) -> Hold {
        match state {
            Some("placing" | "held" | "releasing" | "returning") => Hold::Open,
            Some("returned") => Hold::Returned,
            _ => Hold::None,
        }
    }
}

pub fn booked_total(booked: &[Booked]) -> Amount {
    booked.iter().map(|b| b.amount).sum()
}

pub fn posted_total(booked: &[Booked]) -> Amount {
    booked.iter().filter(|b| b.posted).map(|b| b.amount).sum()
}

pub fn received(amount: Amount, hold: Hold) -> Amount {
    match hold {
        Hold::Returned => Amount::ZERO,
        Hold::None | Hold::Open => amount,
    }
}

pub fn left(received: Amount, booked: &[Booked]) -> Amount {
    let rest = received.saturating_sub(booked_total(booked));
    if rest.is_negative() {
        Amount::ZERO
    } else {
        rest
    }
}

pub fn next_sequence(booked: &[Booked]) -> i64 {
    booked
        .iter()
        .map(|b| b.sequence)
        .max()
        .map_or(1, |m| m.saturating_add(1))
}

pub fn state(received: Amount, booked: &[Booked]) -> &'static str {
    let posted = posted_total(booked);
    if !posted.is_positive() {
        "not_refunded"
    } else if posted >= received {
        "refunded"
    } else {
        "partly_refunded"
    }
}

pub fn on_hold() -> Refusal {
    refuse(
        "bank.personal_refund_on_hold",
        "This payment is still on hold for its recipient: it is accepted or sent back by the hold, not refunded. Nothing was moved.",
    )
}

pub fn nothing_left() -> Refusal {
    refuse(
        "bank.personal_refund_nothing_left",
        "Everything this payment brought in has already been refunded or sent back. Nothing was moved.",
    )
}

pub fn exceeds(left: Amount) -> Refusal {
    refuse(
        "bank.personal_refund_exceeds_received",
        format!(
            "A refund cannot be more than what is left of the payment received: {} left. Nothing was moved.",
            format_amount(left)
        ),
    )
}

pub fn sequence_refusal(asked: i64, next: i64) -> Refusal {
    refuse(
        "bank.personal_refund_sequence",
        format!(
            "Refund {asked} is not the next refund of this payment; the next is {next}. Read the payment again. Nothing was moved."
        ),
    )
}

pub fn conflict(what: &str) -> Refusal {
    refuse(
        "bank.personal_refund_conflict",
        format!("{what} already exists on different terms. Nothing was moved or changed."),
    )
}

pub fn ask_closed(status: &str) -> Refusal {
    refuse(
        "bank.personal_refund_ask_closed",
        format!("This refund ask is {status}, so it cannot be answered or withdrawn now."),
    )
}

pub fn ask_open() -> Refusal {
    refuse(
        "bank.personal_refund_ask_open",
        "This payment already has an open refund ask. Withdraw it or wait for its answer before asking again.",
    )
}

fn not_positive() -> Refusal {
    refuse(
        "bank.validation_failed",
        "A refund amount must be more than zero.",
    )
}

pub fn decide(
    hold: Hold,
    received: Amount,
    booked: &[Booked],
    ask: &IssueAsk<'_>,
) -> Result<Decision, Refusal> {
    if let Some(earlier) = booked.iter().find(|b| b.sequence == ask.sequence) {
        let same = earlier.amount == ask.amount
            && earlier.ask_id.as_deref() == ask.ask_id
            && earlier.note.as_deref() == ask.note;
        return if same {
            Ok(Decision::Replay)
        } else {
            Err(conflict(&format!("Refund {}", ask.sequence)))
        };
    }
    if hold == Hold::Open {
        return Err(on_hold());
    }
    if !ask.amount.is_positive() {
        return Err(not_positive());
    }
    let next = next_sequence(booked);
    if ask.sequence != next {
        return Err(sequence_refusal(ask.sequence, next));
    }
    if let Some(a) = ask.ask_id
        && booked.iter().any(|b| b.ask_id.as_deref() == Some(a))
    {
        return Err(ask_closed("already being refunded"));
    }
    let rest = left(received, booked);
    if !rest.is_positive() {
        return Err(nothing_left());
    }
    if ask.amount > rest {
        return Err(exceeds(rest));
    }
    Ok(Decision::Reserve)
}

pub fn ask_amount(
    hold: Hold,
    received: Amount,
    booked: &[Booked],
    requested: Option<Amount>,
) -> Result<Amount, Refusal> {
    if hold == Hold::Open {
        return Err(on_hold());
    }
    let rest = left(received, booked);
    if !rest.is_positive() {
        return Err(nothing_left());
    }
    match requested {
        None => Ok(rest),
        Some(a) if !a.is_positive() => Err(not_positive()),
        Some(a) if a > rest => Err(exceeds(rest)),
        Some(a) => Ok(a),
    }
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::panic,
        clippy::indexing_slicing,
        reason = "a test: a failure is the point"
    )]

    use std::collections::BTreeMap;

    use service_kit::money::parse_amount;

    use super::*;

    fn amt(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    fn code(r: &Refusal) -> String {
        match r {
            Refusal::Bank(e) => e.row.code.to_owned(),
            Refusal::Trpc(e) => e.cause.clone().unwrap_or_default(),
            Refusal::Other(m) => m.clone(),
        }
    }

    fn row(sequence: i64, amount: &str, posted: bool) -> Booked {
        Booked {
            sequence,
            amount: amt(amount),
            ask_id: None,
            note: None,
            posted,
        }
    }

    fn ask(sequence: i64, amount: &str) -> IssueAsk<'static> {
        IssueAsk {
            sequence,
            amount: amt(amount),
            ask_id: None,
            note: None,
        }
    }

    #[test]
    fn the_key_is_the_payments_own_occurrence_never_the_send_itself() {
        assert_eq!(refund_id("t-123456", 2), "refund:t-123456:2");
        assert_eq!(ledger_key("t-123456", 2), "bank.transfer.p2p:t-123456:2");
        assert_ne!(
            ledger_key("t-123456", 1),
            crate::transfers::personal::send_key("t-123456")
        );
    }

    #[test]
    fn a_first_refund_may_be_all_or_part_and_never_more() {
        let got = |a: &str| decide(Hold::None, amt("10"), &[], &ask(1, a));
        assert_eq!(got("10").unwrap(), Decision::Reserve);
        assert_eq!(got("0.000000000000000001").unwrap(), Decision::Reserve);
        assert_eq!(
            code(&got("10.000000000000000001").unwrap_err()),
            "bank.personal_refund_exceeds_received"
        );
        assert_eq!(code(&got("0").unwrap_err()), "bank.validation_failed");
    }

    #[test]
    fn what_is_left_counts_refunds_still_confirming() {
        let booked = [row(1, "4", true), row(2, "5", false)];
        assert_eq!(left(amt("10"), &booked), amt("1"));
        assert_eq!(
            decide(Hold::None, amt("10"), &booked, &ask(3, "1")).unwrap(),
            Decision::Reserve
        );
        let over = decide(Hold::None, amt("10"), &booked, &ask(3, "1.5")).unwrap_err();
        assert_eq!(code(&over), "bank.personal_refund_exceeds_received");
        assert!(format!("{over:?}").contains("1 left"));
        let full = [row(1, "4", true), row(2, "6", true)];
        assert_eq!(
            code(&decide(Hold::None, amt("10"), &full, &ask(3, "1")).unwrap_err()),
            "bank.personal_refund_nothing_left"
        );
    }

    #[test]
    fn a_retry_of_the_same_refund_replays_and_other_terms_conflict() {
        let booked = [row(1, "4", false)];
        assert_eq!(
            decide(Hold::None, amt("10"), &booked, &ask(1, "4")).unwrap(),
            Decision::Replay
        );
        assert_eq!(
            code(&decide(Hold::None, amt("10"), &booked, &ask(1, "5")).unwrap_err()),
            "bank.personal_refund_conflict"
        );
        let noted = IssueAsk {
            note: Some("sorry"),
            ..ask(1, "4")
        };
        assert_eq!(
            code(&decide(Hold::None, amt("10"), &booked, &noted).unwrap_err()),
            "bank.personal_refund_conflict"
        );
        let full = [row(1, "10", true)];
        assert_eq!(
            decide(Hold::Returned, amt("0"), &full, &ask(1, "10")).unwrap(),
            Decision::Replay
        );
    }

    #[test]
    fn only_the_next_refund_number_is_taken() {
        let booked = [row(1, "1", true)];
        let skip = decide(Hold::None, amt("10"), &booked, &ask(3, "1")).unwrap_err();
        assert_eq!(code(&skip), "bank.personal_refund_sequence");
        assert!(format!("{skip:?}").contains("the next is 2"));
        assert_eq!(
            code(&decide(Hold::None, amt("10"), &[], &ask(2, "1")).unwrap_err()),
            "bank.personal_refund_sequence"
        );
    }

    #[test]
    fn a_held_payment_is_decided_by_its_hold_and_a_returned_one_has_nothing_left() {
        assert_eq!(Hold::of(Some("held")), Hold::Open);
        assert_eq!(Hold::of(Some("placing")), Hold::Open);
        assert_eq!(Hold::of(Some("returning")), Hold::Open);
        assert_eq!(Hold::of(Some("releasing")), Hold::Open);
        assert_eq!(Hold::of(Some("returned")), Hold::Returned);
        assert_eq!(Hold::of(Some("released")), Hold::None);
        assert_eq!(Hold::of(Some("lapsed")), Hold::None);
        assert_eq!(Hold::of(None), Hold::None);
        assert_eq!(
            code(&decide(Hold::Open, amt("10"), &[], &ask(1, "1")).unwrap_err()),
            "bank.personal_refund_on_hold"
        );
        let back = received(amt("10"), Hold::Returned);
        assert_eq!(
            code(&decide(Hold::Returned, back, &[], &ask(1, "1")).unwrap_err()),
            "bank.personal_refund_nothing_left"
        );
        assert_eq!(
            code(&ask_amount(Hold::Open, amt("10"), &[], None).unwrap_err()),
            "bank.personal_refund_on_hold"
        );
    }

    #[test]
    fn one_ask_is_answered_by_one_refund() {
        let mut first = row(1, "2", false);
        first.ask_id = Some("ask-1".to_owned());
        let again = IssueAsk {
            ask_id: Some("ask-1"),
            ..ask(2, "1")
        };
        assert_eq!(
            code(&decide(Hold::None, amt("10"), &[first], &again).unwrap_err()),
            "bank.personal_refund_ask_closed"
        );
    }

    #[test]
    fn an_ask_takes_what_is_left_unless_it_names_less() {
        let booked = [row(1, "3", true)];
        assert_eq!(
            ask_amount(Hold::None, amt("10"), &booked, None).unwrap(),
            amt("7")
        );
        assert_eq!(
            ask_amount(Hold::None, amt("10"), &booked, Some(amt("2.5"))).unwrap(),
            amt("2.5")
        );
        assert_eq!(
            code(&ask_amount(Hold::None, amt("10"), &booked, Some(amt("7.01"))).unwrap_err()),
            "bank.personal_refund_exceeds_received"
        );
        assert_eq!(
            code(&ask_amount(Hold::None, amt("10"), &booked, Some(amt("0"))).unwrap_err()),
            "bank.validation_failed"
        );
        assert_eq!(
            code(&ask_amount(Hold::None, amt("3"), &booked, None).unwrap_err()),
            "bank.personal_refund_nothing_left"
        );
    }

    #[test]
    fn the_state_follows_what_has_posted() {
        assert_eq!(state(amt("10"), &[]), "not_refunded");
        assert_eq!(state(amt("10"), &[row(1, "4", false)]), "not_refunded");
        assert_eq!(state(amt("10"), &[row(1, "4", true)]), "partly_refunded");
        assert_eq!(
            state(amt("10"), &[row(1, "4", true), row(2, "6", true)]),
            "refunded"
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
        fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
    }

    #[derive(Default)]
    struct World {
        rows: BTreeMap<i64, Booked>,
        journal: BTreeMap<i64, Amount>,
        in_flight: Vec<(i64, Amount)>,
    }

    impl World {
        fn booked(&self) -> Vec<Booked> {
            self.rows.values().cloned().collect()
        }
        fn mark_posted(&mut self, seq: i64, amount: Amount) {
            self.rows
                .entry(seq)
                .and_modify(|r| r.posted = true)
                .or_insert(Booked {
                    sequence: seq,
                    amount,
                    ask_id: None,
                    note: None,
                    posted: true,
                });
        }
        fn post(&mut self, seq: i64, amount: Amount) -> Amount {
            *self.journal.entry(seq).or_insert(amount)
        }
        fn land_one(&mut self) {
            if !self.in_flight.is_empty() {
                let (seq, amount) = self.in_flight.remove(0);
                self.post(seq, amount);
            }
        }
        fn settle(&mut self, aged: bool) {
            let reserved: Vec<(i64, Amount)> = self
                .rows
                .values()
                .filter(|r| !r.posted)
                .map(|r| (r.sequence, r.amount))
                .collect();
            for (seq, amount) in reserved {
                if let Some(&booked) = self.journal.get(&seq) {
                    assert_eq!(booked, amount, "a key holds one refund");
                    self.mark_posted(seq, amount);
                } else if aged && !self.in_flight.iter().any(|(s, _)| *s == seq) {
                    self.rows.remove(&seq);
                }
            }
        }
    }

    #[test]
    fn under_any_order_of_retries_crashes_and_lost_replies_the_refunds_never_pass_what_was_received()
     {
        let received = amt("100");
        let unit = amt("0.01");
        for seed in 1..=400_u64 {
            let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
            let mut w = World::default();
            for _ in 0..60 {
                let booked = w.booked();
                let next = next_sequence(&booked);
                let seq = match rng.below(4) {
                    0 if next > 1 => {
                        i64::try_from(rng.below(u64::try_from(next).unwrap())).unwrap() + 1
                    }
                    1 => next + 1,
                    _ => next,
                };
                let cents = i128::from(rng.below(6_000)) + 1;
                let amount = match booked.iter().find(|b| b.sequence == seq) {
                    Some(b) if rng.below(2) == 0 => b.amount,
                    _ => unit.saturating_times(cents),
                };
                let a = IssueAsk {
                    sequence: seq,
                    amount,
                    ask_id: None,
                    note: None,
                };
                if rng.below(4) == 0 {
                    w.land_one();
                }
                if rng.below(5) == 0 {
                    w.settle(rng.below(2) == 0);
                    continue;
                }
                let Ok(decision) = decide(Hold::None, received, &booked, &a) else {
                    continue;
                };
                if decision == Decision::Reserve {
                    w.rows.insert(
                        seq,
                        Booked {
                            sequence: seq,
                            amount,
                            ask_id: None,
                            note: None,
                            posted: false,
                        },
                    );
                }
                match rng.below(5) {
                    0 => {}
                    1 => {
                        if w.journal.contains_key(&seq) {
                            let booked = w.post(seq, amount);
                            w.mark_posted(seq, booked);
                        } else if !w.in_flight.iter().any(|(s, _)| *s == seq) {
                            w.rows.retain(|s, r| *s != seq || r.posted);
                        }
                    }
                    2 => w.in_flight.push((seq, amount)),
                    _ => {
                        let booked = w.post(seq, amount);
                        w.mark_posted(seq, booked);
                    }
                }
                let moved: Amount = w.journal.values().copied().sum();
                assert!(
                    moved <= received,
                    "seed {seed}: {} moved",
                    format_amount(moved)
                );
                assert!(booked_total(&w.booked()) <= received, "seed {seed}");
            }
            while !w.in_flight.is_empty() {
                w.land_one();
            }
            w.settle(true);
            let moved: Amount = w.journal.values().copied().sum();
            assert_eq!(
                moved,
                posted_total(&w.booked()),
                "seed {seed}: every post the ledger holds is a posted refund row, once"
            );
            assert!(moved <= received, "seed {seed}");
            assert!(w.rows.values().all(|r| r.posted), "seed {seed}");
        }
    }
}

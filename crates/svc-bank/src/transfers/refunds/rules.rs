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

    // Catches: a reserve, post, read-back or release rule that lets a payment's refunds pass what it brought in, or
    // leaves a ledger post with no posted row, under some order of retries, lost replies and late posts; the fixed
    // scenarios of the database tests walk only the orders someone thought of.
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

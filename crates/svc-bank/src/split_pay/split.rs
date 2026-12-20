//! One bill cut into parts, exactly (J-pay-07: PP-send-request-15 and -16).
//!
//! Money is a scaled integer here (`Amount`, 18 places); nothing is ever a float.
//!
//! **The remainder rule.** An even split cuts at the bill's own decimal places, as written: "10.00" is cut in cents,
//! "10" in whole units, "0.300" in thousandths. With `u` the bill in those units and `n` people, everyone gets
//! `u / n` units, and the remainder `u % n` goes one unit each to the first `u % n` people in the order they were
//! listed. So the parts always add up to the bill exactly, no two parts differ by more than one unit, and the same
//! bill and list always cut the same way. An exact split takes each person's amount as given, and they must add up to
//! the bill exactly. A part of zero is refused: a payment request is never for nothing.

use service_kit::money::{Amount, parse_amount};

use crate::errors::Refusal;
use crate::partner::refuse;

pub const PARTS_INVALID: &str = "bank.split_parts_invalid";
pub const PARTS_MISMATCH: &str = "bank.split_parts_mismatch";
pub const PART_ZERO: &str = "bank.split_part_zero";
pub const PERSON_REPEATED: &str = "bank.split_person_repeated";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Even,
    Exact,
}

impl Mode {
    pub fn parse(s: &str) -> Result<Mode, Refusal> {
        match s {
            "even" => Ok(Mode::Even),
            "exact" => Ok(Mode::Exact),
            _ => Err(refuse(
                PARTS_INVALID,
                "A split is \"even\" or \"exact\" (bank.split_parts_invalid)",
            )),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Mode::Even => "even",
            Mode::Exact => "exact",
        }
    }
}

/// One person's place in a split, as asked: who, and (for an exact split) how much.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ask {
    pub user_id: String,
    pub amount: Option<String>,
}

/// The decimal places a bill is written to: `"10.50"` is 2, `"10"` is 0. `None` for text that is no plain decimal of at
/// most 18 places.
pub fn places(text: &str) -> Option<u32> {
    let (whole, frac) = match text.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (text, None),
    };
    if whole.is_empty() || !whole.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    match frac {
        None => Some(0),
        Some(f) if !f.is_empty() && f.len() <= 18 && f.bytes().all(|b| b.is_ascii_digit()) => {
            u32::try_from(f.len()).ok()
        }
        Some(_) => None,
    }
}

fn unit_of(places: u32) -> Option<i128> {
    10_i128.checked_pow(18_u32.checked_sub(places)?)
}

/// Cuts `total` into `n` parts at `places` decimal places by the remainder rule above. `None` when `n` is zero or the
/// total is not a whole number of those units.
pub fn even(total: Amount, places: u32, n: usize) -> Option<Vec<Amount>> {
    let unit = unit_of(places)?;
    let count = i128::try_from(n).ok().filter(|c| *c > 0)?;
    let scaled = total.scaled();
    if scaled < 0 || scaled % unit != 0 {
        return None;
    }
    let units = scaled / unit;
    let (base, extra) = (units / count, units % count);
    let mut out = Vec::with_capacity(n);
    let mut i: i128 = 0;
    while i < count {
        let mine = base.checked_add(i128::from(i < extra))?;
        out.push(Amount::from_scaled(mine.checked_mul(unit)?));
        i = i.checked_add(1)?;
    }
    Some(out)
}

fn invalid(message: &str) -> Refusal {
    refuse(PARTS_INVALID, format!("{message} ({PARTS_INVALID})"))
}

/// The parts of one bill, in the order asked, checked: nobody twice, every part above zero, and the parts adding up to
/// the bill exactly.
pub fn cut(total_text: &str, mode: Mode, asks: &[Ask]) -> Result<Vec<(String, Amount)>, Refusal> {
    let total = parse_amount(total_text).map_err(Refusal::Other)?;
    let places = places(total_text).ok_or_else(|| invalid("The bill is no plain decimal"))?;
    if asks.is_empty() {
        return Err(invalid("A split names at least one person"));
    }
    let mut seen = std::collections::BTreeSet::new();
    for a in asks {
        if !seen.insert(a.user_id.as_str()) {
            return Err(refuse(
                PERSON_REPEATED,
                format!("Each person is named once in a split ({PERSON_REPEATED})"),
            ));
        }
    }
    let amounts = match mode {
        Mode::Even => {
            if asks.iter().any(|a| a.amount.is_some()) {
                return Err(invalid("An even split names no amounts"));
            }
            even(total, places, asks.len()).ok_or_else(|| invalid("The bill cannot be cut"))?
        }
        Mode::Exact => {
            let mut out = Vec::with_capacity(asks.len());
            for a in asks {
                let Some(text) = a.amount.as_deref() else {
                    return Err(invalid("An exact split names every amount"));
                };
                out.push(parse_amount(text).map_err(Refusal::Other)?);
            }
            let mut sum = Amount::ZERO;
            for a in &out {
                sum = sum
                    .checked_add(*a)
                    .ok_or_else(|| invalid("The parts are too large"))?;
            }
            if sum != total {
                return Err(refuse(
                    PARTS_MISMATCH,
                    format!(
                        "The parts add up to {}, not the bill's {} ({PARTS_MISMATCH})",
                        service_kit::money::format_amount(sum),
                        service_kit::money::format_amount(total)
                    ),
                ));
            }
            out
        }
    };
    if amounts.iter().any(|a| !a.is_positive()) {
        return Err(refuse(
            PART_ZERO,
            format!("Every part of a split is above zero ({PART_ZERO})"),
        ));
    }
    Ok(asks
        .iter()
        .zip(amounts)
        .map(|(a, amount)| (a.user_id.clone(), amount))
        .collect())
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::indexing_slicing,
        clippy::panic,
        reason = "a test"
    )]
    use super::*;
    use service_kit::money::format_amount;

    fn ask(id: &str, amount: Option<&str>) -> Ask {
        Ask {
            user_id: id.to_owned(),
            amount: amount.map(str::to_owned),
        }
    }

    fn texts(parts: &[(String, Amount)]) -> Vec<String> {
        parts.iter().map(|(_, a)| format_amount(*a)).collect()
    }

    fn code(r: &Refusal) -> String {
        match r {
            Refusal::Bank(e) => e.row.code.to_owned(),
            other => panic!("not a bank refusal: {other:?}"),
        }
    }

    // Catches: an even split that loses or invents a unit (10.00 among three as 3.33 each, or the remainder given to
    // the last person or cut in the asset's 18 places instead of the bill's); the amount schema accepts any decimal and
    // nothing else reads the remainder rule.
    #[test]
    fn an_even_split_cuts_at_the_bills_places_and_gives_the_remainder_to_the_first_listed() {
        let people = [ask("a", None), ask("b", None), ask("c", None)];
        for (bill, want) in [
            ("10.00", ["3.34", "3.33", "3.33"]),
            ("10", ["4", "3", "3"]),
            ("0.05", ["0.02", "0.02", "0.01"]),
            ("0.300", ["0.1", "0.1", "0.1"]),
            ("9.00", ["3", "3", "3"]),
        ] {
            assert_eq!(
                texts(&cut(bill, Mode::Even, &people).unwrap()),
                want,
                "{bill}"
            );
        }
        assert_eq!(
            texts(
                &cut(
                    "10",
                    Mode::Exact,
                    &[ask("a", Some("7.5")), ask("b", Some("2.50"))]
                )
                .unwrap()
            ),
            ["7.5", "2.5"]
        );
    }

    // Catches: a split whose parts do not add up to the bill, ask someone for nothing, or name a person twice, being
    // turned into payment requests; the input schema checks each amount's shape, not how the parts relate to the bill.
    #[test]
    fn a_cut_that_is_not_the_bill_exactly_is_refused_by_name() {
        let cases: [(&str, Mode, Vec<Ask>, &str); 7] = [
            (
                "10",
                Mode::Exact,
                vec![ask("a", Some("7.5")), ask("b", Some("2.49"))],
                PARTS_MISMATCH,
            ),
            (
                "10",
                Mode::Exact,
                vec![ask("a", Some("10")), ask("b", Some("0"))],
                PART_ZERO,
            ),
            (
                "0.02",
                Mode::Even,
                vec![ask("a", None), ask("b", None), ask("c", None)],
                PART_ZERO,
            ),
            (
                "10",
                Mode::Even,
                vec![ask("a", Some("5")), ask("b", None)],
                PARTS_INVALID,
            ),
            (
                "10",
                Mode::Exact,
                vec![ask("a", Some("5")), ask("b", None)],
                PARTS_INVALID,
            ),
            (
                "10",
                Mode::Even,
                vec![ask("a", None), ask("a", None)],
                PERSON_REPEATED,
            ),
            ("10", Mode::Even, vec![], PARTS_INVALID),
        ];
        for (bill, mode, asks, want) in &cases {
            assert_eq!(
                code(&cut(bill, *mode, asks).unwrap_err()),
                *want,
                "{bill} {asks:?}"
            );
        }
        assert_eq!(code(&Mode::parse("half").unwrap_err()), PARTS_INVALID);
    }

    /// A small deterministic generator, written here so the test needs no library (xorshift64*).
    struct Rng(u64);

    impl Rng {
        fn next(&mut self) -> u64 {
            let mut x = self.0;
            x ^= x >> 12;
            x ^= x << 25;
            x ^= x >> 27;
            self.0 = x;
            x.wrapping_mul(0x2545_f491_4f6c_dd1d)
        }

        fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
    }

    // Catches: a remainder rule that drifts for some count or number of places (a part off by a unit, parts that no
    // longer add up to the bill); the fixed rows above cannot reach every count and scale.
    #[test]
    fn every_even_split_adds_up_to_the_bill_and_differs_by_at_most_one_unit() {
        let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
        for _ in 0..20_000 {
            let places = u32::try_from(rng.below(19)).unwrap();
            let n = usize::try_from(rng.below(60) + 1).unwrap();
            let units = i128::from(rng.below(1_000_000_000_000));
            let unit = unit_of(places).unwrap();
            let total = Amount::from_scaled(units * unit);
            let parts = even(total, places, n).unwrap();
            assert_eq!(parts.len(), n);
            assert_eq!(
                parts.iter().copied().sum::<Amount>(),
                total,
                "{places} {n} {units}"
            );
            let max = parts.iter().max().unwrap().scaled();
            let min = parts.iter().min().unwrap().scaled();
            assert!(max - min <= unit, "{places} {n} {units}");
            assert!(
                parts.windows(2).all(|w| w[0] >= w[1]),
                "the larger parts come first"
            );
            assert!(
                parts.iter().all(|p| p.scaled() % unit == 0),
                "every part is whole units"
            );
        }
    }
}

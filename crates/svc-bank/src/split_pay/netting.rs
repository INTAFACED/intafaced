//! A group's balances and who pays whom to settle it (J-pay-07: PP-send-request-17).
//!
//! A member's balance is what they paid for the group, less their parts of its expenses, plus what they sent other
//! members to settle, less what they received. Every expense's parts add up to the expense exactly (`split::cut`) and
//! every settlement leaves one member and reaches another, so the balances of a group always add up to zero: what some
//! are owed, others owe. A balance above zero is owed to that member; below zero, that member owes.
//!
//! The plan pays the largest debt to the largest credit first, until every balance is zero. It conserves every balance
//! (making the plan's sends leaves everyone at zero), nobody both pays and receives, and it needs at most one send
//! fewer than the members who are not yet square. Ties go by user id, so the same balances always give the same plan.

use std::collections::BTreeMap;

use service_kit::money::Amount;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Position {
    pub paid: Amount,
    pub owed: Amount,
    pub sent: Amount,
    pub received: Amount,
}

impl Position {
    /// Above zero: the group owes this member. Below zero: this member owes the group. `None` only past the range of
    /// money, which the store's numeric(38, 18) columns never reach.
    pub fn balance(&self) -> Option<Amount> {
        self.paid
            .checked_sub(self.owed)?
            .checked_add(self.sent)?
            .checked_sub(self.received)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Expense {
    pub paid_by: String,
    pub amount: Amount,
    pub parts: Vec<(String, Amount)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settlement {
    pub from: String,
    pub to: String,
    pub amount: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Send {
    pub from: String,
    pub to: String,
    pub amount: Amount,
}

fn add(slot: &mut Amount, by: Amount) -> Option<()> {
    *slot = slot.checked_add(by)?;
    Some(())
}

/// Every member's position, members first in the order given; anyone named only by an expense or a settlement is
/// added after them.
pub fn positions(
    members: &[String],
    expenses: &[Expense],
    settlements: &[Settlement],
) -> Option<BTreeMap<String, Position>> {
    let mut out: BTreeMap<String, Position> = members
        .iter()
        .map(|m| (m.clone(), Position::default()))
        .collect();
    for e in expenses {
        add(
            &mut out.entry(e.paid_by.clone()).or_default().paid,
            e.amount,
        )?;
        for (who, part) in &e.parts {
            add(&mut out.entry(who.clone()).or_default().owed, *part)?;
        }
    }
    for s in settlements {
        add(&mut out.entry(s.from.clone()).or_default().sent, s.amount)?;
        add(&mut out.entry(s.to.clone()).or_default().received, s.amount)?;
    }
    Some(out)
}

/// The sends that square every balance, largest debt to largest credit first.
pub fn plan(balances: &BTreeMap<String, Amount>) -> Option<Vec<Send>> {
    let mut owes: Vec<(String, Amount)> = Vec::new();
    let mut owed: Vec<(String, Amount)> = Vec::new();
    for (who, b) in balances {
        if b.is_negative() {
            owes.push((who.clone(), b.checked_abs()?));
        } else if b.is_positive() {
            owed.push((who.clone(), *b));
        }
    }
    let order = |a: &(String, Amount), b: &(String, Amount)| b.1.cmp(&a.1).then(a.0.cmp(&b.0));
    owes.sort_by(order);
    owed.sort_by(order);
    let mut out = Vec::new();
    let (mut i, mut j) = (0_usize, 0_usize);
    while let (Some(debtor), Some(creditor)) = (owes.get(i).cloned(), owed.get(j).cloned()) {
        let amount = debtor.1.min(creditor.1);
        out.push(Send {
            from: debtor.0.clone(),
            to: creditor.0.clone(),
            amount,
        });
        let left_debt = debtor.1.checked_sub(amount)?;
        let left_credit = creditor.1.checked_sub(amount)?;
        if let Some(d) = owes.get_mut(i) {
            d.1 = left_debt;
        }
        if let Some(c) = owed.get_mut(j) {
            c.1 = left_credit;
        }
        if left_debt.is_zero() {
            i = i.checked_add(1)?;
        }
        if left_credit.is_zero() {
            j = j.checked_add(1)?;
        }
    }
    Some(out)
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
    use crate::split_pay::split::{self, Ask, Mode};
    use service_kit::money::{format_amount, parse_amount};

    fn amt(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    fn balances(p: &BTreeMap<String, Position>) -> BTreeMap<String, Amount> {
        p.iter()
            .map(|(k, v)| (k.clone(), v.balance().unwrap()))
            .collect()
    }

    #[test]
    fn a_dinner_paid_by_one_and_split_three_ways_leaves_two_owing_the_payer() {
        let members = ["ada", "bob", "cy"].map(str::to_owned).to_vec();
        let parts = split::cut(
            "30.00",
            Mode::Even,
            &members
                .iter()
                .map(|m| Ask {
                    user_id: m.clone(),
                    amount: None,
                })
                .collect::<Vec<_>>(),
        )
        .unwrap();
        let expenses = [Expense {
            paid_by: "ada".to_owned(),
            amount: amt("30"),
            parts,
        }];
        let p = positions(&members, &expenses, &[]).unwrap();
        let b = balances(&p);
        assert_eq!(b["ada"], amt("20"));
        assert_eq!(b["bob"], amt("-10"));
        assert_eq!(b["cy"], amt("-10"));
        let sends = plan(&b).unwrap();
        assert_eq!(
            sends
                .iter()
                .map(|s| format!("{}>{} {}", s.from, s.to, format_amount(s.amount)))
                .collect::<Vec<_>>(),
            ["bob>ada 10", "cy>ada 10"]
        );
        let settled = positions(
            &members,
            &expenses,
            &[Settlement {
                from: "bob".to_owned(),
                to: "ada".to_owned(),
                amount: amt("10"),
            }],
        )
        .unwrap();
        let b = balances(&settled);
        assert_eq!(b["bob"], Amount::ZERO);
        assert_eq!(b["ada"], amt("10"));
        assert_eq!(plan(&b).unwrap().len(), 1);
    }

    #[test]
    fn a_square_group_needs_no_send() {
        let b: BTreeMap<String, Amount> = [
            ("a".to_owned(), Amount::ZERO),
            ("b".to_owned(), Amount::ZERO),
        ]
        .into();
        assert!(plan(&b).unwrap().is_empty());
        assert!(plan(&BTreeMap::new()).unwrap().is_empty());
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

        fn below(&mut self, n: u64) -> usize {
            usize::try_from(self.next() % n).unwrap()
        }

        /// A decimal of 0 to 4 places, written as a person would type it.
        fn decimal(&mut self) -> String {
            let whole = self.next() % 5_000;
            match self.below(5) {
                0 => format!("{}", whole + 1),
                places => {
                    let frac = self.next() % 10_u64.pow(u32::try_from(places).unwrap());
                    format!("{whole}.{frac:0width$}", width = places)
                }
            }
        }
    }

    fn random_group(rng: &mut Rng) -> (Vec<String>, Vec<Expense>, Vec<Settlement>) {
        let members: Vec<String> = (0..2 + rng.below(11)).map(|i| format!("m{i:02}")).collect();
        let mut expenses = Vec::new();
        for _ in 0..rng.below(25) {
            let total = rng.decimal();
            let mut chosen: Vec<String> = members
                .iter()
                .filter(|_| rng.below(3) != 0)
                .cloned()
                .collect();
            if chosen.is_empty() {
                chosen.push(members[0].clone());
            }
            let asks: Vec<Ask> = if rng.below(2) == 0 {
                chosen
                    .iter()
                    .map(|c| Ask {
                        user_id: c.clone(),
                        amount: None,
                    })
                    .collect()
            } else {
                let parts =
                    split::even(amt(&total), split::places(&total).unwrap(), chosen.len()).unwrap();
                chosen
                    .iter()
                    .zip(parts)
                    .map(|(c, p)| Ask {
                        user_id: c.clone(),
                        amount: Some(format_amount(p)),
                    })
                    .collect()
            };
            let mode = if asks[0].amount.is_some() {
                Mode::Exact
            } else {
                Mode::Even
            };
            let Ok(parts) = split::cut(&total, mode, &asks) else {
                continue;
            };
            expenses.push(Expense {
                paid_by: members[rng.below(members.len() as u64)].clone(),
                amount: amt(&total),
                parts,
            });
        }
        let mut settlements = Vec::new();
        for _ in 0..rng.below(8) {
            let from = members[rng.below(members.len() as u64)].clone();
            let to = members[rng.below(members.len() as u64)].clone();
            if from != to {
                settlements.push(Settlement {
                    from,
                    to,
                    amount: amt(&rng.decimal()),
                });
            }
        }
        (members, expenses, settlements)
    }

    #[test]
    fn the_balances_of_any_group_add_up_to_zero_and_the_plan_squares_everyone() {
        let mut rng = Rng(0x2545_f491_4f6c_dd1d);
        for case in 0..5_000 {
            let (members, expenses, mut settlements) = random_group(&mut rng);
            let p = positions(&members, &expenses, &settlements).unwrap();
            let b = balances(&p);
            assert_eq!(
                b.values().copied().sum::<Amount>(),
                Amount::ZERO,
                "case {case}: the balances add up to zero"
            );
            let sends = plan(&b).unwrap();
            let open = b.values().filter(|v| !v.is_zero()).count();
            assert!(
                sends.len() <= open.saturating_sub(1),
                "case {case}: {} sends for {open} open balances",
                sends.len()
            );
            assert!(
                sends
                    .iter()
                    .all(|s| s.amount.is_positive() && s.from != s.to)
            );
            let payers: std::collections::BTreeSet<&str> =
                sends.iter().map(|s| s.from.as_str()).collect();
            assert!(
                sends.iter().all(|s| !payers.contains(s.to.as_str())),
                "case {case}: nobody both pays and receives"
            );
            for s in &sends {
                assert!(b[&s.from].is_negative() && b[&s.to].is_positive());
            }
            settlements.extend(sends.iter().map(|s| Settlement {
                from: s.from.clone(),
                to: s.to.clone(),
                amount: s.amount,
            }));
            let after = balances(&positions(&members, &expenses, &settlements).unwrap());
            assert!(
                after.values().all(|v| v.is_zero()),
                "case {case}: making the plan's sends squares every member"
            );
            assert_eq!(
                plan(&b).unwrap(),
                sends,
                "case {case}: the plan is the same each time"
            );
        }
    }
}

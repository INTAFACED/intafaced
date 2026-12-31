//! What had come into a person's Spending and what had left it at any moment, from the book that keeps every move. A paper about a month
//! needs it: without it the money somebody moved into their own Spending reads as gone.
use std::collections::BTreeMap;

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::time::Instant;

use super::{AccountRef, CARD_HOLDS_OWNER, State, add};
use crate::errors::Refusal;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Passed {
    /// All that ever came in until then, and all that ever left. What lay there is the first less the second.
    pub came: Amount,
    pub left: Amount,
}

const NOTHING: Passed = Passed {
    came: Amount::ZERO,
    left: Amount::ZERO,
};

struct Line<'a> {
    at: Instant,
    asset: &'a str,
    came: bool,
    amount: Amount,
}

impl State {
    /// For each of these moments, asset by asset. What a card holds is the owner's until a shop collects it, and what lies in a pot is
    /// theirs until it goes, so neither has left. Between the owner's own places nothing comes in or leaves.
    pub fn passed_until(
        &self,
        user_id: &str,
        moments: &[Instant],
    ) -> Result<Vec<BTreeMap<String, Passed>>, Refusal> {
        self.sure()?;
        let theirs = |a: &AccountRef| a.user_id == user_id || a.user_id == CARD_HOLDS_OWNER;
        let mut lines = Vec::new();
        for m in self.book.person(user_id) {
            let line = |came| Line {
                at: m.moved_at,
                asset: &m.from.asset_id,
                came,
                amount: m.amount,
            };
            match (theirs(&m.from), theirs(&m.to)) {
                (true, false) => lines.push(line(false)),
                (false, true) => lines.push(line(true)),
                _ => {}
            }
            // A purchase that was collected in one piece doesn't stand in its owner's own list.
            if m.to.user_id == CARD_HOLDS_OWNER
                && let Some(collected) = m
                    .key
                    .strip_prefix("card.partner.hold:")
                    .and_then(|id| self.book.by_key(&format!("card.partner.capture:{id}")))
            {
                lines.push(Line {
                    at: collected.moved_at,
                    asset: &m.from.asset_id,
                    came: false,
                    amount: collected.amount,
                });
            }
        }
        moments
            .iter()
            .map(|until| {
                let mut all = BTreeMap::<String, Passed>::new();
                for one in lines.iter().filter(|one| one.at <= *until) {
                    let sum = all.entry(one.asset.to_owned()).or_insert(NOTHING);
                    let side = if one.came {
                        &mut sum.came
                    } else {
                        &mut sum.left
                    };
                    *side = add(*side, one.amount)?;
                }
                Ok(all)
            })
            .collect()
    }
}

pub fn view(moments: &[Instant], passed: &[BTreeMap<String, Passed>]) -> Json {
    Json::obj([
        ("held", Json::Bool(true)),
        (
            "moments",
            Json::Array(
                moments
                    .iter()
                    .zip(passed)
                    .map(|(at, assets)| {
                        Json::obj([
                            ("at", Json::str(at.iso())),
                            (
                                "assets",
                                Json::Array(
                                    assets
                                        .iter()
                                        .map(|(asset, p)| {
                                            Json::obj([
                                                ("assetId", Json::str(asset.clone())),
                                                ("came", Json::str(format_amount(p.came))),
                                                ("left", Json::str(format_amount(p.left))),
                                            ])
                                        })
                                        .collect(),
                                ),
                            ),
                        ])
                    })
                    .collect(),
            ),
        ),
    ])
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "a test")]
mod tests {
    use super::*;
    use crate::partner::{CardStep, Funding, TestPartner, card_network_account, fees_account, sub};
    use crate::transfers::ports::MemoryIdentity;
    use service_kit::money::parse_amount;

    fn amt(text: &str) -> Amount {
        parse_amount(text).unwrap()
    }

    /// The answer of every moment, as "in/out", and that it is what lies there now.
    fn told(p: &TestPartner, user: &str, moments: &[i64]) -> Vec<String> {
        let mut state = p.lock();
        let at: Vec<Instant> = moments.iter().map(|t| Instant(*t)).collect();
        let all = state.passed_until(user, &at).unwrap();
        let last = Instant(*moments.last().unwrap());
        let lies = state
            .balances(user, last)
            .iter()
            .filter_map(|b| b.amount)
            .chain(state.on_cards(user).unwrap().into_values())
            .fold(Amount::ZERO, |a, b| add(a, b).unwrap());
        let of = |one: &BTreeMap<String, Passed>| one.get("USDC").copied().unwrap_or(NOTHING);
        let end = of(all.last().unwrap());
        assert_eq!(sub(end.came, end.left).unwrap(), lies);
        all.iter()
            .map(|one| {
                let p = of(one);
                format!("{}/{}", format_amount(p.came), format_amount(p.left))
            })
            .collect()
    }

    #[test]
    fn it_knows_what_lay_there_at_every_moment_and_counts_only_what_really_left() {
        let p = TestPartner::new().unwrap();
        let open = MemoryIdentity::default();
        p.lock()
            .fund(
                "ada",
                &Funding {
                    fund_id: "f".to_owned(),
                    asset_id: "USDC".to_owned(),
                    amount: amt("950"),
                },
                Instant(10),
            )
            .unwrap();
        let main = AccountRef::main("ada", "USDC");
        let pot = AccountRef {
            space_id: Some("bill:rent".to_owned()),
            ..main.clone()
        };
        let go = |key: &str, from: &AccountRef, to: &AccountRef, amount: &str, at: i64| {
            p.lock()
                .book
                .transfer(key, from, to, amt(amount), Instant(at))
                .unwrap();
        };
        let step = |key: &str, step, amount: &str, at: i64| {
            p.card_step(&open, key, step, "ada", "USDC", amt(amount), Instant(at))
                .unwrap();
        };
        // Set aside for the rent: still theirs. Gone when it is paid.
        go("rent-aside", &main, &pot, "800", 20);
        go("rent", &pot, &fees_account("USDC"), "800", 30);
        // Collected in one piece, and one in parts with the rest given free.
        step("card.partner.hold:one", CardStep::Hold, "10", 40);
        step("card.partner.capture:one", CardStep::Capture, "10", 50);
        step(
            "card.partner.notice:two:two:card_hold",
            CardStep::Hold,
            "69",
            60,
        );
        step(
            "card.partner.notice:two:first:card_capture",
            CardStep::Capture,
            "20",
            70,
        );
        step(
            "card.partner.notice:two:last:card_release",
            CardStep::Release,
            "49",
            80,
        );
        // A shop gives money back.
        go("back", &card_network_account("USDC"), &main, "5", 90);

        assert_eq!(
            told(&p, "ada", &[9, 10, 29, 30, 49, 50, 69, 70, 89, 90]),
            [
                "0/0", "950/0", "950/0", "950/800", "950/800", "950/810", "950/810", "950/830",
                "950/830", "955/830",
            ]
        );
        assert_eq!(told(&p, "bob", &[100]), ["0/0"]);
    }
}

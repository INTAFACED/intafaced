//! One UTC day of free USDC. Replay forwards from the start of the owner's
//! journal. Neither Activity's page size nor today's balance sets the opening.
use super::{
    AccountRef, CARD_HOLDS_OWNER, CARD_NETWORK_OWNER, Move, State, add, door, partner_down, sub,
};
use crate::errors::Refusal;
use service_kit::{
    json::Json,
    money::{Amount, format_amount},
    time::{Instant, zod_datetime},
};

const DAY: i64 = 86_400_000;
const ZERO: Amount = Amount::ZERO;

#[derive(Clone, Copy, Default)]
struct Balance {
    free: Amount,
    aside: Amount,
}
impl Balance {
    fn post(&mut self, free: Amount, owned: Amount) -> Result<(), Refusal> {
        self.free = add(self.free, free)?;
        self.aside = add(self.aside, sub(owned, free)?)?;
        Ok(())
    }
    fn sure(self) -> Result<(), Refusal> {
        if self.free.is_negative() || self.aside.is_negative() {
            return Err(partner_down());
        }
        Ok(())
    }
}
struct Day {
    start: Instant,
    until: Instant,
    opening: Balance,
    closing: Balance,
    current: Balance,
    changes: Vec<(Instant, Json)>,
    paid: Vec<(Instant, Json)>,
}

fn reference(m: &Move) -> Json {
    if let Some(id) = m
        .key
        .strip_prefix("bank.transfer.own-move:")
        .and_then(|id| id.strip_suffix(":1"))
    {
        return Json::obj([
            ("is", Json::str("own_move")),
            ("id", Json::str(id.to_ascii_lowercase())),
        ]);
    }
    if let Some((transaction, log)) = m
        .key
        .strip_prefix("bank.pay-in:usdc:")
        .and_then(|v| v.split_once(':'))
        .and_then(|(_, v)| v.split_once(':'))
    {
        return Json::obj([
            ("is", Json::str("network")),
            ("transaction", Json::str(transaction.to_ascii_lowercase())),
            ("log", Json::str(log)),
        ]);
    }
    Json::Null
}
fn kind(m: &Move, user: &str, positive: bool) -> &'static str {
    let other = if positive { &m.from } else { &m.to };
    if other.user_id == user {
        let space = other.space_id.as_deref().unwrap_or_default();
        if space.starts_with(door::BILL) {
            return if positive { "bill_back" } else { "bill_aside" };
        }
        if space.starts_with(door::TRANSFER) {
            return if positive { "bank_back" } else { "bank_aside" };
        }
        return if positive { "space_back" } else { "space_in" };
    }
    if other.user_id == CARD_HOLDS_OWNER {
        return if positive { "card_back" } else { "card_held" };
    }
    if other.user_id == CARD_NETWORK_OWNER && positive {
        return "card_back";
    }
    if m.key.starts_with("bank.transfer.own-move:") {
        return "own_wallet";
    }
    if positive { "came" } else { "sent" }
}

impl Day {
    fn post(
        &mut self,
        m: &Move,
        at: Instant,
        free: Amount,
        owned: Amount,
        kind: &str,
    ) -> Result<(), Refusal> {
        self.current.post(free, owned)?;
        if at > self.until {
            return Ok(());
        }
        self.closing.post(free, owned)?;
        if at < self.start {
            return self.opening.post(free, owned);
        }
        let (lines, amount) = if !free.is_zero() {
            (&mut self.changes, free)
        } else if owned.is_negative() {
            (&mut self.paid, owned)
        } else {
            return Ok(());
        };
        lines.push((
            at,
            Json::obj([
                ("id", Json::str(m.id.clone())),
                ("at", Json::str(at.iso())),
                ("amount", Json::str(format_amount(amount))),
                ("kind", Json::str(kind)),
                ("name", Json::Null),
                ("ref", reference(m)),
            ]),
        ));
        Ok(())
    }
    fn value(self, day: &str) -> Json {
        let lines = |mut rows: Vec<(Instant, Json)>| {
            rows.sort_by_key(|(at, _)| *at);
            Json::Array(rows.into_iter().map(|(_, v)| v).collect())
        };
        Json::obj([
            ("held", Json::Bool(true)),
            ("day", Json::str(day)),
            ("until", Json::str(self.until.iso())),
            ("opening", Json::str(format_amount(self.opening.free))),
            ("closing", Json::str(format_amount(self.closing.free))),
            ("openingAside", Json::str(format_amount(self.opening.aside))),
            ("closingAside", Json::str(format_amount(self.closing.aside))),
            ("changes", lines(self.changes)),
            ("fromAside", lines(self.paid)),
        ])
    }
}

impl State {
    pub(super) fn statement(
        &mut self,
        user: &str,
        date: &str,
        now: Instant,
    ) -> Result<Json, Refusal> {
        self.sure()?;
        let start = zod_datetime(&format!("{date}T00:00:00Z"), false)
            .filter(|s| *s <= now && s.iso().starts_with(date))
            .ok_or_else(partner_down)?;
        let until = Instant(now.0.min(start.0 + DAY - 1));
        let main = AccountRef::main(user, "USDC");
        let report = self.report(&main, now);
        if report.unavailable || report.as_of != Some(now) || report.amount.is_none() {
            return Err(partner_down());
        }
        let free = self.free_now(&main, now)?;
        let mut day = Day {
            start,
            until,
            opening: Balance::default(),
            closing: Balance::default(),
            current: Balance::default(),
            changes: vec![],
            paid: vec![],
        };
        let ours = |a: &AccountRef| a.user_id == user || a.user_id == CARD_HOLDS_OWNER;
        for m in self
            .book
            .person(user)
            .iter()
            .filter(|m| m.from.asset_id == "USDC")
        {
            let at = m.moved_at;
            if at > now || m.to.asset_id != "USDC" {
                return Err(partner_down());
            }
            let neg = sub(ZERO, m.amount)?;
            if let Some(key) = m.key.strip_prefix("pay-in:purchase:") {
                let (release, returned) = self.purchases.window(key).ok_or_else(partner_down)?;
                day.post(m, at, ZERO, m.amount, "other")?;
                if release <= now && returned.is_none_or(|back| back >= release) {
                    day.post(m, release, m.amount, ZERO, "bought_free")?;
                }
                continue;
            }
            if let Some(key) = m.key.strip_prefix("pay-in:return:") {
                let (release, _) = self.purchases.window(key).ok_or_else(partner_down)?;
                if at < release {
                    day.post(m, at, ZERO, neg, "other")?;
                    continue;
                }
            }
            let delta = |from: bool, to: bool| match (from, to) {
                (true, false) => neg,
                (false, true) => m.amount,
                _ => ZERO,
            };
            let change = delta(m.from == main, m.to == main);
            let owned = delta(ours(&m.from), ours(&m.to));
            day.post(m, at, change, owned, kind(m, user, change.is_positive()))?;
            // A single capture goes directly from the card pool to the shop.
            if m.to.user_id == CARD_HOLDS_OWNER
                && let Some(c) = m
                    .key
                    .strip_prefix("card.partner.hold:")
                    .and_then(|id| self.book.by_key(&format!("card.partner.capture:{id}")))
            {
                if c.moved_at > now {
                    return Err(partner_down());
                }
                day.post(c, c.moved_at, ZERO, sub(ZERO, c.amount)?, "sent")?;
            }
        }
        let mut total = self.on_cards(user)?.get("USDC").copied().unwrap_or(ZERO);
        for (a, n) in self.book.accounts() {
            if a.user_id == user && a.asset_id == "USDC" {
                total = add(total, *n)?
            }
        }
        if day.current.free != free || day.current.aside != sub(total, free)? {
            return Err(partner_down());
        }
        day.opening.sure()?;
        day.closing.sure()?;
        day.current.sure()?;
        Ok(day.value(date))
    }
}

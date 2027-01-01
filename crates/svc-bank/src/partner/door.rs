//! The one way out of Spending. Whatever takes, holds or gives back money there is decided here, in the same breath as it is written down:
//! whether the money is really free, whether the owner has shut the account, whether the partner answers and knows its figures, and how much
//! left today. A test below fails when anything else reaches for the book itself.
use service_kit::money::{Amount, format_amount};
use service_kit::time::Instant;

use super::day::Went;
use super::{
    AccountRef, CARD_HOLDS_OWNER, CARD_NETWORK_OWNER, CLOSURE_PAYOUT_KEY, CardStep, DAILY_BILLS,
    DAILY_SEND, Move, MoveRequest, PAY_INS_OWNER, State, TestPartner, add, fixed, move_conflict,
    partner_down, refuse, sub,
};
use crate::automations::own_moves::PARTNER_CHAIN_OUT_OWNER;
use crate::errors::Refusal;
use crate::transfers::ports::{SecurityLock, assert_security_lock_open};

/// Money set aside for one bill or bank transfer lies in a pot of its own. It left free Spending when it went in.
pub(crate) const BILL: &str = "bill:";
/// A bank transfer that goes within a day. It leaves like a payment by card, and only passes through its pot.
pub(crate) const TRANSFER: &str = "bank-pay:";
const POTS: [&str; 2] = [BILL, TRANSFER];
const DAY_MS: i64 = 86_400_000;

/// The purchase that a card's move belongs to, by the name the move carries.
pub(super) fn purchase(key: &str) -> Option<&str> {
    // A hold that ran out comes back as `TEST-card-partner:card.partner.hold:<id>:expired`.
    let key = key
        .strip_prefix("TEST-card-partner:")
        .and_then(|k| k.strip_suffix(":expired"))
        .unwrap_or(key);
    let (step, rest) = key.strip_prefix("card.partner.")?.split_once(':')?;
    if step == "notice" {
        rest.split(':').next()
    } else {
        Some(rest)
    }
}

/// Where money lay before it came back to its owner from outside: a purchase, or the pot of a bank transfer that was returned.
pub(super) fn came_back(m: &Move) -> Option<&str> {
    if m.from.user_id == CARD_HOLDS_OWNER || m.from.user_id == CARD_NETWORK_OWNER {
        return purchase(&m.key);
    }
    // `dated-bill:<id>:return` came out of the pot of that id. `dated-bill:<id>:refund:<number>` is what the shop gave back of it, all or a part.
    m.key
        .strip_prefix("dated-bill:")?
        .split_once(':')
        .filter(|(_, leg)| *leg == "return" || leg.starts_with("refund:"))
        .map(|(id, _)| id)
}

/// Which bill or transfer a pot is for. `None`: the account is no pot.
pub(crate) fn set_aside_for(a: &AccountRef) -> Option<&str> {
    pot_for(a.space_id.as_deref()?)
}

/// The same, by the pot's own id.
pub(crate) fn pot_for(space_id: &str) -> Option<&str> {
    POTS.iter().find_map(|p| space_id.strip_prefix(p))
}

fn person(a: &AccountRef) -> bool {
    !a.user_id.starts_with("partner:")
}

fn pot(a: &AccountRef) -> bool {
    set_aside_for(a).is_some()
}

/// Which way a move takes a person's money.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Way {
    /// Out of free Spending, to somebody else, or into the pot of a transfer that goes within a day.
    Away,
    /// Out of free Spending, into a pot that will go to somebody else.
    SetAside,
    /// Out of a pot, to whom it was set aside for. It counted on the day it was set aside.
    Settled,
    /// Out of a pot, back into free Spending.
    Back,
    /// To the owner's own wallet.
    OwnWallet,
    /// Between the owner's own balances, back from outside, or back to whoever paid it in by mistake.
    Stays,
}

pub(crate) fn way(from: &AccountRef, to: &AccountRef) -> Way {
    let card = |a: &AccountRef| a.user_id == CARD_HOLDS_OWNER || a.user_id == CARD_NETWORK_OWNER;
    if !person(from) || to.user_id == PAY_INS_OWNER || card(to) {
        Way::Stays
    } else if to.user_id == PARTNER_CHAIN_OUT_OWNER {
        Way::OwnWallet
    } else if pot(from) {
        if to.user_id == from.user_id && !pot(to) {
            Way::Back
        } else {
            Way::Settled
        }
    } else if to.user_id == from.user_id && !pot(to) {
        Way::Stays
    } else if to.user_id == from.user_id
        && to.space_id.as_deref().is_some_and(|s| s.starts_with(BILL))
    {
        Way::SetAside
    } else {
        Way::Away
    }
}

impl Way {
    /// The owner's freeze and the security lock stop whatever leaves, and whatever would lie free again: a freeze can mean that
    /// somebody else is in the account. What was set aside stays set aside until the account is open.
    fn asks_the_owner(self) -> bool {
        self != Way::Stays
    }

    /// What a day has room for this way. `None`: it is not counted.
    fn daily(self) -> Option<Amount> {
        match self {
            Way::Away => Some(fixed(DAILY_SEND)),
            Way::SetAside => Some(fixed(DAILY_BILLS)),
            Way::Settled | Way::Back | Way::OwnWallet | Way::Stays => None,
        }
    }
}

/// The refusal of a bill that no day has room for. Whoever writes a plan down asks this first, or it would wait for good.
pub(crate) fn fits_a_day(asset_id: &str, amount: Amount) -> Result<(), Refusal> {
    let daily = fixed(DAILY_BILLS);
    if amount <= daily {
        return Ok(());
    }
    Err(refuse(
        OVER_THE_DAY,
        format!(
            "Up to {} {asset_id} a day can be set aside for bills. Nothing was saved. Choose a smaller amount.",
            format_amount(daily)
        ),
    ))
}

pub(crate) const OVER_THE_DAY: &str = "bank.personal_transfer_daily_limit_exceeded";

/// How much of what is asked for today's allowance has room for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Allowance {
    DatedToday,
    TransferToday,
    ReviewedBill,
    Daily,
    /// To the owner's own place outside the bank. It is counted, never refused.
    Own,
}

/// One move that left lately. `into`: the asset, and the pot or purchase.
struct Lately<'a> {
    key: &'a str,
    into: Option<(&'a str, &'a str)>,
    amount: Amount,
    back: Amount,
}

fn dollar(asset: &str) -> bool {
    matches!(asset, "USDC" | "USDT" | "USD")
}

impl State {
    /// What left this person's free Spending in the last 24 hours, away or into pots. Each is counted by itself, and what came back of it
    /// didn't leave. There is no midnight: around one, twice the limit could leave within a minute.
    pub(super) fn left_lately(
        &self,
        user_id: &str,
        asset_id: &str,
        counts: Way,
        now: Instant,
    ) -> Result<Amount, Refusal> {
        let mut left = Amount::ZERO;
        for went in self.each_lately(user_id, asset_id, counts, now)? {
            left = add(left, sub(went.amount, went.back)?)?;
        }
        Ok(left)
    }

    /// The same, each move by itself, with what of it has come back.
    fn each_lately(
        &self,
        user_id: &str,
        asset_id: &str,
        counts: Way,
        now: Instant,
    ) -> Result<Vec<Lately<'_>>, Refusal> {
        let since = now.0.saturating_sub(DAY_MS);
        let mut all = Vec::<Lately<'_>>::new();
        for m in self.book.person(user_id) {
            let asset = m.from.asset_id.as_str();
            if m.moved_at.0 <= since || (asset != asset_id && !(dollar(asset) && dollar(asset_id)))
            {
                continue;
            }
            let (went, came) = if m.from.user_id != user_id {
                // What a shop collects stands in the owner's list too, and doesn't come back.
                (None, came_back(m).filter(|_| m.to.user_id == user_id))
            } else {
                match way(&m.from, &m.to) {
                    way @ (Way::Away | Way::SetAside) => (Some((way, set_aside_for(&m.to))), None),
                    Way::Settled => (
                        self.book
                            .counted_at_dispatch
                            .get(&m.key)
                            .map(|w| (*w, set_aside_for(&m.from))),
                        None,
                    ),
                    Way::Back => (None, set_aside_for(&m.from)),
                    Way::Stays if m.to.user_id == CARD_HOLDS_OWNER => {
                        (Some((Way::Away, purchase(&m.key))), None)
                    }
                    _ => (None, None),
                }
            };
            if let Some((_, into)) = went.filter(|(way, _)| *way == counts) {
                all.push(Lately {
                    key: &m.key,
                    // What can still come back does so from the pot or the purchase it went into.
                    into: into.map(|into| (asset, into)),
                    amount: m.amount,
                    back: Amount::ZERO,
                });
            }
            let Some(name) = came else { continue };
            let mut coming = m.amount;
            for one in all.iter_mut().filter(|w| w.into == Some((asset, name))) {
                let back = coming.min(sub(one.amount, one.back)?);
                one.back = add(one.back, back)?;
                coming = sub(coming, back)?;
            }
        }
        Ok(all)
    }

    /// Every dollar move of the last 24 hours, as the shared count has to know it.
    pub(super) fn went(&self, user_id: &str, now: Instant) -> Result<Vec<Went>, Refusal> {
        let mut all = Vec::new();
        for way in [Way::Away, Way::SetAside] {
            for one in self.each_lately(user_id, "USDC", way, now)? {
                all.push(Went::new(one.key, way, one.amount, one.back)?);
            }
        }
        Ok(all)
    }

    /// What this would take from the shared day. Nothing where the bank itself says no, has made it already, or doesn't count it.
    pub(super) fn takes(
        &self,
        from: &AccountRef,
        way: Way,
        parts: &[(&str, Amount)],
        now: Instant,
    ) -> Result<Vec<Went>, Refusal> {
        let made = parts.iter().any(|(key, _)| self.book.by_key(key).is_some());
        if made || !dollar(&from.asset_id) || way.daily().is_none() {
            return Ok(Vec::new());
        }
        let mut total = Amount::ZERO;
        for (_, amount) in parts {
            total = add(total, *amount)?;
        }
        if self.known(&from.user_id).is_err() || self.within_today(from, way, total, now).is_err() {
            return Ok(Vec::new());
        }
        parts
            .iter()
            .filter(|(_, amount)| *amount > Amount::ZERO)
            .map(|(key, amount)| Went::new(key, way, *amount, Amount::ZERO))
            .collect()
    }

    /// How much more may leave to others now. `None`: this person has no account here.
    pub(crate) fn day_left(
        &self,
        user_id: &str,
        asset_id: &str,
        now: Instant,
    ) -> Result<Option<Amount>, Refusal> {
        if self
            .book
            .holding(&AccountRef::main(user_id, asset_id))
            .is_none()
        {
            return Ok(None);
        }
        let left = self.left_lately(user_id, asset_id, Way::Away, now)?;
        let daily = fixed(DAILY_SEND);
        Ok(Some(if left < daily {
            sub(daily, left)?
        } else {
            Amount::ZERO
        }))
    }

    /// A move that begins now. The caller has asked the owner's lock.
    pub(super) fn move_out(
        &mut self,
        req: &MoveRequest,
        allowance: Allowance,
        now: Instant,
    ) -> Result<Move, Refusal> {
        let (way, tag) = self.counts_as(req, allowance, now)?;
        if let Some(way) = way {
            self.within_today(&req.from, way, req.amount, now)?;
        }
        if let Some(tag) = tag {
            return self.move_as(super::Kind::Move, vec![tag.to_owned()], req, now);
        }
        self.move_raw(req, now)
    }

    /// Which limit a move that begins now has to fit into, and the mark in the book of one that was set aside before.
    fn counts_as(
        &mut self,
        req: &MoveRequest,
        allowance: Allowance,
        now: Instant,
    ) -> Result<(Option<Way>, Option<&'static str>), Refusal> {
        let way = way(&req.from, &req.to);
        if !matches!(way, Way::Stays | Way::Back) && self.book.by_key(&req.key).is_none() {
            self.known(&req.from.user_id)?;
            if matches!(
                allowance,
                Allowance::DatedToday | Allowance::TransferToday | Allowance::ReviewedBill
            ) {
                let (count, tag) = if allowance == Allowance::ReviewedBill
                    && req
                        .from
                        .space_id
                        .as_deref()
                        .is_some_and(|s| s.starts_with(BILL))
                {
                    (Way::SetAside, "dated-resumed")
                } else {
                    (
                        Way::Away,
                        if allowance == Allowance::DatedToday {
                            "dated-early"
                        } else {
                            "dated-today"
                        },
                    )
                };
                if way != Way::Settled {
                    return Err(super::partner_down());
                }
                let id = set_aside_for(&req.from).ok_or_else(super::partner_down)?;
                let reserved = self
                    .book
                    .by_key(&format!("dated-bill:{id}:reserve"))
                    .is_some_and(|m| {
                        m.to == req.from
                            && m.amount == req.amount
                            && m.moved_at.0 > now.0.saturating_sub(DAY_MS)
                            && self::way(&m.from, &m.to) == count
                    });
                if !reserved {
                    return Ok((Some(count), Some(tag)));
                }
                if allowance == Allowance::DatedToday {
                    // This move used the new-payee allowance even though its
                    // reservation already counted against today's spend.
                    return Ok((None, Some("dated-early-reserved")));
                }
            }
            // Whoever hasn't got the money is told that first, by the move itself.
            if allowance == Allowance::Daily && self.free_now(&req.from, now)? >= req.amount {
                return Ok((Some(way), None));
            }
        }
        Ok((None, None))
    }

    /// Check both limits before the first journal entry. A reservation in the
    /// same bucket pays for the second leg too, just as counts_as will see it.
    pub(super) fn dated_takes(
        &mut self,
        first: &MoveRequest,
        payment: &MoveRequest,
        allowance: Allowance,
        now: Instant,
    ) -> Result<Vec<Went>, Refusal> {
        let mut asks = self.move_takes(first, Allowance::Daily, now)?;
        if let (Some(count), _) = self.counts_as(payment, allowance, now)?
            && (self.book.by_key(&first.key).is_some() || count != way(&first.from, &first.to))
        {
            self.within_today(&payment.from, count, payment.amount, now)?;
            asks.extend(self.takes(
                &payment.from,
                count,
                &[(&payment.key, payment.amount)],
                now,
            )?);
        }
        Ok(asks)
    }

    /// What `move_out` would take from the shared day.
    pub(super) fn move_takes(
        &mut self,
        req: &MoveRequest,
        allowance: Allowance,
        now: Instant,
    ) -> Result<Vec<Went>, Refusal> {
        match self.counts_as(req, allowance, now)? {
            (Some(way), _) => self.takes(&req.from, way, &[(&req.key, req.amount)], now),
            (None, _) => Ok(Vec::new()),
        }
    }

    /// First instant that fits if nothing else goes out. Shared by a
    /// refusal and the read-only explanation on a waiting bill.
    pub(super) fn room_from(
        &self,
        from: &AccountRef,
        way: Way,
        amount: Amount,
        now: Instant,
    ) -> Result<Instant, Refusal> {
        let daily = way.daily().ok_or_else(partner_down)?;
        if amount > daily {
            return Err(partner_down());
        }
        if add(
            self.left_lately(&from.user_id, &from.asset_id, way, now)?,
            amount,
        )? <= daily
        {
            return Ok(now);
        }

        let mut lo = now.0;
        let mut hi = now.0.saturating_add(DAY_MS);
        while hi - lo > 1 {
            let mid = lo + (hi - lo) / 2;
            let used = self.left_lately(&from.user_id, &from.asset_id, way, Instant(mid))?;
            if add(used, amount)? <= daily {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        Ok(Instant(hi))
    }

    pub(super) fn within_today(
        &self,
        from: &AccountRef,
        way: Way,
        amount: Amount,
        now: Instant,
    ) -> Result<(), Refusal> {
        let Some(daily) = way.daily() else {
            return Ok(());
        };
        let left = self.left_lately(&from.user_id, &from.asset_id, way, now)?;
        if add(left, amount)? <= daily {
            return Ok(());
        }
        let retry = if amount <= daily {
            let from = self.room_from(from, way, amount, now)?;
            format!(" Try again at {}.", from.iso())
        } else {
            String::new()
        };
        Err(refuse(
            OVER_THE_DAY,
            format!(
                "Up to {} {} a day can {}, and {} did in the last 24 hours. Nothing was sent.{retry}",
                format_amount(daily),
                if dollar(&from.asset_id) {
                    "USD across dollar balances"
                } else {
                    &from.asset_id
                },
                if way == Way::SetAside {
                    "be set aside for bills"
                } else {
                    "leave Spending"
                },
                format_amount(left)
            ),
        ))
    }

    /// Nothing leaves on a figure the partner doesn't know, or that is old.
    pub(crate) fn known(&self, user_id: &str) -> Result<(), Refusal> {
        if self.down(user_id) {
            return Err(partner_down());
        }
        if self.board.read(user_id, |s| s.figures != "live") {
            return Err(super::balance_not_known(super::label()));
        }
        Ok(())
    }

    pub(crate) fn card_restricted(&self, user_id: &str) -> bool {
        self.restricted.contains(user_id)
    }

    /// What a card may take this moment. `None`: nobody knows, and that is never nothing.
    pub fn card_available(
        &mut self,
        user_id: &str,
        asset_id: &str,
        now: Instant,
    ) -> Option<Amount> {
        self.known(user_id).ok()?;
        let main = AccountRef::main(user_id, asset_id);
        self.book.holding(&main)?;
        if self.card_restricted(user_id) {
            return Some(Amount::ZERO);
        }
        self.free_now(&main, now).ok()
    }

    /// One step of a card's purchase, written under its key once. Only a hold takes from Spending, so only a hold has to find it free.
    pub fn card_move(
        &mut self,
        key: &str,
        step: CardStep,
        user_id: &str,
        asset_id: &str,
        amount: Amount,
        now: Instant,
    ) -> Result<(), Refusal> {
        if amount <= Amount::ZERO {
            return Ok(());
        }
        let main = AccountRef::main(user_id, asset_id);
        let holds = super::card_holds_account(asset_id);
        let network = super::card_network_account(asset_id);
        let (from, to) = match step {
            CardStep::Hold => (&main, &holds),
            CardStep::Release => (&holds, &main),
            CardStep::Capture => (&holds, &network),
            CardStep::Refund => (&network, &main),
        };
        if let Some(prior) = self.book.by_key(key) {
            if prior.from != *from || prior.to != *to || prior.amount != amount {
                return Err(move_conflict(key));
            }
            return Ok(());
        }
        if self.down(user_id) {
            return Err(partner_down());
        }
        if step == CardStep::Hold {
            let free = match self.card_available(user_id, asset_id, now) {
                Some(free) => free,
                None => {
                    self.known(user_id)?;
                    Amount::ZERO
                }
            };
            if free < amount {
                return Err(refuse(
                    "bank.partner_insufficient_funds",
                    format!(
                        "Spending has {} {asset_id} free, less than {}. Nothing was moved.",
                        format_amount(free),
                        format_amount(amount)
                    ),
                ));
            }
            self.within_today(&main, Way::Away, amount, now)?;
        }
        self.book.transfer(key, from, to, amount, now).map(|_| ())
    }

    /// What open purchases hold of this person's money, by its asset. It left free Spending and is still theirs until a shop collects it.
    pub(crate) fn on_cards(
        &self,
        user_id: &str,
    ) -> Result<std::collections::BTreeMap<String, Amount>, Refusal> {
        let mut held = std::collections::BTreeMap::<String, Amount>::new();
        for m in self.book.person(user_id) {
            let so_far = held.get(&m.from.asset_id).copied().unwrap_or(Amount::ZERO);
            let now = if m.from.user_id == CARD_HOLDS_OWNER {
                sub(so_far, m.amount)?
            } else if m.to.user_id == CARD_HOLDS_OWNER {
                // A purchase that was collected in one piece doesn't stand in its owner's own list.
                let collected = m
                    .key
                    .strip_prefix("card.partner.hold:")
                    .and_then(|id| self.book.by_key(&format!("card.partner.capture:{id}")))
                    .map_or(Amount::ZERO, |c| c.amount);
                sub(add(so_far, m.amount)?, collected)?
            } else {
                continue;
            };
            held.insert(m.from.asset_id.clone(), now);
        }
        held.retain(|_, amount| *amount > Amount::ZERO);
        Ok(held)
    }

    /// What was set aside before the bank forgot goes back where it lay, right after the money itself came back.
    pub(crate) fn put_back(
        &mut self,
        key: &str,
        to: &AccountRef,
        user_id: &str,
        amount: Amount,
        now: Instant,
    ) -> Result<(), Refusal> {
        let main = AccountRef::main(user_id, &to.asset_id);
        self.book.transfer(key, &main, to, amount, now).map(|_| ())
    }
}

impl TestPartner {
    fn has(&self, key: &str) -> bool {
        self.lock().book.by_key(key).is_some()
    }

    /// Asks the owner's freeze and security lock right before a move that takes money away. A move that was made already is only told again.
    pub(super) fn ask_the_owner(
        &self,
        lock: &dyn SecurityLock,
        key: &str,
        way: Way,
        user_id: &str,
    ) -> Result<(), Refusal> {
        if way.asks_the_owner() && !key.starts_with(CLOSURE_PAYOUT_KEY) && !self.has(key) {
            assert_security_lock_open(lock, user_id, "taking money out of Spending")?;
        }
        Ok(())
    }

    /// A card's step with the owner asked first. A capture, a release and a refund finish what the owner agreed to before.
    #[allow(clippy::too_many_arguments, reason = "one move's facts, each named")]
    pub(crate) fn card_step(
        &self,
        lock: &dyn SecurityLock,
        key: &str,
        step: CardStep,
        user_id: &str,
        asset_id: &str,
        amount: Amount,
        now: Instant,
    ) -> Result<(), Refusal> {
        if step != CardStep::Hold {
            self.lock()
                .card_move(key, step, user_id, asset_id, amount, now)?;
            if matches!(step, CardStep::Release | CardStep::Refund) {
                self.report_returns(user_id, now);
            }
            return Ok(());
        }
        self.ask_the_owner(lock, key, Way::Away, user_id)?;
        self.within_the_shared_day(
            user_id,
            now,
            |bank| {
                let main = AccountRef::main(user_id, asset_id);
                if amount <= Amount::ZERO
                    || bank
                        .card_available(user_id, asset_id, now)
                        .is_none_or(|free| free < amount)
                {
                    return Ok(Vec::new());
                }
                bank.takes(&main, Way::Away, &[(key, amount)], now)
            },
            |bank| bank.card_move(key, step, user_id, asset_id, amount, now),
        )
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use crate::partner::desks::Purchase;
    use crate::partner::{Funding, MERCHANT, card_holds_account, payouts_account};
    use crate::transfers::ports::{LockState, MemoryIdentity};

    const T: Instant = Instant(1_700_000_000_000);
    const DAY: i64 = 86_400_000;

    fn amt(s: &str) -> Amount {
        service_kit::money::parse_amount(s).unwrap()
    }

    fn main() -> AccountRef {
        AccountRef::main("ada", "USDC")
    }

    fn pot_of(space: &str) -> AccountRef {
        AccountRef {
            space_id: Some(space.to_owned()),
            ..main()
        }
    }

    fn bill(id: &str) -> AccountRef {
        pot_of(&format!("bill:{id}"))
    }

    fn with(amount: &str) -> TestPartner {
        let p = TestPartner::new().unwrap();
        p.lock()
            .fund(
                "ada",
                &Funding {
                    fund_id: "f".to_owned(),
                    asset_id: "USDC".to_owned(),
                    amount: amt(amount),
                },
                T,
            )
            .unwrap();
        p
    }

    fn ask(key: &str, from: AccountRef, to: AccountRef, amount: &str) -> MoveRequest {
        MoveRequest {
            key: key.to_owned(),
            from,
            to,
            amount: amt(amount),
            payees: None,
        }
    }

    fn code<T: std::fmt::Debug>(r: Result<T, Refusal>) -> &'static str {
        match r.unwrap_err() {
            Refusal::Bank(b) => b.row.code,
            other => panic!("{other:?}"),
        }
    }

    fn free(p: &TestPartner) -> Option<Amount> {
        p.lock().card_available("ada", "USDC", T)
    }

    fn hold(
        p: &TestPartner,
        lock: &MemoryIdentity,
        key: &str,
        amount: &str,
    ) -> Result<(), Refusal> {
        p.card_step(lock, key, CardStep::Hold, "ada", "USDC", amt(amount), T)
    }

    #[test]
    fn a_card_takes_only_money_that_is_really_free() {
        let p = with("30");
        let open = MemoryIdentity::default();
        p.lock()
            .purchase_credit(
                "ada",
                &Purchase {
                    key: "bank-transfer".to_owned(),
                    asset_id: "USDC".to_owned(),
                    amount: amt("100"),
                    paid_by: "pay_by_bank".to_owned(),
                },
                T,
            )
            .unwrap();
        assert_eq!(free(&p), Some(amt("30")));
        assert_eq!(
            code(hold(&p, &open, "a", "30.01")),
            "bank.partner_insufficient_funds"
        );
        hold(&p, &open, "a", "30").unwrap();
        assert_eq!(free(&p), Some(Amount::ZERO));
        assert_eq!(p.lock().book.amount(&main()), amt("100"));
    }

    #[test]
    fn a_card_takes_nothing_while_the_partner_is_away_or_its_figures_are_not_todays() {
        let open = MemoryIdentity::default();
        for (n, set, says) in [
            ("down", "", "bank.partner_unavailable"),
            ("", "unknown", "bank.partner_balance_not_known"),
            ("", "stale", "bank.partner_balance_not_known"),
        ] {
            let p = with("30");
            let change = |down: bool, figures: &str| {
                let mut s = p.lock();
                let mut sw = s.board.get("ada");
                sw.down = down;
                figures.clone_into(&mut sw.figures);
                s.board.set("ada", sw);
            };
            change(n == "down", if set.is_empty() { "live" } else { set });
            assert_eq!(free(&p), None);
            assert_eq!(code(hold(&p, &open, "a", "1")), says);
            change(false, "live");
            hold(&p, &open, "a", "1").unwrap();
            assert_eq!(free(&p), Some(amt("29")));
        }
    }

    #[test]
    fn a_shut_account_lets_nothing_out_and_nothing_lie_free_again() {
        let p = with("100");
        let lock = MemoryIdentity::default();
        hold(&p, &lock, "dinner", "20").unwrap();
        for shut in [
            LockState {
                self_frozen: true,
                ..LockState::default()
            },
            LockState {
                locked: true,
                ..LockState::default()
            },
        ] {
            let says = if shut.self_frozen {
                "bank.account_frozen_self"
            } else {
                "bank.security_locked"
            };
            lock.locks.lock().unwrap().insert("ada".to_owned(), shut);
            assert_eq!(code(hold(&p, &lock, "taxi", "5")), says);
            // What was made before is only told again.
            hold(&p, &lock, "dinner", "20").unwrap();
            for (from, to) in [
                (main(), AccountRef::main("bob", "USDC")),
                (main(), bill("rent")),
                (bill("rent"), payouts_account("USDC")),
                (bill("rent"), main()),
                (pot_of("bank-pay:loan"), main()),
                (main(), AccountRef::main(PARTNER_CHAIN_OUT_OWNER, "USDC")),
            ] {
                assert_eq!(
                    code(p.ask_the_owner(&lock, "new", way(&from, &to), "ada")),
                    says
                );
            }
        }
        let step = |key, step, amount| {
            p.card_step(&lock, key, step, "ada", "USDC", amt(amount), T)
                .unwrap();
        };
        step("dinner:take", CardStep::Capture, "15");
        step("dinner:rest", CardStep::Release, "5");
        step("dinner:back", CardStep::Refund, "15");
        assert_eq!(free(&p), Some(amt("100")));
        // An answer that never came is no "open".
        *lock.lock_failure.lock().unwrap() = Some(partner_down());
        assert_eq!(
            code(hold(&p, &lock, "taxi", "5")),
            "bank.partner_unavailable"
        );
        assert_eq!(free(&p), Some(amt("100")));
    }

    #[test]
    fn a_key_moves_money_once_and_never_something_else() {
        let p = with("100");
        let open = MemoryIdentity::default();
        hold(&p, &open, "a", "20").unwrap();
        hold(&p, &open, "a", "20").unwrap();
        assert_eq!(free(&p), Some(amt("80")));
        assert_eq!(
            code(hold(&p, &open, "a", "21")),
            "bank.partner_move_conflict"
        );
        assert_eq!(
            code(p.card_step(&open, "a", CardStep::Refund, "ada", "USDC", amt("20"), T)),
            "bank.partner_move_conflict"
        );
        assert_eq!(free(&p), Some(amt("80")));
        assert_eq!(p.lock().book.amount(&card_holds_account("USDC")), amt("20"));
    }

    #[test]
    fn what_a_card_holds_is_still_its_owners_until_a_shop_collects_it() {
        let p = with("100");
        let open = MemoryIdentity::default();
        let step = |key: &str, step, amount: &str| {
            p.card_step(&open, key, step, "ada", "USDC", amt(amount), T)
                .unwrap();
        };
        let held = || {
            let all = p.lock().on_cards("ada").unwrap();
            assert!(all.keys().all(|asset| asset == "USDC"));
            all.get("USDC").map(|a| format_amount(*a))
        };
        let is = |amount: &str| Some(amount.to_owned());
        assert_eq!(held(), None);
        step(
            "card.partner.notice:one:one:card_hold",
            CardStep::Hold,
            "69",
        );
        step("card.partner.hold:two", CardStep::Hold, "10");
        assert_eq!(held(), is("79"));
        step(
            "card.partner.notice:one:first:card_capture",
            CardStep::Capture,
            "20",
        );
        assert_eq!(held(), is("59"));
        step(
            "card.partner.notice:one:last:card_release",
            CardStep::Release,
            "49",
        );
        step("card.partner.capture:two", CardStep::Capture, "10");
        assert_eq!(held(), None);
        assert!(p.lock().on_cards("bob").unwrap().is_empty());
    }

    #[test]
    fn both_dollar_balances_share_the_day_and_a_release_restores_its_own_amount() {
        let p = with("2000");
        let open = MemoryIdentity::default();
        p.lock()
            .fund(
                "ada",
                &Funding {
                    fund_id: "t".to_owned(),
                    asset_id: "USDT".to_owned(),
                    amount: amt("1500"),
                },
                T,
            )
            .unwrap();
        let send = |key, value| {
            p.lock().move_out(
                &ask(
                    key,
                    AccountRef::main("ada", "USDT"),
                    payouts_account("USDT"),
                    value,
                ),
                Allowance::Daily,
                T,
            )
        };
        p.card_step(
            &open,
            "card.partner.hold:shop",
            CardStep::Hold,
            "ada",
            "USDC",
            amt("400.01"),
            T,
        )
        .unwrap();
        assert_eq!(code(send("too much", "600")), OVER_THE_DAY);
        send("rent", "599.99").unwrap();
        for asset in ["USDT", "USDC"] {
            assert_eq!(
                p.lock().day_left("ada", asset, T).unwrap(),
                Some(Amount::ZERO)
            );
        }
        p.card_step(
            &open,
            "card.partner.release:shop",
            CardStep::Release,
            "ada",
            "USDC",
            amt("400.01"),
            T,
        )
        .unwrap();
        assert_eq!(
            p.lock().day_left("ada", "USDT", T).unwrap(),
            Some(amt("400.01"))
        );
        assert_eq!(
            p.lock().left_lately("ada", "BTC", Way::Away, T).unwrap(),
            Amount::ZERO
        );
        assert_eq!(
            p.lock()
                .day_left("ada", "USDC", Instant(T.0 + DAY))
                .unwrap(),
            Some(amt("1000"))
        );
    }

    #[test]
    fn the_card_shares_the_days_limit_and_what_comes_back_gives_room_again() {
        let p = with("9000");
        let open = MemoryIdentity::default();
        let step = |key: &str, step, amount: &str, at| {
            p.card_step(&open, key, step, "ada", "USDC", amt(amount), at)
        };
        let room = |at| p.lock().day_left("ada", "USDC", at).unwrap();
        assert_eq!(p.lock().day_left("bob", "USDC", T).unwrap(), None);
        step(
            "card.partner.notice:one:one:card_hold",
            CardStep::Hold,
            "300",
            T,
        )
        .unwrap();
        p.lock()
            .move_out(
                &ask("rent", main(), payouts_account("USDC"), "500"),
                Allowance::Daily,
                T,
            )
            .unwrap();
        assert_eq!(room(T), Some(amt("200")));
        assert_eq!(
            code(step("card.partner.hold:two", CardStep::Hold, "200.01", T)),
            OVER_THE_DAY
        );
        step("card.partner.hold:two", CardStep::Hold, "200", T).unwrap();
        // Told again, not asked again.
        step("card.partner.hold:two", CardStep::Hold, "200", T).unwrap();
        assert_eq!(room(T), Some(Amount::ZERO));
        // The shop takes less, and gives a part back later. Never more room than that purchase took.
        step(
            "card.partner.notice:one:2:card_capture",
            CardStep::Capture,
            "250",
            T,
        )
        .unwrap();
        step(
            "card.partner.notice:one:2:card_release",
            CardStep::Release,
            "50",
            T,
        )
        .unwrap();
        assert!(
            p.lock()
                .book
                .person("ada")
                .iter()
                .any(|m| m.to.user_id == CARD_NETWORK_OWNER)
        );
        assert_eq!(room(T), Some(amt("50")));
        step(
            "card.partner.notice:one:3:card_refund",
            CardStep::Refund,
            "250",
            T,
        )
        .unwrap();
        assert_eq!(room(T), Some(amt("300")));
        step("card.partner.capture:two", CardStep::Capture, "200", T).unwrap();
        step(
            "card.partner.notice:old:9:card_refund",
            CardStep::Refund,
            "100",
            T,
        )
        .unwrap();
        assert_eq!(room(T), Some(amt("300")));
        // One that ran out gives its room back too.
        step("card.partner.hold:three", CardStep::Hold, "100", T).unwrap();
        assert_eq!(room(T), Some(amt("200")));
        step(
            "TEST-card-partner:card.partner.hold:three:expired",
            CardStep::Release,
            "100",
            T,
        )
        .unwrap();
        assert_eq!(room(T), Some(amt("300")));
        // There is no midnight: it is free again a day after it left, and not a moment sooner.
        assert_eq!(room(Instant(T.0 + DAY - 1)), Some(amt("300")));
        assert_eq!(room(Instant(T.0 + DAY)), Some(amt("1000")));
    }

    #[test]
    fn a_transfer_for_now_shares_the_day_with_the_card_and_a_bill_does_not() {
        let p = with("9000");
        let at = |pot: &str| AccountRef {
            space_id: Some(pot.to_owned()),
            ..main()
        };
        let go = |key: &str, from, to, amount: &str| {
            p.lock()
                .move_out(&ask(key, from, to, amount), Allowance::Daily, T)
                .map(|_| ())
        };
        let room = || p.lock().day_left("ada", "USDC", T).unwrap();
        go("dated-bill:rent:reserve", main(), at("bill:rent"), "2000").unwrap();
        assert_eq!(room(), Some(amt("1000")));
        go("dated-bill:now:reserve", main(), at("bank-pay:now"), "600").unwrap();
        assert_eq!(room(), Some(amt("400")));
        let hold = |amount: &str| {
            p.card_step(
                &MemoryIdentity::default(),
                &format!("card.partner.hold:{amount}"),
                CardStep::Hold,
                "ada",
                "USDC",
                amt(amount),
                T,
            )
        };
        assert_eq!(code(hold("400.01")), OVER_THE_DAY);
        hold("400").unwrap();
        assert_eq!(
            code(go(
                "dated-bill:more:reserve",
                main(),
                at("bank-pay:more"),
                "0.01"
            )),
            OVER_THE_DAY
        );
        // It counted when it went into its pot, and not again when it leaves that. What the bank sends back gives the room back.
        go(
            "dated-bill:now:pay",
            at("bank-pay:now"),
            payouts_account("USDC"),
            "600",
        )
        .unwrap();
        assert_eq!(room(), Some(Amount::ZERO));
        // A shop can give its sale back in parts.
        for (part, amount, left) in [("1", "200", "200"), ("2", "400", "600")] {
            go(
                &format!("dated-bill:now:refund:{part}"),
                payouts_account("USDC"),
                main(),
                amount,
            )
            .unwrap();
            assert_eq!(room(), Some(amt(left)));
        }
        go(
            "dated-bill:again:reserve",
            main(),
            at("bank-pay:again"),
            "600",
        )
        .unwrap();
        go(
            "dated-bill:again:pay",
            at("bank-pay:again"),
            payouts_account("USDC"),
            "600",
        )
        .unwrap();
        assert_eq!(room(), Some(Amount::ZERO));
        go(
            "dated-bill:again:return",
            payouts_account("USDC"),
            main(),
            "600",
        )
        .unwrap();
        assert_eq!(room(), Some(amt("600")));
        go("dated-bill:rent:cancel", at("bill:rent"), main(), "2000").unwrap();
        assert_eq!(room(), Some(amt("600")));
    }

    #[test]
    fn an_older_reserve_reviewed_twice_counts_once_beside_next_months_bill() {
        let p = with("9000");
        let reserve = ask("dated-bill:rent:reserve", main(), bill("rent"), "1200");
        p.lock().move_out(&reserve, Allowance::Daily, T).unwrap();
        let later = Instant(T.0 + 2 * DAY);
        let pay = ask(
            "dated-bill:rent:pay",
            bill("rent"),
            payouts_account("USDC"),
            "1200",
        );
        let send = || p.lock().move_out(&pay, Allowance::ReviewedBill, later);
        assert_eq!(send().unwrap().id, send().unwrap().id);
        assert_eq!(
            p.lock().day_left("ada", "USDC", later).unwrap(),
            Some(amt("1000"))
        );
        let next = ask("dated-bill:next:reserve", main(), bill("next"), "3800");
        p.lock().move_out(&next, Allowance::Daily, later).unwrap();
        let extra = ask("dated-bill:extra:reserve", main(), bill("extra"), "0.01");
        assert_eq!(
            code(p.lock().move_out(&extra, Allowance::Daily, later)),
            OVER_THE_DAY
        );
    }

    #[test]
    fn early_bills_share_the_day_and_a_recent_transfer_reserve_counts_once() {
        let p = with("3000");
        let room = || p.lock().day_left("ada", "USDC", T).unwrap();
        for (id, pot, amount) in [
            ("now", pot_of("bank-pay:now"), "600"),
            ("later", bill("later"), "400"),
            ("last", bill("last"), "0.01"),
        ] {
            let reserve = ask(
                &format!("dated-bill:{id}:reserve"),
                main(),
                pot.clone(),
                amount,
            );
            p.lock().move_out(&reserve, Allowance::Daily, T).unwrap();
            let pay = ask(
                &format!("dated-bill:{id}:pay"),
                pot,
                payouts_account("USDC"),
                amount,
            );
            let send = || p.lock().move_out(&pay, Allowance::DatedToday, T);
            if id == "last" {
                assert_eq!(code(send()), OVER_THE_DAY);
            } else {
                assert_eq!(send().unwrap().id, send().unwrap().id);
            }
            assert_eq!(
                room(),
                Some(if id == "now" {
                    amt("400")
                } else {
                    Amount::ZERO
                })
            );
        }
    }

    #[test]
    fn what_leaves_in_a_day_has_one_limit_and_every_dollar_counts_in_it_once() {
        let p = with("9000");
        let go = |key: &str, from: AccountRef, to: AccountRef, amount: &str, at: Instant| {
            p.lock()
                .move_out(&ask(key, from, to, amount), Allowance::Daily, at)
        };
        let used = |at| p.lock().limits("ada", "USDC", at).unwrap().used_today;
        let aside = |at| {
            p.lock()
                .left_lately("ada", "USDC", Way::SetAside, at)
                .unwrap()
        };
        let shop = || AccountRef::main(MERCHANT, "USDC");
        // A rent is more than a day's shopping, and it takes nothing from it.
        go("rent", main(), bill("rent"), "1600", T).unwrap();
        assert_eq!((used(T), aside(T)), (Amount::ZERO, amt("1600")));
        assert_eq!(
            code(go("loan", main(), bill("loan"), "3400.01", T)),
            "bank.personal_transfer_daily_limit_exceeded"
        );
        go("shop:1", main(), shop(), "600", T).unwrap();
        assert_eq!(
            code(go("shop", main(), shop(), "400.01", T)),
            "bank.personal_transfer_daily_limit_exceeded"
        );
        go("shop", main(), shop(), "400", T).unwrap();
        // Told again, not asked again.
        go("shop", main(), shop(), "400", T).unwrap();
        // The bill goes out of its pot. It counted when it was set aside.
        go("rent:pay", bill("rent"), payouts_account("USDC"), "250", T).unwrap();
        assert_eq!((used(T), aside(T)), (amt("1000"), amt("1600")));
        // The rest comes back and has left nobody.
        go("rent:cancel", bill("rent"), main(), "1350", T).unwrap();
        assert_eq!((used(T), aside(T)), (amt("1000"), amt("250")));
        // Moving between the owner's own balances and to their own wallet is no sending.
        let rainy = AccountRef {
            space_id: Some("rainy".to_owned()),
            ..main()
        };
        go("own", main(), rainy, "1500", T).unwrap();
        go(
            "wallet",
            main(),
            AccountRef::main(PARTNER_CHAIN_OUT_OWNER, "USDC"),
            "1500",
            T,
        )
        .unwrap();
        assert_eq!(used(T), amt("1000"));
        // Not even a venue of their own is refused, but it counts.
        p.lock()
            .move_out(
                &ask("venue", main(), payouts_account("USDC"), "400"),
                Allowance::Own,
                T,
            )
            .unwrap();
        assert_eq!(used(T), amt("1400"));
        let tomorrow = Instant(T.0 + DAY);
        assert_eq!(used(tomorrow), Amount::ZERO);
        go("shop:2", main(), shop(), "300", tomorrow).unwrap();
        // Money that was set aside yesterday gives today no room when it comes back.
        go("late", bill("rent"), main(), "0.01", tomorrow).unwrap_err();
        assert_eq!(used(tomorrow), amt("300"));
    }

    /// Whoever writes a new way to take money from Spending has to come through this file. The places named here read, or are the door itself.
    #[test]
    fn nobody_reaches_past_the_door() {
        const INSIDE: [&str; 6] = [
            "partner/mod.rs",
            "partner/door.rs",
            "partner/desks.rs",
            "partner/custody.rs",
            "partner/journal.rs",
            "partner/pay_in.rs",
        ];
        const NAMES: [&str; 11] = [
            ".transfer(",
            ".move_raw(",
            ".move_out(",
            ".move_as(",
            ".card_step(",
            ".holding(",
            ".send_out(",
            "state.card_move(",
            ".lock().card_move(",
            ".book.add(",
            ".put_back(",
        ];
        fn walk(dir: &std::path::Path, found: &mut Vec<(String, String)>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(&path, found);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    let name = path
                        .strip_prefix(concat!(env!("CARGO_MANIFEST_DIR"), "/src"))
                        .unwrap()
                        .to_string_lossy()
                        .replace('\\', "/");
                    found.push((name, std::fs::read_to_string(&path).unwrap()));
                }
            }
        }
        // Calls that rustfmt broke over two lines are calls too.
        let past = |text: &str| -> Vec<&'static str> {
            let live = text.split("#[cfg(test)]").next().unwrap_or_default();
            let flat: String = live.split_whitespace().collect();
            NAMES.into_iter().filter(|n| flat.contains(n)).collect()
        };
        let mut files = Vec::new();
        walk(
            std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/src")),
            &mut files,
        );
        assert!(files.len() > 60);
        let mut out: Vec<(String, Vec<&str>)> = files
            .iter()
            .filter(|(name, _)| !INSIDE.contains(&name.as_str()))
            .map(|(name, text)| (name.clone(), past(text)))
            .filter(|(_, n)| !n.is_empty())
            .collect();
        out.sort();
        let allowed: Vec<(String, Vec<&str>)> = [
            // Puts back what a forgetful bank held, once, right after the money itself came back.
            (
                "automations/own_moves/standing/commitments.rs",
                vec![".holding(", ".put_back("],
            ),
            // The hold's own step, with the owner's lock in its hand.
            ("cards/reads.rs", vec![".card_step("]),
            // `Held::send_out`.
            ("ramps/partner_send.rs", vec![".send_out("]),
        ]
        .into_iter()
        .map(|(name, mut n)| {
            n.sort_by_key(|x| NAMES.iter().position(|y| y == x));
            (name.to_owned(), n)
        })
        .collect();
        assert_eq!(out, allowed);
        // And it does see one.
        assert_eq!(
            past("let m = state\n    .book\n    .transfer(key, &a, &b, x, now)?;"),
            [".transfer("]
        );
    }
}

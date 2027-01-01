//! One UTC day of free USDC. Replay forwards from the start of the owner's
//! journal. Neither Activity's page size nor today's balance sets the opening.
use super::{
    AccountRef, CARD_HOLDS_OWNER, CARD_NETWORK_OWNER, Move, State, add, door, partner_down, sub,
};
use crate::{
    db::Store,
    errors::Refusal,
    spaces::space::{pg, with},
};
use service_kit::{
    json::Json,
    money::{Amount, format_amount},
    time::{Instant, zod_datetime},
};
use std::collections::HashMap;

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
struct Line {
    at: Instant,
    name_key: Option<String>,
    id: String,
    amount: Amount,
    kind: &'static str,
    reference: Json,
}
struct Day {
    start: Instant,
    until: Instant,
    opening: Balance,
    closing: Balance,
    current: Balance,
    changes: Vec<Line>,
    paid: Vec<Line>,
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
    // What a shop gives back has its refund's number in its key. What came back by itself hasn't.
    if positive
        && m.key.starts_with("dated-bill:")
        && m.key
            .split_once(":refund:")
            .is_some_and(|(_, n)| n != "elsewhere")
    {
        return "shop_back";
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
        kind: &'static str,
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
        } else if owned.is_negative() && kind != "other" {
            (&mut self.paid, owned)
        } else {
            return Ok(());
        };
        let name_key = door::set_aside_for(&m.from)
            .or_else(|| door::set_aside_for(&m.to))
            .or_else(|| {
                m.key
                    .strip_prefix("dated-bill:")
                    .and_then(|v| v.split_once(':').map(|(id, _)| id))
            })
            .map(|id| format!("bill:{id}"))
            .or_else(|| door::purchase(&m.key).map(|id| format!("card:{id}")));
        lines.push(Line {
            at,
            name_key,
            id: m.id.clone(),
            amount,
            kind,
            reference: reference(m),
        });
        Ok(())
    }

    // The caller has dropped the book lock before asking the bank for labels.
    fn view(self, store: &Store, user: &str, day: &str) -> Result<Json, Refusal> {
        let keys: Vec<&str> = self
            .changes
            .iter()
            .chain(&self.paid)
            .filter_map(|line| line.name_key.as_deref())
            .collect();
        // Of a bill: whether it was paid at a shop, so that a line doesn't call it a bank transfer.
        let mut names = HashMap::<String, (String, bool)>::new();
        if !keys.is_empty() {
            let rows = with(store, |c| {
                c.query("SELECT 'bill:'||b.id::text,b.label,
                  EXISTS(SELECT 1 FROM bank.bank_orders o JOIN bank.shop_payments s ON s.plan=o.plan WHERE o.id=b.id)
                FROM bank.dated_bills b WHERE b.user_id=$1 AND 'bill:'||b.id::text=ANY($2::text[])
                UNION ALL (SELECT DISTINCT ON (n.purchase) 'card:'||n.purchase,n.body::jsonb#>>'{shop,name}',false
                FROM bank.card_notices n JOIN bank.cards c ON n.card_id=c.id
                WHERE c.user_id=$1 AND 'card:'||n.purchase=ANY($2::text[]) AND n.body::jsonb#>>'{shop,name}' IS NOT NULL ORDER BY n.purchase,n.seq)",
                &[&user,&keys]).map_err(|e|pg(&e))
            })?;
            for row in rows {
                names.insert(row.get(0), (row.get(1), row.get(2)));
            }
        }
        let lines = |mut rows: Vec<Line>| {
            rows.sort_by_key(|r| r.at);
            Json::Array(
                rows.into_iter()
                    .map(|r| {
                        let named = r.name_key.and_then(|key| names.get(&key));
                        let kind = match r.kind {
                            "bank_aside" if named.is_some_and(|n| n.1) => "shop_aside",
                            "bank_back" | "came" if named.is_some_and(|n| n.1) => "shop_undone",
                            other => other,
                        };
                        Json::obj([
                            ("id", Json::str(r.id)),
                            ("at", Json::str(r.at.iso())),
                            ("amount", Json::str(format_amount(r.amount))),
                            ("kind", Json::str(kind)),
                            ("name", named.map_or(Json::Null, |n| Json::str(n.0.clone()))),
                            ("ref", r.reference),
                        ])
                    })
                    .collect(),
            )
        };
        Ok(Json::obj([
            ("held", Json::Bool(true)),
            ("day", Json::str(day)),
            ("until", Json::str(self.until.iso())),
            ("opening", Json::str(format_amount(self.opening.free))),
            ("closing", Json::str(format_amount(self.closing.free))),
            ("openingAside", Json::str(format_amount(self.opening.aside))),
            ("closingAside", Json::str(format_amount(self.closing.aside))),
            ("changes", lines(self.changes)),
            ("fromAside", lines(self.paid)),
        ]))
    }
}

impl super::custody::Custody<'_> {
    pub(crate) fn spending_day(
        &self,
        user: &str,
        date: &str,
        now: Instant,
    ) -> Result<Json, Refusal> {
        let start = zod_datetime(&format!("{date}T00:00:00Z"), false)
            .filter(|s| *s <= now && s.iso().starts_with(date))
            .ok_or_else(|| {
                super::refuse("bank.validation_failed", "Choose today or an earlier date.")
            })?;
        if let Some(partner) = self.partner {
            let rows = partner.lock().statement(user, start, now)?;
            if let Some(day) = rows {
                return day.view(self.store, user, date);
            }
        }
        // The bank may have been switched off after use. Its journal outlives that
        // setting. Ask outside the partner lock and only for this person's rows.
        let recorded = with(self.store, |c| {
            c.query_opt(
                "SELECT 1 FROM bank.partner_moves WHERE from_user=$1 OR to_user=$1 LIMIT 1",
                &[&user],
            )
            .map_err(|e| pg(&e))
        })
        .map_err(|_| partner_down())?;
        if recorded.is_some() {
            return Err(partner_down());
        }
        Ok(Json::obj([
            ("held", Json::Bool(false)),
            ("noAccount", Json::Bool(true)),
        ]))
    }
}

impl State {
    fn statement(
        &mut self,
        user: &str,
        start: Instant,
        now: Instant,
    ) -> Result<Option<Day>, Refusal> {
        self.sure()?;
        let until = Instant(now.0.min(start.0 + DAY - 1));
        let main = AccountRef::main(user, "USDC");
        let report = self.report(&main, now);
        if report.unavailable || report.as_of != Some(now) || report.amount.is_none() {
            return Err(partner_down());
        }
        // An unreported hold cannot be counted as free, nor can we date an
        // accelerated test release that has no timestamp in the journal.
        if self.board.read(user, |s| {
            s.purchase_holds != "reported" || s.purchase_hold != "live"
        }) {
            return Err(partner_down());
        }
        if !self.holds_money_for(user) {
            // A missing switch alone proves nothing. The board is bounded and can forget
            // someone whose book still exists, even when the balance is zero.
            if !self.book.person(user).is_empty()
                || self.book.accounts().iter().any(|(a, _)| a.user_id == user)
            {
                return Err(partner_down());
            }
            return Ok(None);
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
        let end = day
            .changes
            .iter()
            .try_fold(day.opening.free, |sum, line| add(sum, line.amount))?;
        if end != day.closing.free
            || day.current.free != free
            || day.current.aside != sub(total, free)?
        {
            return Err(partner_down());
        }
        day.opening.sure()?;
        day.closing.sure()?;
        day.current.sure()?;
        Ok(Some(day))
    }
}

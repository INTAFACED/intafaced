use std::collections::HashMap;

use service_kit::money::{Amount, format_amount};
use service_kit::time::Instant;

use super::journal::Kind;
use super::{AccountRef, Move, State, move_conflict, partner_down, pay_ins_account, refuse};
use crate::errors::Refusal;

const DAY_MS: i64 = 86_400_000;

pub fn hold_days(paid_by: &str) -> i64 {
    if paid_by == "card" { 7 } else { 3 }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Purchase {
    pub key: String,
    pub asset_id: String,
    pub amount: Amount,
    pub paid_by: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PurchaseHold {
    pub id: String,
    pub purchase_key: String,
    pub asset_id: String,
    pub amount: Amount,
    pub paid_by: String,
    pub release_at: Instant,
    pub released_at: Option<Instant>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Credit {
    pub id: String,
    pub key: String,
    pub amount: Amount,
    pub hold: Option<PurchaseHold>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Return {
    pub id: String,
    pub key: String,
    pub amount: Amount,
    pub returned_at: Instant,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holds {
    pub as_of: Instant,
    pub holds: Vec<PurchaseHold>,
    pub released: Vec<PurchaseHold>,
}

#[derive(Debug, Default)]
pub struct PurchaseDesk {
    purchased: HashMap<String, (Credit, String, String)>,
    open: HashMap<String, Vec<PurchaseHold>>,
    released: HashMap<String, Vec<PurchaseHold>>,
    returns: HashMap<String, Return>,
}

impl PurchaseDesk {
    pub(super) fn window(&self, key: &str) -> Option<(Instant, Option<Instant>)> {
        let release = self.purchased.get(key)?.0.hold.as_ref()?.release_at;
        Some((release, self.returns.get(key).map(|r| r.returned_at)))
    }

    /// A purchase whose money is in the book, and the hold that comes with it.
    pub(super) fn credited(&mut self, m: &Move, key: &str, paid_by: &str) -> Credit {
        let user_id = &m.to.user_id;
        let hold = PurchaseHold {
            id: m.id.replacen("test-partner-move-", "test-partner-hold-", 1),
            purchase_key: key.to_owned(),
            asset_id: m.to.asset_id.clone(),
            amount: m.amount,
            paid_by: paid_by.to_owned(),
            release_at: Instant(
                m.moved_at
                    .0
                    .saturating_add(hold_days(paid_by).saturating_mul(DAY_MS)),
            ),
            released_at: None,
        };
        self.open
            .entry(user_id.clone())
            .or_default()
            .push(hold.clone());
        let credit = Credit {
            id: m.id.clone(),
            key: key.to_owned(),
            amount: m.amount,
            hold: Some(hold),
        };
        self.purchased.insert(
            format!("{user_id}|{key}"),
            (credit.clone(), m.to.asset_id.clone(), paid_by.to_owned()),
        );
        credit
    }

    /// The same purchase once its money went back.
    pub(super) fn returned(&mut self, m: &Move, key: &str) {
        let user_id = &m.from.user_id;
        if let Some(open) = self.open.get_mut(user_id) {
            open.retain(|h| h.purchase_key != key);
        }
        self.returns.insert(
            format!("{user_id}|{key}"),
            Return {
                id: m.id.clone(),
                key: key.to_owned(),
                amount: m.amount,
                returned_at: m.moved_at,
            },
        );
    }

    fn release_due(&mut self, user_id: &str, expired: bool, now: Instant) {
        let Some(open) = self.open.get_mut(user_id) else {
            return;
        };
        let (due, keep): (Vec<_>, Vec<_>) = open
            .drain(..)
            .partition(|h| expired || h.release_at.0 <= now.0);
        *open = keep;
        if due.is_empty() {
            return;
        }
        let done = self.released.entry(user_id.to_owned()).or_default();
        for mut h in due {
            h.released_at = Some(now);
            done.push(h);
        }
    }

    pub fn held_back(&mut self, account: &AccountRef, expired: bool, now: Instant) -> Amount {
        if account.space_id.is_some() {
            return Amount::ZERO;
        }
        self.release_due(&account.user_id, expired, now);
        self.open
            .get(&account.user_id)
            .map_or(Amount::ZERO, |list| {
                list.iter()
                    .filter(|h| h.asset_id == account.asset_id)
                    .fold(Amount::ZERO, |sum: Amount, h| sum.saturating_add(h.amount))
            })
    }
}

impl State {
    pub fn purchase_credit(
        &mut self,
        user_id: &str,
        p: &Purchase,
        now: Instant,
    ) -> Result<Credit, Refusal> {
        let credit_key = format!("{user_id}|{}", p.key);
        if let Some((prior, asset, paid_by)) = self.purchases.purchased.get(&credit_key) {
            if *asset != p.asset_id || prior.amount != p.amount || *paid_by != p.paid_by {
                return Err(move_conflict(&p.key));
            }
            return Ok(prior.clone());
        }
        if self.down(user_id) {
            return Err(partner_down());
        }
        if p.amount <= Amount::ZERO {
            return Err(refuse(
                "bank.partner_amount_invalid",
                "A purchase needs an amount above zero.",
            ));
        }
        let account = AccountRef::main(user_id, &p.asset_id);
        let m = self.book.pay_in(
            Kind::Purchase,
            &account,
            &format!("pay-in:purchase:{credit_key}"),
            p.amount,
            vec![p.key.clone(), p.paid_by.clone()],
            now,
        )?;
        Ok(self.purchases.credited(&m, &p.key, &p.paid_by))
    }

    pub fn purchase_returned(
        &mut self,
        user_id: &str,
        p: &Purchase,
        now: Instant,
    ) -> Result<Return, Refusal> {
        let credit_key = format!("{user_id}|{}", p.key);
        match self.purchases.purchased.get(&credit_key) {
            Some((c, asset, _)) if *asset == p.asset_id && c.amount == p.amount => {}
            _ => return Err(move_conflict(&p.key)),
        }
        if let Some(prior) = self.purchases.returns.get(&credit_key) {
            return Ok(prior.clone());
        }
        if self.down(user_id) {
            return Err(partner_down());
        }
        let account = AccountRef::main(user_id, &p.asset_id);
        let has = self.book.amount(&account);
        if has < p.amount {
            return Err(refuse(
                "bank.partner_insufficient_funds",
                format!(
                    "The partner reports {} {}, less than the {} sent back. Nothing was taken.",
                    format_amount(has),
                    p.asset_id,
                    format_amount(p.amount)
                ),
            ));
        }
        let m = self.book.made(
            &format!("pay-in:return:{credit_key}"),
            &account,
            &pay_ins_account(&p.asset_id),
            p.amount,
            now,
        );
        let m = self.book.keep(Kind::Return, m, vec![p.key.clone()])?;
        self.purchases.returned(&m, &p.key);
        self.purchases
            .returns
            .get(&credit_key)
            .cloned()
            .ok_or_else(partner_down)
    }

    pub fn purchase_holds(
        &mut self,
        user_id: &str,
        now: Instant,
    ) -> Result<Option<Holds>, Refusal> {
        let sw = self.board.get(user_id);
        if self.down(user_id) {
            return Err(partner_down());
        }
        if sw.purchase_holds == "not_reported" {
            return Ok(None);
        }
        self.purchases
            .release_due(user_id, sw.purchase_hold == "expired", now);
        Ok(Some(Holds {
            as_of: now,
            holds: self
                .purchases
                .open
                .get(user_id)
                .cloned()
                .unwrap_or_default(),
            released: self
                .purchases
                .released
                .get(user_id)
                .cloned()
                .unwrap_or_default(),
        }))
    }
}

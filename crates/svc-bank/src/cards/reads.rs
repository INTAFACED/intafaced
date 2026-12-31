use std::collections::{BTreeMap, BTreeSet};
use std::sync::Mutex;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s::CallSigner;
use service_kit::schema::Value;
use service_kit::time::{Instant, js_date};

use super::core::text;
use super::terms::{CARD_TIERS, PartnerTerms, is_decimal};
use super::{Deps, RankTier, own};
use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::pay_in::{self, PayInRail};
use crate::partner::{CardStep, TestPartner, money_held_by, refuse};
use crate::spaces::space::{owner_list_limit, pg, with};
use crate::transfers::ports::SecurityLock;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Figures {
    pub test: bool,
    pub mode: Option<String>,
    pub asset_id: String,
    pub available: Option<String>,
    pub held: Option<String>,
}

impl Figures {
    pub fn json(&self) -> Json {
        let opt = |v: &Option<String>| v.clone().map_or(Json::Null, Json::str);
        Json::obj([
            ("test", Json::Bool(self.test)),
            ("mode", opt(&self.mode)),
            ("assetId", Json::str(self.asset_id.clone())),
            ("available", opt(&self.available)),
            ("held", opt(&self.held)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HoldReport {
    pub test: bool,
    pub partner_ref: String,
    pub mode: String,
    pub status: String,
    pub amount: String,
    pub captured: String,
    pub released: String,
    pub open: String,
    pub expires_at: Option<String>,
    pub asset_id: Option<String>,
}

impl HoldReport {
    pub fn json(&self) -> Json {
        let mut f = vec![
            ("test".to_owned(), Json::Bool(self.test)),
            ("partnerRef".to_owned(), Json::str(self.partner_ref.clone())),
            ("mode".to_owned(), Json::str(self.mode.clone())),
            ("status".to_owned(), Json::str(self.status.clone())),
            ("amount".to_owned(), Json::str(self.amount.clone())),
            ("captured".to_owned(), Json::str(self.captured.clone())),
            ("released".to_owned(), Json::str(self.released.clone())),
            ("open".to_owned(), Json::str(self.open.clone())),
            (
                "expiresAt".to_owned(),
                self.expires_at.clone().map_or(Json::Null, Json::str),
            ),
        ];
        if let Some(a) = &self.asset_id {
            f.push(("assetId".to_owned(), Json::str(a.clone())));
        }
        Json::Object(f)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Quote {
    pub rate: String,
    pub as_of: String,
}

pub trait HoldReads {
    fn figures(&self, user_id: &str, asset_id: &str) -> Result<Figures, Refusal>;
    fn hold_state(&self, hold_key: &str) -> Result<Option<HoldReport>, Refusal>;
    fn quote(&self, _asset_id: &str, _settlement: &str) -> Option<Result<Option<Quote>, Refusal>> {
        None
    }
}

pub fn hold_key(authorization_id: &str) -> String {
    format!("card.partner.hold:{authorization_id}")
}

pub const TEST_CARD_HOLD_DAYS: i64 = 7;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Book {
    pub drawn: bool,
    pub available: Amount,
    pub held: Amount,
    pub open: BTreeSet<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hold {
    pub partner_ref: String,
    pub user_id: String,
    pub asset_id: String,
    pub mode: String,
    pub amount: Amount,
    pub expires_at: Instant,
    pub captured: Amount,
    pub released: Amount,
    pub expired: bool,
    pub drawn: bool,
}

impl Hold {
    pub(crate) fn open(&self) -> Amount {
        self.amount - self.captured - self.released
    }

    pub(crate) fn report(&self) -> HoldReport {
        let status = if self.expired {
            "expired"
        } else if self.captured > Amount::ZERO {
            "captured"
        } else if self.released > Amount::ZERO {
            "released"
        } else {
            "held"
        };
        HoldReport {
            test: true,
            partner_ref: self.partner_ref.clone(),
            mode: self.mode.clone(),
            status: status.to_owned(),
            amount: format_amount(self.amount),
            captured: format_amount(self.captured),
            released: format_amount(self.released),
            open: format_amount(self.open()),
            expires_at: Some(self.expires_at.iso()),
            asset_id: Some(self.asset_id.clone()),
        }
    }
}

#[derive(Debug, Default)]
pub struct CardHoldBook {
    pub books: BTreeMap<String, Book>,
    pub holds: BTreeMap<String, Hold>,
    pub answers: BTreeMap<String, (String, super::moves::partner_book::Kept)>,
    /// The holds in the partner's lasting book were taken over.
    adopted: bool,
}

pub(crate) fn book_id(user_id: &str, asset_id: &str) -> String {
    format!("{user_id}|{asset_id}")
}

#[derive(Clone, Copy)]
pub struct CardFunds<'a> {
    pub partner: Option<&'a TestPartner>,
    /// The owner's freeze and security lock.
    pub lock: &'a dyn SecurityLock,
    pub now: Instant,
}

impl CardFunds<'_> {
    pub fn available(&self, user_id: &str, asset_id: &str) -> Option<Amount> {
        self.partner?
            .lock()
            .card_available(user_id, asset_id, self.now)
    }

    pub fn move_funds(
        &self,
        key: &str,
        step: CardStep,
        user_id: &str,
        asset_id: &str,
        amount: Amount,
    ) -> Result<(), Refusal> {
        match self.partner {
            Some(p) => p.card_step(self.lock, key, step, user_id, asset_id, amount, self.now),
            None => Ok(()),
        }
    }
}

impl CardHoldBook {
    /// After a start this book is empty while the partner still keeps money back for a card. Its own moves say which holds are open, so a
    /// charge or a release that comes now finds them, and what nobody asks for runs out on its day.
    pub(crate) fn adopt(&mut self, partner: Option<&TestPartner>, mode: Option<&str>) {
        let Some(partner) = partner.filter(|_| !self.adopted) else {
            return;
        };
        let state = partner.lock();
        if state.sure().is_err() {
            return;
        }
        self.adopted = true;
        if !state.book.lasts() {
            return;
        }
        let of = |step: &str, id: &str| {
            state
                .book
                .by_key(&format!("card.partner.{step}:{id}"))
                .map_or(Amount::ZERO, |m| m.amount)
        };
        for m in state.book.with_prefix(&hold_key("")) {
            let Some(id) = m.key.strip_prefix(&hold_key("")) else {
                continue;
            };
            let partner_ref = format!("TEST-card-partner:{}", m.key);
            let ran_out = state
                .book
                .by_key(&format!("{partner_ref}:expired"))
                .map(|m| m.amount);
            let h = Hold {
                partner_ref,
                user_id: m.from.user_id.clone(),
                asset_id: m.from.asset_id.clone(),
                mode: mode.unwrap_or("partner_holds").to_owned(),
                amount: m.amount,
                expires_at: Instant(
                    m.moved_at
                        .0
                        .saturating_add(TEST_CARD_HOLD_DAYS.saturating_mul(86_400_000)),
                ),
                captured: of("capture", id),
                released: ran_out.unwrap_or_else(|| of("release", id)),
                expired: ran_out.is_some(),
                drawn: true,
            };
            let open = h.open();
            if self.holds.contains_key(&m.key) {
                continue;
            }
            if open > Amount::ZERO {
                let b = self
                    .books
                    .entry(book_id(&h.user_id, &h.asset_id))
                    .or_insert_with(|| Book {
                        drawn: true,
                        available: Amount::ZERO,
                        held: Amount::ZERO,
                        open: BTreeSet::new(),
                    });
                b.held += open;
                b.open.insert(m.key.clone());
            }
            self.holds.insert(m.key.clone(), h);
        }
    }

    pub fn book_of(
        &mut self,
        terms: &PartnerTerms,
        user_id: &str,
        asset_id: &str,
    ) -> Option<&mut Book> {
        self.book_at(terms, user_id, asset_id, None)
    }

    pub fn book_at(
        &mut self,
        terms: &PartnerTerms,
        user_id: &str,
        asset_id: &str,
        account: Option<Amount>,
    ) -> Option<&mut Book> {
        let id = book_id(user_id, asset_id);
        let has_account = account.is_some();
        let keep = self
            .books
            .get(&id)
            .is_some_and(|b| b.held > Amount::ZERO || !b.open.is_empty() || b.drawn == has_account);
        if !keep {
            if has_account {
                self.books.insert(
                    id.clone(),
                    Book {
                        drawn: true,
                        available: Amount::ZERO,
                        held: Amount::ZERO,
                        open: BTreeSet::new(),
                    },
                );
            } else if !self.books.contains_key(&id) {
                let available = parse_amount(terms.balance(asset_id)?).ok()?;
                self.books.insert(
                    id.clone(),
                    Book {
                        drawn: false,
                        available,
                        held: Amount::ZERO,
                        open: BTreeSet::new(),
                    },
                );
            }
        }
        self.books.get_mut(&id)
    }

    pub(crate) fn standing(
        &mut self,
        terms: &PartnerTerms,
        funds: &CardFunds<'_>,
        user_id: &str,
        asset_id: &str,
    ) -> Option<(Amount, Amount, bool)> {
        let (account, pending) = if let Some(partner) = funds.partner {
            let mut state = partner.lock();
            // While the partner is away or its figures are old, nobody knows what is there.
            state.known(user_id).ok()?;
            let pending = state
                .book
                .person(user_id)
                .iter()
                .filter(|m| {
                    m.from.asset_id == asset_id && m.key.starts_with("card.partner.notice:")
                })
                .try_fold(Amount::ZERO, |sum, m| {
                    if m.to.user_id == crate::partner::CARD_HOLDS_OWNER {
                        sum.checked_add(m.amount)
                    } else if m.from.user_id == crate::partner::CARD_HOLDS_OWNER {
                        sum.checked_sub(m.amount)
                    } else {
                        Some(sum)
                    }
                })?;
            if pending.is_negative() {
                return None;
            }
            (state.card_available(user_id, asset_id, funds.now), pending)
        } else {
            (None, Amount::ZERO)
        };
        if account.is_none() && !self.books.contains_key(&book_id(user_id, asset_id)) {
            // Looking writes nothing down, and a book that lasts knows everybody who has money there: nothing is made up beside it.
            if funds.partner.is_some_and(|p| p.lock().book.lasts())
                && crate::partner::money_held_by(funds.partner, user_id) == "partner"
            {
                return None;
            }
            let available = parse_amount(terms.balance(asset_id)?).ok()?;
            return Some((available, pending, false));
        }
        let b = self.book_at(terms, user_id, asset_id, account)?;
        let free = if b.drawn {
            account.unwrap_or(Amount::ZERO)
        } else {
            b.available
        };
        Some((free, b.held.checked_add(pending)?, b.drawn))
    }

    pub(crate) fn spendable(
        &mut self,
        terms: &PartnerTerms,
        funds: &CardFunds<'_>,
        user_id: &str,
        asset_id: &str,
        credited: Amount,
    ) -> Option<(Amount, Amount)> {
        self.standing(terms, funds, user_id, asset_id)
            .map(|(free, held, drawn)| (if drawn { free } else { free + credited }, held))
    }

    pub(crate) fn hold_from(
        &mut self,
        terms: &PartnerTerms,
        funds: &CardFunds<'_>,
        user_id: &str,
        asset_id: &str,
        amount: Amount,
        key: &str,
    ) -> Result<bool, Refusal> {
        let id = book_id(user_id, asset_id);
        self.book_at(terms, user_id, asset_id, funds.available(user_id, asset_id));
        let drawn = self.books.get(&id).is_some_and(|b| b.drawn);
        if drawn {
            funds.move_funds(key, CardStep::Hold, user_id, asset_id, amount)?;
        }
        if let Some(b) = self.books.get_mut(&id) {
            if !drawn {
                b.available -= amount;
            }
            b.held += amount;
            b.open.insert(key.to_owned());
        }
        Ok(drawn)
    }

    pub(crate) fn give_back(
        &mut self,
        funds: &CardFunds<'_>,
        hold_key: &str,
        amount: Amount,
        key: &str,
        step: CardStep,
    ) -> Result<(), Refusal> {
        let Some(h) = self.holds.get(hold_key) else {
            return Ok(());
        };
        if h.drawn {
            return funds.move_funds(key, step, &h.user_id, &h.asset_id, amount);
        }
        if let Some(b) = self.books.get_mut(&book_id(&h.user_id, &h.asset_id))
            && !b.drawn
        {
            b.available += amount;
        }
        Ok(())
    }

    pub(crate) fn run_out(
        &mut self,
        key: &str,
        now: Instant,
        switch_expired: bool,
        funds: &CardFunds<'_>,
    ) -> Result<(), Refusal> {
        let Some(h) = self.holds.get(key) else {
            return Ok(());
        };
        if h.expired || h.captured > Amount::ZERO || h.open() == Amount::ZERO {
            return Ok(());
        }
        if now.0 < h.expires_at.0 && !switch_expired {
            return Ok(());
        }
        let back = h.open();
        let move_key = format!("{}:expired", h.partner_ref);
        let id = book_id(&h.user_id, &h.asset_id);
        self.give_back(funds, key, back, &move_key, CardStep::Release)?;
        if let Some(h) = self.holds.get_mut(key) {
            h.released += back;
            h.expired = true;
        }
        if let Some(b) = self.books.get_mut(&id) {
            b.held -= back;
            b.open.remove(key);
        }
        Ok(())
    }
}

pub struct TestCardHolds<'a> {
    pub book: &'a Mutex<CardHoldBook>,
    pub terms: &'a PartnerTerms,
    pub partner: Option<&'a TestPartner>,
    /// The owner's freeze and security lock.
    pub lock: &'a dyn SecurityLock,
    pub pay_in: Option<&'a PayInRail>,
    pub now: Instant,
}

impl TestCardHolds<'_> {
    pub fn funds(&self) -> CardFunds<'_> {
        CardFunds {
            partner: self.partner,
            lock: self.lock,
            now: self.now,
        }
    }

    pub(crate) fn switch_expired(&self, user_id: &str) -> bool {
        self.partner
            .is_some_and(|p| p.switches(user_id).card_hold == "expired")
    }

    pub(crate) fn credited(&self, user_id: &str, asset_id: &str) -> Amount {
        let mut sum: Amount = Amount::ZERO;
        if let Some(rail) = self.pay_in
            && asset_id == pay_in::ASSET
        {
            for k in rail.credits(user_id).0 {
                if k.available_at.is_some() {
                    sum += k.amount;
                }
            }
        }
        sum
    }

    pub(crate) fn lock(&self) -> std::sync::MutexGuard<'_, CardHoldBook> {
        let mut book = self
            .book
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        book.adopt(self.partner, self.terms.custody_mode.as_deref());
        book
    }
}

impl HoldReads for TestCardHolds<'_> {
    fn figures(&self, user_id: &str, asset_id: &str) -> Result<Figures, Refusal> {
        let switch_expired = self.switch_expired(user_id);
        let credited = self.credited(user_id, asset_id);
        let funds = self.funds();
        let mut book = self.lock();
        let open: Vec<String> = book
            .books
            .get(&book_id(user_id, asset_id))
            .map(|b| b.open.iter().cloned().collect())
            .unwrap_or_default();
        for key in open {
            book.run_out(&key, self.now, switch_expired, &funds)?;
        }
        let figures = book
            .spendable(self.terms, &funds, user_id, asset_id, credited)
            .map(|(available, held)| (format_amount(available), format_amount(held)));
        Ok(Figures {
            test: true,
            mode: self.terms.custody_mode.clone(),
            asset_id: asset_id.to_owned(),
            available: figures.as_ref().map(|f| f.0.clone()),
            held: figures.map(|f| f.1),
        })
    }

    fn hold_state(&self, hold_key: &str) -> Result<Option<HoldReport>, Refusal> {
        let user = self.lock().holds.get(hold_key).map(|h| h.user_id.clone());
        let Some(user) = user else {
            return Ok(None);
        };
        let switch_expired = self.switch_expired(&user);
        let funds = self.funds();
        let mut book = self.lock();
        book.run_out(hold_key, self.now, switch_expired, &funds)?;
        Ok(book.holds.get(hold_key).map(Hold::report))
    }

    fn quote(&self, asset_id: &str, settlement: &str) -> Option<Result<Option<Quote>, Refusal>> {
        let quoted = self
            .terms
            .rates
            .as_ref()
            .filter(|r| r.in_asset == settlement)
            .and_then(|r| {
                if asset_id == settlement {
                    return Some("1".to_owned());
                }
                r.per_unit
                    .iter()
                    .find(|(a, _)| a == asset_id)
                    .map(|(_, v)| v.clone())
            })
            .and_then(|raw| parse_amount(&raw).ok());
        Some(Ok(quoted.map(|rate| Quote {
            rate: format_amount(rate),
            as_of: self.now.iso(),
        })))
    }
}

pub fn test_card_holds<'a>(
    d: &'a Deps<'_>,
    book: &'a Mutex<CardHoldBook>,
) -> Option<TestCardHolds<'a>> {
    let partner = d.t.partner.partner.as_ref()?;
    let terms = d.issuer().sim_partner()?;
    Some(TestCardHolds {
        book,
        terms,
        partner: Some(partner),
        lock: d.t.w.lock.as_ref(),
        pay_in: d.t.partner.pay_in.as_ref(),
        now: d.now(),
    })
}

fn authorizations_list_limit(limit: Option<f64>) -> Result<i64, Refusal> {
    owner_list_limit(
        limit,
        "bank.card_authorizations_list_limit_unset",
        "cards.partnerHeld",
    )
}

pub const NOT_USED_FOR_CARDS: [&str; 2] = ["trading", "agent"];

pub fn require_spend_assets(list: Option<&Vec<String>>) -> Result<&Vec<String>, Refusal> {
    list.ok_or_else(|| {
        refuse(
            "bank.card_spend_assets_unset",
            "The list of assets a card may pay from is not published: it is the owner\u{2019}s to set (bank.card_spend_assets_unset).",
        )
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PayFromAsset {
    pub asset_id: String,
    pub state: &'static str,
}

pub fn pay_from_assets(
    owner: &[String],
    terms: &PartnerTerms,
    held: &[String],
) -> Vec<PayFromAsset> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for asset in owner.iter().chain(held) {
        if !seen.insert(asset.clone()) {
            continue;
        }
        let listed = owner.contains(asset);
        let state = match &terms.spend_from {
            None if listed => "not_known",
            None => "not_listed",
            Some(list) if !list.contains(asset) => "not_offered",
            Some(_) if listed => "offered",
            Some(_) => "not_listed",
        };
        out.push(PayFromAsset {
            asset_id: asset.clone(),
            state,
        });
    }
    out
}

pub fn assert_pay_from_order(order: &[String], rows: &[PayFromAsset]) -> Result<(), Refusal> {
    let distinct: BTreeSet<&String> = order.iter().collect();
    if order.is_empty() || distinct.len() != order.len() {
        return Err(refuse(
            "bank.card_pay_from_order_invalid",
            "A pay-from order names each asset once, and at least one (bank.card_pay_from_order_invalid)",
        ));
    }
    for asset in order {
        if !rows
            .iter()
            .any(|r| &r.asset_id == asset && r.state == "offered")
        {
            return Err(refuse(
                "bank.card_pay_from_not_offered",
                format!(
                    "{asset} is not an asset the card partner can spend from for this card programme (bank.card_pay_from_not_offered)"
                ),
            ));
        }
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mark {
    pub price: Amount,
    pub as_of: Instant,
}

pub const CONVERSION_MAX_AGE_SECONDS: i64 = 60;

pub fn acceptable_for_marking(price: Amount, as_of: Instant, now: Instant) -> bool {
    if price <= Amount::ZERO {
        return false;
    }
    let age_ms = now.0 - as_of.0;
    (-30_000..=CONVERSION_MAX_AGE_SECONDS * 1000).contains(&age_ms)
}

pub fn partner_quotes(
    holds: Option<&dyn HoldReads>,
    assets: &[String],
    settlement: &str,
    now: Instant,
) -> BTreeMap<String, Mark> {
    let mut out = BTreeMap::new();
    let Some(holds) = holds else {
        return out;
    };
    for asset in assets {
        let Some(Ok(Some(q))) = holds.quote(asset, settlement) else {
            continue;
        };
        if !is_decimal(&q.rate) {
            continue;
        }
        let (Some(as_of), Ok(price)) = (js_date(&q.as_of), parse_amount(&q.rate)) else {
            continue;
        };
        if acceptable_for_marking(price, as_of, now) {
            out.insert(asset.clone(), Mark { price, as_of });
        }
    }
    out
}

fn partner_balances(
    terms: &PartnerTerms,
    holds: Option<&dyn HoldReads>,
    user_id: &str,
    assets: &[String],
) -> BTreeMap<String, String> {
    assets
        .iter()
        .filter_map(|asset| {
            let reported = match holds {
                Some(h) => h.figures(user_id, asset).ok()?.available?,
                None => terms.balance(asset)?.to_owned(),
            };
            is_decimal(&reported).then(|| (asset.clone(), reported))
        })
        .collect()
}

fn opt_str(v: Option<String>) -> Json {
    v.map_or(Json::Null, Json::str)
}

pub fn pay_from(
    d: &Deps<'_>,
    holds: Option<&dyn HoldReads>,
    user_id: &str,
) -> Result<Json, Refusal> {
    let terms = d.issuer().partner_terms()?;
    let owner = require_spend_assets(d.settings().spend_assets.as_ref())?.clone();
    let (cards, saved) = with(d.store(), |c| {
        let cards: Vec<(String, String)> = c
            .query(
                "SELECT asset_id, settlement_asset_id FROM bank.cards WHERE user_id = $1 AND status <> 'closed' \
                 ORDER BY created_at, id",
                &[&user_id],
            )
            .map_err(|e| pg(&e))?
            .iter()
            .map(|r| (r.get(0), r.get(1)))
            .collect();
        let saved: Option<Vec<String>> = c
            .query(
                "SELECT asset_ids FROM bank.card_pay_from_orders WHERE user_id = $1",
                &[&user_id],
            )
            .map_err(|e| pg(&e))?
            .first()
            .map(|r| r.get(0));
        Ok((cards, saved))
    })?;
    let held: Vec<String> = cards
        .iter()
        .map(|(a, _)| a.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let states = pay_from_assets(&owner, &terms, &held);
    let offered: Vec<String> = states
        .iter()
        .filter(|a| a.state == "offered")
        .map(|a| a.asset_id.clone())
        .collect();
    let mut settlements: Vec<&String> = cards.iter().map(|(_, s)| s).collect();
    settlements.dedup();
    let settlement = match settlements.as_slice() {
        [one] => Some((*one).clone()),
        _ => None,
    };
    let marks = settlement
        .as_deref()
        .map(|s| partner_quotes(holds, &offered, s, d.now()))
        .unwrap_or_default();
    let balances = partner_balances(&terms, holds, user_id, &offered);
    let assets = states
        .iter()
        .map(|a| {
            let offered = a.state == "offered";
            let mark = marks.get(&a.asset_id).filter(|_| offered);
            let balance = balances.get(&a.asset_id).filter(|_| offered).cloned();
            Json::obj([
                ("assetId", Json::str(a.asset_id.clone())),
                ("state", Json::str(a.state)),
                ("partnerBalance", opt_str(balance)),
                ("rate", opt_str(mark.map(|m| format_amount(m.price)))),
                ("rateAsOf", opt_str(mark.map(|m| m.as_of.iso()))),
            ])
        })
        .collect();
    Ok(Json::obj([
        ("test", Json::Bool(terms.test)),
        ("custodyMode", opt_str(terms.custody_mode.clone())),
        ("settlementAssetId", opt_str(settlement)),
        ("assets", Json::Array(assets)),
        (
            "order",
            saved.map_or(Json::Null, |o| {
                Json::Array(o.into_iter().map(Json::str).collect())
            }),
        ),
        (
            "notUsedForCards",
            Json::Array(NOT_USED_FOR_CARDS.iter().map(|k| Json::str(*k)).collect()),
        ),
    ]))
}

pub fn set_pay_from_order(
    d: &Deps<'_>,
    holds: Option<&dyn HoldReads>,
    user_id: &str,
    order: &[String],
) -> Result<Json, Refusal> {
    let terms = d.issuer().partner_terms()?;
    let owner = require_spend_assets(d.settings().spend_assets.as_ref())?;
    assert_pay_from_order(order, &pay_from_assets(owner, &terms, &[]))?;
    with(d.store(), |c| {
        c.execute(
            "INSERT INTO bank.card_pay_from_orders (user_id, asset_ids) VALUES ($1, $2::text[]) \
             ON CONFLICT (user_id) DO UPDATE SET asset_ids = EXCLUDED.asset_ids, updated_at = now() \
             WHERE bank.card_pay_from_orders.asset_ids IS DISTINCT FROM EXCLUDED.asset_ids",
            &[&user_id, &order],
        )
        .map_err(|e| pg(&e))?;
        Ok(())
    })?;
    pay_from(d, holds, user_id)
}

fn amount_text(s: &str) -> Result<String, Refusal> {
    parse_amount(s).map(format_amount).map_err(Refusal::Other)
}

pub fn partner_held(
    d: &Deps<'_>,
    holds: Option<&dyn HoldReads>,
    card_id: &str,
    limit: Option<f64>,
) -> Result<Json, Refusal> {
    let card = super::read_card(d, card_id)?;
    let page = authorizations_list_limit(limit)?;
    let held_by = money_held_by(d.t.partner.partner.as_ref(), &card.user_id);
    let rows: Vec<(String, String, String)> = with(d.store(), |c| {
        Ok(c.query(
            "SELECT id::text, authorization_ref, amount::text FROM bank.card_authorizations \
              WHERE card_id = $1::text::uuid AND money_book = 'partner' AND decision = 'approved' \
                AND partner_hold_ref IS NOT NULL \
              ORDER BY decided_at DESC \
              LIMIT $2",
            &[&card.id, &page],
        )
        .map_err(|e| pg(&e))?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect())
    })?;
    let mut authorizations = Vec::with_capacity(rows.len());
    for (id, reference, amount) in rows {
        let report = match holds {
            Some(h) => h
                .hold_state(&hold_key(&id))?
                .map_or(Json::Null, |r| r.json()),
            None => Json::Null,
        };
        authorizations.push(Json::obj([
            ("authorizationId", Json::str(id)),
            ("authorizationRef", Json::str(reference)),
            ("amount", Json::str(amount_text(&amount)?)),
            ("report", report),
        ]));
    }
    let figures = match holds {
        Some(h) => Some(h.figures(&card.user_id, &card.asset_id)?),
        None => None,
    };
    let held = figures.as_ref().and_then(|f| f.held.as_ref());
    let capacity = super::controls::capacity(d, &card, held)?;
    Ok(Json::obj([
        ("heldBy", Json::str(held_by)),
        ("figures", figures.map_or(Json::Null, |f| f.json())),
        ("authorizations", Json::Array(authorizations)),
        ("notices", super::network::timeline(d, &card, page)?),
        ("capacity", capacity),
    ]))
}

pub fn cashback(d: &Deps<'_>, user_id: &str) -> Result<Json, Refusal> {
    let Some(rates) = d.settings().cashback_rates.as_ref() else {
        return Err(refuse(
            "bank.cashback_rate_unset",
            "The owner has not published cashback rates by card tier",
        ));
    };
    let tier = d.w.rank.card_tier_of(user_id)?;
    let (payments, totals) = with(d.store(), |c| {
        let sql = "SELECT cb.authorization_id::text, a.card_id::text, cb.amount::text, cb.status::text, cb.rejection_code, \
                    cb.ledger_tx_id, cb.paid_by, cb.announced_at IS NOT NULL \
               FROM bank.card_cashback cb \
               JOIN bank.card_authorizations a ON a.id = cb.authorization_id \
               JOIN bank.cards c ON c.id = a.card_id \
              WHERE c.user_id = $1 AND c.asset_id = $2 \
              ORDER BY cb.created_at DESC \
              LIMIT 50";
        let rows = c
            .query(sql, &[&user_id, &rates.asset_id])
            .map_err(|e| pg(&e))?;
        let mut payments = Vec::with_capacity(rows.len());
        for r in &rows {
            let g = |i: usize| -> Result<String, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
            let o =
                |i: usize| -> Result<Option<String>, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
            payments.push(Json::obj([
                ("authorizationId", Json::str(g(0)?)),
                ("cardId", Json::str(g(1)?)),
                ("amount", Json::str(amount_text(&g(2)?)?)),
                ("status", Json::str(g(3)?)),
                ("rejectionCode", opt_str(o(4)?)),
                ("ledgerTxId", opt_str(o(5)?)),
                ("paidBy", Json::str(g(6)?)),
                (
                    "announced",
                    Json::Bool(r.try_get::<_, bool>(7).map_err(|e| pg(&e))?),
                ),
            ]));
        }
        let t = c
            .query_one(
                "SELECT COALESCE(SUM(cb.amount) FILTER (WHERE cb.paid_by = 'ledger' AND cb.status = 'settled'), 0)::text, \
                        COALESCE(SUM(cb.amount) FILTER (WHERE cb.paid_by = 'ledger' AND cb.status = 'pending'), 0)::text, \
                        COALESCE(SUM(cb.amount) FILTER (WHERE cb.paid_by = 'ledger' AND cb.status = 'rejected'), 0)::text, \
                        COALESCE(SUM(cb.amount) FILTER (WHERE cb.paid_by = 'wallet'), 0)::text \
                   FROM bank.card_cashback cb \
                   JOIN bank.card_authorizations a ON a.id = cb.authorization_id \
                   JOIN bank.cards c ON c.id = a.card_id \
                  WHERE c.user_id = $1 AND c.asset_id = $2",
                &[&user_id, &rates.asset_id],
            )
            .map_err(|e| pg(&e))?;
        let totals: [String; 4] = [t.get(0), t.get(1), t.get(2), t.get(3)];
        Ok((payments, totals))
    })?;
    let [paid, unpaid, refused, to_wallet] = totals;
    Ok(Json::obj([
        ("tier", Json::str(tier.clone())),
        ("rateBps", rates.rate(&tier).map_or(Json::Null, Json::int)),
        ("assetId", Json::str(rates.asset_id.clone())),
        (
            "rates",
            Json::Array(
                CARD_TIERS
                    .iter()
                    .filter_map(|t| {
                        rates.rate(t).map(|bps| {
                            Json::obj([("tier", Json::str(*t)), ("bps", Json::int(bps))])
                        })
                    })
                    .collect(),
            ),
        ),
        ("paid", Json::str(amount_text(&paid)?)),
        ("unpaid", Json::str(amount_text(&unpaid)?)),
        ("refused", Json::str(amount_text(&refused)?)),
        ("toWallet", Json::str(amount_text(&to_wallet)?)),
        ("payments", Json::Array(payments)),
        // No code here earns or pays cashback any more; the tiers and what was paid stay readable.
        ("paying", Json::Bool(false)),
        ("simulated", Json::Bool(d.issuer().programme().simulated)),
    ]))
}

const RANK_FETCH_MS: u64 = 3_000;

fn encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn rank_unavailable(message: impl Into<String>) -> Refusal {
    refuse("bank.rank_unavailable", message)
}

pub fn card_tier_of_perks(body: &Json) -> Option<String> {
    let num = |k: &str| match body.get(k) {
        Some(Json::Number(n)) if n.is_finite() => Some(*n),
        _ => None,
    };
    let int_in =
        |k: &str, lo: f64, hi: f64| num(k).is_some_and(|n| n.fract() == 0.0 && n >= lo && n <= hi);
    let boolean = |k: &str| matches!(body.get(k), Some(Json::Bool(_)));
    let shape = matches!(body, Json::Object(_))
        && int_in("feeDiscountBps", 0.0, 10_000.0)
        && num("p2pLimitMultiplier").is_some_and(|n| n >= 1.0)
        && int_in("copyFollowerCap", 0.0, f64::MAX)
        && boolean("lobbyHostRights")
        && boolean("otcAccess")
        && int_in("launchpadTier", 0.0, f64::MAX);
    match body.get("cardTier") {
        Some(Json::String(t)) if shape && CARD_TIERS.contains(&t.as_str()) => Some(t.clone()),
        _ => None,
    }
}

pub struct IdentityRankTier {
    base: String,
    signer: CallSigner,
    fetch: Box<dyn Fetch>,
}

impl IdentityRankTier {
    pub fn new(base: &str, signer: CallSigner, fetch: Box<dyn Fetch>) -> IdentityRankTier {
        IdentityRankTier {
            base: base.trim_end_matches('/').to_owned(),
            signer,
            fetch,
        }
    }
}

impl RankTier for IdentityRankTier {
    fn card_tier_of(&self, user_id: &str) -> Result<String, Refusal> {
        let route = format!("/internal/rank/{}/perks", encode(user_id));
        let not_answered = || rank_unavailable("identity did not answer the rank perks read");
        let headers = self
            .signer
            .sign("", "GET", &route, "")
            .map_err(|_| not_answered())?;
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "GET".to_owned(),
                url: format!("{}{route}", self.base),
                headers,
                body: None,
                timeout_ms: Some(RANK_FETCH_MS),
                refuse_redirect: false,
            })
            .map_err(|_| not_answered())?;
        if !res.ok() {
            return Err(rank_unavailable(format!(
                "identity refused the rank perks read ({})",
                res.status
            )));
        }
        json::parse(&res.body)
            .ok()
            .as_ref()
            .and_then(card_tier_of_perks)
            .ok_or_else(|| rank_unavailable("identity returned unreadable rank perks"))
    }
}

fn principal_user<'a>(ctx: &'a Ctx<'_>) -> &'a str {
    ctx.principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default()
}

fn asset_ids(v: &Value) -> Vec<String> {
    match v.get("assetIds") {
        Value::Array(items) => items
            .iter()
            .filter_map(|i| i.as_str().map(str::to_owned))
            .collect(),
        _ => Vec::new(),
    }
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let input = &ctx.input;
    let user = principal_user(ctx);
    let test_holds = test_card_holds(d, &d.w.holds);
    let holds = test_holds.as_ref().map(|h| h as &dyn HoldReads);
    Some(match ctx.call.path {
        "cards.partnerHeld" => {
            let card_id = text(input, "cardId");
            own(d, user, card_id)
                .and_then(|_| partner_held(d, holds, card_id, input.get("limit").as_number()))
        }
        "cards.cashback" => cashback(d, user),
        "cards.payFrom" => pay_from(d, holds, user),
        "cards.setPayFromOrder" => set_pay_from_order(d, holds, user, &asset_ids(input)),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    fn partner(spend_from: Option<&[&str]>) -> PartnerTerms {
        let mut t = PartnerTerms::nothing_reported();
        t.spend_from = spend_from.map(|l| l.iter().map(|s| (*s).to_owned()).collect());
        t
    }

    fn strings(l: &[&str]) -> Vec<String> {
        l.iter().map(|s| (*s).to_owned()).collect()
    }

    fn states(rows: &[PayFromAsset]) -> Vec<(String, &str)> {
        rows.iter().map(|r| (r.asset_id.clone(), r.state)).collect()
    }

    #[test]
    fn a_partner_asset_the_owner_did_not_list_is_not_offered_to_the_person() {
        let rows = pay_from_assets(
            &strings(&["USDC"]),
            &partner(Some(&["USDC", "BTC"])),
            &strings(&["BTC"]),
        );
        assert_eq!(
            states(&rows),
            vec![
                ("USDC".to_owned(), "offered"),
                ("BTC".to_owned(), "not_listed")
            ]
        );
        assert!(assert_pay_from_order(&strings(&["BTC"]), &rows).is_err());
    }

    #[test]
    fn the_owner_list_is_the_owners_blank_or_malformed_refuses_bank_card_spend_assets_unset() {
        use crate::cards::terms::parse_spend_assets;
        for raw in [
            None,
            Some(""),
            Some("  "),
            Some("usdc"),
            Some("USDC,USDC"),
            Some("USDC,"),
        ] {
            let parsed = parse_spend_assets(raw);
            let Err(Refusal::Bank(e)) = require_spend_assets(parsed.as_ref()) else {
                panic!("{raw:?} should refuse");
            };
            assert_eq!(e.row.code, "bank.card_spend_assets_unset");
        }
        assert_eq!(
            parse_spend_assets(Some(" USDC , BTC ")).unwrap(),
            strings(&["USDC", "BTC"])
        );
    }

    #[test]
    fn a_quote_is_fresh_for_its_window_and_never_from_more_than_30_s_ahead() {
        let now = Instant(1_000_000_000);
        assert!(acceptable_for_marking(
            Amount::from_scaled(1),
            Instant(now.0 - 60_000),
            now
        ));
        assert!(!acceptable_for_marking(
            Amount::from_scaled(1),
            Instant(now.0 - 61_000),
            now
        ));
        assert!(!acceptable_for_marking(
            Amount::from_scaled(1),
            Instant(now.0 + 120_000),
            now
        ));
        assert!(acceptable_for_marking(
            Amount::from_scaled(1),
            Instant(now.0 + 30_000),
            now
        ));
        assert!(!acceptable_for_marking(Amount::ZERO, now, now));
    }

    mod drawn {
        use super::*;
        use crate::cards::terms::PartnerTerms;
        use crate::partner::{Funding, card_holds_account};

        const ADA: &str = "ada";

        /// An account that nobody has shut.
        struct Open;
        impl SecurityLock for Open {
            fn read(&self, _: &str) -> Result<crate::transfers::ports::LockState, Refusal> {
                Ok(Default::default())
            }
        }

        fn amt(s: &str) -> Amount {
            parse_amount(s).unwrap()
        }

        fn terms() -> PartnerTerms {
            PartnerTerms {
                custody_mode: Some("partner_holds".to_owned()),
                spend_from: Some(vec!["USDC".to_owned()]),
                balances: Some(vec![("USDC".to_owned(), "100".to_owned())]),
                ..PartnerTerms::nothing_reported()
            }
        }

        fn fund(p: &TestPartner, id: &str, amount: &str) {
            p.lock()
                .fund(
                    ADA,
                    &Funding {
                        fund_id: id.to_owned(),
                        asset_id: "USDC".to_owned(),
                        amount: amt(amount),
                    },
                    Instant(1_700_000_000_000),
                )
                .unwrap();
        }

        fn main_of(p: &TestPartner) -> Option<Amount> {
            p.lock()
                .card_available(ADA, "USDC", Instant(1_700_000_000_000))
        }

        fn hold(
            book: &Mutex<CardHoldBook>,
            terms: &PartnerTerms,
            funds: &CardFunds<'_>,
            key: &str,
            amount: &str,
        ) {
            let mut b = book.lock().unwrap();
            b.standing(terms, funds, ADA, "USDC").unwrap();
            let drawn = b
                .hold_from(terms, funds, ADA, "USDC", amt(amount), key)
                .unwrap();
            b.holds.insert(
                key.to_owned(),
                Hold {
                    partner_ref: format!("TEST-card-partner:{key}"),
                    user_id: ADA.to_owned(),
                    asset_id: "USDC".to_owned(),
                    mode: "partner_holds".to_owned(),
                    amount: amt(amount),
                    expires_at: Instant(funds.now.0 + TEST_CARD_HOLD_DAYS * 86_400_000),
                    captured: Amount::ZERO,
                    released: Amount::ZERO,
                    expired: false,
                    drawn,
                },
            );
        }

        fn release(book: &Mutex<CardHoldBook>, funds: &CardFunds<'_>, hold_key: &str, key: &str) {
            let mut b = book.lock().unwrap();
            let back = b.holds.get(hold_key).unwrap().open();
            b.give_back(funds, hold_key, back, key, CardStep::Release)
                .unwrap();
            b.holds.get_mut(hold_key).unwrap().released += back;
            let bk = b.books.get_mut(&book_id(ADA, "USDC")).unwrap();
            bk.held -= back;
            bk.open.remove(hold_key);
        }

        fn figures(holds: &TestCardHolds<'_>) -> (Option<String>, Option<String>) {
            let f = holds.figures(ADA, "USDC").unwrap();
            (f.available, f.held)
        }

        fn pair(a: &str, h: &str) -> (Option<String>, Option<String>) {
            (Some(a.to_owned()), Some(h.to_owned()))
        }

        #[test]
        fn a_drawn_card_reads_the_persons_partner_main_account_and_holds_from_it_once_per_key() {
            let terms = terms();
            let partner = TestPartner::new().unwrap();
            fund(&partner, "f-400", "400");
            let book = Mutex::new(CardHoldBook::default());
            let holds = TestCardHolds {
                book: &book,
                terms: &terms,
                partner: Some(&partner),
                lock: &Open,
                pay_in: None,
                now: Instant(1_700_000_000_000),
            };
            assert_eq!(figures(&holds), pair("400", "0"));
            let funds = holds.funds();
            hold(&book, &terms, &funds, "card.partner.hold:a", "20");
            assert_eq!(main_of(&partner), Some(amt("380")));
            assert_eq!(figures(&holds), pair("380", "20"));
            funds
                .move_funds(
                    "card.partner.hold:a",
                    CardStep::Hold,
                    ADA,
                    "USDC",
                    amt("20"),
                )
                .unwrap();
            assert_eq!(main_of(&partner), Some(amt("380")));
            assert_eq!(
                partner.lock().book.amount(&card_holds_account("USDC")),
                amt("20")
            );
            release(
                &book,
                &funds,
                "card.partner.hold:a",
                "card.partner.release:a",
            );
            release(
                &book,
                &funds,
                "card.partner.hold:a",
                "card.partner.release:a",
            );
            assert_eq!(main_of(&partner), Some(amt("400")));
            assert_eq!(figures(&holds), pair("400", "0"));
            assert_eq!(
                partner.lock().book.amount(&card_holds_account("USDC")),
                Amount::ZERO
            );
        }

        #[test]
        fn a_hold_of_an_earlier_start_is_found_released_once_and_runs_out_on_its_day() {
            let paper = crate::partner::journal::Paper::default();
            let start = || {
                TestPartner::new()
                    .unwrap()
                    .with_journal(Box::new(paper.clone()))
            };
            let terms = terms();
            let now = Instant(1_700_000_000_000);
            {
                let partner = start();
                fund(&partner, "f-400", "400");
                let book = Mutex::new(CardHoldBook::default());
                let funds = CardFunds {
                    partner: Some(&partner),
                    lock: &Open,
                    now,
                };
                for (id, amount) in [("a", "20"), ("b", "30"), ("c", "5")] {
                    hold(&book, &terms, &funds, &hold_key(id), amount);
                }
                release(&book, &funds, &hold_key("c"), "card.partner.release:c");
            }
            let partner = start();
            let book = Mutex::new(CardHoldBook::default());
            let holds = |now| TestCardHolds {
                book: &book,
                terms: &terms,
                partner: Some(&partner),
                lock: &Open,
                pay_in: None,
                now,
            };
            assert_eq!(figures(&holds(now)), pair("350", "50"));
            let state = |id: &str| holds(now).hold_state(&hold_key(id)).unwrap().unwrap();
            assert_eq!(
                (state("a").status, state("a").open),
                ("held".to_owned(), "20".to_owned())
            );
            assert_eq!(
                (state("c").status, state("c").open),
                ("released".to_owned(), "0".to_owned())
            );
            release(
                &book,
                &holds(now).funds(),
                &hold_key("a"),
                "card.partner.release:a",
            );
            assert_eq!(figures(&holds(now)), pair("370", "30"));
            let later = Instant(now.0 + TEST_CARD_HOLD_DAYS * 86_400_000);
            assert_eq!(figures(&holds(later)), pair("400", "0"));
            assert_eq!(
                start().lock().card_available(ADA, "USDC", now),
                Some(amt("400"))
            );
        }

        #[test]
        fn looking_before_the_money_is_back_makes_nothing_up_and_stands_in_nobodys_way() {
            let terms = terms();
            let looks = |partner: &TestPartner| {
                let mut state = partner.lock();
                let mut sw = state.board.get(ADA);
                "off".clone_into(&mut sw.custody);
                state.board.set(ADA, sw);
                drop(state);
                let book = Mutex::new(CardHoldBook::default());
                let holds = TestCardHolds {
                    book: &book,
                    terms: &terms,
                    partner: Some(partner),
                    lock: &Open,
                    pay_in: None,
                    now: Instant(1_700_000_000_000),
                };
                let before = figures(&holds);
                assert!(book.lock().unwrap().books.is_empty());
                fund(partner, "f-40", "40");
                assert_eq!(figures(&holds), pair("40", "0"));
                before
            };
            let lasting = TestPartner::new()
                .unwrap()
                .with_journal(Box::new(crate::partner::journal::Paper::default()));
            assert_eq!(looks(&lasting), (None, None));
            // Beside a book that forgets, the programme's own figures still say what there is.
            assert_eq!(looks(&TestPartner::new().unwrap()), pair("100", "0"));
        }

        #[test]
        fn a_drawn_card_spends_what_the_account_holds_and_nothing_beside_it() {
            let terms = terms();
            let partner = TestPartner::new().unwrap();
            fund(&partner, "f-1000", "1000");
            let funds = CardFunds {
                partner: Some(&partner),
                lock: &Open,
                now: Instant(1_700_000_000_000),
            };
            let mut b = CardHoldBook::default();
            assert_eq!(
                b.spendable(&terms, &funds, ADA, "USDC", amt("7")),
                Some((amt("1000"), Amount::ZERO))
            );
            assert_eq!(
                b.spendable(&terms, &funds, "bob", "USDC", amt("7")),
                Some((amt("107"), Amount::ZERO))
            );
        }

        #[test]
        fn a_book_that_holds_nothing_follows_the_account_and_an_open_hold_goes_back_where_it_came_from()
         {
            let terms = terms();
            let partner = TestPartner::new().unwrap();
            let book = Mutex::new(CardHoldBook::default());
            let holds = TestCardHolds {
                book: &book,
                terms: &terms,
                partner: Some(&partner),
                lock: &Open,
                pay_in: None,
                now: Instant(1_700_000_000_000),
            };
            let funds = holds.funds();
            assert_eq!(figures(&holds), pair("100", "0"));
            hold(&book, &terms, &funds, "card.partner.hold:a", "10");
            fund(&partner, "f-40", "40");
            assert_eq!(figures(&holds), pair("90", "10"));
            release(
                &book,
                &funds,
                "card.partner.hold:a",
                "card.partner.release:a",
            );
            assert_eq!(main_of(&partner), Some(amt("40")));
            assert_eq!(figures(&holds), pair("40", "0"));
            assert!(book.lock().unwrap().books[&book_id(ADA, "USDC")].drawn);
            hold(&book, &terms, &funds, "card.partner.hold:b", "15");
            assert_eq!(main_of(&partner), Some(amt("25")));
            assert_eq!(figures(&holds), pair("25", "15"));
            release(
                &book,
                &funds,
                "card.partner.hold:b",
                "card.partner.release:b",
            );
            assert_eq!(main_of(&partner), Some(amt("40")));
            let other = TestPartner::new().unwrap();
            let gone = CardFunds {
                partner: Some(&other),
                lock: &Open,
                now: funds.now,
            };
            assert_eq!(
                book.lock().unwrap().standing(&terms, &gone, ADA, "USDC"),
                Some((Amount::ZERO, Amount::ZERO, true))
            );
            let mut fresh = CardHoldBook::default();
            assert_eq!(
                fresh.standing(
                    &terms,
                    &CardFunds {
                        partner: None,
                        lock: &Open,
                        now: funds.now,
                    },
                    ADA,
                    "USDC"
                ),
                Some((amt("100"), Amount::ZERO, false))
            );
            assert_eq!(
                fresh.standing(&terms, &funds, ADA, "USDC"),
                Some((amt("40"), Amount::ZERO, true))
            );
        }

        #[test]
        fn a_drawn_hold_whose_time_ran_out_comes_back_to_the_account_once() {
            let terms = terms();
            let partner = TestPartner::new().unwrap();
            fund(&partner, "f-50", "50");
            let book = Mutex::new(CardHoldBook::default());
            let t0 = Instant(1_700_000_000_000);
            let at = |now: Instant| TestCardHolds {
                book: &book,
                terms: &terms,
                partner: Some(&partner),
                lock: &Open,
                pay_in: None,
                now,
            };
            hold(&book, &terms, &at(t0).funds(), "card.partner.hold:a", "30");
            assert_eq!(main_of(&partner), Some(amt("20")));
            let later = Instant(t0.0 + TEST_CARD_HOLD_DAYS * 86_400_000);
            assert_eq!(figures(&at(later)), pair("50", "0"));
            assert_eq!(figures(&at(later)), pair("50", "0"));
            assert_eq!(main_of(&partner), Some(amt("50")));
            let r = at(later)
                .hold_state("card.partner.hold:a")
                .unwrap()
                .unwrap();
            assert_eq!((r.status.as_str(), r.released.as_str()), ("expired", "30"));
            let p = partner.lock();
            let expired = p
                .book
                .by_key("TEST-card-partner:card.partner.hold:a:expired")
                .unwrap();
            assert_eq!(
                (
                    expired.from.user_id.as_str(),
                    expired.to.user_id.as_str(),
                    expired.amount
                ),
                ("partner:card-holds", ADA, amt("30"))
            );
        }
    }
}

//! A differential test of the order book. Seeded order flow (limits, markets, cancels, amends, partial fills,
//! self-trade cases, price-time priority) runs step by step against the engine's `OrderBook` and against a small
//! reference book written in this file. After every step the two must agree on the result (fills, the order left
//! resting, cancellations, the refusal code, sequence, version and priority) and on the book (every live order in
//! priority order with its remaining, sequence and version, the depth, the best prices, the last trade, the sequence
//! counter, every position and the open surveillance cases).
//!
//! Apart from the reference, every step also checks the engine against itself: quantity is conserved per order (what
//! was committed is filled, cancelled or still resting), no fill is a self-trade, a fill never trades through the
//! taker's limit, the book never crosses, each level keeps time priority, positions follow the fills and net to zero,
//! and a snapshot taken half way restores byte for byte and keeps matching.
//!
//! Where the engine makes a design choice, the reference models the engine's rule:
//! - self-trade prevention cancels the resting order (cancel-maker), opens a surveillance case, and the taker goes on;
//! - post-only and maker-or-cancel refuse when they would cross the best opposite price, even when that is the same
//!   account's own order, and a refused maker-or-cancel still takes its order id;
//! - a fill-or-kill counts only the liquidity it could take: other accounts' orders inside its limit;
//! - a market or IOC remainder is cancelled (`market_remainder`, `ioc_remainder`); GTC, PO and MOC rest;
//! - an amend keeps its priority only when the price is unchanged, the quantity does not grow and it does not force
//!   IOC or FOK; otherwise it re-enters at the back with a new sequence. An amend that names no time in force re-enters
//!   as GTC, or as PO when the order rested post-only;
//! - an order id stays taken once accepted, until a requested cancel frees it.
//!
//! The generator is SplitMix64, written here; the seeds are fixed and the number of steps is bounded, so a run is the
//! same every time and costs well under a second of CI. A failure names its seed, mode and step.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::{BTreeMap, HashMap, HashSet};

use service_kit::money::Amount;
use svc_matching::book::OrderBook;
use svc_matching::book::types::{
    AmendResult, CancelReason, CancelResult, CancelledRef, EngineAmend, EngineOrder, Fill,
    OrderType, Priority, RestKind, RestingRef, Side, SubmitResult, SurveillanceCase, Tif,
};

const MARKET: &str = "DIFF-TEST";

/// Every account either mode uses, so positions are compared for all of them.
const ACCOUNTS: [&str; 8] = [
    "acct-a", "acct-b", "acct-c", "acct-d", "mm-1", "mm-2", "tk-1", "tk-2",
];

/// One thousandth, at the book's own scale.
fn milli(n: i128) -> Amount {
    Amount::from_scaled(Amount::ONE.scaled() / 1000 * n)
}

fn in_milli(x: Amount) -> i128 {
    x.scaled() / (Amount::ONE.scaled() / 1000)
}

/// A price `ticks` half-units away from 100.
fn tick(ticks: i64) -> Amount {
    milli(100_000 + i128::from(ticks) * 500)
}

// ---------------------------------------------------------------------------------------------------------------
// The generator.
// ---------------------------------------------------------------------------------------------------------------

/// SplitMix64: small, fast and the same on every machine.
struct Rng(u64);

impl Rng {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: u64) -> u64 {
        self.next_u64() % n
    }

    /// A whole number in `lo..=hi`.
    fn range(&mut self, lo: i128, hi: i128) -> i128 {
        let span = u64::try_from(hi - lo + 1).unwrap();
        lo + i128::from(self.below(span))
    }

    fn chance(&mut self, percent: u64) -> bool {
        self.below(100) < percent
    }

    fn pick<'a, T>(&mut self, xs: &'a [T]) -> &'a T {
        let at = usize::try_from(self.below(u64::try_from(xs.len()).unwrap())).unwrap();
        &xs[at]
    }

    fn side(&mut self) -> Side {
        if self.chance(50) {
            Side::Buy
        } else {
            Side::Sell
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    /// Any order anywhere on a narrow grid: the most collisions, refusals and edge cases.
    Uniform,
    /// Two makers quoting around a drifting mid, takers hitting them, requotes, amends, and a maker that also takes.
    Realistic,
}

#[derive(Debug, Clone)]
enum Op {
    Submit {
        id: String,
        account: String,
        ty: OrderType,
        side: Side,
        qty: Amount,
        price: Option<Amount>,
        tif: Tif,
    },
    Cancel {
        id: String,
    },
    Amend {
        id: String,
        expected_version: u64,
        qty: Option<Amount>,
        price: Option<Amount>,
        tif: Option<Tif>,
    },
}

struct Gen {
    mode: Mode,
    ids: u64,
    used: Vec<String>,
    /// The realistic mode's mid, in ticks from 100.
    mid: i64,
}

impl Gen {
    fn new(mode: Mode) -> Gen {
        Gen {
            mode,
            ids: 0,
            used: Vec::new(),
            mid: 0,
        }
    }

    fn fresh_id(&mut self) -> String {
        self.ids += 1;
        let id = format!("o-{}", self.ids);
        self.used.push(id.clone());
        id
    }

    fn step(&mut self, rng: &mut Rng, book: &RefBook) -> Op {
        match self.mode {
            Mode::Uniform => self.uniform(rng, book),
            Mode::Realistic => self.realistic(rng, book),
        }
    }

    fn limit(&mut self, account: &str, side: Side, qty: Amount, price: Amount, tif: Tif) -> Op {
        Op::Submit {
            id: self.fresh_id(),
            account: account.to_owned(),
            ty: OrderType::Limit,
            side,
            qty,
            price: Some(price),
            tif,
        }
    }

    fn market(&mut self, account: &str, side: Side, qty: Amount, tif: Tif) -> Op {
        Op::Submit {
            id: self.fresh_id(),
            account: account.to_owned(),
            ty: OrderType::Market,
            side,
            qty,
            price: None,
            tif,
        }
    }

    fn uniform(&mut self, rng: &mut Rng, book: &RefBook) -> Op {
        let accounts = &ACCOUNTS[..4];
        let lot = |rng: &mut Rng, hi: i128| milli(125 * rng.range(1, hi));
        match rng.below(100) {
            0..45 => {
                let account = *rng.pick(accounts);
                let side = rng.side();
                let qty = lot(rng, 8);
                let price = tick(i64::try_from(rng.range(-6, 6)).unwrap());
                let tif = *rng.pick(&[
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Ioc,
                    Tif::Fok,
                    Tif::Po,
                    Tif::Moc,
                ]);
                self.limit(account, side, qty, price, tif)
            }
            45..57 => {
                let account = *rng.pick(accounts);
                let side = rng.side();
                let qty = lot(rng, 12);
                let tif = *rng.pick(&[Tif::Gtc, Tif::Ioc, Tif::Ioc, Tif::Fok]);
                self.market(account, side, qty, tif)
            }
            57..80 => self.cancel(rng, book, 75, None),
            80..92 => self.amend(rng, book, 50),
            _ => self.edge(rng, accounts),
        }
    }

    fn realistic(&mut self, rng: &mut Rng, book: &RefBook) -> Op {
        if rng.chance(20) {
            self.mid += if rng.chance(50) { 1 } else { -1 };
            self.mid = self.mid.clamp(-20, 20);
        }
        let mid = self.mid;
        match rng.below(100) {
            0..40 => {
                let account = *rng.pick(&["mm-1", "mm-2"]);
                let side = rng.side();
                let away = i64::try_from(rng.range(1, 4)).unwrap();
                let price = tick(if side == Side::Buy {
                    mid - away
                } else {
                    mid + away
                });
                let tif = *rng.pick(&[
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Gtc,
                    Tif::Po,
                    Tif::Po,
                    Tif::Moc,
                ]);
                let qty = milli(rng.range(100, 3000));
                self.limit(account, side, qty, price, tif)
            }
            40..50 => {
                let account = *rng.pick(&["mm-1", "mm-2"]);
                let side = rng.side();
                let through = i64::try_from(rng.range(0, 2)).unwrap();
                let price = tick(if side == Side::Buy {
                    mid + through
                } else {
                    mid - through
                });
                let tif = *rng.pick(&[Tif::Gtc, Tif::Gtc, Tif::Po, Tif::Moc]);
                let qty = milli(rng.range(100, 2000));
                self.limit(account, side, qty, price, tif)
            }
            50..65 => {
                let account = if rng.chance(15) {
                    "mm-1"
                } else {
                    *rng.pick(&["tk-1", "tk-2"])
                };
                let side = rng.side();
                let qty = milli(rng.range(50, 4000));
                let tif = *rng.pick(&[Tif::Ioc, Tif::Ioc, Tif::Gtc, Tif::Fok]);
                self.market(account, side, qty, tif)
            }
            65..72 => {
                let account = if rng.chance(20) {
                    "mm-2"
                } else {
                    *rng.pick(&["tk-1", "tk-2"])
                };
                let side = rng.side();
                let through = i64::try_from(rng.range(0, 3)).unwrap();
                let price = tick(if side == Side::Buy {
                    mid + through
                } else {
                    mid - through
                });
                let tif = *rng.pick(&[Tif::Ioc, Tif::Fok, Tif::Gtc]);
                let qty = milli(rng.range(50, 3000));
                self.limit(account, side, qty, price, tif)
            }
            72..88 => {
                let maker = *rng.pick(&["mm-1", "mm-2"]);
                self.cancel(rng, book, 90, Some(maker))
            }
            88..96 => self.amend(rng, book, 70),
            _ => self.edge(rng, &["mm-1", "mm-2", "tk-1", "tk-2"]),
        }
    }

    /// A cancel: of a live order `live_percent` of the time (the oldest of `oldest_of`'s, when it has one), else of an
    /// id already used or one never seen.
    fn cancel(
        &mut self,
        rng: &mut Rng,
        book: &RefBook,
        live_percent: u64,
        oldest_of: Option<&str>,
    ) -> Op {
        if rng.chance(live_percent) && !book.resting.is_empty() {
            if let Some(account) = oldest_of
                && rng.chance(60)
                && let Some(o) = book
                    .resting
                    .iter()
                    .filter(|o| o.account == account)
                    .min_by_key(|o| o.sequence)
            {
                return Op::Cancel { id: o.id.clone() };
            }
            return Op::Cancel {
                id: rng.pick(&book.resting).id.clone(),
            };
        }
        if rng.chance(60) && !self.used.is_empty() {
            return Op::Cancel {
                id: rng.pick(&self.used).clone(),
            };
        }
        Op::Cancel {
            id: format!("ghost-{}", rng.below(1000)),
        }
    }

    /// An amend of a live order: the quantity down (`down_percent` of the time), up, the price moved, or both, with
    /// now and then a stale version or a forced time in force.
    fn amend(&mut self, rng: &mut Rng, book: &RefBook, down_percent: u64) -> Op {
        if book.resting.is_empty() || rng.chance(5) {
            return Op::Amend {
                id: format!("ghost-{}", rng.below(1000)),
                expected_version: 1,
                qty: Some(milli(125)),
                price: None,
                tif: None,
            };
        }
        let o = rng.pick(&book.resting).clone();
        let expected_version = if rng.chance(8) {
            o.version + 1
        } else {
            o.version
        };
        let remaining = in_milli(o.remaining);
        let (qty, price) = if rng.chance(down_percent) {
            (Some(milli(rng.range(1, remaining))), None)
        } else {
            let moved = tick(i64::try_from(rng.range(-4, 4)).unwrap()) - tick(0);
            match rng.below(4) {
                0 => (Some(milli(rng.range(remaining, remaining * 2 + 1))), None),
                1 => (None, Some(o.price + moved)),
                2 => (
                    Some(milli(rng.range(1, remaining * 2))),
                    Some(o.price + moved),
                ),
                _ => (Some(o.remaining), Some(o.price)),
            }
        };
        let qty = if rng.chance(3) {
            Some(Amount::ZERO)
        } else {
            qty
        };
        let tif = match rng.below(20) {
            0 => Some(Tif::Ioc),
            1 => Some(Tif::Fok),
            2 => Some(Tif::Po),
            _ => None,
        };
        Op::Amend {
            id: o.id,
            expected_version,
            qty,
            price,
            tif,
        }
    }

    /// The inputs a careless or hostile caller sends: a reused id, no quantity, no STP identity, a price where none
    /// belongs or none where one must be, a maker-only time in force on a market order.
    fn edge(&mut self, rng: &mut Rng, accounts: &[&str]) -> Op {
        let account = (*rng.pick(accounts)).to_owned();
        let side = rng.side();
        let qty = milli(125 * rng.range(1, 8));
        let price = Some(tick(i64::try_from(rng.range(-6, 6)).unwrap()));
        let id = self.fresh_id();
        let submit = |id: String, account: String, ty, qty, price, tif| Op::Submit {
            id,
            account,
            ty,
            side,
            qty,
            price,
            tif,
        };
        match rng.below(8) {
            0 | 1 => {
                let reused = rng.pick(&self.used).clone();
                submit(reused, account, OrderType::Limit, qty, price, Tif::Gtc)
            }
            2 => submit(id, account, OrderType::Limit, Amount::ZERO, price, Tif::Gtc),
            3 => {
                let blank = (*rng.pick(&["", " ", "   "])).to_owned();
                submit(id, blank, OrderType::Limit, qty, price, Tif::Gtc)
            }
            4 => submit(id, account, OrderType::Limit, qty, None, Tif::Gtc),
            5 => submit(id, account, OrderType::Market, qty, price, Tif::Ioc),
            6 => submit(id, account, OrderType::Market, qty, None, Tif::Po),
            _ => submit(id, account, OrderType::Market, qty, None, Tif::Moc),
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// What both books say about one step.
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Default)]
struct Outcome {
    accepted: bool,
    sequence: Option<u64>,
    version: Option<u64>,
    priority: Option<Priority>,
    fills: Vec<Fill>,
    resting: Option<RestingRef>,
    rejected: Option<String>,
    cancellations: Vec<CancelledRef>,
    surveillance: Vec<SurveillanceCase>,
}

fn refused(code: &str) -> Outcome {
    Outcome {
        rejected: Some(code.to_owned()),
        ..Outcome::default()
    }
}

fn from_submit(r: SubmitResult) -> Outcome {
    assert!(
        r.triggered.is_empty(),
        "no stop is ever placed, so nothing triggers: {:?}",
        r.triggered
    );
    Outcome {
        accepted: r.accepted,
        sequence: r.sequence,
        version: None,
        priority: None,
        fills: r.fills,
        resting: r.resting,
        rejected: r.rejected.map(|x| x.code),
        cancellations: r.cancellations,
        surveillance: r.surveillance_cases,
    }
}

fn from_cancel(r: CancelResult) -> Outcome {
    Outcome {
        accepted: r.cancelled,
        sequence: r.sequence,
        cancellations: r.cancellation.into_iter().collect(),
        rejected: r.rejected.map(|x| x.code),
        ..Outcome::default()
    }
}

fn from_amend(r: AmendResult) -> Outcome {
    assert!(
        r.triggered.is_empty(),
        "no stop is ever placed, so nothing triggers: {:?}",
        r.triggered
    );
    Outcome {
        accepted: r.accepted,
        sequence: r.sequence,
        version: r.version,
        priority: r.priority,
        fills: r.fills,
        resting: r.resting,
        rejected: r.rejected.map(|x| x.code),
        cancellations: r.cancellations,
        surveillance: r.surveillance_cases,
    }
}

fn apply_engine(book: &mut OrderBook, op: &Op) -> Outcome {
    match op {
        Op::Submit {
            id,
            account,
            ty,
            side,
            qty,
            price,
            tif,
        } => from_submit(book.submit(
            &EngineOrder::new(id, account, *ty, *side, *qty, *price, *tif),
            None,
        )),
        Op::Cancel { id } => from_cancel(book.cancel(id, CancelReason::Requested)),
        Op::Amend {
            id,
            expected_version,
            qty,
            price,
            tif,
        } => from_amend(book.amend(
            &EngineAmend {
                order_id: id.clone(),
                expected_version: *expected_version,
                qty: *qty,
                price: *price,
                tif: *tif,
                ..EngineAmend::default()
            },
            None,
        )),
    }
}

// ---------------------------------------------------------------------------------------------------------------
// The reference book: a flat list of resting orders in the order they were put in, searched for the best price on
// every step. Slow and plain on purpose, so it shares nothing with the engine's levels and index.
// ---------------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct RefOrder {
    id: String,
    account: String,
    side: Side,
    price: Amount,
    remaining: Amount,
    sequence: u64,
    version: u64,
    post_only: bool,
}

impl RefOrder {
    fn resting_ref(&self) -> RestingRef {
        RestingRef {
            kind: RestKind::Book,
            order_id: self.id.clone(),
            account_id: self.account.clone(),
            side: self.side,
            price: self.price,
            remaining: self.remaining,
            sequence: self.sequence,
            version: self.version,
        }
    }
}

/// An order about to match: a new one, or an amended one re-entering.
struct Taker {
    id: String,
    account: String,
    side: Side,
    qty: Amount,
    price: Option<Amount>,
    tif: Tif,
}

#[derive(Default)]
struct Executed {
    fills: Vec<Fill>,
    resting: Option<RestingRef>,
    cancellations: Vec<CancelledRef>,
    surveillance: Vec<SurveillanceCase>,
}

/// `(order id, account, side, price, remaining, sequence, version)`, in the book's priority order.
type LiveRow = (String, String, Side, Amount, Amount, u64, u64);

#[derive(Default)]
struct RefBook {
    sequence: u64,
    resting: Vec<RefOrder>,
    taken: HashSet<String>,
    last: Option<Amount>,
    positions: BTreeMap<String, Amount>,
    cases: Vec<SurveillanceCase>,
}

fn crosses(taker: Side, limit: Option<Amount>, maker_price: Amount) -> bool {
    match (taker, limit) {
        (_, None) => true,
        (Side::Buy, Some(p)) => maker_price <= p,
        (Side::Sell, Some(p)) => maker_price >= p,
    }
}

impl RefBook {
    fn next_sequence(&mut self) -> u64 {
        self.sequence += 1;
        self.sequence
    }

    fn live(&self, id: &str) -> Option<usize> {
        self.resting.iter().position(|o| o.id == id)
    }

    fn best(&self, side: Side) -> Option<Amount> {
        let prices = self
            .resting
            .iter()
            .filter(|o| o.side == side)
            .map(|o| o.price);
        match side {
            Side::Buy => prices.max(),
            Side::Sell => prices.min(),
        }
    }

    /// The maker the taker meets next: the best price it may trade at, and the earliest put in at that price.
    fn best_maker(&self, taker: Side, limit: Option<Amount>) -> Option<usize> {
        let mut best: Option<usize> = None;
        for (i, o) in self.resting.iter().enumerate() {
            if o.side == taker || !crosses(taker, limit, o.price) {
                continue;
            }
            let better = best.is_none_or(|b| match taker {
                Side::Buy => o.price < self.resting[b].price,
                Side::Sell => o.price > self.resting[b].price,
            });
            if better {
                best = Some(i);
            }
        }
        best
    }

    fn would_cross(&self, side: Side, price: Amount) -> bool {
        match side {
            Side::Buy => self.best(Side::Sell).is_some_and(|ask| price >= ask),
            Side::Sell => self.best(Side::Buy).is_some_and(|bid| price <= bid),
        }
    }

    fn fillable(&self, t: &Taker) -> Amount {
        self.resting
            .iter()
            .filter(|o| {
                o.side != t.side && o.account != t.account && crosses(t.side, t.price, o.price)
            })
            .map(|o| o.remaining)
            .sum()
    }

    fn viability(&self, t: &Taker) -> Option<&'static str> {
        if let Some(p) = t.price {
            if t.tif == Tif::Po && self.would_cross(t.side, p) {
                return Some("post_only_would_cross");
            }
            if t.tif == Tif::Moc && self.would_cross(t.side, p) {
                return Some("moc_would_take");
            }
        }
        if t.tif == Tif::Fok && self.fillable(t) < t.qty {
            return Some("fok_unfillable");
        }
        None
    }

    fn add_position(&mut self, account: &str, delta: Amount) {
        let next = self.positions.get(account).copied().unwrap_or(Amount::ZERO) + delta;
        if next == Amount::ZERO {
            self.positions.remove(account);
        } else {
            self.positions.insert(account.to_owned(), next);
        }
    }

    fn execute(&mut self, t: &Taker, sequence: u64, version: u64) -> Executed {
        let mut ex = Executed::default();
        let mut remaining = t.qty;
        while remaining > Amount::ZERO {
            let Some(i) = self.best_maker(t.side, t.price) else {
                break;
            };
            let maker = self.resting[i].clone();
            if maker.account == t.account {
                let seq = self.next_sequence();
                ex.cancellations.push(CancelledRef {
                    order_id: maker.id.clone(),
                    account_id: maker.account.clone(),
                    remaining_qty: maker.remaining,
                    sequence: seq,
                    reason: CancelReason::SelfTradePrevention,
                });
                let case = SurveillanceCase {
                    account_id: maker.account.clone(),
                    market_id: MARKET.to_owned(),
                    reason: "self_trade".to_owned(),
                };
                self.cases.push(case.clone());
                ex.surveillance.push(case);
                self.resting.remove(i);
                continue;
            }
            let qty = remaining.min(maker.remaining);
            let seq = self.next_sequence();
            ex.fills.push(Fill {
                sequence: seq,
                maker_order_id: maker.id.clone(),
                maker_account_id: maker.account.clone(),
                taker_order_id: t.id.clone(),
                taker_account_id: t.account.clone(),
                taker_side: t.side,
                price: maker.price,
                qty,
                legs: None,
            });
            remaining -= qty;
            self.resting[i].remaining = maker.remaining - qty;
            if self.resting[i].remaining == Amount::ZERO {
                self.resting.remove(i);
            }
        }
        if remaining > Amount::ZERO {
            match t.price {
                Some(price) if t.tif.can_rest() => {
                    let o = RefOrder {
                        id: t.id.clone(),
                        account: t.account.clone(),
                        side: t.side,
                        price,
                        remaining,
                        sequence,
                        version,
                        post_only: t.tif == Tif::Po,
                    };
                    ex.resting = Some(o.resting_ref());
                    self.resting.push(o);
                }
                _ => {
                    let seq = self.next_sequence();
                    let reason = if t.price.is_none() {
                        CancelReason::MarketRemainder
                    } else {
                        CancelReason::IocRemainder
                    };
                    ex.cancellations.push(CancelledRef {
                        order_id: t.id.clone(),
                        account_id: t.account.clone(),
                        remaining_qty: remaining,
                        sequence: seq,
                        reason,
                    });
                }
            }
        }
        if let Some(f) = ex.fills.last() {
            self.last = Some(f.price);
        }
        for f in ex.fills.clone() {
            let signed = if f.taker_side == Side::Buy {
                f.qty
            } else {
                -f.qty
            };
            self.add_position(&f.taker_account_id, signed);
            self.add_position(&f.maker_account_id, -signed);
        }
        ex
    }

    fn validate(&self, ty: OrderType, t: &Taker) -> Option<&'static str> {
        if t.account.trim().is_empty() {
            return Some("self_trade");
        }
        if t.qty <= Amount::ZERO {
            return Some("invalid_qty");
        }
        if self.taken.contains(&t.id) || self.live(&t.id).is_some() {
            return Some("duplicate_order_id");
        }
        let needs_price = ty == OrderType::Limit;
        match (needs_price, t.price) {
            (true, None) => return Some("missing_price"),
            (true, Some(p)) if p <= Amount::ZERO => return Some("invalid_price"),
            (false, Some(_)) => return Some("unexpected_price"),
            _ => {}
        }
        if matches!(t.tif, Tif::Po | Tif::Moc) && !needs_price {
            return Some("invalid_tif");
        }
        None
    }

    fn submit(&mut self, ty: OrderType, t: &Taker) -> Outcome {
        if let Some(code) = self.validate(ty, t) {
            return refused(code);
        }
        if let Some(code) = self.viability(t) {
            if code == "moc_would_take" {
                self.taken.insert(t.id.clone());
            }
            return refused(code);
        }
        let sequence = self.next_sequence();
        let ex = self.execute(t, sequence, 1);
        self.taken.insert(t.id.clone());
        Outcome {
            accepted: true,
            sequence: Some(sequence),
            version: None,
            priority: None,
            fills: ex.fills,
            resting: ex.resting,
            rejected: None,
            cancellations: ex.cancellations,
            surveillance: ex.surveillance,
        }
    }

    fn cancel(&mut self, id: &str) -> Outcome {
        let Some(i) = self.live(id) else {
            return Outcome::default();
        };
        let o = self.resting.remove(i);
        self.taken.remove(id);
        let sequence = self.next_sequence();
        Outcome {
            accepted: true,
            sequence: Some(sequence),
            cancellations: vec![CancelledRef {
                order_id: o.id,
                account_id: o.account,
                remaining_qty: o.remaining,
                sequence,
                reason: CancelReason::Requested,
            }],
            ..Outcome::default()
        }
    }

    fn amend(
        &mut self,
        id: &str,
        expected_version: u64,
        qty: Option<Amount>,
        price: Option<Amount>,
        tif: Option<Tif>,
    ) -> Outcome {
        let Some(i) = self.live(id) else {
            return refused("order_not_found");
        };
        let r = self.resting[i].clone();
        if expected_version != r.version {
            return refused("version_mismatch");
        }
        let qty = qty.unwrap_or(r.remaining);
        let price = price.unwrap_or(r.price);
        if qty <= Amount::ZERO {
            return refused("invalid_qty");
        }
        if price <= Amount::ZERO {
            return refused("invalid_price");
        }
        let tif = tif.unwrap_or(if r.post_only { Tif::Po } else { Tif::Gtc });
        let forces = matches!(tif, Tif::Ioc | Tif::Fok);
        if price == r.price && !forces && qty <= r.remaining {
            let o = &mut self.resting[i];
            if tif == Tif::Po {
                o.post_only = true;
            }
            o.remaining = qty;
            o.version += 1;
            let rest = o.resting_ref();
            self.next_sequence();
            return Outcome {
                accepted: true,
                sequence: Some(rest.sequence),
                version: Some(rest.version),
                priority: Some(Priority::Retained),
                resting: Some(rest),
                ..Outcome::default()
            };
        }
        let t = Taker {
            id: r.id.clone(),
            account: r.account.clone(),
            side: r.side,
            qty,
            price: Some(price),
            tif,
        };
        if let Some(code) = self.viability(&t) {
            return refused(code);
        }
        let next_version = r.version + 1;
        self.resting.remove(i);
        let sequence = self.next_sequence();
        let ex = self.execute(&t, sequence, next_version);
        Outcome {
            accepted: true,
            sequence: Some(ex.resting.as_ref().map_or(sequence, |x| x.sequence)),
            version: Some(ex.resting.as_ref().map_or(next_version, |x| x.version)),
            priority: Some(Priority::Lost),
            fills: ex.fills,
            resting: ex.resting,
            rejected: None,
            cancellations: ex.cancellations,
            surveillance: ex.surveillance,
        }
    }

    fn apply(&mut self, op: &Op) -> Outcome {
        match op {
            Op::Submit {
                id,
                account,
                ty,
                side,
                qty,
                price,
                tif,
            } => {
                let t = Taker {
                    id: id.clone(),
                    account: account.clone(),
                    side: *side,
                    qty: *qty,
                    price: *price,
                    tif: *tif,
                };
                self.submit(*ty, &t)
            }
            Op::Cancel { id } => self.cancel(id),
            Op::Amend {
                id,
                expected_version,
                qty,
                price,
                tif,
            } => self.amend(id, *expected_version, *qty, *price, *tif),
        }
    }

    /// Bids best first, then asks best first; at one price, in the order they were put in.
    fn live_rows(&self) -> Vec<LiveRow> {
        let mut out = Vec::new();
        for side in [Side::Buy, Side::Sell] {
            let mut rows: Vec<&RefOrder> = self.resting.iter().filter(|o| o.side == side).collect();
            rows.sort_by(|a, b| match side {
                Side::Buy => b.price.cmp(&a.price),
                Side::Sell => a.price.cmp(&b.price),
            });
            out.extend(rows.into_iter().map(|o| {
                (
                    o.id.clone(),
                    o.account.clone(),
                    o.side,
                    o.price,
                    o.remaining,
                    o.sequence,
                    o.version,
                )
            }));
        }
        out
    }

    fn ladder(&self, side: Side) -> Vec<(Amount, Amount)> {
        let mut ladder: Vec<(Amount, Amount)> = Vec::new();
        for (_, _, s, price, remaining, _, _) in self.live_rows() {
            if s != side {
                continue;
            }
            match ladder.last_mut() {
                Some((p, total)) if *p == price => *total += remaining,
                _ => ladder.push((price, remaining)),
            }
        }
        ladder
    }
}

fn engine_rows(book: &OrderBook) -> Vec<LiveRow> {
    book.live_orders()
        .into_iter()
        .map(|o| {
            assert_eq!(o.kind, RestKind::Book, "no stop is ever placed");
            assert_eq!(
                o.funding_price,
                Some(o.price),
                "a book order funds at its own price"
            );
            (
                o.order_id,
                o.account_id,
                o.side,
                o.price,
                o.remaining,
                o.sequence,
                o.version,
            )
        })
        .collect()
}

fn same_book(engine: &OrderBook, reference: &RefBook, at: &str) {
    assert_eq!(
        engine_rows(engine),
        reference.live_rows(),
        "{at}: the live orders differ"
    );
    let (bids, asks, sequence) = engine.depth(usize::MAX);
    assert_eq!(
        bids,
        reference.ladder(Side::Buy),
        "{at}: the bid depth differs"
    );
    assert_eq!(
        asks,
        reference.ladder(Side::Sell),
        "{at}: the ask depth differs"
    );
    assert_eq!(
        sequence, reference.sequence,
        "{at}: the depth's sequence differs"
    );
    assert_eq!(
        engine.current_sequence(),
        reference.sequence,
        "{at}: the sequence differs"
    );
    assert_eq!(
        engine.best_bid(),
        reference.best(Side::Buy),
        "{at}: the best bid differs"
    );
    assert_eq!(
        engine.best_ask(),
        reference.best(Side::Sell),
        "{at}: the best ask differs"
    );
    assert_eq!(
        engine.last_price(),
        reference.last,
        "{at}: the last trade differs"
    );
    for account in ACCOUNTS {
        let want = reference
            .positions
            .get(account)
            .copied()
            .unwrap_or(Amount::ZERO);
        assert_eq!(
            engine.net_position(account),
            want,
            "{at}: {account}'s position differs"
        );
    }
    assert_eq!(
        engine.open_surveillance_cases(),
        reference.cases.as_slice(),
        "{at}: the surveillance cases differ"
    );
}

// ---------------------------------------------------------------------------------------------------------------
// The engine against itself: what holds whatever the reference says.
// ---------------------------------------------------------------------------------------------------------------

#[derive(Default)]
struct Watch {
    committed: HashMap<String, Amount>,
    filled: HashMap<String, Amount>,
    cancelled: HashMap<String, Amount>,
    positions: BTreeMap<String, Amount>,
}

fn bump(map: &mut HashMap<String, Amount>, id: &str, by: Amount) {
    let at = map.entry(id.to_owned()).or_insert(Amount::ZERO);
    *at += by;
}

impl Watch {
    /// Books one step from what the engine answered. `before` is the engine's live orders before the step.
    fn record(&mut self, op: &Op, got: &Outcome, before: &[LiveRow], at: &str) {
        let limit = match op {
            Op::Submit {
                id,
                side,
                qty,
                price,
                ..
            } => {
                if got.accepted {
                    bump(&mut self.committed, id, *qty);
                }
                Some((*side, *price))
            }
            Op::Amend { id, qty, price, .. } => {
                let row = before.iter().find(|r| r.0 == *id);
                if got.accepted {
                    let row = row.unwrap_or_else(|| {
                        panic!("{at}: an amend was accepted for {id}, which was not live")
                    });
                    bump(&mut self.committed, id, qty.unwrap_or(row.4) - row.4);
                }
                row.map(|r| (r.2, Some(price.unwrap_or(r.3))))
            }
            Op::Cancel { .. } => {
                assert!(got.fills.is_empty(), "{at}: a cancel traded");
                None
            }
        };
        let mut last_price: Option<Amount> = None;
        for f in &got.fills {
            assert!(f.qty > Amount::ZERO, "{at}: an empty fill {f:?}");
            assert_ne!(
                f.maker_account_id, f.taker_account_id,
                "{at}: a self-trade printed {f:?}"
            );
            assert!(f.legs.is_none(), "{at}: an outright fill with legs");
            let Some((side, limit)) = limit else {
                panic!("{at}: a fill with no taker {f:?}");
            };
            assert_eq!(f.taker_side, side, "{at}: the taker's side changed");
            if let Some(p) = limit {
                assert!(
                    crosses(side, Some(p), f.price),
                    "{at}: {f:?} traded through the limit {p:?}"
                );
            }
            if let Some(prev) = last_price {
                let worse_or_same = match side {
                    Side::Buy => f.price >= prev,
                    Side::Sell => f.price <= prev,
                };
                assert!(
                    worse_or_same,
                    "{at}: the taker met a better price after a worse one"
                );
            }
            last_price = Some(f.price);
            bump(&mut self.filled, &f.maker_order_id, f.qty);
            bump(&mut self.filled, &f.taker_order_id, f.qty);
            let signed = if f.taker_side == Side::Buy {
                f.qty
            } else {
                -f.qty
            };
            *self
                .positions
                .entry(f.taker_account_id.clone())
                .or_insert(Amount::ZERO) += signed;
            *self
                .positions
                .entry(f.maker_account_id.clone())
                .or_insert(Amount::ZERO) -= signed;
        }
        let mut sequences: Vec<u64> = got.fills.iter().map(|f| f.sequence).collect();
        sequences.extend(got.cancellations.iter().map(|c| c.sequence));
        for c in &got.cancellations {
            assert!(
                c.remaining_qty > Amount::ZERO,
                "{at}: an empty cancellation {c:?}"
            );
            bump(&mut self.cancelled, &c.order_id, c.remaining_qty);
        }
        let distinct: HashSet<u64> = sequences.iter().copied().collect();
        assert_eq!(
            distinct.len(),
            sequences.len(),
            "{at}: two events share a sequence"
        );
    }

    fn check(&self, engine: &OrderBook, at: &str) {
        let rows = engine_rows(engine);
        let live: HashMap<&str, Amount> = rows.iter().map(|r| (r.0.as_str(), r.4)).collect();
        assert_eq!(live.len(), rows.len(), "{at}: an order id rests twice");
        for id in live.keys() {
            assert!(
                self.committed.contains_key(*id),
                "{at}: {id} rests but was never accepted"
            );
        }
        for (id, committed) in &self.committed {
            let out = self.filled.get(id).copied().unwrap_or(Amount::ZERO)
                + self.cancelled.get(id).copied().unwrap_or(Amount::ZERO)
                + live.get(id.as_str()).copied().unwrap_or(Amount::ZERO);
            assert_eq!(
                *committed, out,
                "{at}: {id} is not conserved (committed vs filled + cancelled + resting)"
            );
        }
        let mut net = Amount::ZERO;
        for account in ACCOUNTS {
            let want = self.positions.get(account).copied().unwrap_or(Amount::ZERO);
            assert_eq!(
                engine.net_position(account),
                want,
                "{at}: {account}'s position does not follow its fills"
            );
            net += want;
        }
        assert_eq!(net, Amount::ZERO, "{at}: positions do not net to zero");
        if let (Some(bid), Some(ask)) = (engine.best_bid(), engine.best_ask()) {
            assert!(
                bid < ask,
                "{at}: the book is crossed, bid {bid:?} ask {ask:?}"
            );
        }
        for side in [Side::Buy, Side::Sell] {
            let levels = engine.queue(side);
            for pair in levels.windows(2) {
                let better = match side {
                    Side::Buy => pair[0].0 > pair[1].0,
                    Side::Sell => pair[0].0 < pair[1].0,
                };
                assert!(better, "{at}: the {side:?} levels are out of price order");
            }
            for (price, orders) in &levels {
                assert!(!orders.is_empty(), "{at}: an empty level at {price:?}");
                for pair in orders.windows(2) {
                    assert!(
                        pair[0].2 < pair[1].2,
                        "{at}: time priority broken at {price:?}"
                    );
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// The runs.
// ---------------------------------------------------------------------------------------------------------------

/// What the flow reached, so a run that stops exercising a rule fails instead of passing quietly.
#[derive(Default, Debug)]
struct Tally {
    steps: usize,
    fills: usize,
    partial_makers: usize,
    multi_level_takes: usize,
    rested_after_trading: usize,
    self_trades: usize,
    cancels: usize,
    missing_cancels: usize,
    retained: usize,
    lost: usize,
    remainders: usize,
    refusals: BTreeMap<String, usize>,
}

impl Tally {
    fn count(&mut self, op: &Op, got: &Outcome) {
        self.steps += 1;
        self.fills += got.fills.len();
        if got.resting.is_some() && !got.fills.is_empty() {
            self.rested_after_trading += 1;
        }
        let prices: HashSet<Amount> = got.fills.iter().map(|f| f.price).collect();
        if prices.len() > 1 {
            self.multi_level_takes += 1;
        }
        for c in &got.cancellations {
            match c.reason {
                CancelReason::SelfTradePrevention => self.self_trades += 1,
                CancelReason::Requested => self.cancels += 1,
                CancelReason::MarketRemainder | CancelReason::IocRemainder => self.remainders += 1,
                _ => {}
            }
        }
        if let Op::Cancel { .. } = op
            && !got.accepted
        {
            self.missing_cancels += 1;
        }
        match got.priority {
            Some(Priority::Retained) => self.retained += 1,
            Some(Priority::Lost) => self.lost += 1,
            None => {}
        }
        if let Some(code) = &got.rejected {
            *self.refusals.entry(code.clone()).or_default() += 1;
        }
    }

    fn note_partial_makers(&mut self, before: &[LiveRow], after: &[LiveRow], got: &Outcome) {
        for f in &got.fills {
            let was = before.iter().find(|r| r.0 == f.maker_order_id).map(|r| r.4);
            let now = after.iter().find(|r| r.0 == f.maker_order_id).map(|r| r.4);
            if let (Some(was), Some(now)) = (was, now)
                && now < was
            {
                self.partial_makers += 1;
            }
        }
    }
}

const SEEDS: [u64; 12] = [
    0x0000_0000_0000_0001,
    0x0000_0000_0000_0007,
    0x0000_0000_0000_002A,
    0x0000_0000_0000_0539,
    0x0000_0000_DEAD_BEEF,
    0x0000_0000_CAFE_F00D,
    0x0123_4567_89AB_CDEF,
    0x0F0F_0F0F_0F0F_0F0F,
    0x5DEE_CE66_D000_0001,
    0x9E37_79B9_7F4A_7C15,
    0xA5A5_A5A5_5A5A_5A5A,
    0xFFFF_FFFF_FFFF_FFFE,
];

const STEPS: usize = 400;

fn run_case(seed: u64, mode: Mode, steps: usize, tally: &mut Tally) {
    let salt = match mode {
        Mode::Uniform => 0x55,
        Mode::Realistic => 0xAA,
    };
    let mut rng = Rng(seed ^ salt);
    let mut flow = Gen::new(mode);
    let mut engine = OrderBook::new(MARKET);
    let mut reference = RefBook::default();
    let mut watch = Watch::default();
    for step in 0..steps {
        let at = format!("seed {seed:#018x} {mode:?} step {step}");
        if step == steps / 2 {
            let restored = OrderBook::from_state(&engine.to_state())
                .unwrap_or_else(|e| panic!("{at}: the snapshot does not restore: {e}"));
            assert_eq!(
                restored.serialize(),
                engine.serialize(),
                "{at}: the snapshot does not restore byte for byte"
            );
            engine = restored;
        }
        let op = flow.step(&mut rng, &reference);
        let before = engine_rows(&engine);
        let got = apply_engine(&mut engine, &op);
        let want = reference.apply(&op);
        assert_eq!(
            got, want,
            "{at}: the engine and the reference disagree on {op:?}"
        );
        watch.record(&op, &got, &before, &at);
        same_book(&engine, &reference, &at);
        watch.check(&engine, &at);
        tally.count(&op, &got);
        tally.note_partial_makers(&before, &engine_rows(&engine), &got);
    }
}

fn run_mode(mode: Mode) -> Tally {
    let mut tally = Tally::default();
    for seed in SEEDS {
        run_case(seed, mode, STEPS, &mut tally);
    }
    tally
}

fn assert_reached(tally: &Tally, codes: &[&str]) {
    let reached = [
        ("fills", tally.fills),
        ("partly filled makers", tally.partial_makers),
        ("takes across levels", tally.multi_level_takes),
        ("orders resting after trading", tally.rested_after_trading),
        ("self-trade cancels", tally.self_trades),
        ("requested cancels", tally.cancels),
        ("cancels of an order not live", tally.missing_cancels),
        ("amends that kept priority", tally.retained),
        ("amends that lost priority", tally.lost),
        ("market and IOC remainders", tally.remainders),
    ];
    for (what, n) in reached {
        assert!(n > 0, "the flow never reached {what}: {tally:?}");
    }
    for code in codes {
        assert!(
            tally.refusals.contains_key(*code),
            "the flow never reached the refusal {code}: {tally:?}"
        );
    }
}

// Catches: a matching change that breaks price-time priority, self-trade prevention, a refusal's order or code, a sequence
// number, or conserved quantity only in a combination of orders, prices and accounts no hand-written case names; the
// existing book tests check the cases someone thought of, one at a time, and never compare the whole book after each step.
#[test]
fn uniform_flow_matches_the_reference() {
    let tally = run_mode(Mode::Uniform);
    assert_eq!(tally.steps, SEEDS.len() * STEPS);
    assert_reached(
        &tally,
        &[
            "self_trade",
            "invalid_qty",
            "duplicate_order_id",
            "missing_price",
            "unexpected_price",
            "invalid_tif",
            "post_only_would_cross",
            "moc_would_take",
            "fok_unfillable",
            "order_not_found",
            "version_mismatch",
        ],
    );
}

// Catches: the same faults under the flow a live market sends (makers requoting around a moving mid, takers sweeping
// several levels, a maker that also takes, amends and cancels of resting orders), where partial fills, multi-level
// sweeps and self-trades pile up far more often than in the uniform flow or in the existing one-scenario tests.
#[test]
fn realistic_flow_matches_the_reference() {
    let tally = run_mode(Mode::Realistic);
    assert_eq!(tally.steps, SEEDS.len() * STEPS);
    assert_reached(
        &tally,
        &[
            "post_only_would_cross",
            "fok_unfillable",
            "duplicate_order_id",
        ],
    );
}

// ---------------------------------------------------------------------------------------------------------------
// The reference pinned to hand-worked answers, so it cannot drift into agreeing with a wrong engine.
// ---------------------------------------------------------------------------------------------------------------

fn both(engine: &mut OrderBook, reference: &mut RefBook, op: Op) -> Outcome {
    let got = apply_engine(engine, &op);
    let want = reference.apply(&op);
    assert_eq!(got, want, "the engine and the reference disagree on {op:?}");
    same_book(engine, reference, &format!("{op:?}"));
    got
}

fn put(id: &str, account: &str, side: Side, qty: Amount, price: Option<Amount>, tif: Tif) -> Op {
    Op::Submit {
        id: id.to_owned(),
        account: account.to_owned(),
        ty: if price.is_some() {
            OrderType::Limit
        } else {
            OrderType::Market
        },
        side,
        qty,
        price,
        tif,
    }
}

// Catches: a reference that drifts into agreeing with a wrong engine (both changed the same wrong way, so the
// differential stays green); this pins the reference and the engine to answers worked by hand for priority, partial
// fills, the self-trade cancel, remainders, sequences and positions.
#[test]
fn hand_worked_price_time_partial_fills_and_self_trade() {
    let mut engine = OrderBook::new(MARKET);
    let mut reference = RefBook::default();
    let one = Amount::ONE;
    let p100 = tick(0);
    let p101 = tick(2);

    both(
        &mut engine,
        &mut reference,
        put("s1", "acct-a", Side::Sell, one, Some(p101), Tif::Gtc),
    );
    both(
        &mut engine,
        &mut reference,
        put(
            "s2",
            "acct-b",
            Side::Sell,
            milli(2000),
            Some(p101),
            Tif::Gtc,
        ),
    );
    both(
        &mut engine,
        &mut reference,
        put("s3", "acct-c", Side::Sell, one, Some(p100), Tif::Gtc),
    );

    // acct-b buys 3.5 up to 101: the better price first (s3 at 100), then time at 101 (s1 before s2), and its own s2 is
    // cancelled by self-trade prevention instead of printing. The rest, 1.5, rests at 101.
    let got = both(
        &mut engine,
        &mut reference,
        put("b1", "acct-b", Side::Buy, milli(3500), Some(p101), Tif::Gtc),
    );
    let fills: Vec<(&str, Amount, Amount, u64)> = got
        .fills
        .iter()
        .map(|f| (f.maker_order_id.as_str(), f.price, f.qty, f.sequence))
        .collect();
    assert_eq!(fills, vec![("s3", p100, one, 5), ("s1", p101, one, 6)]);
    assert_eq!(got.sequence, Some(4));
    assert_eq!(got.cancellations.len(), 1);
    assert_eq!(got.cancellations[0].order_id, "s2");
    assert_eq!(
        got.cancellations[0].reason,
        CancelReason::SelfTradePrevention
    );
    assert_eq!(got.cancellations[0].remaining_qty, milli(2000));
    assert_eq!(got.cancellations[0].sequence, 7);
    assert_eq!(got.surveillance.len(), 1);
    let rest = got.resting.unwrap();
    assert_eq!(
        (rest.price, rest.remaining, rest.sequence),
        (p101, milli(1500), 4)
    );

    // acct-d sells 2 at market: 1.5 fills against b1, the other 0.5 is cancelled as a market remainder.
    let got = both(
        &mut engine,
        &mut reference,
        put("m1", "acct-d", Side::Sell, milli(2000), None, Tif::Ioc),
    );
    assert_eq!(got.fills.len(), 1);
    assert_eq!(
        (got.fills[0].qty, got.fills[0].price, got.fills[0].sequence),
        (milli(1500), p101, 9)
    );
    assert_eq!(got.cancellations.len(), 1);
    assert_eq!(got.cancellations[0].reason, CancelReason::MarketRemainder);
    assert_eq!(
        (
            got.cancellations[0].remaining_qty,
            got.cancellations[0].sequence
        ),
        (milli(500), 10)
    );

    assert_eq!(engine.last_price(), Some(p101));
    assert_eq!(engine.net_position("acct-b"), milli(3500));
    assert_eq!(engine.net_position("acct-a"), -one);
    assert_eq!(engine.net_position("acct-c"), -one);
    assert_eq!(engine.net_position("acct-d"), -milli(1500));
    assert!(engine.live_orders().is_empty());
}

// Catches: a reference that drifts into agreeing with a wrong engine on the documented choices it models (amend
// priority, post-only and maker-or-cancel refusals, which refusal takes an order id, a fill-or-kill that counts only
// liquidity it could take); the differential alone cannot tell a shared wrong rule from a right one.
#[test]
fn hand_worked_amend_priority_and_maker_only_refusals() {
    let mut engine = OrderBook::new(MARKET);
    let mut reference = RefBook::default();
    let one = Amount::ONE;
    let p99 = tick(-2);
    let p100 = tick(0);

    both(
        &mut engine,
        &mut reference,
        put("x1", "acct-a", Side::Buy, milli(2000), Some(p99), Tif::Gtc),
    );
    both(
        &mut engine,
        &mut reference,
        put("x2", "acct-b", Side::Buy, milli(2000), Some(p99), Tif::Gtc),
    );

    // Shrinking x1 keeps its place; growing it sends it behind x2 with a new sequence.
    let got = both(
        &mut engine,
        &mut reference,
        Op::Amend {
            id: "x1".into(),
            expected_version: 1,
            qty: Some(one),
            price: None,
            tif: None,
        },
    );
    assert_eq!(
        (got.priority, got.sequence, got.version),
        (Some(Priority::Retained), Some(1), Some(2))
    );
    let got = both(
        &mut engine,
        &mut reference,
        Op::Amend {
            id: "x1".into(),
            expected_version: 2,
            qty: Some(milli(3000)),
            price: None,
            tif: None,
        },
    );
    assert_eq!(
        (got.priority, got.sequence, got.version),
        (Some(Priority::Lost), Some(4), Some(3))
    );
    let queue: Vec<String> = engine.queue(Side::Buy)[0]
        .1
        .iter()
        .map(|o| o.0.clone())
        .collect();
    assert_eq!(queue, vec!["x2".to_owned(), "x1".to_owned()]);

    // A sell at 99 would cross the best bid: post-only and maker-or-cancel refuse. The refused maker-or-cancel keeps
    // its id taken; the refused post-only does not.
    let got = both(
        &mut engine,
        &mut reference,
        put("y1", "acct-b", Side::Sell, one, Some(p99), Tif::Po),
    );
    assert_eq!(got.rejected.as_deref(), Some("post_only_would_cross"));
    let got = both(
        &mut engine,
        &mut reference,
        put("y2", "acct-b", Side::Sell, one, Some(p99), Tif::Moc),
    );
    assert_eq!(got.rejected.as_deref(), Some("moc_would_take"));
    let got = both(
        &mut engine,
        &mut reference,
        put("y2", "acct-c", Side::Sell, one, Some(p100), Tif::Gtc),
    );
    assert_eq!(got.rejected.as_deref(), Some("duplicate_order_id"));
    let got = both(
        &mut engine,
        &mut reference,
        put("y1", "acct-c", Side::Sell, one, Some(p100), Tif::Gtc),
    );
    assert!(got.accepted);

    // A fill-or-kill counts only what it could take: acct-b's 2 at 99 is its own, acct-a's 3 is not.
    let got = both(
        &mut engine,
        &mut reference,
        put("k1", "acct-b", Side::Sell, milli(3500), Some(p99), Tif::Fok),
    );
    assert_eq!(got.rejected.as_deref(), Some("fok_unfillable"));
    let got = both(
        &mut engine,
        &mut reference,
        put("k2", "acct-b", Side::Sell, milli(3000), Some(p99), Tif::Fok),
    );
    assert!(got.accepted);
    assert_eq!(got.fills.len(), 1);
    assert_eq!(got.fills[0].maker_order_id, "x1");
    assert_eq!(got.cancellations[0].order_id, "x2");
    assert_eq!(
        got.cancellations[0].reason,
        CancelReason::SelfTradePrevention
    );

    // A cancel frees the id for reuse; a cancel of what is not live answers no.
    let got = both(&mut engine, &mut reference, Op::Cancel { id: "y1".into() });
    assert!(got.accepted);
    let got = both(&mut engine, &mut reference, Op::Cancel { id: "y1".into() });
    assert!(!got.accepted);
    let got = both(
        &mut engine,
        &mut reference,
        put("y1", "acct-c", Side::Sell, one, Some(p100), Tif::Gtc),
    );
    assert!(got.accepted);
}

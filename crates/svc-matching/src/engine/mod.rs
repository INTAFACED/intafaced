//! The engine (`engine.ts`): one book per market, every input journalled before its book moves, the order events, the
//! periodic snapshot, and the cold start that replays the journal back to the same books.
//!
//! The TypeScript wraps `MatchingEngine` and `OrderBook` with modules that install themselves on import. For a plain
//! order every one of them passes it through but two, and this holds those two as the engine's own steps: the declared
//! split-brain fence (`cod-fence.ts`) and its mass cancel, which pulls each order through `cancel`. What the others add
//! belongs to their slices, and the door owes an order that needs one (`door::book`).
//!
//! The market modes (halt, maintenance, prelaunch, reduce-only, post-only, expiry, delisting, the venue halt) and dead
//! sessions are switched by the `venue` slice's calls (`venue`). Here they are also read back from the journal on a cold start and
//! every submit and amend is gated on them, as the base engine gates them.

pub mod admission;
pub mod client_ids;
mod durable;
pub mod liquidity;
pub mod reconcile;
pub mod venue;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use crate::approval::{dual_control_refuse, read_operator_id};
use crate::book::order_book::{
    OrderBook, QueueLevel, outright_on_spread_refuse, spread_amend_refuse, spread_order_refuse,
};
use crate::book::rules::{mass_cancel_session_refuse, read_session_id};
use crate::book::spread::{SpreadListingInput, read_spread_listing, spread_identity};
use crate::book::triggers::mark_refuse;
use crate::book::types::{
    AmendResult, CancelReason, CancelResult, CancelledRef, EngineAmend, EngineOrder, Fill,
    OrderType, Reject, RestKind, Side, SpreadInstrument, SpreadTerms, SubmitResult, Tif,
    TriggerFact, reject_or_null, seq_json,
};
use crate::book::wire::{
    WireError, from_wire, from_wire_amend, spread_from_json, spread_json, to_wire, to_wire_amend,
};
use crate::journal::JournalError;
use crate::journal::io::EngineJournal;
use crate::journal::record::{JournalCommand, JournalRecord, js_string};
use crate::journal::replay::{
    EngineSnapshot, ReplayBooks, ReplayCancel, SnapshotSink, js_sort_cmp, replay_after,
    replay_journal, snapshot_due,
};
use crate::rulebook::{self, Draft, Version};

pub trait EventBus {
    fn publish(&mut self, name: &str, payload: &Json, idempotency_key: &str) -> Result<(), String>;
}

#[derive(Debug, Clone, PartialEq)]
pub struct Published {
    pub name: String,
    pub payload: Json,
    pub key: String,
}

#[derive(Debug, Default)]
pub struct MemoryEventBus {
    pub published: Vec<Published>,
}

impl EventBus for MemoryEventBus {
    fn publish(&mut self, name: &str, payload: &Json, idempotency_key: &str) -> Result<(), String> {
        self.published.push(Published {
            name: name.to_owned(),
            payload: payload.clone(),
            key: idempotency_key.to_owned(),
        });
        Ok(())
    }
}

#[derive(Debug)]
pub enum EngineError {
    Journal(JournalError),
    Publish(String),
    Replay(String),
    Invariant(String),
    StartupPublish(String),
}

impl std::fmt::Display for EngineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EngineError::Journal(e) => write!(f, "journal: {e}"),
            EngineError::Publish(e) => write!(f, "event bus: {e}"),
            EngineError::Replay(e) => write!(f, "replay: {e}"),
            EngineError::Invariant(e) => write!(f, "{e}"),
            EngineError::StartupPublish(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for EngineError {}

impl From<JournalError> for EngineError {
    fn from(e: JournalError) -> Self {
        EngineError::Journal(e)
    }
}

pub struct EngineParts {
    pub journal: Box<dyn EngineJournal + Send>,
    pub bus: Box<dyn EventBus + Send>,
    pub clock: fn() -> i64,
    pub expiry_clock: bool,
    /// `MATCHING_SNAPSHOT_EVERY`: snapshot every this many records; 0 never. The owner sets it; there is no default. A
    /// journal that keeps a durable snapshot (the file journal) is cut there (#11465).
    pub snapshot_every: u64,
    pub sink: Box<dyn SnapshotSink<Json> + Send>,
    pub enabled: bool,
    pub spread_fills: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpreadBookView {
    pub instrument: SpreadInstrument,
    pub bids: Vec<(Amount, Amount)>,
    pub asks: Vec<(Amount, Amount)>,
    pub sequence: u64,
    pub best_bid: Option<Amount>,
    pub best_ask: Option<Amount>,
    pub last_price: Option<Amount>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpreadListResult {
    pub accepted: bool,
    pub spread_id: String,
    pub instrument: Option<SpreadInstrument>,
    pub already_listed: bool,
    pub rejected: Option<Reject>,
}

impl SpreadListResult {
    fn refused(spread_id: &str, rejected: Reject) -> SpreadListResult {
        SpreadListResult {
            accepted: false,
            spread_id: spread_id.to_owned(),
            instrument: None,
            already_listed: false,
            rejected: Some(rejected),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpreadOrderInput {
    pub order_id: String,
    pub account_id: String,
    pub side: Side,
    pub qty: Amount,
    pub price: Amount,
    pub tif: Tif,
    pub anchor_reference: Option<Amount>,
    pub client_order_id: Option<String>,
    pub environment: Option<String>,
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineLiveOrder {
    pub market_id: String,
    pub order_id: String,
    pub account_id: String,
    pub kind: RestKind,
    pub side: Side,
    pub price: Amount,
    pub remaining: Amount,
    pub sequence: u64,
    pub version: u64,
}

impl EngineLiveOrder {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("marketId", Json::str(self.market_id.clone())),
            ("orderId", Json::str(self.order_id.clone())),
            ("accountId", Json::str(self.account_id.clone())),
            ("kind", Json::str(self.kind.as_str())),
            ("side", Json::str(self.side.as_str())),
            ("price", Json::str(format_amount(self.price))),
            ("remaining", Json::str(format_amount(self.remaining))),
            ("sequence", seq_json(self.sequence)),
            ("version", seq_json(self.version)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Depth {
    pub bids: Vec<(Amount, Amount)>,
    pub asks: Vec<(Amount, Amount)>,
    pub sequence: u64,
}

/// The native L3 queue (`L3Queue`): each level's price and its orders' ids, remaining and sequences, in queue order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct L3Queue {
    pub market_id: String,
    pub sequence: u64,
    pub bids: Vec<QueueLevel>,
    pub asks: Vec<QueueLevel>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MassCancelResult {
    pub accepted: bool,
    pub account_id: String,
    pub cancellations: Vec<CancelledRef>,
    pub failed: Vec<(String, String)>,
    pub rejected: Option<Reject>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Flags {
    pub venue_halted: bool,
    pub halted: bool,
    pub prelaunch: bool,
    pub expired: bool,
    pub delisted: bool,
    pub reduce_only: bool,
    pub post_only: bool,
}

#[derive(Debug, Default)]
struct Modes {
    halted: HashSet<String>,
    halted_since: HashMap<String, Option<String>>,
    maintenance: HashSet<String>,
    venue_halted: bool,
    venue_halted_at: Option<String>,
    reduce_only: HashSet<String>,
    post_only: HashSet<String>,
    prelaunch: HashSet<String>,
    listed: HashSet<String>,
    expired: HashSet<String>,
    delisted: HashSet<String>,
    dead_sessions: HashSet<String>,
    split_brain: bool,
}

struct Pending {
    sequence: u64,
    name: &'static str,
    payload: Json,
    key: String,
}

fn fill_event(market_id: &str, fill: &Fill, at: &str) -> Pending {
    match &fill.legs {
        Some(legs) => Pending {
            sequence: fill.sequence,
            name: "spreadFilled",
            payload: Json::obj([
                ("spreadId", Json::str(market_id)),
                ("makerOrderId", Json::str(fill.maker_order_id.clone())),
                ("takerOrderId", Json::str(fill.taker_order_id.clone())),
                ("makerAccountId", Json::str(fill.maker_account_id.clone())),
                ("takerAccountId", Json::str(fill.taker_account_id.clone())),
                ("takerSide", Json::str(fill.taker_side.as_str())),
                ("price", Json::str(format_amount(fill.price))),
                ("qty", Json::str(format_amount(fill.qty))),
                ("sequence", seq_json(fill.sequence)),
                ("ts", Json::str(at)),
                (
                    "legs",
                    Json::Array(legs.iter().map(|l| l.to_json()).collect()),
                ),
            ]),
            key: format!("matching.spread.filled:{market_id}:{}", fill.sequence),
        },
        None => filled_event(market_id, fill, at),
    }
}

fn filled_event(market_id: &str, fill: &Fill, at: &str) -> Pending {
    Pending {
        sequence: fill.sequence,
        name: "orderFilled",
        payload: Json::obj([
            ("marketId", Json::str(market_id)),
            ("makerOrderId", Json::str(fill.maker_order_id.clone())),
            ("takerOrderId", Json::str(fill.taker_order_id.clone())),
            ("price", Json::str(format_amount(fill.price))),
            ("qty", Json::str(format_amount(fill.qty))),
            ("sequence", seq_json(fill.sequence)),
            ("ts", Json::str(at)),
            ("makerAccountId", Json::str(fill.maker_account_id.clone())),
            ("takerAccountId", Json::str(fill.taker_account_id.clone())),
        ]),
        key: format!("matching.order.filled:{market_id}:{}", fill.sequence),
    }
}

fn cancelled_event(market_id: &str, c: &CancelledRef) -> Pending {
    Pending {
        sequence: c.sequence,
        name: "orderCancelled",
        payload: Json::obj([
            ("orderId", Json::str(c.order_id.clone())),
            ("marketId", Json::str(market_id)),
            ("remainingQty", Json::str(format_amount(c.remaining_qty))),
            ("sequence", seq_json(c.sequence)),
            ("reason", Json::str(c.reason.as_str())),
        ]),
        key: format!("matching.order.cancelled:{market_id}:{}", c.sequence),
    }
}

fn triggered_event(
    market_id: &str,
    order_id: &str,
    sequence: u64,
    t: &TriggerFact,
    at: &str,
) -> Pending {
    Pending {
        sequence,
        name: "orderTriggered",
        payload: Json::obj([
            ("orderId", Json::str(order_id)),
            ("marketId", Json::str(market_id)),
            ("sequence", seq_json(sequence)),
            ("triggerBy", Json::str(t.by.as_str())),
            ("stopPrice", Json::str(format_amount(t.stop_price))),
            ("referencePrice", Json::str(format_amount(t.reference))),
            ("ts", Json::str(at)),
        ]),
        key: format!("matching.order.triggered:{market_id}:{sequence}"),
    }
}

fn refused(code: &str, message: String) -> Reject {
    Reject::new(code, message)
}

fn mode_refusal(modes: &Modes, market_id: &str, order_id: &str) -> Option<Reject> {
    let m = market_id;
    let o = order_id;
    if modes.venue_halted {
        return Some(refused(
            "venue_halted",
            format!("all markets are halted — order {o} not processed"),
        ));
    }
    if modes.maintenance.contains(m) {
        return Some(refused(
            "market_maintenance",
            format!("market {m} is in maintenance — order {o} not processed"),
        ));
    }
    if modes.halted.contains(m) {
        return Some(refused(
            "market_halted",
            format!("market {m} is halted — order {o} not processed"),
        ));
    }
    if modes.expired.contains(m) {
        return Some(refused(
            "market_expired",
            format!("market {m} is expired — order {o} not processed"),
        ));
    }
    if modes.delisted.contains(m) {
        return Some(refused(
            "market_delisted",
            format!("market {m} is delisted — order {o} not processed"),
        ));
    }
    if modes.prelaunch.contains(m) {
        return Some(refused(
            "market_prelaunch",
            format!("market {m} is prelaunch — order {o} not processed"),
        ));
    }
    None
}

fn disabled(order_id: &str) -> Reject {
    refused(
        "engine_disabled",
        format!("matching engine is disabled — order {order_id} not processed"),
    )
}

fn split_brain(order_id: &str) -> Reject {
    refused(
        "split_brain",
        format!("split-brain is declared — order {order_id} not processed"),
    )
}

fn position_flat() -> SubmitResult {
    SubmitResult::refused(Reject::new(
        "position_flat",
        "account is flat on this book; the engine does not invent a mark",
    ))
}

fn not_live(order_id: &str, market_id: &str) -> AmendResult {
    AmendResult::refused(
        order_id,
        Reject::new(
            "order_not_found",
            format!("order {order_id} is not live in {market_id}"),
        ),
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InFlight {
    Open,
    Unknown,
}

fn in_flight_reject(order_id: &str, status: InFlight) -> Reject {
    match status {
        InFlight::Open => refused(
            "in_flight",
            format!(
                "order {order_id} has an unconfirmed amend or cancel — a second live order or duplicate fill is refused"
            ),
        ),
        InFlight::Unknown => refused(
            "in_flight_unknown",
            format!(
                "order {order_id} in-flight outcome is unknown — further mutation is refused until reconstructed"
            ),
        ),
    }
}

fn mmp_unpublished() -> Reject {
    refused(
        "mmp_unpublished",
        "MMP magnitudes are unpublished; the engine does not invent a zero max quote, position, loss, delta, or quote-size band".to_owned(),
    )
}

pub struct MatchingEngine {
    books: HashMap<String, OrderBook>,
    journal: Box<dyn EngineJournal + Send>,
    bus: Box<dyn EventBus + Send>,
    clock: fn() -> i64,
    expiry_clock: bool,
    snapshot_every: u64,
    sink: Box<dyn SnapshotSink<Json> + Send>,
    enabled: bool,
    modes: Modes,
    spreads: HashMap<String, SpreadInstrument>,
    spread_fills: bool,
    evidence: venue::Evidence,
    in_flight: HashMap<String, InFlight>,
    crash_unknown: HashSet<String>,
    client_ids: client_ids::ClientIds,
    auction: HashSet<String>,
    rulebook: Vec<Version>,
    admission_closed: Option<String>,
    /// One market, when a bad hold could not be cancelled (`holdHalted`). Not an operator halt.
    hold_halted: BTreeMap<String, String>,
    announcing: bool,
    startup_sleep: Box<dyn FnMut(u64) + Send>,
    carry: durable::Carry,
    /// Set when an event a journalled input owed was not announced, or a book broke an invariant, since the last cold
    /// start. A durable snapshot would drop the records whose replay announces it again, so none is cut until a cold
    /// start has replayed them.
    unannounced: bool,
    failed_cuts: u64,
    last_cut_error: Option<String>,
    venue_halt_flag: Arc<AtomicBool>,
}

impl MatchingEngine {
    pub fn new(parts: EngineParts) -> MatchingEngine {
        MatchingEngine {
            books: HashMap::new(),
            journal: parts.journal,
            bus: parts.bus,
            clock: parts.clock,
            expiry_clock: parts.expiry_clock,
            snapshot_every: parts.snapshot_every,
            sink: parts.sink,
            enabled: parts.enabled,
            modes: Modes::default(),
            spreads: HashMap::new(),
            spread_fills: parts.spread_fills,
            evidence: venue::Evidence::default(),
            in_flight: HashMap::new(),
            crash_unknown: HashSet::new(),
            client_ids: client_ids::ClientIds::new(),
            auction: HashSet::new(),
            rulebook: Vec::new(),
            admission_closed: None,
            hold_halted: BTreeMap::new(),
            announcing: false,
            startup_sleep: Box::new(|ms| std::thread::sleep(std::time::Duration::from_millis(ms))),
            carry: durable::Carry::default(),
            unannounced: false,
            failed_cuts: 0,
            last_cut_error: None,
            venue_halt_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn venue_halt_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.venue_halt_flag)
    }

    fn store_venue_halt(&self) {
        self.venue_halt_flag
            .store(self.modes.venue_halted, Ordering::SeqCst);
    }

    pub fn spread_instruments(&self) -> Vec<&SpreadInstrument> {
        let mut ids: Vec<&String> = self.spreads.keys().collect();
        ids.sort_by(|a, b| js_sort_cmp(a, b));
        ids.into_iter()
            .filter_map(|id| self.spreads.get(id))
            .collect()
    }

    pub fn spread_instrument(&self, spread_id: &str) -> Option<&SpreadInstrument> {
        self.spreads.get(spread_id)
    }

    /// The spread book to `limit` levels, or none when the spread is not listed. A listed spread with no orders is an
    /// empty book, not a refusal.
    pub fn spread_book(&self, spread_id: &str, limit: usize) -> Option<SpreadBookView> {
        let instrument = self.spreads.get(spread_id)?.clone();
        let book = self.books.get(spread_id);
        let (bids, asks, sequence) = book.map_or((Vec::new(), Vec::new(), 0), |b| b.depth(limit));
        Some(SpreadBookView {
            instrument,
            bids,
            asks,
            sequence,
            best_bid: book.and_then(OrderBook::best_bid),
            best_ask: book.and_then(OrderBook::best_ask),
            last_price: book.and_then(OrderBook::last_price),
        })
    }

    pub fn list_spread(
        &mut self,
        input: &SpreadListingInput,
        operator_id: Option<&str>,
        confirm_operator_id: Option<&str>,
    ) -> Result<SpreadListResult, EngineError> {
        let spread_id = input
            .spread_id
            .as_deref()
            .map_or("", service_kit::schema::js_trim)
            .to_owned();
        if let Some(r) = dual_control_refuse(operator_id, confirm_operator_id) {
            return Ok(SpreadListResult::refused(&spread_id, r));
        }
        let instrument = match read_spread_listing(input) {
            Ok(i) => i,
            Err(r) => return Ok(SpreadListResult::refused(&spread_id, r)),
        };
        let id = instrument.spread_id.clone();
        if let Some(listed) = self.spreads.get(&id) {
            if spread_identity(listed) == spread_identity(&instrument) {
                return Ok(SpreadListResult {
                    accepted: true,
                    spread_id: id,
                    instrument: Some(listed.clone()),
                    already_listed: true,
                    rejected: None,
                });
            }
            return Ok(SpreadListResult::refused(
                &id,
                Reject::new(
                    "spread_listing_conflict",
                    format!(
                        "{id} is already listed with a different definition; list the change under a new id"
                    ),
                ),
            ));
        }
        if self.books.contains_key(&id)
            || self.modes.listed.contains(&id)
            || self.modes.prelaunch.contains(&id)
        {
            return Ok(SpreadListResult::refused(
                &id,
                Reject::new(
                    "spread_id_collides",
                    format!("{id} is already an outright market"),
                ),
            ));
        }
        if let Some(nested) = instrument
            .legs
            .iter()
            .find(|l| self.spreads.contains_key(&l.symbol))
        {
            return Ok(SpreadListResult::refused(
                &id,
                Reject::new(
                    "spread_legs_invalid",
                    format!("leg {} is itself a spread", nested.symbol),
                ),
            ));
        }
        let operator = read_operator_id(operator_id).unwrap_or_default();
        let confirm = read_operator_id(confirm_operator_id);
        let at = self.now_iso((self.clock)());
        let mut record = vec![
            ("kind".to_owned(), Json::str("spread_list")),
            ("marketId".to_owned(), Json::str(id.clone())),
            ("at".to_owned(), Json::str(at)),
            ("operatorId".to_owned(), Json::str(operator)),
        ];
        if let Some(c) = confirm {
            record.push(("confirmOperatorId".to_owned(), Json::str(c)));
        }
        record.push(("instrument".to_owned(), spread_json(&instrument)));
        self.append(Json::Object(record))?;
        self.spreads.insert(id.clone(), instrument.clone());
        Ok(SpreadListResult {
            accepted: true,
            spread_id: id,
            instrument: Some(instrument),
            already_listed: false,
            rejected: None,
        })
    }

    pub fn submit_spread(
        &mut self,
        spread_id: &str,
        input: &SpreadOrderInput,
        lifecycle_proof: Option<&Json>,
    ) -> Result<SubmitResult, EngineError> {
        let Some(instrument) = self.spreads.get(spread_id).cloned() else {
            return Ok(SubmitResult::refused(Reject::new(
                "spread_unlisted",
                format!("no spread instrument {spread_id} is listed"),
            )));
        };
        let mut order = EngineOrder::new(
            input.order_id.clone(),
            input.account_id.clone(),
            OrderType::Limit,
            input.side,
            input.qty,
            Some(input.price),
            input.tif,
        );
        order.client_order_id = input.client_order_id.clone().filter(|s| !s.is_empty());
        order.environment = input.environment.clone().filter(|s| !s.is_empty());
        order.session_id = input.session_id.clone().filter(|s| !s.is_empty());
        order.spread = Some(SpreadTerms {
            instrument,
            anchor_reference: input.anchor_reference,
        });
        self.submit(spread_id, &order, lifecycle_proof)
    }

    fn spread_admission_refuse(
        &self,
        market_id: &str,
        order: &EngineOrder,
        now: Option<i64>,
    ) -> Option<Reject> {
        let book = self.books.get(market_id);
        let listed = self.spreads.get(market_id);
        let Some(terms) = &order.spread else {
            return (listed.is_some() || book.is_some_and(OrderBook::is_spread_book))
                .then(|| outright_on_spread_refuse(market_id));
        };
        let Some(listed) = listed else {
            return Some(Reject::new(
                "spread_unlisted",
                format!("no spread instrument {market_id} is listed"),
            ));
        };
        if spread_identity(&terms.instrument) != spread_identity(listed) {
            return Some(Reject::new(
                "spread_identity_disagrees",
                format!("the order does not carry the {market_id} listing"),
            ));
        }
        if !self.spread_fills {
            return Some(Reject::new(
                "spread_fill_event_unwired",
                "no spread fill event subject is declared yet; a spread fill nobody announces would strand the maker hold",
            ));
        }
        for leg in &listed.legs {
            if let Some(closed) = self.leg_closed_reason(&leg.symbol) {
                return Some(Reject::new(
                    "spread_leg_unavailable",
                    format!(
                        "leg {} is {closed} here; the whole spread refuses",
                        leg.symbol
                    ),
                ));
            }
        }
        spread_order_refuse(book, market_id, order, now)
    }

    fn leg_closed_reason(&self, symbol: &str) -> Option<&'static str> {
        let m = &self.modes;
        if self.hold_halted.contains_key(symbol) {
            Some("held closed")
        } else if m.maintenance.contains(symbol) {
            Some("in maintenance")
        } else if m.halted.contains(symbol) {
            Some("halted")
        } else if m.expired.contains(symbol) {
            Some("expired")
        } else if m.delisted.contains(symbol) {
            Some("delisted")
        } else if m.prelaunch.contains(symbol) {
            Some("in prelaunch")
        } else {
            None
        }
    }

    #[must_use]
    pub fn with_startup_sleep(mut self, sleep: Box<dyn FnMut(u64) + Send>) -> MatchingEngine {
        self.startup_sleep = sleep;
        self
    }

    pub fn journal(&self) -> &dyn EngineJournal {
        self.journal.as_ref()
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled
    }

    pub fn existing_book(&self, market_id: &str) -> Option<&OrderBook> {
        self.books.get(market_id)
    }

    pub fn has_market(&self, market_id: &str) -> bool {
        self.books.contains_key(market_id)
    }

    pub fn is_listed(&self, market_id: &str) -> bool {
        self.modes.listed.contains(market_id)
            && !self.modes.expired.contains(market_id)
            && !self.modes.delisted.contains(market_id)
    }

    pub fn markets(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.books.keys().cloned().collect();
        for id in &self.modes.listed {
            if self.is_listed(id) && !self.books.contains_key(id) {
                ids.push(id.clone());
            }
        }
        ids.sort_by(|a, b| js_sort_cmp(a, b));
        ids
    }

    pub fn flags(&self, market_id: &str) -> Flags {
        Flags {
            venue_halted: self.modes.venue_halted,
            halted: self.modes.halted.contains(market_id),
            prelaunch: self.modes.prelaunch.contains(market_id),
            expired: self.modes.expired.contains(market_id),
            delisted: self.modes.delisted.contains(market_id),
            reduce_only: self.modes.reduce_only.contains(market_id),
            post_only: self.modes.post_only.contains(market_id),
        }
    }

    pub fn halted_since(&self, market_id: &str) -> Option<String> {
        if !self.modes.halted.contains(market_id) {
            return None;
        }
        self.modes.halted_since.get(market_id).cloned().flatten()
    }

    pub fn venue_halted_since(&self) -> Option<String> {
        if self.modes.venue_halted {
            self.modes.venue_halted_at.clone()
        } else {
            None
        }
    }

    pub fn is_session_dead(&self, session_id: &str) -> bool {
        self.modes.dead_sessions.contains(session_id)
    }

    pub fn is_split_brain(&self) -> bool {
        self.modes.split_brain
    }

    pub fn depth(&self, market_id: &str, limit: usize) -> Option<Depth> {
        if let Some(book) = self.books.get(market_id) {
            let (bids, asks, sequence) = book.depth(limit);
            return Some(Depth {
                bids,
                asks,
                sequence,
            });
        }
        self.is_listed(market_id).then(|| Depth {
            bids: Vec::new(),
            asks: Vec::new(),
            sequence: 0,
        })
    }

    pub fn l3_queue(&self, market_id: &str) -> L3Queue {
        match self.books.get(market_id) {
            None => L3Queue {
                market_id: market_id.to_owned(),
                sequence: 0,
                bids: Vec::new(),
                asks: Vec::new(),
            },
            Some(book) => L3Queue {
                market_id: market_id.to_owned(),
                sequence: book.current_sequence(),
                bids: book.queue(Side::Buy),
                asks: book.queue(Side::Sell),
            },
        }
    }

    pub fn resting_orders(&self, market_id: Option<&str>) -> Vec<EngineLiveOrder> {
        let mut live: Vec<EngineLiveOrder> = self
            .books
            .iter()
            .filter(|(id, _)| market_id.is_none_or(|m| m == id.as_str()))
            .flat_map(|(id, book)| {
                book.live_orders()
                    .into_iter()
                    .map(move |o| EngineLiveOrder {
                        market_id: id.clone(),
                        order_id: o.order_id,
                        account_id: o.account_id,
                        kind: o.kind,
                        side: o.side,
                        price: o.price,
                        remaining: o.remaining,
                        sequence: o.sequence,
                        version: o.version,
                    })
            })
            .collect();
        live.sort_by(|a, b| {
            if a.market_id == b.market_id {
                a.sequence.cmp(&b.sequence)
            } else {
                js_sort_cmp(&a.market_id, &b.market_id)
            }
        });
        live
    }

    pub fn resting_order_count(&self) -> usize {
        self.books.values().map(|b| b.live_orders().len()).sum()
    }

    pub fn net_position(&self, market_id: &str, account_id: &str) -> Amount {
        self.books
            .get(market_id)
            .map_or(Amount::ZERO, |b| b.net_position(account_id))
    }

    pub fn snapshot(&self) -> EngineSnapshot<Json> {
        EngineSnapshot::of(
            self.books
                .iter()
                .map(|(id, b)| (id.clone(), b.to_state()))
                .collect(),
            self.journal.len(),
            self.modes.dead_sessions.iter().cloned(),
        )
    }

    pub fn cold_view(&self) -> Json {
        let set = |s: &HashSet<String>| {
            let mut ids: Vec<&String> = s.iter().collect();
            ids.sort_by(|a, b| js_sort_cmp(a, b));
            Json::Array(ids.into_iter().cloned().map(Json::String).collect())
        };
        let m = &self.modes;
        let mut since: Vec<(&String, &Option<String>)> = m.halted_since.iter().collect();
        since.sort_by(|a, b| js_sort_cmp(a.0, b.0));
        let mut in_flight: Vec<(&String, &InFlight)> = self.in_flight.iter().collect();
        in_flight.sort_by(|a, b| js_sort_cmp(a.0, b.0));
        let mut claims: Vec<&client_ids::ClientIdKey> = self.client_ids.iter().collect();
        claims.sort();
        Json::obj([
            (
                "snapshot",
                durable::write(self.journal.len(), &self.books, &self.carry),
            ),
            (
                "modes",
                Json::obj([
                    ("halted", set(&m.halted)),
                    (
                        "haltedSince",
                        Json::Array(
                            since
                                .into_iter()
                                .map(|(k, v)| {
                                    Json::Array(vec![
                                        Json::str(k.clone()),
                                        v.clone().map_or(Json::Null, Json::String),
                                    ])
                                })
                                .collect(),
                        ),
                    ),
                    ("maintenance", set(&m.maintenance)),
                    ("venueHalted", Json::Bool(m.venue_halted)),
                    (
                        "venueHaltedAt",
                        m.venue_halted_at.clone().map_or(Json::Null, Json::String),
                    ),
                    ("reduceOnly", set(&m.reduce_only)),
                    ("postOnly", set(&m.post_only)),
                    ("prelaunch", set(&m.prelaunch)),
                    ("listed", set(&m.listed)),
                    ("expired", set(&m.expired)),
                    ("delisted", set(&m.delisted)),
                    ("deadSessions", set(&m.dead_sessions)),
                    ("splitBrain", Json::Bool(m.split_brain)),
                ]),
            ),
            (
                "spreads",
                Json::Array(
                    self.spread_instruments()
                        .into_iter()
                        .map(spread_json)
                        .collect(),
                ),
            ),
            ("evidence", self.evidence.view()),
            (
                "inFlight",
                Json::Array(
                    in_flight
                        .into_iter()
                        .map(|(id, status)| {
                            Json::Array(vec![
                                Json::str(id.clone()),
                                Json::str(match status {
                                    InFlight::Open => "open",
                                    InFlight::Unknown => "unknown",
                                }),
                            ])
                        })
                        .collect(),
                ),
            ),
            ("crashUnknown", set(&self.crash_unknown)),
            (
                "rulebook",
                Json::Array(self.rulebook.iter().map(Version::record).collect()),
            ),
            (
                "clientIds",
                Json::Array(
                    claims
                        .into_iter()
                        .map(|(a, e, c)| {
                            Json::Array(vec![
                                Json::str(a.clone()),
                                Json::str(e.clone()),
                                Json::str(c.clone()),
                            ])
                        })
                        .collect(),
                ),
            ),
        ])
    }

    pub fn serialize(&self) -> String {
        let mut ids: Vec<&String> = self.books.keys().collect();
        ids.sort_by(|a, b| js_sort_cmp(a, b));
        Json::Array(
            ids.into_iter()
                .filter_map(|id| self.books.get(id))
                .map(OrderBook::to_state)
                .collect(),
        )
        .compact()
    }

    fn now_iso(&self, at: i64) -> String {
        Instant(at).iso()
    }

    fn expiry_now(&self) -> Option<i64> {
        self.expiry_clock.then(|| (self.clock)())
    }

    fn book_mut(&mut self, market_id: &str) -> &mut OrderBook {
        self.books
            .entry(market_id.to_owned())
            .or_insert_with(|| OrderBook::new(market_id))
    }

    pub fn rulebook_view(&self) -> Json {
        rulebook::published_view(&self.rulebook, (self.clock)())
    }

    pub fn rulebook_history(&self) -> Json {
        rulebook::history_view(&self.rulebook, (self.clock)())
    }

    pub fn rulebook_history_of(&self, version: &str) -> Json {
        rulebook::history_of(&self.rulebook, version, (self.clock)())
    }

    pub fn rulebook_precheck(&self, draft: &Draft) -> Precheck {
        if let Some(existing) = self.rulebook.iter().find(|v| v.version == draft.version) {
            return if existing.digest == draft.digest {
                Precheck::Same
            } else {
                Precheck::Refused(rulebook::immutable_refuse(&draft.version))
            };
        }
        match rulebook::effective_past(draft, (self.clock)()) {
            Some(r) => Precheck::Refused(r),
            None => Precheck::New,
        }
    }

    pub fn publish_rulebook(
        &mut self,
        draft: &Draft,
        operator_id: &str,
        confirm_operator_id: &str,
        approval_id: &str,
    ) -> Result<RulebookPublish, EngineError> {
        if let Some(rejected) = dual_control_refuse(Some(operator_id), Some(confirm_operator_id)) {
            return Ok(RulebookPublish::Refused(rejected));
        }
        if let Some(existing) = self.rulebook.iter().find(|v| v.version == draft.version) {
            return Ok(if existing.digest == draft.digest {
                RulebookPublish::Published { already: true }
            } else {
                RulebookPublish::Refused(rulebook::immutable_refuse(&draft.version))
            });
        }
        let now = (self.clock)();
        if let Some(rejected) = rulebook::effective_past(draft, now) {
            return Ok(RulebookPublish::Refused(rejected));
        }
        let at = Instant(now).iso();
        let version = Version {
            version: draft.version.clone(),
            effective_at: draft.effective_at.clone().unwrap_or_else(|| at.clone()),
            published_at: at,
            supersedes: self.rulebook.last().map(|v| v.version.clone()),
            digest: draft.digest.clone(),
            sections: draft.sections.clone(),
            operator_id: service_kit::schema::js_trim(operator_id).to_owned(),
            confirm_operator_id: service_kit::schema::js_trim(confirm_operator_id).to_owned(),
            approval_id: approval_id.to_owned(),
        };
        self.append(version.record())?;
        self.rulebook.push(version);
        Ok(RulebookPublish::Published { already: false })
    }

    fn drop_if_never_traded(&mut self, market_id: &str) {
        if self
            .books
            .get(market_id)
            .is_some_and(OrderBook::is_never_printed_empty)
        {
            self.books.remove(market_id);
        }
    }

    fn append(&mut self, record: Json) -> Result<(), EngineError> {
        let record = self.journal.append(&JournalCommand(record))?;
        self.carry.observe(&record);
        Ok(())
    }

    fn emit(&mut self, events: Vec<Pending>) -> Result<(), EngineError> {
        let sent = self.emit_all(events);
        if sent.is_err() {
            self.unannounced = true;
        }
        sent
    }

    fn emit_all(&mut self, events: Vec<Pending>) -> Result<(), EngineError> {
        for e in events {
            if e.name == "spreadFilled" && !self.spread_fills {
                return Err(EngineError::Publish(format!(
                    "spread fill {} has no publisher; refusing to drop it",
                    e.key
                )));
            }
            if self.announcing {
                admission::publish_with_startup_retry(
                    &mut || self.bus.publish(e.name, &e.payload, &e.key),
                    &mut self.startup_sleep,
                )?;
            } else {
                self.bus
                    .publish(e.name, &e.payload, &e.key)
                    .map_err(EngineError::Publish)?;
            }
        }
        Ok(())
    }

    fn maybe_snapshot(&mut self) {
        let through = self.journal.len();
        if snapshot_due(through, self.snapshot_every) {
            let snapshot = self.snapshot();
            self.sink.write(snapshot);
            if !self.unannounced {
                let state = durable::write(through, &self.books, &self.carry);
                if let Err(e) = self.journal.compact(&state, through) {
                    self.failed_cuts = self.failed_cuts.saturating_add(1);
                    self.last_cut_error = Some(e.to_string());
                }
            }
        }
    }

    pub fn failed_cuts(&self) -> (u64, Option<&str>) {
        (self.failed_cuts, self.last_cut_error.as_deref())
    }

    fn begin_in_flight(
        &mut self,
        market_id: &str,
        order_id: &str,
        mutation: &str,
        at: &str,
    ) -> Result<(), EngineError> {
        let Some(remaining) = self
            .resting_orders(Some(market_id))
            .into_iter()
            .find(|o| o.order_id == order_id)
            .map(|o| o.remaining)
        else {
            return Ok(());
        };
        self.append(Json::obj([
            ("kind", Json::str("in_flight")),
            ("marketId", Json::str(market_id)),
            ("at", Json::str(at)),
            ("orderId", Json::str(order_id)),
            ("mutation", Json::str(mutation)),
            ("inFlight", Json::Bool(true)),
            ("qty", Json::str(format_amount(remaining))),
        ]))?;
        self.in_flight.insert(order_id.to_owned(), InFlight::Open);
        Ok(())
    }

    fn in_flight_refusal(&self, order_id: &str) -> Option<Reject> {
        self.in_flight
            .get(order_id)
            .map(|s| in_flight_reject(order_id, *s))
    }

    fn crash_refusal(&self, order_id: &str) -> Option<Reject> {
        self.crash_unknown
            .contains(order_id)
            .then(|| in_flight_reject(order_id, InFlight::Unknown))
    }

    pub fn submit(
        &mut self,
        market_id: &str,
        order: &EngineOrder,
        lifecycle_proof: Option<&Json>,
    ) -> Result<SubmitResult, EngineError> {
        let result = self.submit_order(market_id, order, lifecycle_proof)?;
        self.keep_cases(market_id, &result.surveillance_cases);
        Ok(result)
    }

    fn submit_order(
        &mut self,
        market_id: &str,
        order: &EngineOrder,
        lifecycle_proof: Option<&Json>,
    ) -> Result<SubmitResult, EngineError> {
        let id = order.order_id.as_str();
        if order.mmp.wants_sidecar() {
            return Ok(SubmitResult::refused(refused(
                "mmp_sidecar_refused",
                "sidecar MM / vendor MM / off-engine margin is refused; MMP law stays in-repo"
                    .to_owned(),
            )));
        }
        if order.mmp.wants_mmp() {
            return Ok(SubmitResult::refused(mmp_unpublished()));
        }
        if let Some(r) = self.crash_refusal(id) {
            return Ok(SubmitResult::refused(r));
        }
        let Some(claim) = client_ids::key_of(order) else {
            return self.submit_unclaimed(market_id, order, lifecycle_proof);
        };
        if self.client_ids.contains(&claim) {
            return Ok(SubmitResult::refused(client_ids::reuse_refuse()));
        }
        self.client_ids.insert(claim.clone());
        let result = self.submit_unclaimed(market_id, order, lifecycle_proof);
        if result.as_ref().is_ok_and(client_ids::releases) {
            self.client_ids.remove(&claim);
        }
        result
    }

    fn submit_unclaimed(
        &mut self,
        market_id: &str,
        order: &EngineOrder,
        lifecycle_proof: Option<&Json>,
    ) -> Result<SubmitResult, EngineError> {
        let id = order.order_id.as_str();
        if self.auction.contains(market_id) {
            return Ok(SubmitResult::refused(liquidity::uncross_submit_refuse(id)));
        }
        if self.modes.split_brain {
            return Ok(SubmitResult::refused(split_brain(id)));
        }
        if !self.enabled {
            return Ok(SubmitResult::refused(disabled(id)));
        }
        if let Some(r) = self.admission_refusal(market_id, id) {
            return Ok(SubmitResult::refused(r));
        }
        if let Some(r) = mode_refusal(&self.modes, market_id, id) {
            return Ok(SubmitResult::refused(r));
        }
        let m = market_id;
        if self.modes.reduce_only.contains(m)
            && self.books.get(m).is_none_or(|b| {
                b.would_open_or_increase(&order.account_id, order.side, order.qty, Some(id))
            })
        {
            return Ok(SubmitResult::refused(refused(
                "market_reduce_only",
                format!("market {m} is reduce-only — order {id} would open or increase"),
            )));
        }
        if self.modes.post_only.contains(m) && order.tif != Tif::Po {
            return Ok(SubmitResult::refused(refused(
                "market_post_only",
                format!("market {m} is post-only — order {id} is not post-only"),
            )));
        }
        if let Some(session) = read_session_id(order.session_id.as_deref())
            && self.modes.dead_sessions.contains(&session)
        {
            return Ok(SubmitResult::refused(refused(
                "session_gone",
                format!("session {session} is gone — order {id} not processed"),
            )));
        }
        if let Some(r) = self.in_flight_refusal(id) {
            return Ok(SubmitResult::refused(r));
        }
        if let Some(book) = self.books.get_mut(m)
            && book.has_accepted(id)
        {
            // A retry of an accepted id is refused and never journalled, so it reads no clock: on the clock its submit
            // would expire due orders and options with no record and no event, and a replay would bring them back
            // (#10361). They leave at the next journalled input or the expiry sweep.
            return Ok(book.submit(order, None));
        }
        let expiry_now = self.expiry_now();
        if let Some(r) = self.spread_admission_refuse(m, order, expiry_now) {
            return Ok(SubmitResult::refused(r));
        }
        if order.tif.expires() && expiry_now.is_none() {
            return Ok(SubmitResult::refused(refused(
                "engine_clock_missing",
                format!(
                    "GTD/GTT expires on the engine clock; refuse when that clock is missing — order {id} not journalled"
                ),
            )));
        }
        let at = self.now_iso(expiry_now.unwrap_or_else(|| (self.clock)()));
        self.append(Json::obj([
            ("kind", Json::str("submit")),
            ("marketId", Json::str(m)),
            ("at", Json::str(at.clone())),
            ("order", to_wire(order, lifecycle_proof)),
        ]))?;
        let result = self.book_mut(m).submit(order, expiry_now);
        if let Some(fill) = unpriced_spread_fill(order, &result) {
            self.unannounced = true;
            return Err(EngineError::Invariant(format!(
                "spread leg invariant broken on {}",
                fill.sequence
            )));
        }
        self.drop_if_never_traded(m);
        let events = events_for_submit(m, id, &result, &at);
        self.emit(events)?;
        self.maybe_snapshot();
        Ok(result)
    }

    pub fn cancel(
        &mut self,
        market_id: &str,
        order_id: &str,
        reason: CancelReason,
    ) -> Result<CancelResult, EngineError> {
        if let Some(r) = self.crash_refusal(order_id) {
            return Ok(CancelResult {
                rejected: Some(r),
                ..CancelResult::missing(order_id)
            });
        }
        if self.modes.maintenance.contains(market_id) {
            return Ok(CancelResult {
                rejected: Some(refused(
                    "market_maintenance",
                    format!(
                        "market {market_id} is in maintenance — cancels are refused and the resting order stays"
                    ),
                )),
                ..CancelResult::missing(order_id)
            });
        }
        if let Some(r) = self.in_flight_refusal(order_id) {
            return Ok(CancelResult {
                rejected: Some(r),
                ..CancelResult::missing(order_id)
            });
        }
        if !self.books.contains_key(market_id) {
            return Ok(CancelResult::missing(order_id));
        }
        let at = self.now_iso((self.clock)());
        self.begin_in_flight(market_id, order_id, "cancel", &at)?;
        let mut record: Vec<(String, Json)> = vec![
            ("kind".into(), Json::str("cancel")),
            ("marketId".into(), Json::str(market_id)),
            ("at".into(), Json::str(at)),
            ("orderId".into(), Json::str(order_id)),
        ];
        if reason != CancelReason::Requested {
            record.push(("reason".into(), Json::str(reason.as_str())));
        }
        self.append(Json::Object(record))?;
        let result = self.book_mut(market_id).cancel(order_id, reason);
        self.in_flight.remove(order_id);
        if let Some(c) = &result.cancellation {
            self.emit(vec![cancelled_event(market_id, c)])?;
        }
        self.maybe_snapshot();
        Ok(result)
    }

    pub fn mass_cancel(
        &mut self,
        market_id: &str,
        account_id: &str,
        session_id: Option<&str>,
        side: Option<Side>,
    ) -> Result<MassCancelResult, EngineError> {
        if let Some(r) = mass_cancel_session_refuse(read_session_id(session_id).as_deref()) {
            return Ok(MassCancelResult {
                accepted: false,
                account_id: account_id.to_owned(),
                cancellations: Vec::new(),
                failed: Vec::new(),
                rejected: Some(r),
            });
        }
        let Some(book) = self.books.get(market_id) else {
            return Ok(MassCancelResult {
                accepted: true,
                account_id: account_id.to_owned(),
                cancellations: Vec::new(),
                failed: Vec::new(),
                rejected: None,
            });
        };
        let ids = book.owned_order_ids(account_id, side);
        let at = self.now_iso((self.clock)());
        let mut record: Vec<(String, Json)> = vec![
            ("kind".into(), Json::str("mass_cancel")),
            ("marketId".into(), Json::str(market_id)),
            ("at".into(), Json::str(at)),
            ("accountId".into(), Json::str(account_id)),
        ];
        if let Some(s) = side {
            record.push(("side".into(), Json::str(s.as_str())));
        }
        self.append(Json::Object(record))?;
        let mut cancellations = Vec::new();
        let mut failed = Vec::new();
        for id in ids {
            let r = self.cancel(market_id, &id, CancelReason::Requested)?;
            match (r.cancelled, r.cancellation) {
                (true, Some(c)) => cancellations.push(c),
                _ => failed.push((
                    id,
                    r.rejected
                        .map_or_else(|| "cancel_failed".to_owned(), |rj| rj.message),
                )),
            }
        }
        self.drop_if_never_traded(market_id);
        Ok(MassCancelResult {
            accepted: true,
            account_id: account_id.to_owned(),
            cancellations,
            failed,
            rejected: None,
        })
    }

    fn amend_refusal(&self, market_id: &str, cmd: &EngineAmend) -> Option<AmendResult> {
        let id = cmd.order_id.as_str();
        if !self.enabled {
            return Some(AmendResult::refused(id, disabled(id)));
        }
        if self.spreads.contains_key(market_id)
            || self
                .books
                .get(market_id)
                .is_some_and(OrderBook::is_spread_book)
        {
            return Some(AmendResult::refused(id, spread_amend_refuse()));
        }
        if let Some(r) = self.admission_refusal(market_id, id) {
            return Some(AmendResult::refused(id, r));
        }
        if let Some(r) = mode_refusal(&self.modes, market_id, id) {
            return Some(AmendResult::refused(id, r));
        }
        let book = self.books.get(market_id);
        let m = market_id;
        if self.modes.reduce_only.contains(m)
            && let Some(b) = book
            && let Some((account, side, live_qty)) = b.live_identity(id)
        {
            let qty = cmd.qty.unwrap_or(live_qty);
            if b.would_open_or_increase(&account, side, qty, Some(id)) {
                return Some(AmendResult::refused(
                    id,
                    refused(
                        "market_reduce_only",
                        format!("market {m} is reduce-only — order {id} would open or increase"),
                    ),
                ));
            }
        }
        if self.modes.post_only.contains(m)
            && let Some(live) = book.and_then(|b| b.amend_target(id).map(|t| (b, t)))
        {
            let (b, target) = live;
            let tif = cmd.tif.unwrap_or(target.inherited_tif);
            let detail = if tif != Tif::Po {
                Some(format!("order {id} is not post-only"))
            } else {
                let price = cmd.price.or(target.price);
                let takes = if target.kind == RestKind::Book {
                    price.is_some_and(|p| b.would_cross_limit(target.side, p))
                } else {
                    let stop = cmd.stop_price.or(target.stop_price);
                    match stop {
                        Some(s) if b.stop_would_trigger(target.side, s) => {
                            price.is_none_or(|p| b.would_cross_limit(target.side, p))
                        }
                        _ => false,
                    }
                };
                takes.then(|| format!("order {id} would take"))
            };
            if let Some(detail) = detail {
                return Some(AmendResult::refused(
                    id,
                    refused(
                        "market_post_only",
                        format!("market {m} is post-only — {detail}"),
                    ),
                ));
            }
        }
        if let Some(r) = self.in_flight_refusal(id) {
            return Some(AmendResult::refused(id, r));
        }
        if book.is_none() {
            return Some(not_live(id, m));
        }
        None
    }

    pub fn amend(
        &mut self,
        market_id: &str,
        cmd: &EngineAmend,
        lifecycle_proof: Option<&Json>,
    ) -> Result<AmendResult, EngineError> {
        if let Some(r) = self.crash_refusal(&cmd.order_id) {
            return Ok(AmendResult::refused(&cmd.order_id, r));
        }
        if self.modes.split_brain {
            return Ok(AmendResult::refused(
                &cmd.order_id,
                split_brain(&cmd.order_id),
            ));
        }
        if let Some(blocked) = self.amend_refusal(market_id, cmd) {
            return Ok(blocked);
        }
        let expiry_now = self.expiry_now();
        let at = self.now_iso(expiry_now.unwrap_or_else(|| (self.clock)()));
        self.begin_in_flight(market_id, &cmd.order_id, "amend", &at)?;
        let mut record: Vec<(String, Json)> = vec![
            ("kind".into(), Json::str("amend")),
            ("marketId".into(), Json::str(market_id)),
            ("at".into(), Json::str(at.clone())),
            ("orderId".into(), Json::str(cmd.order_id.clone())),
            ("expectedVersion".into(), seq_json(cmd.expected_version)),
            ("patch".into(), to_wire_amend(cmd)),
        ];
        if let Some(p) = lifecycle_proof {
            record.push(("lifecycleProof".into(), p.clone()));
        }
        self.append(Json::Object(record))?;
        let result = self.book_mut(market_id).amend(cmd, expiry_now);
        self.in_flight.remove(&cmd.order_id);
        self.drop_if_never_traded(market_id);
        let events = events_for_amend(market_id, &result, &at);
        self.emit(events)?;
        self.maybe_snapshot();
        Ok(result)
    }

    pub fn close_position(
        &mut self,
        market_id: &str,
        order_id: &str,
        account_id: &str,
        lifecycle_proof: Option<&Json>,
    ) -> Result<SubmitResult, EngineError> {
        if !self.enabled {
            return Ok(SubmitResult::refused(disabled(order_id)));
        }
        let net = self.net_position(market_id, account_id);
        if net == Amount::ZERO {
            return Ok(position_flat());
        }
        let long = net > Amount::ZERO;
        let mut order = EngineOrder::new(
            order_id,
            account_id,
            OrderType::Market,
            if long { Side::Sell } else { Side::Buy },
            if long { net } else { -net },
            None,
            Tif::Ioc,
        );
        order.reduce_only = true;
        self.submit(market_id, &order, lifecycle_proof)
    }

    pub fn mark_trailing_stops(
        &mut self,
        market_id: &str,
        mark: &str,
    ) -> Result<MarkResult, EngineError> {
        let parsed = is_mark_text(mark)
            .then(|| parse_amount(mark).ok())
            .flatten();
        let refuse = |r: Reject| MarkResult {
            accepted: false,
            applied: false,
            rejected: Some(r),
        };
        if let Some(r) = mark_refuse(parsed) {
            return Ok(refuse(r));
        }
        let id = "trailing-mark";
        if !self.enabled {
            return Ok(refuse(disabled(id)));
        }
        if let Some(r) = self.admission_refusal(market_id, id) {
            return Ok(refuse(r));
        }
        if let Some(r) = mode_refusal(&self.modes, market_id, id) {
            return Ok(refuse(r));
        }
        let Some(book) = self.books.get_mut(market_id) else {
            return Ok(MarkResult {
                accepted: true,
                applied: false,
                rejected: None,
            });
        };
        let walked = book.apply_mark(parsed);
        if let Some(r) = walked.refused {
            return Ok(refuse(r));
        }
        if walked.changed {
            let at = self.now_iso((self.clock)());
            self.append(Json::obj([
                ("kind", Json::str("mark")),
                ("marketId", Json::str(market_id)),
                ("at", Json::str(at.clone())),
                ("mark", Json::str(mark)),
            ]))?;
            let events: Vec<Pending> = walked
                .amended
                .iter()
                .flat_map(|r| events_for_amend(market_id, r, &at))
                .collect();
            self.emit(events)?;
        }
        Ok(MarkResult {
            accepted: true,
            applied: walked.changed,
            rejected: None,
        })
    }

    pub fn recover(&mut self) -> Result<Recovered, EngineError> {
        let records: Vec<JournalRecord> = self.journal.read()?;
        let mut into = Rebuild::default();
        let mut carry = durable::Carry::default();
        let restored = match self.journal.snapshot()? {
            Some(snapshot) => {
                let restored = durable::read(&snapshot).map_err(EngineError::Replay)?;
                if restored.journal_seq + records.len() != self.journal.len() {
                    return Err(EngineError::Replay(format!(
                        "the snapshot at {} and {} records after it do not make the journal's {}",
                        restored.journal_seq,
                        records.len(),
                        self.journal.len()
                    )));
                }
                into.books = restored.books;
                carry = restored.carry;
                true
            }
            None => false,
        };
        for r in &records {
            carry.observe(r);
        }
        let control = carry.records();
        let mut spreads: HashMap<String, SpreadInstrument> = HashMap::new();
        for r in control.iter().filter(|r| r.kind() == Some("spread_list")) {
            let id = js_string(r.field("marketId"));
            if spreads.contains_key(&id) {
                continue;
            }
            let instrument = r
                .field("instrument")
                .ok_or_else(|| {
                    EngineError::Replay(format!("spread {id} is listed without an instrument"))
                })
                .and_then(|i| {
                    spread_from_json(i).map_err(|e| EngineError::Replay(e.to_string()))
                })?;
            spreads.insert(id, instrument);
        }
        if restored {
            replay_after(carry.dead_sessions(), &records, &mut into)
        } else {
            replay_journal(&records, &mut into)
        }
        .map_err(|e| EngineError::Replay(e.to_string()))?;
        if let Some(e) = into.error {
            let WireError::Malformed(why) = e;
            return Err(EngineError::Replay(why));
        }
        self.books = into.books;
        self.modes = replay_modes(&control);
        self.store_venue_halt();
        self.spreads = spreads;
        self.evidence = venue::Evidence::from_journal(&control);
        for market in self.markets() {
            let cases = self
                .books
                .get(&market)
                .map(|b| b.open_surveillance_cases().to_vec())
                .unwrap_or_default();
            self.evidence.keep_all(&cases);
        }
        let open = replay_in_flight(&control);
        self.in_flight = open
            .iter()
            .map(|id| (id.clone(), InFlight::Unknown))
            .collect();
        self.crash_unknown = open
            .into_iter()
            .filter(|id| carry.in_flight_true(id))
            .collect();
        self.rulebook.clear();
        for r in control
            .iter()
            .filter(|r| r.kind() == Some("rulebook_version"))
        {
            let v = Version::from_record(r);
            if !self.rulebook.iter().any(|p| p.version == v.version) {
                self.rulebook.push(v);
            }
        }
        self.client_ids.extend(carry.claims().iter().cloned());
        self.carry = carry;
        self.unannounced = false;
        self.admission_closed = None;
        self.hold_halted.clear();
        self.announcing = true;
        let mut announced: Vec<Pending> = Vec::new();
        for (market, at, fill) in &into.fills {
            announced.push(fill_event(market, fill, at));
        }
        for (market, c) in into.hold_cancels.iter().chain(&into.cancels) {
            announced.push(cancelled_event(market, c));
        }
        for (market, at, order_id, sequence, t) in &into.triggers {
            announced.push(triggered_event(market, order_id, *sequence, t, at));
        }
        announced.sort_by_key(|e| e.sequence);
        self.emit(announced)?;
        Ok(Recovered {
            records: records.len(),
            markets: self.books.len(),
        })
    }
}

fn unpriced_spread_fill<'a>(order: &EngineOrder, result: &'a SubmitResult) -> Option<&'a Fill> {
    order.spread.as_ref()?;
    result.fills.iter().find(|f| f.legs.is_none())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Precheck {
    New,
    Same,
    Refused(Reject),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RulebookPublish {
    Published { already: bool },
    Refused(Reject),
}

fn is_mark_text(mark: &str) -> bool {
    let (whole, frac) = match mark.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (mark, None),
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    digits(whole) && frac.is_none_or(|f| digits(f) && f.len() <= 18)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarkResult {
    pub accepted: bool,
    pub applied: bool,
    pub rejected: Option<Reject>,
}

impl MarkResult {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("accepted", Json::Bool(self.accepted)),
            ("applied", Json::Bool(self.applied)),
            ("rejected", reject_or_null(self.rejected.as_ref())),
        ])
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Recovered {
    pub records: usize,
    pub markets: usize,
}

fn events_for_submit(
    market_id: &str,
    order_id: &str,
    result: &SubmitResult,
    at: &str,
) -> Vec<Pending> {
    let mut events = Vec::new();
    if let (true, Some(sequence)) = (result.accepted, result.sequence) {
        events.push(Pending {
            sequence,
            name: "orderAccepted",
            payload: Json::obj([
                ("orderId", Json::str(order_id)),
                ("marketId", Json::str(market_id)),
                ("sequence", seq_json(sequence)),
            ]),
            key: format!("matching.order.accepted:{market_id}:{order_id}"),
        });
    }
    let collect = |events: &mut Vec<Pending>, fills: &[Fill], cancels: &[CancelledRef]| {
        events.extend(fills.iter().map(|f| fill_event(market_id, f, at)));
        events.extend(cancels.iter().map(|c| cancelled_event(market_id, c)));
    };
    collect(&mut events, &result.fills, &result.cancellations);
    for t in &result.triggered {
        if let Some(fact) = &t.trigger {
            events.push(triggered_event(
                market_id,
                &t.order_id,
                t.sequence,
                fact,
                at,
            ));
        }
        collect(&mut events, &t.fills, &t.cancellations);
    }
    events.sort_by_key(|e| e.sequence);
    events
}

fn events_for_amend(market_id: &str, result: &AmendResult, at: &str) -> Vec<Pending> {
    let mut events = Vec::new();
    events.extend(
        result
            .cancellations
            .iter()
            .map(|c| cancelled_event(market_id, c)),
    );
    events.extend(result.fills.iter().map(|f| fill_event(market_id, f, at)));
    for t in &result.triggered {
        if let Some(fact) = &t.trigger {
            events.push(triggered_event(
                market_id,
                &t.order_id,
                t.sequence,
                fact,
                at,
            ));
        }
        events.extend(t.fills.iter().map(|f| fill_event(market_id, f, at)));
        events.extend(
            t.cancellations
                .iter()
                .map(|c| cancelled_event(market_id, c)),
        );
    }
    let mut seen = HashSet::new();
    events.retain(|e| seen.insert(e.key.clone()));
    events.sort_by_key(|e| e.sequence);
    events
}

fn replay_in_flight(records: &[JournalRecord]) -> Vec<String> {
    let mut open: Vec<String> = Vec::new();
    for r in records {
        let id = match r.field("orderId") {
            Some(Json::String(s)) => s.clone(),
            _ => continue,
        };
        match r.kind() {
            Some("in_flight") if r.field("marketId").is_some() => {
                if !open.contains(&id) {
                    open.push(id);
                }
            }
            Some("amend" | "cancel") => open.retain(|o| *o != id),
            _ => {}
        }
    }
    open
}

fn replay_modes(records: &[JournalRecord]) -> Modes {
    let mut m = Modes::default();
    for r in records {
        let kind = r.kind().unwrap_or("");
        let at = || match r.field("at") {
            Some(Json::String(s)) if !s.is_empty() => Some(s.clone()),
            _ => None,
        };
        match kind {
            "halt_all" => {
                if !m.venue_halted {
                    m.venue_halted_at = at();
                }
                m.venue_halted = true;
            }
            "resume_all" => {
                m.venue_halted = false;
                m.venue_halted_at = None;
            }
            "split_brain" => m.split_brain = true,
            "clear_split_brain" => m.split_brain = false,
            "session_dead" => {
                if let Some(Json::String(s)) = r.field("sessionId") {
                    m.dead_sessions.insert(s.clone());
                }
            }
            _ => {}
        }
        let Some(market) = r.field("marketId") else {
            continue;
        };
        let market = js_string(Some(market));
        match kind {
            "halt" => {
                m.halted.insert(market.clone());
                m.halted_since.entry(market).or_insert_with(at);
            }
            "resume" => {
                m.halted.remove(&market);
                m.halted_since.remove(&market);
            }
            "maintenance" => {
                m.maintenance.insert(market);
            }
            "end_maintenance" => {
                m.maintenance.remove(&market);
            }
            "reduce_only" => {
                m.reduce_only.insert(market);
            }
            "resume_reduce_only" => {
                m.reduce_only.remove(&market);
            }
            "post_only" => {
                m.post_only.insert(market);
            }
            "resume_post_only" => {
                m.post_only.remove(&market);
            }
            "prelaunch" => {
                m.prelaunch.insert(market);
            }
            "open" => {
                m.prelaunch.remove(&market);
                m.listed.insert(market);
            }
            "expire" => {
                m.expired.insert(market);
            }
            "delist" => {
                m.delisted.insert(market);
            }
            _ => {}
        }
    }
    m
}

#[derive(Default)]
struct Rebuild {
    books: HashMap<String, OrderBook>,
    fills: Vec<(String, String, Fill)>,
    hold_cancels: Vec<(String, CancelledRef)>,
    cancels: Vec<(String, CancelledRef)>,
    triggers: Vec<(String, String, String, u64, TriggerFact)>,
    error: Option<WireError>,
}

impl Rebuild {
    fn drop_if_never_traded(&mut self, market_id: &str) {
        if self
            .books
            .get(market_id)
            .is_some_and(OrderBook::is_never_printed_empty)
        {
            self.books.remove(market_id);
        }
    }

    fn collect(
        &mut self,
        market_id: &str,
        at: &str,
        fills: &[Fill],
        cancels: &[CancelledRef],
        triggered: &[crate::book::types::TriggerOutcome],
    ) {
        let mut seen = HashSet::new();
        let mut add_cancel = |c: &CancelledRef| {
            if seen.insert(c.sequence) {
                self.cancels.push((market_id.to_owned(), c.clone()));
            }
        };
        cancels.iter().for_each(&mut add_cancel);
        for t in triggered {
            t.cancellations.iter().for_each(&mut add_cancel);
        }
        let mut chunk: Vec<Fill> = Vec::new();
        let mut add = |f: &Fill| {
            if !chunk.contains(f) {
                chunk.push(f.clone());
            }
        };
        fills.iter().for_each(&mut add);
        for t in triggered {
            if let Some(fact) = &t.trigger {
                self.triggers.push((
                    market_id.to_owned(),
                    at.to_owned(),
                    t.order_id.clone(),
                    t.sequence,
                    fact.clone(),
                ));
            }
            t.fills.iter().for_each(&mut add);
        }
        chunk.sort_by_key(|f| f.sequence);
        self.fills.extend(
            chunk
                .into_iter()
                .map(|f| (market_id.to_owned(), at.to_owned(), f)),
        );
    }
}

impl ReplayBooks for Rebuild {
    fn has_market(&self, market_id: &str) -> bool {
        self.error.is_none() && self.books.contains_key(market_id)
    }

    fn submit(&mut self, market_id: &str, record: &JournalRecord, clock: Option<i64>) {
        if self.error.is_some() {
            return;
        }
        let order = match record.field("order").map(from_wire) {
            Some(Ok(order)) => order,
            Some(Err(e)) => {
                self.error = Some(e);
                return;
            }
            None => {
                self.error = Some(WireError::Malformed("a submit without an order".to_owned()));
                return;
            }
        };
        let result = self
            .books
            .entry(market_id.to_owned())
            .or_insert_with(|| OrderBook::new(market_id))
            .submit(&order, clock);
        if let Some(fill) = unpriced_spread_fill(&order, &result) {
            self.error = Some(WireError::Malformed(format!(
                "spread leg invariant broken on {}",
                fill.sequence
            )));
            return;
        }
        let at = js_string(record.field("at"));
        self.collect(
            market_id,
            &at,
            &result.fills,
            &result.cancellations,
            &result.triggered,
        );
        self.drop_if_never_traded(market_id);
    }

    fn amend(&mut self, market_id: &str, record: &JournalRecord, clock: Option<i64>) {
        if self.error.is_some() {
            return;
        }
        let order_id = js_string(record.field("orderId"));
        let version = match record.field("expectedVersion") {
            Some(v) => crate::journal::record::whole(v).and_then(|n| u64::try_from(n).ok()),
            None => None,
        };
        let empty = Json::Object(Vec::new());
        let cmd = match version {
            Some(v) => from_wire_amend(&order_id, v, record.field("patch").unwrap_or(&empty)),
            None => Err(WireError::Malformed(
                "an amend without its expected version".to_owned(),
            )),
        };
        let cmd = match cmd {
            Ok(c) => c,
            Err(e) => {
                self.error = Some(e);
                return;
            }
        };
        let Some(book) = self.books.get_mut(market_id) else {
            return;
        };
        let result = book.amend(&cmd, clock);
        let at = js_string(record.field("at"));
        self.collect(
            market_id,
            &at,
            &result.fills,
            &result.cancellations,
            &result.triggered,
        );
        self.drop_if_never_traded(market_id);
    }

    fn mark(&mut self, market_id: &str, record: &JournalRecord) {
        if self.error.is_some() {
            return;
        }
        let mark = match record.field("mark") {
            Some(Json::String(m)) => match parse_amount(m) {
                Ok(a) => a,
                Err(e) => {
                    self.error = Some(WireError::Malformed(format!("a mark of {m}: {e}")));
                    return;
                }
            },
            _ => {
                self.error = Some(WireError::Malformed("a mark that is not text".to_owned()));
                return;
            }
        };
        let Some(book) = self.books.get_mut(market_id) else {
            return;
        };
        let walked = book.apply_mark(Some(mark));
        let at = js_string(record.field("at"));
        for r in &walked.amended {
            self.collect(market_id, &at, &r.fills, &r.cancellations, &r.triggered);
        }
    }

    fn mass_cancel(&mut self, market_id: &str, record: &JournalRecord) {
        if self.error.is_some() {
            return;
        }
        let account = js_string(record.field("accountId"));
        let side = match record.field("side") {
            Some(Json::String(s)) => Side::parse(s),
            _ => None,
        };
        if let Some(book) = self.books.get_mut(market_id) {
            book.cancel_account(&account, side);
        }
        self.drop_if_never_traded(market_id);
    }

    fn cancel(&mut self, market_id: &str, record: &JournalRecord, why: ReplayCancel<'_>) {
        if self.error.is_some() {
            return;
        }
        let reason = match why {
            ReplayCancel::Requested => CancelReason::Requested,
            ReplayCancel::Reason(r) => match CancelReason::parse(r) {
                Some(reason) => reason,
                None => {
                    self.error = Some(WireError::Malformed(format!("a cancel with reason {r}")));
                    return;
                }
            },
        };
        let order_id = js_string(record.field("orderId"));
        let Some(book) = self.books.get_mut(market_id) else {
            return;
        };
        let result = book.cancel(&order_id, reason);
        if reason == CancelReason::HoldUnconfirmed
            && let Some(c) = result.cancellation
        {
            self.hold_cancels.push((market_id.to_owned(), c));
        }
    }

    fn session_dead(&mut self, session_id: &Json) {
        if self.error.is_some() {
            return;
        }
        let Json::String(id) = session_id else {
            return;
        };
        let markets: Vec<String> = self.books.keys().cloned().collect();
        for market in markets {
            if let Some(book) = self.books.get_mut(&market) {
                book.cancel_session(id);
            }
            self.drop_if_never_traded(&market);
        }
    }
}

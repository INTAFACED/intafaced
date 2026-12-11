use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};

pub fn seq_json(n: u64) -> Json {
    Json::int(i64::try_from(n).unwrap_or(i64::MAX))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Side {
    Buy,
    Sell,
}

impl Side {
    pub fn as_str(self) -> &'static str {
        match self {
            Side::Buy => "buy",
            Side::Sell => "sell",
        }
    }

    pub fn parse(s: &str) -> Option<Side> {
        match s {
            "buy" => Some(Side::Buy),
            "sell" => Some(Side::Sell),
            _ => None,
        }
    }

    pub fn opposite(self) -> Side {
        match self {
            Side::Buy => Side::Sell,
            Side::Sell => Side::Buy,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OrderType {
    Limit,
    Market,
    Stop,
    StopLimit,
}

impl OrderType {
    pub fn as_str(self) -> &'static str {
        match self {
            OrderType::Limit => "limit",
            OrderType::Market => "market",
            OrderType::Stop => "stop",
            OrderType::StopLimit => "stop_limit",
        }
    }

    pub fn parse(s: &str) -> Option<OrderType> {
        match s {
            "limit" => Some(OrderType::Limit),
            "market" => Some(OrderType::Market),
            "stop" => Some(OrderType::Stop),
            "stop_limit" => Some(OrderType::StopLimit),
            _ => None,
        }
    }

    pub fn is_stop(self) -> bool {
        matches!(self, OrderType::Stop | OrderType::StopLimit)
    }

    pub fn needs_price(self) -> bool {
        matches!(self, OrderType::Limit | OrderType::StopLimit)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tif {
    Gtc,
    Ioc,
    Fok,
    Po,
    Moc,
    Gtd,
    Gtt,
}

impl Tif {
    pub fn as_str(self) -> &'static str {
        match self {
            Tif::Gtc => "GTC",
            Tif::Ioc => "IOC",
            Tif::Fok => "FOK",
            Tif::Po => "PO",
            Tif::Moc => "MOC",
            Tif::Gtd => "GTD",
            Tif::Gtt => "GTT",
        }
    }

    pub fn parse(s: &str) -> Option<Tif> {
        match s {
            "GTC" => Some(Tif::Gtc),
            "IOC" => Some(Tif::Ioc),
            "FOK" => Some(Tif::Fok),
            "PO" => Some(Tif::Po),
            "MOC" => Some(Tif::Moc),
            "GTD" => Some(Tif::Gtd),
            "GTT" => Some(Tif::Gtt),
            _ => None,
        }
    }

    pub fn expires(self) -> bool {
        matches!(self, Tif::Gtd | Tif::Gtt)
    }

    pub fn can_rest(self) -> bool {
        matches!(self, Tif::Gtc | Tif::Po | Tif::Moc | Tif::Gtd | Tif::Gtt)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TriggerBy {
    Last,
    Mark,
    Index,
}

impl TriggerBy {
    pub fn as_str(self) -> &'static str {
        match self {
            TriggerBy::Last => "last",
            TriggerBy::Mark => "mark",
            TriggerBy::Index => "index",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TriggerRole {
    Legacy,
    TakeProfit,
    StopLoss,
}

impl TriggerRole {
    pub fn as_str(self) -> &'static str {
        match self {
            TriggerRole::Legacy => "legacy",
            TriggerRole::TakeProfit => "take_profit",
            TriggerRole::StopLoss => "stop_loss",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum Opt<T> {
    #[default]
    Absent,
    Null,
    Some(T),
}

impl<T> Opt<T> {
    pub fn value(&self) -> Option<&T> {
        match self {
            Opt::Some(v) => Some(v),
            _ => None,
        }
    }

    pub fn present(&self) -> bool {
        !matches!(self, Opt::Absent)
    }
}

impl<T: Copy> Opt<T> {
    pub fn get(&self) -> Option<T> {
        self.value().copied()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Instrument {
    Option,
    OptionCombo,
}

impl Instrument {
    pub fn as_str(self) -> &'static str {
        match self {
            Instrument::Option => "option",
            Instrument::OptionCombo => "option_combo",
        }
    }

    pub fn parse(s: &str) -> Option<Instrument> {
        match s {
            "option" => Some(Instrument::Option),
            "option_combo" => Some(Instrument::OptionCombo),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ComboLeg {
    pub name: Option<String>,
    pub ratio: Option<Amount>,
    pub strike: Option<Amount>,
    pub expiry: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpreadKind {
    Calendar,
    InterCoin,
}

impl SpreadKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SpreadKind::Calendar => "calendar",
            SpreadKind::InterCoin => "inter_coin",
        }
    }

    pub fn parse(s: &str) -> Option<SpreadKind> {
        match s {
            "calendar" => Some(SpreadKind::Calendar),
            "inter_coin" => Some(SpreadKind::InterCoin),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpreadLegDefinition {
    pub symbol: String,
    pub side: Side,
    pub ratio: Amount,
}

/// An owner-listed spread instrument (`SpreadInstrument`). Leg 0 is the anchor, leg 1 the residual.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpreadInstrument {
    pub spread_id: String,
    pub kind: SpreadKind,
    /// The anchor leg, then the residual leg: a spread lists exactly two.
    pub legs: [SpreadLegDefinition; 2],
    pub tick: Amount,
    pub lot: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpreadTerms {
    pub instrument: SpreadInstrument,
    pub anchor_reference: Option<Amount>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpreadLegFill {
    pub symbol: String,
    pub taker_side: Side,
    pub qty: Amount,
    pub price: Amount,
}

impl SpreadLegFill {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("symbol", Json::str(self.symbol.clone())),
            ("takerSide", Json::str(self.taker_side.as_str())),
            ("qty", Json::str(format_amount(self.qty))),
            ("price", Json::str(format_amount(self.price))),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Exits {
    pub bracket: Opt<bool>,
    pub oco: bool,
    pub take_profit: Opt<Amount>,
    pub stop_loss: Opt<Amount>,
    /// The stop-loss leg's limit price; absent makes it a market stop.
    pub stop_loss_limit: Opt<Amount>,
    pub take_profit_order_id: Opt<String>,
    pub stop_loss_order_id: Opt<String>,
    pub cancel: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineOrder {
    pub order_id: String,
    pub account_id: String,
    pub order_type: OrderType,
    pub side: Side,
    pub qty: Amount,
    pub price: Option<Amount>,
    pub stop_price: Option<Amount>,
    pub tif: Tif,
    pub session_id: Option<String>,
    pub expire_at: Option<String>,
    pub oco_sibling_id: Option<String>,
    pub reduce_only: bool,
    pub trigger_role: Option<TriggerRole>,
    pub trigger_by: Option<TriggerBy>,
    pub instrument: Option<Instrument>,
    pub position_qty: Option<Amount>,
    pub display_qty: Opt<Amount>,
    pub iceberg: bool,
    pub trail: Opt<Amount>,
    pub mark: Opt<Amount>,
    pub exits: Exits,
    pub min_qty: Opt<Amount>,
    pub aon: Opt<bool>,
    pub peg: Opt<bool>,
    pub midpoint: Opt<bool>,
    pub relative: Opt<bool>,
    pub reference: Opt<Amount>,
    pub offset: Opt<Amount>,
    pub auction: Opt<bool>,
    pub benchmark: Opt<bool>,
    pub collar: Opt<bool>,
    pub min: Opt<Amount>,
    pub max: Opt<Amount>,
    pub min_notional: Opt<Amount>,
    pub strike: Opt<Amount>,
    pub expiry: Opt<String>,
    pub exercise: bool,
    pub cover: bool,
    pub combo: Opt<bool>,
    pub legs: Opt<Vec<ComboLeg>>,
    pub spread: Option<SpreadTerms>,
    pub client_order_id: Option<String>,
    pub environment: Option<String>,
    pub mmp: MmpIntent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct MmpIntent {
    pub flag: bool,
    pub magnitude: bool,
    pub vendor: bool,
    pub sidecar: bool,
}

impl MmpIntent {
    pub fn wants_mmp(&self) -> bool {
        self.flag || self.magnitude
    }

    pub fn wants_sidecar(&self) -> bool {
        self.vendor || self.sidecar
    }
}

impl EngineOrder {
    pub fn new(
        order_id: impl Into<String>,
        account_id: impl Into<String>,
        order_type: OrderType,
        side: Side,
        qty: Amount,
        price: Option<Amount>,
        tif: Tif,
    ) -> EngineOrder {
        EngineOrder {
            order_id: order_id.into(),
            account_id: account_id.into(),
            order_type,
            side,
            qty,
            price,
            stop_price: None,
            tif,
            session_id: None,
            expire_at: None,
            oco_sibling_id: None,
            reduce_only: false,
            trigger_role: None,
            trigger_by: None,
            instrument: None,
            position_qty: None,
            display_qty: Opt::Absent,
            iceberg: false,
            trail: Opt::Absent,
            mark: Opt::Absent,
            exits: Exits::default(),
            min_qty: Opt::Absent,
            aon: Opt::Absent,
            peg: Opt::Absent,
            midpoint: Opt::Absent,
            relative: Opt::Absent,
            reference: Opt::Absent,
            offset: Opt::Absent,
            auction: Opt::Absent,
            benchmark: Opt::Absent,
            collar: Opt::Absent,
            min: Opt::Absent,
            max: Opt::Absent,
            min_notional: Opt::Absent,
            strike: Opt::Absent,
            expiry: Opt::Absent,
            exercise: false,
            cover: false,
            combo: Opt::Absent,
            legs: Opt::Absent,
            spread: None,
            client_order_id: None,
            environment: None,
            mmp: MmpIntent::default(),
        }
    }
}

/// Native amend (`EngineAmend`): omitted fields inherit. `qty` is the new remaining quantity.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct EngineAmend {
    pub order_id: String,
    pub expected_version: u64,
    /// Optional atomic guard against a fill reducing remaining before PATCH lands.
    pub expected_remaining: Option<Amount>,
    pub qty: Option<Amount>,
    pub price: Option<Amount>,
    pub stop_price: Option<Amount>,
    pub tif: Option<Tif>,
    pub expire_at: Option<String>,
    pub strike: Opt<Amount>,
    pub expiry: Opt<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reject {
    pub code: String,
    pub message: String,
}

impl Reject {
    pub fn new(code: &str, message: impl Into<String>) -> Reject {
        Reject {
            code: code.to_owned(),
            message: message.into(),
        }
    }

    pub fn to_json(&self) -> Json {
        Json::obj([
            ("code", Json::str(self.code.clone())),
            ("message", Json::str(self.message.clone())),
        ])
    }
}

pub fn reject_or_null(r: Option<&Reject>) -> Json {
    r.map_or(Json::Null, Reject::to_json)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fill {
    pub sequence: u64,
    pub maker_order_id: String,
    pub maker_account_id: String,
    pub taker_order_id: String,
    pub taker_account_id: String,
    pub taker_side: Side,
    pub price: Amount,
    pub qty: Amount,
    pub legs: Option<Vec<SpreadLegFill>>,
}

impl Fill {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("sequence", seq_json(self.sequence)),
            ("makerOrderId", Json::str(self.maker_order_id.clone())),
            ("makerAccountId", Json::str(self.maker_account_id.clone())),
            ("takerOrderId", Json::str(self.taker_order_id.clone())),
            ("takerAccountId", Json::str(self.taker_account_id.clone())),
            ("takerSide", Json::str(self.taker_side.as_str())),
            ("price", Json::str(format_amount(self.price))),
            ("qty", Json::str(format_amount(self.qty))),
        ])
        .with_legs(self.legs.as_deref())
    }
}

trait WithLegs {
    fn with_legs(self, legs: Option<&[SpreadLegFill]>) -> Json;
}

impl WithLegs for Json {
    fn with_legs(self, legs: Option<&[SpreadLegFill]>) -> Json {
        match (self, legs) {
            (Json::Object(mut f), Some(legs)) => {
                f.push((
                    "legs".to_owned(),
                    Json::Array(legs.iter().map(SpreadLegFill::to_json).collect()),
                ));
                Json::Object(f)
            }
            (j, _) => j,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RestKind {
    Book,
    Stop,
}

impl RestKind {
    pub fn as_str(self) -> &'static str {
        match self {
            RestKind::Book => "book",
            RestKind::Stop => "stop",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestingRef {
    pub kind: RestKind,
    pub order_id: String,
    pub account_id: String,
    pub side: Side,
    pub price: Amount,
    pub remaining: Amount,
    pub sequence: u64,
    pub version: u64,
}

impl RestingRef {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("kind", Json::str(self.kind.as_str())),
            ("orderId", Json::str(self.order_id.clone())),
            ("accountId", Json::str(self.account_id.clone())),
            ("side", Json::str(self.side.as_str())),
            ("price", Json::str(format_amount(self.price))),
            ("remaining", Json::str(format_amount(self.remaining))),
            ("sequence", seq_json(self.sequence)),
            ("version", seq_json(self.version)),
        ])
    }
}

pub fn resting_json(r: Option<&RestingRef>) -> Json {
    r.map_or(Json::Null, RestingRef::to_json)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CancelReason {
    Requested,
    SelfTradePrevention,
    IocRemainder,
    MarketRemainder,
    TriggerRejected,
    OcoSiblingFilled,
    Expired,
    WouldIncreasePosition,
    ReduceOnlyDisplaced,
    SessionDead,
    HoldUnconfirmed,
}

impl CancelReason {
    pub const ALL: [CancelReason; 11] = [
        CancelReason::Requested,
        CancelReason::SelfTradePrevention,
        CancelReason::IocRemainder,
        CancelReason::MarketRemainder,
        CancelReason::TriggerRejected,
        CancelReason::OcoSiblingFilled,
        CancelReason::Expired,
        CancelReason::WouldIncreasePosition,
        CancelReason::ReduceOnlyDisplaced,
        CancelReason::SessionDead,
        CancelReason::HoldUnconfirmed,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            CancelReason::Requested => "requested",
            CancelReason::SelfTradePrevention => "self_trade_prevention",
            CancelReason::IocRemainder => "ioc_remainder",
            CancelReason::MarketRemainder => "market_remainder",
            CancelReason::TriggerRejected => "trigger_rejected",
            CancelReason::OcoSiblingFilled => "oco_sibling_filled",
            CancelReason::Expired => "expired",
            CancelReason::WouldIncreasePosition => "would_increase_position",
            CancelReason::ReduceOnlyDisplaced => "reduce_only_displaced",
            CancelReason::SessionDead => "session_dead",
            CancelReason::HoldUnconfirmed => "hold_unconfirmed",
        }
    }

    pub fn parse(s: &str) -> Option<CancelReason> {
        CancelReason::ALL.into_iter().find(|r| r.as_str() == s)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CancelledRef {
    pub order_id: String,
    pub account_id: String,
    pub remaining_qty: Amount,
    pub sequence: u64,
    pub reason: CancelReason,
}

impl CancelledRef {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("orderId", Json::str(self.order_id.clone())),
            ("accountId", Json::str(self.account_id.clone())),
            ("remainingQty", Json::str(format_amount(self.remaining_qty))),
            ("sequence", seq_json(self.sequence)),
            ("reason", Json::str(self.reason.as_str())),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SurveillanceCase {
    pub account_id: String,
    pub market_id: String,
    /// `self_trade`, `spoofing` or `layering`.
    pub reason: String,
}

impl SurveillanceCase {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("accountId", Json::str(self.account_id.clone())),
            ("marketId", Json::str(self.market_id.clone())),
            ("reason", Json::str(self.reason.clone())),
            ("status", Json::str("open")),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TriggerFact {
    pub by: TriggerBy,
    pub stop_price: Amount,
    pub reference: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TriggerOutcome {
    pub order_id: String,
    pub trigger: Option<TriggerFact>,
    pub sequence: u64,
    pub fills: Vec<Fill>,
    pub resting: Option<RestingRef>,
    pub cancellations: Vec<CancelledRef>,
    pub rejected: Option<Reject>,
    pub surveillance_cases: Vec<SurveillanceCase>,
}

impl TriggerOutcome {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("orderId", Json::str(self.order_id.clone())),
            ("sequence", seq_json(self.sequence)),
            (
                "fills",
                Json::Array(self.fills.iter().map(Fill::to_json).collect()),
            ),
            ("resting", resting_json(self.resting.as_ref())),
            (
                "cancellations",
                Json::Array(
                    self.cancellations
                        .iter()
                        .map(CancelledRef::to_json)
                        .collect(),
                ),
            ),
            ("rejected", reject_or_null(self.rejected.as_ref())),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SubmitResult {
    pub accepted: bool,
    pub sequence: Option<u64>,
    pub fills: Vec<Fill>,
    pub resting: Option<RestingRef>,
    pub rejected: Option<Reject>,
    pub cancellations: Vec<CancelledRef>,
    pub triggered: Vec<TriggerOutcome>,
    pub surveillance_cases: Vec<SurveillanceCase>,
}

impl SubmitResult {
    pub fn refused(reason: Reject) -> SubmitResult {
        SubmitResult {
            rejected: Some(reason),
            ..SubmitResult::default()
        }
    }

    pub fn to_json(&self) -> Json {
        Json::obj([
            ("accepted", Json::Bool(self.accepted)),
            ("sequence", self.sequence.map_or(Json::Null, seq_json)),
            (
                "fills",
                Json::Array(self.fills.iter().map(Fill::to_json).collect()),
            ),
            ("resting", resting_json(self.resting.as_ref())),
            ("rejected", reject_or_null(self.rejected.as_ref())),
            (
                "cancellations",
                Json::Array(
                    self.cancellations
                        .iter()
                        .map(CancelledRef::to_json)
                        .collect(),
                ),
            ),
            (
                "triggered",
                Json::Array(self.triggered.iter().map(TriggerOutcome::to_json).collect()),
            ),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CancelResult {
    pub cancelled: bool,
    pub order_id: String,
    pub sequence: Option<u64>,
    pub cancellation: Option<CancelledRef>,
    pub rejected: Option<Reject>,
}

impl CancelResult {
    pub fn missing(order_id: &str) -> CancelResult {
        CancelResult {
            cancelled: false,
            order_id: order_id.to_owned(),
            sequence: None,
            cancellation: None,
            rejected: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Priority {
    Retained,
    Lost,
}

impl Priority {
    pub fn as_str(self) -> &'static str {
        match self {
            Priority::Retained => "retained",
            Priority::Lost => "lost",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AmendResult {
    pub accepted: bool,
    pub order_id: String,
    pub sequence: Option<u64>,
    pub version: Option<u64>,
    pub priority: Option<Priority>,
    pub fills: Vec<Fill>,
    pub resting: Option<RestingRef>,
    pub rejected: Option<Reject>,
    pub cancellations: Vec<CancelledRef>,
    pub triggered: Vec<TriggerOutcome>,
    pub surveillance_cases: Vec<SurveillanceCase>,
}

impl AmendResult {
    pub fn refused(order_id: &str, reason: Reject) -> AmendResult {
        AmendResult {
            accepted: false,
            order_id: order_id.to_owned(),
            sequence: None,
            version: None,
            priority: None,
            fills: Vec::new(),
            resting: None,
            rejected: Some(reason),
            cancellations: Vec::new(),
            triggered: Vec::new(),
            surveillance_cases: Vec::new(),
        }
    }

    pub fn to_json(&self) -> Json {
        Json::obj([
            ("accepted", Json::Bool(self.accepted)),
            ("orderId", Json::str(self.order_id.clone())),
            ("sequence", self.sequence.map_or(Json::Null, seq_json)),
            ("version", self.version.map_or(Json::Null, seq_json)),
            (
                "priority",
                self.priority.map_or(Json::Null, |p| Json::str(p.as_str())),
            ),
            (
                "fills",
                Json::Array(self.fills.iter().map(Fill::to_json).collect()),
            ),
            ("resting", resting_json(self.resting.as_ref())),
            ("rejected", reject_or_null(self.rejected.as_ref())),
            (
                "cancellations",
                Json::Array(
                    self.cancellations
                        .iter()
                        .map(CancelledRef::to_json)
                        .collect(),
                ),
            ),
            (
                "triggered",
                Json::Array(self.triggered.iter().map(TriggerOutcome::to_json).collect()),
            ),
        ])
    }
}

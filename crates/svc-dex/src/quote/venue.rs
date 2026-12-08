//! A quote venue (`quote/venue.ts`, `market-data-source.ts`, `wire.ts`, `matching-venue.ts`, `indexer-venue.ts`,
//! `external-venue.ts`): something that really fetched a book and says when this process finished reading it.

use std::sync::Arc;
use std::time::Instant as Clock;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::time::Instant;

/// `VenueKind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Internal,
    ExternalCex,
    ExternalDex,
    Amm,
    Otc,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Internal => "internal",
            Kind::ExternalCex => "external-cex",
            Kind::ExternalDex => "external-dex",
            Kind::Amm => "amm",
            Kind::Otc => "otc",
        }
    }

    pub fn parse(s: &str) -> Option<Kind> {
        Some(match s {
            "internal" => Kind::Internal,
            "external-cex" => Kind::ExternalCex,
            "external-dex" => Kind::ExternalDex,
            "amm" => Kind::Amm,
            "otc" => Kind::Otc,
            _ => return None,
        })
    }

    /// `planeOf`.
    pub fn plane(self) -> &'static str {
        match self {
            Kind::ExternalDex | Kind::Amm => "protocol",
            Kind::Internal => "fiat",
            Kind::ExternalCex | Kind::Otc => "external",
        }
    }

    /// `isCustodial`.
    pub fn custodial(self) -> bool {
        self.plane() != "protocol"
    }

    /// `routerKindOf`.
    pub fn router_kind(self) -> &'static str {
        if self == Kind::Amm { "pool" } else { "book" }
    }
}

/// One `[price, quantity]` level.
pub type Level = (Amount, Amount);

/// `TimestampedBook`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Book {
    pub bids: Vec<Level>,
    pub asks: Vec<Level>,
    pub sequence: i64,
    pub observed_at: Instant,
    /// `finalized`, `unconfirmed` or `unknown`; `None` when the venue does not say.
    pub chain_finality: Option<&'static str>,
}

/// `VenueUnavailableError`: why a venue could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unavailable {
    pub reason: &'static str,
    pub message: String,
}

fn fail<T>(reason: &'static str, message: impl Into<String>) -> Result<T, Unavailable> {
    Err(Unavailable {
        reason,
        message: message.into(),
    })
}

/// The pool a venue quotes, for the hide list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pool {
    pub chain_id: i64,
    pub address: String,
}

/// `QuoteVenue`: its fixed facts, and a fresh read of its book.
pub trait Venue: Send + Sync {
    fn id(&self) -> &str;
    fn kind(&self) -> Kind;
    fn fee_bps(&self) -> i64;
    fn settlement_cost(&self) -> Amount;
    fn pool(&self) -> Option<&Pool> {
        None
    }
    /// The book, read now. `limit` is the depth to ask for.
    fn fetch_depth(&self, symbol: &str, limit: i64) -> Result<Book, Unavailable>;
}

/// `depth()` with its timing (`MarketDataSource.depth`, `health().latencyMs`): whole milliseconds, as two `Date.now()`
/// readings subtract.
pub fn depth_timed(v: &dyn Venue, symbol: &str, limit: i64) -> (Result<Book, Unavailable>, i64) {
    let started = now_ms();
    let book = v.fetch_depth(symbol, limit);
    (book, now_ms() - started)
}

/// `Date.now()`.
pub fn now_ms() -> i64 {
    let since = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    i64::try_from(since.as_millis()).unwrap_or(i64::MAX)
}

/// A monotonic reading, for the bench's own timings only.
pub fn clock() -> Clock {
    Clock::now()
}

const DECIMAL_MAX: usize = 18;

fn decimal(s: &str) -> bool {
    crate::inputs::is_decimal_18(s)
        && s.split_once('.')
            .is_none_or(|(_, f)| f.len() <= DECIMAL_MAX)
}

/// `parseLevels`: `[price, quantity]` decimal-string pairs, zero quantities dropped, best first.
pub fn parse_levels(
    raw: Option<&Json>,
    side: &str,
    venue: &str,
) -> Result<Vec<Level>, Unavailable> {
    let _ = venue;
    let Some(Json::Array(items)) = raw else {
        return fail("malformed", format!("{side} is not an array"));
    };
    let mut levels = Vec::with_capacity(items.len());
    for level in items {
        let (price, qty) = match level {
            Json::Array(pair) if pair.len() == 2 => match (pair.first(), pair.get(1)) {
                (Some(Json::String(p)), Some(Json::String(q))) => (p, q),
                _ => {
                    return fail(
                        "malformed",
                        format!(
                            "{side} level is not a pair of strings — a JSON number cannot carry a price"
                        ),
                    );
                }
            },
            _ => {
                return fail(
                    "malformed",
                    format!("{side} level is not a [price, quantity] pair"),
                );
            }
        };
        if !decimal(price) || !decimal(qty) {
            return fail(
                "malformed",
                format!("{side} level [\"{price}\",\"{qty}\"] is not a pair of decimal strings"),
            );
        }
        let (Ok(p), Ok(q)) = (parse_amount(price), parse_amount(qty)) else {
            return fail(
                "malformed",
                format!("{side} level [\"{price}\",\"{qty}\"] is not a pair of decimal strings"),
            );
        };
        if !p.is_positive() {
            return fail(
                "malformed",
                format!("{side} carries a non-positive price \"{price}\""),
            );
        }
        if q.is_negative() {
            return fail(
                "malformed",
                format!("{side} carries a negative quantity \"{qty}\""),
            );
        }
        if q.is_zero() {
            continue;
        }
        levels.push((p, q));
    }
    if side == "bids" {
        levels.sort_by_key(|l| std::cmp::Reverse(l.0));
    } else {
        levels.sort_by_key(|l| l.0);
    }
    Ok(levels)
}

/// `getJson`: a GET with `accept: application/json`, bounded by `timeout_ms`, the body as JSON.
pub fn get_json(
    fetch: &dyn Fetch,
    venue: &str,
    url: &str,
    timeout_ms: i64,
    headers: &[(String, String)],
) -> Result<Json, Unavailable> {
    let mut h = vec![("accept".to_owned(), "application/json".to_owned())];
    h.extend(headers.iter().cloned());
    let req = HttpRequest {
        method: "GET".to_owned(),
        url: url.to_owned(),
        headers: h,
        body: None,
        timeout_ms: u64::try_from(timeout_ms).ok(),
        refuse_redirect: false,
    };
    let res = match fetch.fetch(&req) {
        Ok(r) => r,
        Err(e) => return fail("unreachable", format!("{venue} unreachable: {}", e.message)),
    };
    if !res.ok() {
        return fail("unreachable", format!("{venue} answered {}", res.status));
    }
    json::parse(&res.body).map_err(|e| Unavailable {
        reason: "malformed",
        message: format!("{venue} returned unparseable JSON: {}", e.message),
    })
}

fn trim_base(url: &str) -> &str {
    url.trim_end_matches('/')
}

/// `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `internal-book`: svc-matching's depth (`MatchingQuoteVenue`). Custodial, and disclosed as such.
pub struct Matching {
    pub fetch: Arc<dyn Fetch>,
    pub base_url: String,
    pub timeout_ms: i64,
    pub fee_bps: i64,
}

impl Venue for Matching {
    fn id(&self) -> &str {
        "internal-book"
    }
    fn kind(&self) -> Kind {
        Kind::Internal
    }
    fn fee_bps(&self) -> i64 {
        self.fee_bps
    }
    fn settlement_cost(&self) -> Amount {
        Amount::ZERO
    }
    fn fetch_depth(&self, symbol: &str, limit: i64) -> Result<Book, Unavailable> {
        let url = format!(
            "{}/markets/{}/depth?limit={limit}",
            trim_base(&self.base_url),
            encode_uri_component(symbol)
        );
        let body = get_json(self.fetch.as_ref(), self.id(), &url, self.timeout_ms, &[])?;
        let observed_at = Instant(now_ms());
        let Json::Object(_) = body else {
            return fail("malformed", "svc-matching depth response was not an object");
        };
        let sequence = match body.get("sequence") {
            Some(Json::Number(n)) if n.fract() == 0.0 && n.is_finite() => *n,
            _ => {
                return fail(
                    "malformed",
                    "svc-matching depth response carried no integer sequence",
                );
            }
        };
        #[expect(
            clippy::cast_possible_truncation,
            reason = "an integral sequence number"
        )]
        let sequence = sequence as i64;
        Ok(Book {
            bids: parse_levels(body.get("bids"), "bids", self.id())?,
            asks: parse_levels(body.get("asks"), "asks", self.id())?,
            sequence,
            observed_at,
            chain_finality: None,
        })
    }
}

/// `intachain-clob`: svc-indexer's read model of the on-chain book (`IndexerQuoteVenue`).
pub struct Indexer {
    pub fetch: Arc<dyn Fetch>,
    pub base_url: String,
    pub timeout_ms: i64,
    pub fee_bps: i64,
    pub settlement_cost: Amount,
    pub region: Option<String>,
}

impl Indexer {
    fn get(&self, path: &str, input: Option<String>) -> Result<Json, Unavailable> {
        let q = input.map_or(String::new(), |i| {
            format!("?input={}", encode_uri_component(&i))
        });
        let url = format!("{}/trpc/{path}{q}", trim_base(&self.base_url));
        let headers: Vec<(String, String)> = self
            .region
            .iter()
            .map(|r| ("x-intafaced-region".to_owned(), r.clone()))
            .collect();
        get_json(
            self.fetch.as_ref(),
            "intachain-clob",
            &url,
            self.timeout_ms,
            &headers,
        )
    }
}

fn data(body: &Json) -> Option<&Json> {
    body.get("result").and_then(|r| r.get("data"))
}

fn int_of(v: Option<&Json>) -> Option<Option<i64>> {
    match v {
        Some(Json::Null) => Some(None),
        #[expect(clippy::cast_possible_truncation, reason = "an integral height")]
        Some(Json::Number(n)) if n.fract() == 0.0 && n.is_finite() => Some(Some(*n as i64)),
        _ => None,
    }
}

impl Venue for Indexer {
    fn id(&self) -> &str {
        "intachain-clob"
    }
    fn kind(&self) -> Kind {
        Kind::ExternalDex
    }
    fn fee_bps(&self) -> i64 {
        self.fee_bps
    }
    fn settlement_cost(&self) -> Amount {
        self.settlement_cost
    }
    fn fetch_depth(&self, symbol: &str, limit: i64) -> Result<Book, Unavailable> {
        let status = self.get("status", None)?;
        let input =
            Json::obj([("market", Json::str(symbol)), ("depth", Json::int(limit))]).compact();
        let book = self.get("book", Some(input))?;
        let observed_at = Instant(now_ms());
        let shape = |what: &str| Unavailable {
            reason: "malformed",
            message: format!("svc-indexer {what} reply is not the shape its record publishes"),
        };
        let status = data(&status).ok_or_else(|| shape("status"))?;
        match status.get("halted") {
            Some(Json::Null) => {}
            Some(h @ Json::Object(_)) => {
                let reason = match h.get("reason") {
                    Some(Json::String(s)) => s.clone(),
                    _ => return Err(shape("status")),
                };
                return fail(
                    "not_ready",
                    format!("svc-indexer is halted ({reason}) — its projection knows it is wrong"),
                );
            }
            _ => return Err(shape("status")),
        }
        let finalized = int_of(status.get("finalizedHeight")).ok_or_else(|| shape("status"))?;
        let view = data(&book).ok_or_else(|| shape("book"))?;
        let as_of = int_of(view.get("asOfHeight")).ok_or_else(|| shape("book"))?;
        let Some(as_of) = as_of else {
            return fail(
                "not_ready",
                "svc-indexer has projected no chain state — there is no on-chain book to quote (SOCKET §13 socket.evm-rpc)",
            );
        };
        let Some(finalized) = finalized else {
            return fail(
                "missing_finality",
                "svc-indexer published no finalizedHeight — inclusion is not settlement and this book cannot be an executable route",
            );
        };
        if finalized < 0 {
            return fail(
                "malformed",
                "svc-indexer status carried a negative finalizedHeight",
            );
        }
        if as_of > finalized {
            return fail(
                "reorg_unconfirmed",
                format!(
                    "book asOfHeight {as_of} is above finalizedHeight {finalized} — MEV/reorg can still revert this observation"
                ),
            );
        }
        Ok(Book {
            bids: parse_levels(view.get("bids"), "bids", self.id())?,
            asks: parse_levels(view.get("asks"), "asks", self.id())?,
            sequence: as_of,
            observed_at,
            chain_finality: Some("finalized"),
        })
    }
}

/// One `DEX_EXTERNAL_VENUES` row (`externalVenueConfigSchema`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExternalConfig {
    pub id: String,
    pub kind: Kind,
    pub depth_url: String,
    pub fee_bps: i64,
    pub settlement_cost: Amount,
    pub book_path: Option<String>,
    pub bids_field: Option<String>,
    pub asks_field: Option<String>,
    pub sequence_path: Option<String>,
    pub pool: Option<Pool>,
}

/// An operator-configured venue's public depth (`ExternalQuoteVenue`).
pub struct External {
    pub fetch: Arc<dyn Fetch>,
    pub config: ExternalConfig,
    pub timeout_ms: i64,
}

/// `renderDepthUrl`.
pub fn render_depth_url(template: &str, symbol: &str, limit: i64) -> String {
    let delimiters = |c: char| matches!(c, '-' | '/' | '_' | ':');
    let compact: String = symbol
        .chars()
        .filter(|c| !delimiters(*c))
        .collect::<String>()
        .to_uppercase();
    let replaced = |with: char| {
        symbol
            .chars()
            .map(|c| if delimiters(c) { with } else { c })
            .collect::<String>()
            .to_uppercase()
    };
    let tokens = [
        ("{symbol}", symbol.to_owned()),
        ("{symbolCompact}", compact.clone()),
        ("{symbolLower}", compact.to_lowercase()),
        ("{symbolUnderscore}", replaced('_')),
        ("{symbolDash}", replaced('-')),
        ("{limit}", limit.to_string()),
    ];
    let mut url = template.to_owned();
    for (token, value) in tokens {
        url = url
            .split(token)
            .collect::<Vec<_>>()
            .join(&encode_uri_component(&value));
    }
    url
}

fn at_path<'a>(root: &'a Json, path: Option<&str>) -> Option<&'a Json> {
    let Some(path) = path.filter(|p| !p.is_empty()) else {
        return Some(root);
    };
    let mut node = root;
    for segment in path.split('.') {
        node = match node {
            Json::Array(items) => items.get(segment.parse::<usize>().ok()?)?,
            Json::Object(_) => node.get(segment)?,
            _ => return None,
        };
    }
    Some(node)
}

impl Venue for External {
    fn id(&self) -> &str {
        &self.config.id
    }
    fn kind(&self) -> Kind {
        self.config.kind
    }
    fn fee_bps(&self) -> i64 {
        self.config.fee_bps
    }
    fn settlement_cost(&self) -> Amount {
        self.config.settlement_cost
    }
    fn pool(&self) -> Option<&Pool> {
        self.config.pool.as_ref()
    }
    fn fetch_depth(&self, symbol: &str, limit: i64) -> Result<Book, Unavailable> {
        let c = &self.config;
        let url = render_depth_url(&c.depth_url, symbol, limit);
        let body = get_json(self.fetch.as_ref(), &c.id, &url, self.timeout_ms, &[])?;
        let observed_at = Instant(now_ms());
        let book = match at_path(&body, c.book_path.as_deref()) {
            Some(b @ (Json::Object(_) | Json::Array(_))) => b,
            _ => {
                return fail(
                    "malformed",
                    format!(
                        "{}: no book object at path \"{}\"",
                        c.id,
                        c.book_path.as_deref().unwrap_or("<root>")
                    ),
                );
            }
        };
        let side = |name: &str| match book {
            Json::Object(_) => book.get(name),
            _ => None,
        };
        let bids = side(c.bids_field.as_deref().unwrap_or("bids"));
        let asks = side(c.asks_field.as_deref().unwrap_or("asks"));
        let sequence = match at_path(&body, c.sequence_path.as_deref()) {
            #[expect(clippy::cast_possible_truncation, reason = "an integral sequence")]
            Some(Json::Number(n)) if n.fract() == 0.0 && *n >= 0.0 && n.is_finite() => *n as i64,
            _ => 0,
        };
        let protocol = matches!(c.kind, Kind::ExternalDex | Kind::Amm);
        Ok(Book {
            bids: parse_levels(bids, "bids", &c.id)?,
            asks: parse_levels(asks, "asks", &c.id)?,
            sequence,
            observed_at,
            chain_finality: protocol.then_some("unknown"),
        })
    }
}

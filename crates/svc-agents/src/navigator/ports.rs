use std::sync::Arc;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::s2s::CallSigner;

use super::tools::{Market, Quote, SessionFixture};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PortError {
    MarketsLimitUnset,
    Failed(String),
}

pub trait TradeData: Send + Sync {
    fn list_markets(&self, limit: Option<f64>) -> Result<Vec<Market>, PortError>;
    fn quote(&self, market_id: &str) -> Result<Option<Quote>, PortError>;
}

pub trait IdentitySession: Send + Sync {
    fn read(&self, session_id: &str) -> Option<SessionFixture>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LiveMarkets {
    Ok(Vec<Market>),
    NoLiveMarkets,
    MarketsLimitUnset,
}

pub fn read_live_markets(port: Option<&dyn TradeData>, limit: Option<f64>) -> LiveMarkets {
    let Some(port) = port else {
        return LiveMarkets::NoLiveMarkets;
    };
    match port.list_markets(limit) {
        Ok(m) if !m.is_empty() => LiveMarkets::Ok(m),
        Ok(_) | Err(PortError::Failed(_)) => LiveMarkets::NoLiveMarkets,
        Err(PortError::MarketsLimitUnset) => LiveMarkets::MarketsLimitUnset,
    }
}

pub fn read_live_quote(port: Option<&dyn TradeData>, market_id: &str) -> Option<Quote> {
    let port = port?;
    if market_id.trim().is_empty() {
        return None;
    }
    let q = port.quote(market_id).ok()??;
    let last_blank = q.last.as_deref().is_none_or(|l| l.trim().is_empty());
    if q.market_id.trim().is_empty() || q.market_id != market_id || last_blank {
        return None;
    }
    Some(q)
}

pub fn read_live_session(
    port: Option<&dyn IdentitySession>,
    session_id: &str,
    requester: &str,
) -> Option<SessionFixture> {
    let port = port?;
    if session_id.trim().is_empty() || requester.trim().is_empty() {
        return None;
    }
    let s = port.read(session_id)?;
    if s.session_id.trim().is_empty() || s.user_id.trim().is_empty() || s.user_id != requester {
        return None;
    }
    Some(s)
}

pub fn encode_uri_component(s: &str) -> String {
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

pub fn symbol_to_market_id(symbol: &str) -> String {
    symbol.trim().to_lowercase().replacen('/', "-", 1)
}

pub fn market_id_to_symbol(market_id: &str) -> Option<String> {
    let lower = market_id.trim().to_lowercase();
    let parts: Vec<&str> = lower.split('-').collect();
    match parts.as_slice() {
        [base, quote] if !base.is_empty() && !quote.is_empty() => {
            Some(format!("{}/{}", base.to_uppercase(), quote.to_uppercase()))
        }
        _ => None,
    }
}

pub fn markets_page_limit(limit: Option<f64>) -> Result<i64, PortError> {
    let Some(n) = limit.filter(|n| n.is_finite()) else {
        return Err(PortError::MarketsLimitUnset);
    };
    let n = n.floor();
    if n < 1.0 {
        return Err(PortError::MarketsLimitUnset);
    }
    #[allow(clippy::cast_possible_truncation, reason = "bounded to 500 here")]
    Ok(n.min(500.0) as i64)
}

pub struct TradeHttp {
    pub trade_url: String,
    pub markets_limit: Option<f64>,
    pub max_age_ms: f64,
    pub fetch: Arc<dyn Fetch>,
}

impl TradeHttp {
    pub fn new(trade_url: &str, fetch: Arc<dyn Fetch>) -> TradeHttp {
        TradeHttp {
            trade_url: trade_url.strip_suffix('/').unwrap_or(trade_url).to_owned(),
            markets_limit: None,
            max_age_ms: 60_000.0,
            fetch,
        }
    }

    fn get(&self, url: String) -> Result<Json, PortError> {
        let unreachable = || PortError::Failed("trade unreachable".to_owned());
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "GET".to_owned(),
                url,
                headers: vec![("accept".to_owned(), "application/json".to_owned())],
                body: None,
                timeout_ms: None,
                refuse_redirect: false,
            })
            .map_err(|_| unreachable())?;
        if !res.ok() {
            return Err(unreachable());
        }
        Ok(json::parse(&res.body).unwrap_or(Json::Null))
    }
}

fn status_of(active: bool, session_open: bool) -> &'static str {
    if !active {
        "closed"
    } else if !session_open {
        "halted"
    } else {
        "open"
    }
}

impl TradeData for TradeHttp {
    fn list_markets(&self, limit: Option<f64>) -> Result<Vec<Market>, PortError> {
        let page = markets_page_limit(limit.or(self.markets_limit))?;
        let body = self.get(format!("{}/api/v1/markets?limit={page}", self.trade_url))?;
        let Json::Array(rows) = body else {
            return Err(PortError::Failed("trade markets parse failed".to_owned()));
        };
        Ok(rows
            .iter()
            .filter_map(|row| {
                let (
                    Some(Json::String(_)),
                    Some(Json::String(symbol)),
                    Some(Json::Bool(active)),
                    Some(Json::Bool(open)),
                ) = (
                    row.get("id"),
                    row.get("symbol"),
                    row.get("active"),
                    row.get("sessionOpen"),
                )
                else {
                    return None;
                };
                Some(Market {
                    market_id: symbol_to_market_id(symbol),
                    symbol: symbol.clone(),
                    status: status_of(*active, *open).to_owned(),
                })
            })
            .collect())
    }

    fn quote(&self, market_id: &str) -> Result<Option<Quote>, PortError> {
        match self.own_quote(market_id) {
            Ok(Some(q)) => Ok(Some(q)),
            own => match self.venue_quote(market_id) {
                Ok(Some(q)) => Ok(Some(q)),
                _ => own,
            },
        }
    }
}

pub const TRADE_VENUE_TICKERS_PATH: &str = "/api/v1/venue/tickers";

impl TradeHttp {
    fn venue_quote(&self, market_id: &str) -> Result<Option<Quote>, PortError> {
        let symbol = market_id_to_symbol(market_id)
            .ok_or_else(|| PortError::Failed("invalid navigator marketId".to_owned()))?
            .replacen('/', "-", 1);
        let body = self.get(format!("{}{TRADE_VENUE_TICKERS_PATH}", self.trade_url))?;
        let Some(Json::String(as_of)) = body.get("asOf") else {
            return Err(PortError::Failed("venue tickers parse failed".to_owned()));
        };
        let last = match body
            .get("value")
            .and_then(|rows| rows.get(&symbol))
            .and_then(|row| row.get("last"))
        {
            Some(Json::String(l)) if !l.trim().is_empty() => l.clone(),
            _ => return Ok(None),
        };
        Ok(Some(Quote {
            market_id: market_id.to_owned(),
            last: Some(last),
            as_of: as_of.clone(),
            max_age_ms: self.max_age_ms,
        }))
    }

    fn own_quote(&self, market_id: &str) -> Result<Option<Quote>, PortError> {
        let symbol = market_id_to_symbol(market_id)
            .ok_or_else(|| PortError::Failed("invalid navigator marketId".to_owned()))?;
        let body = self.get(format!(
            "{}/api/v1/ticker/{}",
            self.trade_url,
            encode_uri_component(&symbol)
        ))?;
        let parse_failed = || PortError::Failed("trade ticker parse failed".to_owned());
        let (Some(Json::String(body_symbol)), Some(Json::Number(_)), Some(Json::String(datetime))) = (
            body.get("symbol"),
            body.get("timestamp"),
            body.get("datetime"),
        ) else {
            return Err(parse_failed());
        };
        let last = match body.get("last") {
            Some(Json::String(l)) => Some(l.clone()),
            Some(Json::Null) => None,
            _ => return Err(parse_failed()),
        };
        if *body_symbol != symbol {
            return Err(PortError::Failed(format!(
                "ticker body symbol {body_symbol} does not match ticker URL symbol {symbol}"
            )));
        }
        match last.filter(|l| !l.trim().is_empty()) {
            None => Err(PortError::Failed("trade ticker empty last".to_owned())),
            Some(last) => Ok(Some(Quote {
                market_id: market_id.to_owned(),
                last: Some(last),
                as_of: datetime.clone(),
                max_age_ms: self.max_age_ms,
            })),
        }
    }
}

pub const IDENTITY_NAVIGATOR_SESSION_PATH: &str = "/internal/agents/navigator-session";

pub struct IdentitySessionHttp {
    pub identity_url: String,
    pub signer: CallSigner,
    pub fetch: Arc<dyn Fetch>,
}

impl IdentitySessionHttp {
    pub fn new(
        identity_url: &str,
        signer: CallSigner,
        fetch: Arc<dyn Fetch>,
    ) -> IdentitySessionHttp {
        IdentitySessionHttp {
            identity_url: identity_url
                .strip_suffix('/')
                .unwrap_or(identity_url)
                .to_owned(),
            signer,
            fetch,
        }
    }
}

impl IdentitySession for IdentitySessionHttp {
    fn read(&self, session_id: &str) -> Option<SessionFixture> {
        let path = format!(
            "{IDENTITY_NAVIGATOR_SESSION_PATH}/{}",
            encode_uri_component(session_id)
        );
        let signed = self.signer.sign("", "GET", &path, "").ok()?;
        let mut headers = vec![("accept".to_owned(), "application/json".to_owned())];
        headers.extend(signed);
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "GET".to_owned(),
                url: format!("{}{path}", self.identity_url),
                headers,
                body: None,
                timeout_ms: None,
                refuse_redirect: false,
            })
            .ok()?;
        if !res.ok() {
            return None;
        }
        let body = json::parse(&res.body).ok()?;
        if body.get("ok") != Some(&Json::Bool(true)) {
            return None;
        }
        let row = body.get("session")?;
        let field = |k: &str| match row.get(k) {
            Some(Json::String(s)) => Some(s.clone()),
            _ => None,
        };
        let (session_id, user_id, status) =
            (field("sessionId")?, field("userId")?, field("status")?);
        if session_id.trim().is_empty() || user_id.trim().is_empty() {
            return None;
        }
        if status != "open" && status != "closed" {
            return None;
        }
        Some(SessionFixture {
            session_id,
            user_id,
            status,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use service_kit::http::{FetchError, HttpResponse};
    use std::sync::Mutex;

    struct Trade {
        answers: Vec<(&'static str, u16, &'static str)>,
        seen: Mutex<Vec<String>>,
    }

    impl Fetch for Trade {
        fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
            self.seen.lock().unwrap().push(req.url.clone());
            let path = req.url.strip_prefix("http://trade").unwrap_or(&req.url);
            let (status, body) = self
                .answers
                .iter()
                .find(|(p, _, _)| *p == path)
                .map_or((404, "{}"), |(_, s, b)| (*s, *b));
            Ok(HttpResponse {
                status,
                body: body.to_owned(),
            })
        }
    }

    fn trade(answers: Vec<(&'static str, u16, &'static str)>) -> (TradeHttp, Arc<Trade>) {
        let fake = Arc::new(Trade {
            answers,
            seen: Mutex::new(Vec::new()),
        });
        (TradeHttp::new("http://trade/", fake.clone()), fake)
    }

    const OWN_BTC: &str = r#"{"symbol":"BTC/USDT","timestamp":1,"datetime":"2026-11-28T10:00:00.000Z","last":"60000"}"#;
    const VENUE: &str = r#"{"venueId":"test","asOf":"2026-11-28T11:00:00.000Z","test":true,"value":{"BTC-USDC":{"symbol":"BTC-USDC","last":"61000.5"},"ETH-USDC":{"symbol":"ETH-USDC","last":null}}}"#;

    #[test]
    fn a_market_our_own_book_prices_is_read_there_and_the_venue_is_never_asked() {
        let (port, fake) = trade(vec![
            ("/api/v1/ticker/BTC%2FUSDT", 200, OWN_BTC),
            (TRADE_VENUE_TICKERS_PATH, 200, VENUE),
        ]);
        let q = port.quote("btc-usdt").unwrap().unwrap();
        assert_eq!(q.last.as_deref(), Some("60000"));
        assert_eq!(q.as_of, "2026-11-28T10:00:00.000Z");
        assert_eq!(
            *fake.seen.lock().unwrap(),
            vec!["http://trade/api/v1/ticker/BTC%2FUSDT".to_owned()]
        );
    }

    #[test]
    fn with_our_own_book_off_a_market_is_read_from_the_venue_and_a_venue_miss_stays_a_miss() {
        let no_last = r#"{"symbol":"BTC/USDC","timestamp":1,"datetime":"2026-11-28T10:00:00.000Z","last":null}"#;
        for own in [(404, "{}"), (200, no_last)] {
            let (port, _) = trade(vec![
                ("/api/v1/ticker/BTC%2FUSDC", own.0, own.1),
                (TRADE_VENUE_TICKERS_PATH, 200, VENUE),
            ]);
            let q = port.quote("btc-usdc").unwrap().unwrap();
            assert_eq!(q.market_id, "btc-usdc");
            assert_eq!(q.last.as_deref(), Some("61000.5"));
            assert_eq!(q.as_of, "2026-11-28T11:00:00.000Z");
        }
        for (market, venue) in [
            ("eth-usdc", (200, VENUE)),
            ("sol-usdc", (200, VENUE)),
            ("btc-usdc", (503, "{}")),
        ] {
            let (port, _) = trade(vec![(TRADE_VENUE_TICKERS_PATH, venue.0, venue.1)]);
            assert!(port.quote(market).is_err(), "{market}");
            assert_eq!(read_live_quote(Some(&port), market), None, "{market}");
        }
    }

    #[test]
    fn market_ids_and_symbols_map_both_ways_and_a_page_limit_is_never_invented() {
        assert_eq!(symbol_to_market_id(" BTC/USDT "), "btc-usdt");
        assert_eq!(market_id_to_symbol("btc-usdt").as_deref(), Some("BTC/USDT"));
        assert_eq!(market_id_to_symbol("btc"), None);
        assert_eq!(market_id_to_symbol("a-b-c"), None);
        assert_eq!(markets_page_limit(None), Err(PortError::MarketsLimitUnset));
        assert_eq!(
            markets_page_limit(Some(0.5)),
            Err(PortError::MarketsLimitUnset)
        );
        assert_eq!(markets_page_limit(Some(50.9)), Ok(50));
        assert_eq!(markets_page_limit(Some(9000.0)), Ok(500));
        assert_eq!(encode_uri_component("BTC/USDT"), "BTC%2FUSDT");
    }
}

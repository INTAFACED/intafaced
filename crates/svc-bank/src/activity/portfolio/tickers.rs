use std::collections::{HashMap, HashSet};

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::parse_amount;

use super::valuation::{PriceBook, TickerQuote};

pub trait TickerSource: Send + Sync {
    fn prices(&self) -> Result<PriceBook, String>;
}

pub struct NoTickers;

impl TickerSource for NoTickers {
    fn prices(&self) -> Result<PriceBook, String> {
        Err("svc-bank in Rust: no price source is wired".to_owned())
    }
}

pub const TIMEOUT_MS: u64 = 3_000;
pub const LIMIT: u32 = 500;

pub struct HttpTickers {
    base: String,
    fetch: Box<dyn Fetch>,
    timeout_ms: u64,
}

impl HttpTickers {
    pub fn new(base_url: &str, fetch: Box<dyn Fetch>, timeout_ms: Option<u64>) -> HttpTickers {
        HttpTickers {
            base: base_url.strip_suffix('/').unwrap_or(base_url).to_owned(),
            fetch,
            timeout_ms: timeout_ms.unwrap_or(TIMEOUT_MS),
        }
    }

    fn get(&self, path: &str) -> Result<Json, String> {
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "GET".to_owned(),
                url: format!("{}{path}?limit={LIMIT}", self.base),
                headers: Vec::new(),
                body: None,
                timeout_ms: Some(self.timeout_ms),
                refuse_redirect: false,
            })
            .map_err(|e| e.message)?;
        if !res.ok() {
            return Err(format!("svc-trade {path} answered {}", res.status));
        }
        json::parse(&res.body).map_err(|e| e.message)
    }
}

fn amount_or_null(v: Option<&Json>) -> Option<service_kit::money::Amount> {
    match v {
        Some(Json::String(s)) => parse_amount(s).ok(),
        _ => None,
    }
}

pub fn book_of(tickers: &Json, markets: &Json) -> Result<PriceBook, String> {
    let Json::Object(tickers) = tickers else {
        return Err("svc-trade tickers is not an object".to_owned());
    };
    let Json::Array(markets) = markets else {
        return Err("svc-trade markets is not a list".to_owned());
    };
    let mut book: HashMap<String, TickerQuote> = HashMap::new();
    for (symbol, raw) in service_kit::json::js_key_order(tickers.clone()) {
        if !matches!(raw, Json::Object(_) | Json::Array(_)) {
            continue;
        }
        book.insert(
            symbol.to_uppercase(),
            TickerQuote {
                last: amount_or_null(raw.get("last")),
                open: amount_or_null(raw.get("open")),
                window_start: match raw.get("windowStart") {
                    Some(Json::Number(n)) if n.is_finite() => Some(*n),
                    _ => None,
                },
            },
        );
    }
    let mut listed = HashSet::new();
    for m in markets {
        if !matches!(m, Json::Object(_) | Json::Array(_)) {
            continue;
        }
        let Some(Json::String(symbol)) = m.get("symbol") else {
            continue;
        };
        if matches!(m.get("active"), Some(Json::Bool(false))) {
            continue;
        }
        match m.get("type") {
            None => {}
            Some(Json::String(t)) if t == "spot" => {}
            Some(_) => continue,
        }
        listed.insert(symbol.to_uppercase());
    }
    Ok(PriceBook {
        tickers: book,
        listed,
    })
}

impl TickerSource for HttpTickers {
    fn prices(&self) -> Result<PriceBook, String> {
        let (tickers, markets) = std::thread::scope(|s| {
            let t = s.spawn(|| self.get("/api/v1/tickers"));
            let m = s.spawn(|| self.get("/api/v1/markets"));
            (
                t.join()
                    .unwrap_or_else(|_| Err("tickers read panicked".to_owned())),
                m.join()
                    .unwrap_or_else(|_| Err("markets read panicked".to_owned())),
            )
        });
        book_of(&tickers?, &markets?)
    }
}

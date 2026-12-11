use std::sync::Arc;

use service_kit::http::{Fetch, HttpRequest, TIMED_OUT};
use service_kit::json::{self, Json};
use service_kit::schema::{Value, js_trim};

use super::workbook::PaperMarketRef;
use crate::errors::{AcademyError, Refusal};
use crate::ports::{PaperFlag, PaperFlags};

pub const PAPER_FLAG_TIMEOUT_MS: u64 = 3_000;

fn refuse(code: &str, message: impl Into<String>) -> Refusal {
    AcademyError::new(message, code).into()
}

#[expect(
    clippy::float_cmp,
    reason = "Number.isInteger: a whole number equals its truncation"
)]
pub fn assert_paper_markets_list_limit(limit: &Value) -> Result<i64, Refusal> {
    match limit.as_number() {
        Some(n) if n.is_finite() && n.trunc() == n && (1.0..=500.0).contains(&n) =>
        {
            #[expect(clippy::cast_possible_truncation, reason = "a whole number in 1..500")]
            Ok(n as i64)
        }
        _ => Err(refuse(
            "academy.paper_markets_limit_unset",
            "Paper markets listing limit is unset — pass limit (never invent 50)",
        )),
    }
}

pub struct MemoryPaperFlags(pub Vec<PaperFlag>);

impl PaperFlags for MemoryPaperFlags {
    fn lookup(&self, market_id: &str, symbol: &str) -> Result<Option<PaperFlag>, Refusal> {
        let id = js_trim(market_id);
        let by_id = self.0.iter().find(|r| r.market_id == id);
        Ok(by_id
            .or_else(|| self.0.iter().find(|r| r.symbol == symbol))
            .cloned())
    }
}

pub struct TradePaperFlags {
    base: String,
    limit: Value,
    fetch: Arc<dyn Fetch>,
    timeout_ms: u64,
}

impl TradePaperFlags {
    pub fn new(base_url: &str, limit: Option<i64>, fetch: Arc<dyn Fetch>) -> TradePaperFlags {
        TradePaperFlags {
            base: base_url.trim_end_matches('/').to_owned(),
            limit: limit.map_or(Value::Undefined, |n| Value::Number(as_f64(n))),
            fetch,
            timeout_ms: PAPER_FLAG_TIMEOUT_MS,
        }
    }

    pub fn with_limit_value(mut self, limit: Value) -> TradePaperFlags {
        self.limit = limit;
        self
    }
}

#[expect(clippy::cast_precision_loss, reason = "a page size below 2^53")]
fn as_f64(n: i64) -> f64 {
    n as f64
}

fn unavailable(message: String) -> Refusal {
    refuse("academy.paper_flag_unavailable", message)
}

impl PaperFlags for TradePaperFlags {
    fn lookup(&self, market_id: &str, symbol: &str) -> Result<Option<PaperFlag>, Refusal> {
        let page = assert_paper_markets_list_limit(&self.limit)?;
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "GET".to_owned(),
                url: format!("{}/api/v1/markets?limit={page}", self.base),
                headers: Vec::new(),
                body: None,
                timeout_ms: Some(self.timeout_ms),
                refuse_redirect: false,
            })
            .map_err(|e| {
                let message = if e.message == TIMED_OUT {
                    "This operation was aborted".to_owned()
                } else {
                    e.message
                };
                unavailable(format!(
                    "Trade markets listing unreachable ({message}) — refuse paper drill rather than trust the caller."
                ))
            })?;
        if !res.ok() {
            return Err(unavailable(format!(
                "Trade markets listing HTTP {} — refuse paper drill rather than trust the caller.",
                res.status
            )));
        }
        let Ok(Json::Array(rows)) = json::parse(&res.body) else {
            return Err(unavailable(
                "Trade markets listing was unreadable — refuse paper drill rather than trust the caller."
                    .to_owned(),
            ));
        };
        let wanted_id = js_trim(market_id);
        let wanted_symbol = js_trim(symbol);
        let mut found = None;
        for row in &rows {
            let text = |key: &str| match row.get(key) {
                Some(Json::String(s)) => s.clone(),
                _ => String::new(),
            };
            let (id, sym) = (text("id"), text("symbol"));
            if id.is_empty() || sym.is_empty() {
                continue;
            }
            let exact = id == wanted_id;
            if exact || sym == wanted_symbol {
                found = Some(PaperFlag {
                    market_id: id,
                    symbol: sym,
                    paper: row.get("paper") == Some(&Json::Bool(true)),
                });
                if exact {
                    break;
                }
            }
        }
        Ok(found)
    }
}

pub fn assert_caller_cannot_lie_paper_flag(
    port: Option<&dyn PaperFlags>,
    claimed: Option<&PaperMarketRef>,
) -> Result<(), Refusal> {
    let Some(claimed) = claimed else {
        return Ok(());
    };
    if !claimed.paper {
        return Ok(());
    }
    let Some(port) = port else {
        return Err(refuse(
            "academy.paper_flag_unverified",
            "TRADE_URL unset — paper flag cannot be verified against trade public markets. Refuse rather than trust paper: true.",
        ));
    };
    let Some(listed) = port.lookup(&claimed.market_id, &claimed.symbol)? else {
        return Err(refuse(
            "academy.paper_market_unlisted",
            format!(
                "Market {} is not on trade's public listing — refuse paper drill rather than trust the caller.",
                claimed.market_id
            ),
        ));
    };
    if listed.market_id != js_trim(&claimed.market_id) || listed.symbol != js_trim(&claimed.symbol)
    {
        return Err(refuse(
            "academy.paper_flag_mismatch",
            format!(
                "Caller market {}/{} does not match trade listing {}/{} — refuse rather than trust the wire.",
                claimed.market_id, claimed.symbol, listed.market_id, listed.symbol
            ),
        ));
    }
    if !listed.paper {
        return Err(refuse(
            "academy.paper_flag_mismatch",
            format!(
                "Trade lists {} as live (paper≠true). Caller paper: true is a lie — refuse (no live drill).",
                listed.market_id
            ),
        ));
    }
    Ok(())
}

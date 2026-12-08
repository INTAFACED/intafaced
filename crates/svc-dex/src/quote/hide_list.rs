//! The hide list (`quote/hide-list.ts`): svc-ops' `protocolListing.hidden`, the markets and pools INTAFACED does not
//! list. With no list to read, a delisted market cannot be told from a listed one, so nothing is quoted.

use std::sync::Arc;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::js_trim;
use service_kit::time;

use super::venue::Venue;

pub const HIDE_LIST_UNSET: &str = "dex.quote.hide_list_unset";
pub const HIDE_LIST_UNAVAILABLE: &str = "dex.quote.hide_list_unavailable";
pub const MARKET_HIDDEN: &str = "dex.quote.market_hidden";
pub const POOL_HIDDEN: &str = "dex.quote.pool_hidden";

/// `HideListRefusedError`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused {
    pub code: &'static str,
    pub message: String,
}

/// `ProtocolOpsHiddenOutput`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct HideList {
    pub pools: Vec<(i64, String)>,
    pub markets: Vec<String>,
}

/// `HideListReader`.
pub trait Reader: Send + Sync {
    fn read(&self) -> Result<HideList, Refused>;
}

/// The reader over HTTP (`createHideListReader`).
pub struct HttpReader {
    pub fetch: Arc<dyn Fetch>,
    pub base_url: String,
    pub timeout_ms: i64,
}

fn unavailable(why: &str) -> Refused {
    Refused {
        code: HIDE_LIST_UNAVAILABLE,
        message: format!("the hide list could not be read ({why}); no quote is given without it"),
    }
}

/// `unwrapTrpcData`.
fn unwrap_trpc(body: &Json) -> &Json {
    let Json::Object(_) = body else { return body };
    let data = match body.get("result").and_then(|r| r.get("data")) {
        Some(Json::Null) | None => body,
        Some(d) => d,
    };
    match data {
        Json::Object(_) => data.get("json").unwrap_or(data),
        _ => data,
    }
}

fn is_address(s: &str) -> bool {
    crate::inputs::is_address(s)
}

/// `protocolOpsHiddenOutputSchema.safeParse`: strict objects, every field as published.
fn parse(v: &Json) -> Option<HideList> {
    let Json::Object(f) = v else { return None };
    if f.iter()
        .any(|(k, _)| !["asOf", "pools", "markets"].contains(&k.as_str()))
    {
        return None;
    }
    match v.get("asOf") {
        Some(Json::String(s)) if time::zod_datetime(s, false).is_some() => {}
        _ => return None,
    }
    let Some(Json::Array(pools)) = v.get("pools") else {
        return None;
    };
    let Some(Json::Array(markets)) = v.get("markets") else {
        return None;
    };
    let mut out = HideList::default();
    for p in pools {
        let Json::Object(pf) = p else { return None };
        if pf.iter().any(|(k, _)| k != "chainId" && k != "poolAddress") {
            return None;
        }
        let chain = match p.get("chainId") {
            #[expect(
                clippy::cast_possible_truncation,
                reason = "a positive integral chain id"
            )]
            Some(Json::Number(n))
                if n.fract() == 0.0 && *n > 0.0 && *n <= 9_007_199_254_740_991.0 =>
            {
                *n as i64
            }
            _ => return None,
        };
        let address = match p.get("poolAddress") {
            Some(Json::String(s)) if is_address(s) => s.clone(),
            _ => return None,
        };
        out.pools.push((chain, address));
    }
    for m in markets {
        let Json::Object(mf) = m else { return None };
        if mf.iter().any(|(k, _)| k != "symbol") {
            return None;
        }
        match m.get("symbol") {
            Some(Json::String(s)) if (1..=64).contains(&s.chars().count()) => {
                out.markets.push(s.clone())
            }
            _ => return None,
        }
    }
    Some(out)
}

impl Reader for HttpReader {
    fn read(&self) -> Result<HideList, Refused> {
        let req = HttpRequest {
            method: "GET".to_owned(),
            url: format!(
                "{}/trpc/protocolListing.hidden",
                self.base_url.trim_end_matches('/')
            ),
            headers: vec![("accept".to_owned(), "application/json".to_owned())],
            body: None,
            timeout_ms: u64::try_from(self.timeout_ms).ok(),
            refuse_redirect: true,
        };
        let res = self
            .fetch
            .fetch(&req)
            .map_err(|e| unavailable(&e.message))?;
        if !res.ok() {
            return Err(unavailable(&format!("answered {}", res.status)));
        }
        let body = json::parse(&res.body).map_err(|_| unavailable("not JSON"))?;
        parse(unwrap_trpc(&body)).ok_or_else(|| unavailable("not a hide list"))
    }
}

/// `marketTargetId`.
fn market_id(symbol: &str) -> String {
    js_trim(symbol).to_uppercase()
}

/// `assertMarketListed`: the list, or the refusal when it is unread or names this market.
pub fn assert_market_listed(
    reader: Option<&dyn Reader>,
    symbol: &str,
) -> Result<HideList, Refused> {
    let Some(reader) = reader else {
        return Err(Refused {
            code: HIDE_LIST_UNSET,
            message: "OPS_URL is unpublished, so the hide list cannot be read; no quote is given without it".to_owned(),
        });
    };
    let list = reader.read()?;
    let wanted = market_id(symbol);
    if list.markets.iter().any(|m| market_id(m) == wanted) {
        return Err(Refused {
            code: MARKET_HIDDEN,
            message: format!("{wanted} is hidden by INTAFACED and is not quoted"),
        });
    }
    Ok(list)
}

/// `withoutHiddenPools`.
pub fn without_hidden_pools(venues: Vec<Box<dyn Venue>>, list: &HideList) -> Vec<Box<dyn Venue>> {
    let hidden: Vec<String> = list
        .pools
        .iter()
        .map(|(c, a)| format!("{c}:{}", a.to_lowercase()))
        .collect();
    venues
        .into_iter()
        .filter(|v| {
            v.pool().is_none_or(|p| {
                !hidden.contains(&format!("{}:{}", p.chain_id, p.address.to_lowercase()))
            })
        })
        .collect()
}

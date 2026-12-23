use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s::CallSigner;
use service_kit::time::{Instant, zod_datetime};

use crate::errors::Refusal;

pub const REALISED_UNREAD: &str = "bank.realised_unread";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Realised {
    pub venue_id: String,
    pub as_of: Instant,
    pub realised: Amount,
    pub accounts: Vec<(String, Amount)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Read {
    Realised(Realised),
    Unread(String),
}

pub trait RealisedSource: Send + Sync {
    fn realised(
        &self,
        user_id: &str,
        asset: &str,
        since: Instant,
        until: Option<Instant>,
    ) -> Result<Read, Refusal>;
}

pub struct TradeRealised {
    base: String,
    signer: CallSigner,
    fetch: Box<dyn Fetch>,
}

impl TradeRealised {
    pub fn new(trade_url: &str, signer: CallSigner, fetch: Box<dyn Fetch>) -> TradeRealised {
        TradeRealised {
            base: trade_url.strip_suffix('/').unwrap_or(trade_url).to_owned(),
            signer,
            fetch,
        }
    }
}

fn form_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'*' | b'-' | b'.' | b'_' => {
                out.push(char::from(b));
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn decimal(s: &str) -> bool {
    let body = s.strip_prefix('-').unwrap_or(s);
    let (whole, frac) = match body.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (body, None),
    };
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    digits(whole) && frac.is_none_or(digits)
}

pub fn lower_address(s: &str) -> bool {
    s.len() == 42
        && s.starts_with("0x")
        && s.bytes()
            .skip(2)
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

struct Shaped {
    venue_id: String,
    as_of: Instant,
    realised: String,
    accounts: Vec<(String, String)>,
}

fn in_shape(body: &Json, asset: &str) -> Option<Shaped> {
    let text = |k: &str| match body.get(k) {
        Some(Json::String(s)) => Some(s.clone()),
        _ => None,
    };
    let venue_id = text("venueId").filter(|v| !v.is_empty())?;
    let got_asset = text("asset")?;
    let as_of = zod_datetime(&text("asOf")?, true)?;
    let realised = text("realised").filter(|r| decimal(r))?;
    let Some(Json::Array(rows)) = body.get("accounts") else {
        return None;
    };
    let mut accounts = Vec::new();
    for row in rows {
        let owner = match row.get("owner") {
            Some(Json::String(o)) if lower_address(o) => o.clone(),
            _ => return None,
        };
        let r = match row.get("realised") {
            Some(Json::String(r)) if decimal(r) => r.clone(),
            _ => return None,
        };
        accounts.push((owner, r));
    }
    (got_asset == asset).then_some(Shaped {
        venue_id,
        as_of,
        realised,
        accounts,
    })
}

fn code_shape(c: &str) -> bool {
    !c.is_empty()
        && c.bytes()
            .all(|b| b.is_ascii_lowercase() || b == b'_' || b == b'.')
}

impl RealisedSource for TradeRealised {
    fn realised(
        &self,
        user_id: &str,
        asset: &str,
        since: Instant,
        until: Option<Instant>,
    ) -> Result<Read, Refusal> {
        let unread = || Ok(Read::Unread(REALISED_UNREAD.to_owned()));
        let mut query = vec![
            ("userId", user_id.to_owned()),
            ("asset", asset.to_owned()),
            ("since", since.iso()),
        ];
        if let Some(u) = until {
            query.push(("until", u.iso()));
        }
        let query: Vec<String> = query
            .iter()
            .map(|(k, v)| format!("{}={}", form_encode(k), form_encode(v)))
            .collect();
        let target = format!("/internal/venue/realised?{}", query.join("&"));
        let Ok(mut headers) = self.signer.sign("", "GET", &target, "application/json") else {
            return unread();
        };
        headers.insert(
            0,
            ("content-type".to_owned(), "application/json".to_owned()),
        );
        let Ok(res) = self.fetch.fetch(&HttpRequest {
            method: "GET".to_owned(),
            url: format!("{}{target}", self.base),
            headers,
            body: None,
            timeout_ms: Some(5_000),
            refuse_redirect: false,
        }) else {
            return unread();
        };
        let body = json::parse(&res.body).unwrap_or(Json::Null);
        if !res.ok() {
            return Ok(Read::Unread(match body.get("code") {
                Some(Json::String(c)) if code_shape(c) => c.clone(),
                _ => REALISED_UNREAD.to_owned(),
            }));
        }
        let Some(Shaped {
            venue_id,
            as_of,
            realised,
            accounts: rows,
        }) = in_shape(&body, asset)
        else {
            return unread();
        };
        let amount = |s: &str| parse_amount(s).map_err(Refusal::Other);
        let mut accounts = Vec::new();
        let realised = amount(&realised)?;
        for (owner, r) in rows {
            accounts.push((owner, amount(&r)?));
        }
        Ok(Read::Realised(Realised {
            venue_id,
            as_of,
            realised,
            accounts,
        }))
    }
}

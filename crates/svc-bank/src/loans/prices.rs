use std::collections::BTreeMap;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, Rounding, format_amount, parse_amount, ratio_of};
use service_kit::time::{Instant, time_clip};

use super::risk::Mark;
use crate::errors::Refusal;
use crate::partner::refuse;

const ONE: Amount = Amount::whole(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MarkQuality {
    Mid,
    Last,
    Index,
}

impl MarkQuality {
    pub fn as_str(self) -> &'static str {
        match self {
            MarkQuality::Mid => "mid",
            MarkQuality::Last => "last",
            MarkQuality::Index => "index",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuotedMark {
    pub mark: Mark,
    pub quality: MarkQuality,
}

impl QuotedMark {
    pub fn new(
        asset_id: impl Into<String>,
        price: Amount,
        as_of: Instant,
        quality: MarkQuality,
    ) -> QuotedMark {
        QuotedMark {
            mark: Mark {
                asset_id: asset_id.into(),
                price,
                as_of,
            },
            quality,
        }
    }
}

impl AsRef<Mark> for QuotedMark {
    fn as_ref(&self) -> &Mark {
        &self.mark
    }
}

pub type Marks = BTreeMap<String, QuotedMark>;

pub trait PriceSource: Send + Sync {
    fn marks(&self, asset_ids: &[String], quote_asset_id: &str) -> Marks;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarkPolicy {
    pub max_age_seconds: i64,
    /// The staleness limit for a liquidation, tighter than a warning's on purpose: refusing to warn leaves the
    /// borrower uninformed; refusing to sell on the same mark leaves them their collateral.
    pub liquidation_max_age_seconds: i64,
    pub max_deviation_bps: i64,
    pub liquidation_qualities: Vec<MarkQuality>,
}

pub fn default_mark_policy() -> MarkPolicy {
    MarkPolicy {
        max_age_seconds: 300,
        liquidation_max_age_seconds: 60,
        max_deviation_bps: 2_000,
        liquidation_qualities: vec![MarkQuality::Index, MarkQuality::Mid],
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarkCheck {
    pub ok: bool,
    pub reason: Option<String>,
}

impl MarkCheck {
    fn ok() -> MarkCheck {
        MarkCheck {
            ok: true,
            reason: None,
        }
    }

    fn no(reason: String) -> MarkCheck {
        MarkCheck {
            ok: false,
            reason: Some(reason),
        }
    }
}

fn round_seconds(ms: i64) -> i64 {
    ms.saturating_add(500).div_euclid(1_000)
}

pub fn acceptable_for_marking(mark: &QuotedMark, now: Instant, policy: &MarkPolicy) -> MarkCheck {
    let m = &mark.mark;
    if m.price <= Amount::ZERO {
        return MarkCheck::no(format!(
            "{}: non-positive mark {}",
            m.asset_id,
            format_amount(m.price)
        ));
    }
    let age_ms = now.0.saturating_sub(m.as_of.0);
    if i128::from(age_ms) > i128::from(policy.max_age_seconds) * 1_000 {
        return MarkCheck::no(format!(
            "{}: mark is {}s old, limit {}s",
            m.asset_id,
            round_seconds(age_ms),
            policy.max_age_seconds
        ));
    }
    if age_ms < -30_000 {
        return MarkCheck::no(format!(
            "{}: mark is dated {}s in the future",
            m.asset_id,
            round_seconds(age_ms.saturating_neg())
        ));
    }
    MarkCheck::ok()
}

pub fn acceptable_for_liquidation(
    mark: &QuotedMark,
    previous: Option<Amount>,
    now: Instant,
    policy: &MarkPolicy,
) -> MarkCheck {
    let base = acceptable_for_marking(mark, now, policy);
    if !base.ok {
        return base;
    }
    let m = &mark.mark;

    if !policy.liquidation_qualities.contains(&mark.quality) {
        let allowed: Vec<&str> = policy
            .liquidation_qualities
            .iter()
            .map(|q| q.as_str())
            .collect();
        return MarkCheck::no(format!(
            "{}: mark quality \"{}\" is not a liquidation basis (allowed: {}) — a single print must not seize collateral",
            m.asset_id,
            mark.quality.as_str(),
            allowed.join(", ")
        ));
    }

    let age_ms = now.0.saturating_sub(m.as_of.0);
    if i128::from(age_ms) > i128::from(policy.liquidation_max_age_seconds) * 1_000 {
        return MarkCheck::no(format!(
            "{}: mark is {}s old, liquidation limit {}s",
            m.asset_id,
            round_seconds(age_ms),
            policy.liquidation_max_age_seconds
        ));
    }

    if let Some(previous) = previous
        && previous > Amount::ZERO
    {
        let delta = if m.price > previous {
            m.price - previous
        } else {
            previous - m.price
        };
        let deviation_bps = ratio_of(delta, previous, 10_000, Rounding::Ceil);
        if deviation_bps > i128::from(policy.max_deviation_bps) {
            return MarkCheck::no(format!(
                "{}: mark moved {deviation_bps}bps from {} to {}, breaker at {}bps — not liquidating through it",
                m.asset_id,
                format_amount(previous),
                format_amount(m.price),
                policy.max_deviation_bps
            ));
        }
    }
    MarkCheck::ok()
}

pub fn assert_acceptable_for_liquidation(
    mark: &QuotedMark,
    previous: Option<Amount>,
    now: Instant,
    policy: &MarkPolicy,
) -> Result<(), Refusal> {
    let check = acceptable_for_liquidation(mark, previous, now, policy);
    if check.ok {
        return Ok(());
    }
    Err(refuse(
        "bank.mark_unusable",
        format!(
            "Refusing to liquidate on this mark — {}",
            check.reason.unwrap_or_default()
        ),
    ))
}

pub type Clock = Box<dyn Fn() -> Instant + Send + Sync>;

pub fn system_clock() -> Instant {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    Instant(ms)
}

pub struct FixedPriceSource {
    prices: BTreeMap<String, (Amount, MarkQuality)>,
    clock: Clock,
}

impl FixedPriceSource {
    pub fn empty() -> FixedPriceSource {
        FixedPriceSource {
            prices: BTreeMap::new(),
            clock: Box::new(system_clock),
        }
    }

    pub fn new(
        prices: &[(&str, &str, Option<MarkQuality>)],
        clock: Clock,
    ) -> Result<FixedPriceSource, String> {
        let mut parsed = BTreeMap::new();
        for (asset, price, quality) in prices {
            parsed.insert(
                (*asset).to_owned(),
                (parse_amount(price)?, quality.unwrap_or(MarkQuality::Mid)),
            );
        }
        Ok(FixedPriceSource {
            prices: parsed,
            clock,
        })
    }
}

impl PriceSource for FixedPriceSource {
    fn marks(&self, asset_ids: &[String], quote_asset_id: &str) -> Marks {
        let mut out = Marks::new();
        let now = (self.clock)();
        for asset_id in asset_ids {
            if asset_id == quote_asset_id {
                out.insert(
                    asset_id.clone(),
                    QuotedMark::new(asset_id.clone(), ONE, now, MarkQuality::Index),
                );
                continue;
            }
            let Some((price, quality)) = self.prices.get(asset_id) else {
                continue;
            };
            out.insert(
                asset_id.clone(),
                QuotedMark::new(asset_id.clone(), *price, now, *quality),
            );
        }
        out
    }
}

pub struct TickerPriceSource {
    base_url: String,
    fetch: Box<dyn Fetch>,
    timeout_ms: u64,
    clock: Clock,
}

impl TickerPriceSource {
    pub fn new(
        base_url: impl Into<String>,
        fetch: Box<dyn Fetch>,
        timeout_ms: Option<u64>,
        clock: Clock,
    ) -> TickerPriceSource {
        TickerPriceSource {
            base_url: base_url.into(),
            fetch,
            timeout_ms: timeout_ms.unwrap_or(3_000),
            clock,
        }
    }

    fn one(&self, asset_id: &str, quote_asset_id: &str) -> Option<QuotedMark> {
        if asset_id == quote_asset_id {
            return Some(QuotedMark::new(
                asset_id,
                ONE,
                (self.clock)(),
                MarkQuality::Index,
            ));
        }
        let symbol = encode_uri_component(&format!("{asset_id}/{quote_asset_id}"));
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "GET".to_owned(),
                url: format!("{}/api/v1/ticker/{symbol}", self.base_url),
                headers: Vec::new(),
                body: None,
                timeout_ms: Some(self.timeout_ms),
                refuse_redirect: false,
            })
            .ok()?;
        if !res.ok() {
            return None;
        }
        let body = json::parse(&res.body).ok()?;
        if !matches!(body, Json::Object(_)) {
            return None;
        }
        let Some(Json::Number(ts)) = body.get("timestamp") else {
            return None;
        };
        let as_of = Instant(time_clip(*ts)?);

        let bid = truthy(body.get("bid"));
        let ask = truthy(body.get("ask"));
        if let (Some(bid), Some(ask)) = (bid, ask) {
            let bid = amount_of(bid)?;
            let ask = amount_of(ask)?;
            if bid > Amount::ZERO && ask > Amount::ZERO {
                let mid = bid / 2 + ask / 2 + (bid.rem_count(2) + ask.rem_count(2)) / 2;
                return Some(QuotedMark::new(asset_id, mid, as_of, MarkQuality::Mid));
            }
        }
        if let Some(last) = truthy(body.get("last")) {
            let last = amount_of(last)?;
            if last > Amount::ZERO {
                return Some(QuotedMark::new(asset_id, last, as_of, MarkQuality::Last));
            }
        }
        None
    }
}

impl PriceSource for TickerPriceSource {
    fn marks(&self, asset_ids: &[String], quote_asset_id: &str) -> Marks {
        let found: Vec<QuotedMark> = std::thread::scope(|s| {
            let handles: Vec<_> = asset_ids
                .iter()
                .map(|a| s.spawn(move || self.one(a, quote_asset_id)))
                .collect();
            handles
                .into_iter()
                .filter_map(|h| h.join().ok().flatten())
                .collect()
        });
        found
            .into_iter()
            .map(|q| (q.mark.asset_id.clone(), q))
            .collect()
    }
}

fn truthy(v: Option<&Json>) -> Option<&Json> {
    match v? {
        Json::Null | Json::Bool(false) => None,
        Json::String(s) if s.is_empty() => None,
        Json::Number(n) if *n == 0.0 || n.is_nan() => None,
        other => Some(other),
    }
}

fn amount_of(v: &Json) -> Option<Amount> {
    match v {
        Json::String(s) => parse_amount(s).ok(),
        _ => None,
    }
}

fn encode_uri_component(s: &str) -> String {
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

#[cfg(test)]
mod tests {
    use super::*;
    use service_kit::http::{FetchError, HttpResponse};

    fn amt(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    fn now() -> Instant {
        service_kit::time::js_date("2026-06-01T12:00:00Z").unwrap()
    }

    fn at(seconds_ago: i64, quality: MarkQuality, price: &str) -> QuotedMark {
        QuotedMark::new(
            "BTC",
            amt(price),
            Instant(now().0 - seconds_ago * 1_000),
            quality,
        )
    }

    fn mid(seconds_ago: i64) -> QuotedMark {
        at(seconds_ago, MarkQuality::Mid, "10000")
    }

    #[test]
    fn a_fresh_two_sided_mark_is_fit_for_both() {
        let p = default_mark_policy();
        assert!(acceptable_for_marking(&mid(5), now(), &p).ok);
        assert!(acceptable_for_liquidation(&mid(5), None, now(), &p).ok);
    }

    #[test]
    fn a_stale_mark_warns_but_does_not_seize() {
        let p = default_mark_policy();
        assert!(acceptable_for_marking(&mid(120), now(), &p).ok);
        let c = acceptable_for_liquidation(&mid(120), None, now(), &p);
        assert!(!c.ok);
        assert_eq!(
            c.reason.as_deref(),
            Some("BTC: mark is 120s old, liquidation limit 60s")
        );
        let c = acceptable_for_marking(&mid(301), now(), &p);
        assert_eq!(
            c.reason.as_deref(),
            Some("BTC: mark is 301s old, limit 300s")
        );
    }

    #[test]
    fn a_mark_from_the_future_or_non_positive_is_refused() {
        let p = default_mark_policy();
        let c = acceptable_for_marking(&mid(-120), now(), &p);
        assert!(!c.ok);
        assert_eq!(
            c.reason.as_deref(),
            Some("BTC: mark is dated 120s in the future")
        );
        let zero = QuotedMark::new("BTC", Amount::ZERO, now(), MarkQuality::Mid);
        let c = acceptable_for_marking(&zero, now(), &p);
        assert_eq!(c.reason.as_deref(), Some("BTC: non-positive mark 0"));
    }

    #[test]
    fn a_single_print_warns_but_never_seizes() {
        let p = default_mark_policy();
        let c = acceptable_for_liquidation(&at(5, MarkQuality::Last, "10000"), None, now(), &p);
        assert!(!c.ok);
        assert_eq!(
            c.reason.as_deref(),
            Some(
                "BTC: mark quality \"last\" is not a liquidation basis (allowed: index, mid) — a single print must not seize collateral"
            )
        );
        assert!(acceptable_for_marking(&at(5, MarkQuality::Last, "10000"), now(), &p).ok);
    }

    #[test]
    fn the_breaker_is_integer_bps_and_trips_on_the_line() {
        let p = default_mark_policy();
        let prev = Some(amt("10000"));
        let c = acceptable_for_liquidation(&at(5, MarkQuality::Mid, "5000"), prev, now(), &p);
        assert!(!c.ok);
        assert_eq!(
            c.reason.as_deref(),
            Some(
                "BTC: mark moved 5000bps from 10000 to 5000, breaker at 2000bps — not liquidating through it"
            )
        );
        assert!(acceptable_for_liquidation(&at(5, MarkQuality::Mid, "9000"), prev, now(), &p).ok);
        assert!(acceptable_for_liquidation(&at(5, MarkQuality::Mid, "8000"), prev, now(), &p).ok);
        assert!(!acceptable_for_liquidation(&at(5, MarkQuality::Mid, "7999"), prev, now(), &p).ok);
    }

    #[test]
    fn the_assert_refuses_bank_mark_unusable() {
        let p = default_mark_policy();
        assert!(assert_acceptable_for_liquidation(&mid(5), None, now(), &p).is_ok());
        let Err(Refusal::Bank(e)) = assert_acceptable_for_liquidation(&mid(120), None, now(), &p)
        else {
            panic!("expected a BankError");
        };
        let text = format!("{e:?}");
        assert!(text.contains("bank.mark_unusable"), "{text}");
        assert!(
            text.contains("Refusing to liquidate on this mark — BTC: mark is 120s old"),
            "{text}"
        );
    }

    #[test]
    fn the_fixed_source_prices_the_quote_asset_at_one_and_omits_the_unknown() {
        let src = FixedPriceSource::new(
            &[
                ("BTC", "60000", None),
                ("ETH", "3000", Some(MarkQuality::Last)),
            ],
            Box::new(now),
        )
        .unwrap();
        let ids: Vec<String> = ["BTC", "USDT", "ETH", "DOGE"]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
        let m = src.marks(&ids, "USDT");
        assert_eq!(m.len(), 3);
        assert_eq!(
            m["BTC"],
            QuotedMark::new("BTC", amt("60000"), now(), MarkQuality::Mid)
        );
        assert_eq!(
            m["USDT"],
            QuotedMark::new("USDT", ONE, now(), MarkQuality::Index)
        );
        assert_eq!(m["ETH"].quality, MarkQuality::Last);
        assert!(!m.contains_key("DOGE"));
    }

    struct Ticker(Vec<(&'static str, u16, &'static str)>);

    impl Fetch for Ticker {
        fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
            for (url, status, body) in &self.0 {
                if req.url == *url {
                    return Ok(HttpResponse {
                        status: *status,
                        body: (*body).to_owned(),
                    });
                }
            }
            Err(FetchError {
                message: "fetch failed".to_owned(),
            })
        }
    }

    #[test]
    fn the_ticker_reads_mid_then_last_and_omits_what_it_cannot_date() {
        let src = TickerPriceSource::new(
            "http://trade",
            Box::new(Ticker(vec![
                (
                    "http://trade/api/v1/ticker/BTC%2FUSDT",
                    200,
                    r#"{"bid":"100","ask":"101.000000000000000001","last":"5","timestamp":1780315200000}"#,
                ),
                (
                    "http://trade/api/v1/ticker/ETH%2FUSDT",
                    200,
                    r#"{"bid":null,"ask":"3","last":"2.5","timestamp":1780315200000}"#,
                ),
                (
                    "http://trade/api/v1/ticker/SOL%2FUSDT",
                    200,
                    r#"{"bid":"1","ask":"2","last":"1"}"#,
                ),
                ("http://trade/api/v1/ticker/XRP%2FUSDT", 503, "{}"),
            ])),
            None,
            Box::new(now),
        );
        let ids: Vec<String> = ["BTC", "ETH", "SOL", "XRP", "DOGE", "USDT"]
            .iter()
            .map(|s| (*s).to_owned())
            .collect();
        let m = src.marks(&ids, "USDT");
        let ts = Instant(1_780_315_200_000);
        assert_eq!(
            m["BTC"],
            QuotedMark::new("BTC", amt("100.5"), ts, MarkQuality::Mid)
        );
        assert_eq!(
            m["ETH"],
            QuotedMark::new("ETH", amt("2.5"), ts, MarkQuality::Last)
        );
        assert_eq!(m["USDT"].quality, MarkQuality::Index);
        assert_eq!(m.len(), 3);
    }
}

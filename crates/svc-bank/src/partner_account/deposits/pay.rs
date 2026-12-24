use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::s2s::{legacy_headers, system_seconds};
use service_kit::time::zod_datetime;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub id: String,
    pub asset_id: String,
    pub network_id: String,
    pub amount: String,
    pub confirmations: i64,
    pub confirmations_required: Option<i64>,
}

fn utf16(s: &str) -> usize {
    s.encode_utf16().count()
}

fn has_space(s: &str) -> bool {
    s.chars().any(service_kit::money::is_js_whitespace)
}

fn no_space(s: &str, max: usize) -> bool {
    !s.is_empty() && utf16(s) <= max && !has_space(s)
}

fn asset_id_ok(s: &str) -> bool {
    (1..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn network_id_ok(s: &str) -> bool {
    (1..=32).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn decimal_ok(s: &str) -> bool {
    let (whole, frac) = match s.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (s, None),
    };
    let digits = |t: &str| t.bytes().all(|b| b.is_ascii_digit());
    let whole_ok = whole == "0"
        || (!whole.is_empty() && whole.len() <= 30 && digits(whole) && !whole.starts_with('0'));
    whole_ok && frac.is_none_or(|f| (1..=18).contains(&f.len()) && digits(f))
}

fn int_in(v: Option<&Json>, min: i64, max: i64) -> Option<i64> {
    let Some(Json::Number(n)) = v else {
        return None;
    };
    let i: i64 = json::js_number_string(*n).parse().ok()?;
    (min..=max).contains(&i).then_some(i)
}

fn text<'a>(v: &'a Json, key: &str) -> Option<&'a str> {
    match v.get(key) {
        Some(Json::String(s)) => Some(s),
        _ => None,
    }
}

fn nullable(v: &Json, key: &str, ok: impl Fn(&str) -> bool) -> Option<Option<String>> {
    match v.get(key) {
        Some(Json::Null) => Some(None),
        Some(Json::String(s)) if ok(s) => Some(Some(s.clone())),
        _ => None,
    }
}

fn strict(v: &Json, keys: &[&str]) -> bool {
    matches!(v, Json::Object(f) if f.iter().all(|(k, _)| keys.contains(&k.as_str())))
}

fn datetime_ok(s: &str) -> bool {
    zod_datetime(s, false).is_some()
}

const STATUSES: [&str; 11] = [
    "detected",
    "confirming",
    "credited",
    "below_minimum",
    "held_for_screening",
    "held_for_release",
    "on_hold",
    "held_travel_rule",
    "rejected",
    "reversed",
    "needs_review",
];

const REASONS: [&str; 14] = [
    "below_minimum",
    "amount_mismatch",
    "unknown_asset",
    "minimum_unset",
    "confirmations_unset",
    "chain_reorg",
    "reversal_unfunded",
    "address_expired",
    "address_frozen",
    "travel_rule_unset",
    "travel_rule_declaration",
    "travel_rule_review",
    "travel_rule_counterparty",
    "travel_rule_expired",
];

const RECORD_KEYS: [&str; 14] = [
    "id",
    "assetId",
    "networkId",
    "address",
    "txHash",
    "outputIndex",
    "amount",
    "confirmations",
    "confirmationsRequired",
    "status",
    "reason",
    "minimumDeposit",
    "detectedAt",
    "creditedAt",
];

fn parse_record(r: &Json) -> Option<Json> {
    if !strict(r, &RECORD_KEYS) {
        return None;
    }
    let ok = text(r, "id").is_some_and(|s| (1..=128).contains(&utf16(s)))
        && text(r, "assetId").is_some_and(asset_id_ok)
        && text(r, "networkId").is_some_and(network_id_ok)
        && text(r, "address").is_some_and(|s| no_space(s, 256))
        && text(r, "txHash").is_some_and(|s| no_space(s, 128))
        && int_in(r.get("outputIndex"), 0, 1_000_000).is_some()
        && text(r, "amount").is_some_and(decimal_ok)
        && int_in(r.get("confirmations"), 0, 1_000_000).is_some()
        && (matches!(r.get("confirmationsRequired"), Some(Json::Null))
            || int_in(r.get("confirmationsRequired"), 1, 100_000).is_some())
        && text(r, "status").is_some_and(|s| STATUSES.contains(&s))
        && nullable(r, "reason", |s| REASONS.contains(&s)).is_some()
        && nullable(r, "minimumDeposit", decimal_ok).is_some()
        && text(r, "detectedAt").is_some_and(datetime_ok)
        && nullable(r, "creditedAt", datetime_ok).is_some();
    ok.then(|| {
        Json::Object(
            RECORD_KEYS
                .iter()
                .map(|k| ((*k).to_owned(), r.get(k).cloned().unwrap_or(Json::Null)))
                .collect(),
        )
    })
}

fn parse_records(v: &Json) -> Option<Vec<Json>> {
    if !strict(v, &["items", "total"]) {
        return None;
    }
    let Some(Json::Array(items)) = v.get("items") else {
        return None;
    };
    if items.len() > 200 {
        return None;
    }
    int_in(v.get("total"), 0, 9_007_199_254_740_991)?;
    items.iter().map(parse_record).collect()
}

pub struct HttpPay {
    pub base: Option<String>,
    pub secret: String,
    pub fetch: Box<dyn Fetch>,
}

pub fn pay_base(raw: Option<&str>) -> Option<String> {
    let url = url::Url::parse(raw?).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some_and(|q| !q.is_empty())
        || url.fragment().is_some_and(|f| !f.is_empty())
    {
        return None;
    }
    let href = url.to_string();
    Some(
        href.strip_suffix('/')
            .map_or_else(|| href.clone(), str::to_owned),
    )
}

impl HttpPay {
    fn post<T>(&self, path: &str, payload: &Json, parse: impl Fn(&Json) -> Option<T>) -> Option<T> {
        let base = self.base.as_ref()?;
        if self.secret.encode_utf16().count() < 32 {
            return None;
        }
        let body = payload.compact();
        let mut headers = vec![
            ("content-type".to_owned(), "application/json".to_owned()),
            ("cache-control".to_owned(), "no-store".to_owned()),
        ];
        headers.extend(legacy_headers("svc-bank", &self.secret, &body, system_seconds()).ok()?);
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "POST".to_owned(),
                url: format!("{base}{path}"),
                headers,
                body: Some(body),
                timeout_ms: Some(3_000),
                refuse_redirect: true,
            })
            .ok()?;
        if !res.ok() {
            return None;
        }
        parse(&json::parse(&res.body).ok()?)
    }

    pub fn pending(&self, user_id: &str) -> Option<Vec<Pending>> {
        if !(1..=128).contains(&utf16(user_id)) {
            return None;
        }
        let body = Json::obj([
            ("userId", Json::str(user_id)),
            (
                "statuses",
                Json::Array(vec![Json::str("detected"), Json::str("confirming")]),
            ),
            ("offset", Json::int(0)),
            ("limit", Json::int(101)),
        ]);
        let rows = self.post("/internal/custody-deposits/records", &body, parse_records)?;
        Some(
            rows.iter()
                .map(|r| Pending {
                    id: text(r, "id").unwrap_or_default().to_owned(),
                    asset_id: text(r, "assetId").unwrap_or_default().to_owned(),
                    network_id: text(r, "networkId").unwrap_or_default().to_owned(),
                    amount: text(r, "amount").unwrap_or_default().to_owned(),
                    confirmations: int_in(r.get("confirmations"), 0, 1_000_000).unwrap_or(0),
                    confirmations_required: int_in(r.get("confirmationsRequired"), 1, 100_000),
                })
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::indexing_slicing, reason = "a test")]
    use super::*;
    use service_kit::http::{FetchError, HttpResponse};
    use std::sync::{Arc, Mutex};

    #[derive(Clone)]
    struct Pay(Arc<Mutex<Vec<HttpRequest>>>, &'static str);

    impl Fetch for Pay {
        fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
            self.0.lock().unwrap().push(req.clone());
            Ok(HttpResponse {
                status: 200,
                body: self.1.to_owned(),
            })
        }
    }

    fn pay(body: &'static str) -> (HttpPay, Pay) {
        let seen = Pay(Arc::new(Mutex::new(Vec::new())), body);
        (
            HttpPay {
                base: pay_base(Some("http://pay:4005/")),
                secret: "a-pay-test-secret-that-is-long-enough-0".to_owned(),
                fetch: Box::new(seen.clone()),
            },
            seen,
        )
    }

    #[test]
    fn a_reply_outside_its_schema_or_a_short_secret_is_not_answering() {
        let (p, _) = pay(r#"{"items":[{"id":"d-1"}],"total":1}"#);
        assert_eq!(p.pending("u"), None);
        let (mut p, seen) = pay(r#"{"items":[],"total":0}"#);
        p.secret = "short".to_owned();
        assert_eq!(p.pending("u"), None);
        assert!(seen.0.lock().unwrap().is_empty());
        assert_eq!(pay_base(Some("ftp://pay")), None);
        assert_eq!(pay_base(Some("http://u:p@pay")), None);
        assert_eq!(pay_base(None), None);
    }

    #[test]
    fn incoming_deposits_are_asked_for_one_person_and_only_the_unfinished_ones() {
        let (p, seen) = pay(r#"{"items":[],"total":0}"#);
        assert_eq!(p.pending(""), None);
        assert!(seen.0.lock().unwrap().is_empty());
        assert_eq!(p.pending("u").unwrap(), Vec::new());
        let seen = seen.0.lock().unwrap();
        assert_eq!(
            seen[0].url,
            "http://pay:4005/internal/custody-deposits/records"
        );
        assert_eq!(
            seen[0].body.as_deref(),
            Some(r#"{"userId":"u","statuses":["detected","confirming"],"offset":0,"limit":101}"#)
        );
        assert_eq!(
            seen[0].headers[1],
            ("cache-control".to_owned(), "no-store".to_owned())
        );
        assert!(seen[0].refuse_redirect);
        assert!(decimal_ok("0.5") && decimal_ok("10") && !decimal_ok("01") && !decimal_ok("1."));
    }
}

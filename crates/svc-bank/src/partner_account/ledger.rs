use std::time::{Duration, Instant as Clock};

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, js_trim, parse_amount};
use service_kit::s2s::CallSigner;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountRef {
    pub owner_type: String,
    pub owner_id: String,
    pub asset_id: String,
    pub kind: String,
    pub purpose: Option<String>,
}

impl AccountRef {
    pub fn available(owner_type: &str, owner_id: &str, asset_id: &str) -> AccountRef {
        AccountRef {
            owner_type: owner_type.to_owned(),
            owner_id: owner_id.to_owned(),
            asset_id: asset_id.to_owned(),
            kind: "available".to_owned(),
            purpose: None,
        }
    }

    pub fn purpose(&self) -> &str {
        self.purpose.as_deref().map_or("", js_trim)
    }

    pub fn json(&self) -> Json {
        let mut fields = vec![
            ("ownerType".to_owned(), Json::str(self.owner_type.clone())),
            ("ownerId".to_owned(), Json::str(self.owner_id.clone())),
            ("assetId".to_owned(), Json::str(self.asset_id.clone())),
            ("kind".to_owned(), Json::str(self.kind.clone())),
        ];
        if !self.purpose().is_empty() {
            fields.push(("purpose".to_owned(), Json::str(self.purpose())));
        }
        Json::Object(fields)
    }

    pub fn key(&self) -> String {
        format!(
            "{}:{}:{}:{}:{}",
            self.owner_type,
            self.owner_id,
            self.asset_id,
            self.kind,
            self.purpose()
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Balance {
    pub account: AccountRef,
    pub amount: Amount,
}

pub trait Ledger: Send + Sync {
    fn balances(&self, owner_type: &str, owner_id: &str) -> Result<Vec<Balance>, String>;
}

pub struct Unwired;

impl Ledger for Unwired {
    fn balances(&self, _: &str, _: &str) -> Result<Vec<Balance>, String> {
        Err("svc-ledger is not wired".to_owned())
    }
}

const READ_TIMEOUT_MS: u64 = 3_000;
const READ_DEADLINE_MS: u64 = 5_000;
const RETRY_DELAY_MS: u64 = 150;
const RETRYABLE: [u16; 3] = [502, 503, 504];

pub struct HttpLedger {
    pub base: String,
    pub signer: CallSigner,
    pub fetch: Box<dyn Fetch>,
}

impl HttpLedger {
    pub fn call_json(&self, path: &str, body: &Json) -> Result<Json, String> {
        let base = self.base.strip_suffix('/').unwrap_or(&self.base);
        let target = format!("{base}{path}");
        let parsed = url::Url::parse(&target).map_err(|_| "Invalid URL".to_owned())?;
        let signed_target = match parsed.query() {
            Some(q) => format!("{}?{q}", parsed.path()),
            None => parsed.path().to_owned(),
        };
        let payload = body.compact();
        let started = Clock::now();
        let mut attempt = 0u32;
        loop {
            let spent = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            let left = READ_DEADLINE_MS.saturating_sub(spent);
            if left == 0 {
                return Err(format!(
                    "svc-ledger call to {path} exceeded its {READ_DEADLINE_MS}ms deadline"
                ));
            }
            let mut headers = vec![("content-type".to_owned(), "application/json".to_owned())];
            headers.extend(self.signer.sign(
                &payload,
                "POST",
                &signed_target,
                "application/json",
            )?);
            let res = self.fetch.fetch(&HttpRequest {
                method: "POST".to_owned(),
                url: target.clone(),
                headers,
                body: Some(payload.clone()),
                timeout_ms: Some(READ_TIMEOUT_MS.min(left)),
                refuse_redirect: false,
            });
            let failure = match res {
                Err(e) => e.message,
                Ok(r) if r.ok() => match json::parse(&r.body) {
                    Ok(v) => return Ok(v),
                    Err(e) => e.message,
                },
                Ok(r) if RETRYABLE.contains(&r.status) => {
                    format!("svc-ledger {path} answered {}", r.status)
                }
                Ok(r) => return Err(format!("svc-ledger {path} answered {}", r.status)),
            };
            let spent = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            if attempt >= 1 || READ_DEADLINE_MS.saturating_sub(spent) <= RETRY_DELAY_MS {
                return Err(failure);
            }
            std::thread::sleep(Duration::from_millis(RETRY_DELAY_MS));
            attempt += 1;
        }
    }
}

fn text_of(row: &Json, key: &str) -> Result<String, String> {
    match row.get(key) {
        Some(Json::String(s)) => Ok(s.clone()),
        _ => Err(format!("svc-ledger balances: {key} is not a string")),
    }
}

pub fn parse_balances(
    owner_type: &str,
    owner_id: &str,
    answer: &Json,
) -> Result<Vec<Balance>, String> {
    let Json::Array(rows) = answer else {
        return Err("svc-ledger balances: not a list".to_owned());
    };
    rows.iter()
        .map(|row| {
            if !matches!(row, Json::Object(_)) {
                return Err("svc-ledger balances: a row is not an object".to_owned());
            }
            text_of(row, "accountId")?;
            let purpose = match row.get("purpose") {
                None => None,
                Some(Json::String(p)) => Some(p.clone()).filter(|p| !p.is_empty()),
                Some(_) => return Err("svc-ledger balances: purpose is not a string".to_owned()),
            };
            Ok(Balance {
                account: AccountRef {
                    owner_type: owner_type.to_owned(),
                    owner_id: owner_id.to_owned(),
                    asset_id: text_of(row, "assetId")?,
                    kind: text_of(row, "kind")?,
                    purpose,
                },
                amount: parse_amount(&text_of(row, "amount")?)?,
            })
        })
        .collect()
}

impl Ledger for HttpLedger {
    fn balances(&self, owner_type: &str, owner_id: &str) -> Result<Vec<Balance>, String> {
        let body = Json::obj([
            ("ownerType", Json::str(owner_type)),
            ("ownerId", Json::str(owner_id)),
        ]);
        parse_balances(
            owner_type,
            owner_id,
            &self.call_json("/trpc/balances", &body)?,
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
    struct Seen(Arc<Mutex<Vec<HttpRequest>>>, Vec<(u16, &'static str)>);

    impl Fetch for Seen {
        fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
            let mut seen = self.0.lock().unwrap();
            seen.push(req.clone());
            let (status, body) = self.1.get(seen.len() - 1).copied().unwrap_or((500, ""));
            Ok(HttpResponse {
                status,
                body: body.to_owned(),
            })
        }
    }

    fn ledger(answers: Vec<(u16, &'static str)>) -> (HttpLedger, Seen) {
        let seen = Seen(Arc::new(Mutex::new(Vec::new())), answers);
        let l = HttpLedger {
            base: "http://ledger:4001/".to_owned(),
            signer: CallSigner::new(
                "svc-bank",
                "svc-ledger",
                "a-ledger-test-secret-that-is-long-enough-0",
                None,
            ),
            fetch: Box::new(seen.clone()),
        };
        (l, seen)
    }

    #[test]
    fn balances_are_one_signed_post_and_keep_the_purpose() {
        let (l, seen) = ledger(vec![(
            200,
            r#"[{"accountId":"a","assetId":"EUR","kind":"hold","purpose":"order:1","amount":"2.5"},{"accountId":"b","assetId":"EUR","kind":"available","purpose":"","amount":"-1"}]"#,
        )]);
        let rows = l.balances("user", "u1").unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].account.key(), "user:u1:EUR:hold:order:1");
        assert_eq!(rows[1].account.purpose, None);
        assert_eq!(
            rows[1].amount,
            Amount::from_scaled(-1_000_000_000_000_000_000)
        );
        let seen = seen.0.lock().unwrap();
        assert_eq!(seen[0].url, "http://ledger:4001/trpc/balances");
        assert_eq!(
            seen[0].body.as_deref(),
            Some(r#"{"ownerType":"user","ownerId":"u1"}"#)
        );
        assert_eq!(seen[0].headers[0].0, "content-type");
        assert!(seen[0].headers.len() > 1);
    }

    #[test]
    fn a_gateway_error_is_retried_once_and_a_refusal_is_not() {
        let (l, seen) = ledger(vec![(503, ""), (200, "[]")]);
        assert_eq!(l.balances("user", "u1").unwrap(), Vec::new());
        assert_eq!(seen.0.lock().unwrap().len(), 2);
        let (l, seen) = ledger(vec![(400, "{}"), (200, "[]")]);
        assert!(l.balances("user", "u1").is_err());
        assert_eq!(seen.0.lock().unwrap().len(), 1);
        assert!(Unwired.balances("user", "u").is_err());
    }
}

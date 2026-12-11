use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::{Instant, js_date};

use crate::spaces::ports::{Budget, LedgerHttp};

pub const HISTORY: Budget = Budget {
    attempt_ms: 8_000,
    retries: 1,
    deadline_ms: 12_000,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageEntry {
    pub tx_id: String,
    pub module: String,
    pub reason: String,
    pub direction: String,
    pub amount: Amount,
    pub posted_at: Instant,
    pub asset_id: String,
    pub entry_id: Option<String>,
    pub rail: Option<Option<String>>,
    pub product: Option<Option<String>>,
    pub order_id: Option<String>,
    pub withdrawal_id: Option<String>,
    pub fee: Option<Option<Amount>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageRequest {
    pub owner_type: &'static str,
    pub owner_id: String,
    pub asset_id: Option<String>,
    pub limit: usize,
    pub cursor: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page {
    pub entries: Vec<PageEntry>,
    pub next_cursor: Option<String>,
}

pub trait HistoryPages: Send + Sync {
    fn page(&self, request: &PageRequest) -> Result<Page, String>;
    fn is_test_fault(&self) -> bool {
        false
    }
}

pub struct NoPages;

impl HistoryPages for NoPages {
    fn page(&self, _: &PageRequest) -> Result<Page, String> {
        Err("svc-bank in Rust: no ledger history is wired".to_owned())
    }
}

pub struct FailingPages;

impl HistoryPages for FailingPages {
    fn page(&self, _: &PageRequest) -> Result<Page, String> {
        Err("BANK_ACTIVITY_TEST_FAULT: the ledger history read fails (TEST)".to_owned())
    }

    fn is_test_fault(&self) -> bool {
        true
    }
}

pub fn test_fault(
    raw: Option<&str>,
    app_env: Option<&str>,
    node_env: Option<&str>,
) -> Result<bool, String> {
    let raw = match raw {
        None | Some("") => return Ok(false),
        Some(r) => r,
    };
    if raw != "on" {
        return Err(format!(
            "BANK_ACTIVITY_TEST_FAULT is \"{raw}\"; leave it unset, or set it to on"
        ));
    }
    if !matches!(app_env, Some("dev" | "test")) || node_env == Some("production") {
        return Err(
            "BANK_ACTIVITY_TEST_FAULT is a TEST fault and runs only with APP_ENV exactly dev or test"
                .to_owned(),
        );
    }
    Ok(true)
}

pub struct LedgerPages(pub LedgerHttp);

fn text(j: &Json, key: &str) -> Result<String, String> {
    match j.get(key) {
        Some(Json::String(s)) => Ok(s.clone()),
        _ => Err(format!("svc-ledger historyPage: {key} is not a string")),
    }
}

fn nullable(j: &Json, key: &str) -> Option<Option<String>> {
    match j.get(key) {
        Some(Json::String(s)) => Some(Some(s.clone())),
        Some(Json::Null) => Some(None),
        _ => None,
    }
}

fn non_empty(j: &Json, key: &str) -> Option<String> {
    match j.get(key) {
        Some(Json::String(s)) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}

pub fn entry_of(e: &Json) -> Result<PageEntry, String> {
    let direction = text(e, "direction")?;
    if direction != "debit" && direction != "credit" {
        return Err("svc-ledger historyPage: direction".to_owned());
    }
    let posted = text(e, "postedAt")?;
    let posted_at = js_date(&posted).ok_or("svc-ledger historyPage: postedAt is not a date")?;
    let entry_id = match e.get("entryId") {
        Some(Json::String(s))
            if (1..=19).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) =>
        {
            Some(s.clone())
        }
        _ => None,
    };
    let fee = match e.get("fee") {
        Some(Json::String(s)) => Some(Some(parse_amount(s)?)),
        Some(Json::Null) => Some(None),
        _ => None,
    };
    Ok(PageEntry {
        tx_id: text(e, "txId")?,
        module: text(e, "module")?,
        reason: text(e, "reason")?,
        direction,
        amount: parse_amount(&text(e, "amount")?)?,
        posted_at,
        asset_id: text(e, "assetId")?,
        entry_id,
        rail: nullable(e, "rail"),
        product: nullable(e, "product"),
        order_id: non_empty(e, "orderId"),
        withdrawal_id: non_empty(e, "withdrawalId"),
        fee,
    })
}

impl HistoryPages for LedgerPages {
    fn page(&self, r: &PageRequest) -> Result<Page, String> {
        let mut body = vec![
            ("ownerType".to_owned(), Json::str(r.owner_type)),
            ("ownerId".to_owned(), Json::str(r.owner_id.clone())),
            ("kind".to_owned(), Json::str("available")),
        ];
        if let Some(a) = &r.asset_id {
            body.push(("assetId".to_owned(), Json::str(a.clone())));
        }
        #[allow(clippy::cast_possible_wrap, reason = "a page of at most 200")]
        body.push(("limit".to_owned(), Json::int(r.limit as i64)));
        if let Some(c) = &r.cursor {
            body.push(("cursor".to_owned(), Json::str(c.clone())));
        }
        let answer = self
            .0
            .call_with("/trpc/historyPage", &Json::Object(body), HISTORY)
            .map_err(|f| f.message)?;
        let Some(Json::Array(rows)) = answer.get("entries") else {
            return Err("svc-ledger historyPage: entries is not a list".to_owned());
        };
        let entries = rows.iter().map(entry_of).collect::<Result<Vec<_>, _>>()?;
        let next_cursor = match answer.get("nextCursor") {
            Some(Json::String(c)) => Some(c.clone()),
            Some(Json::Null) => None,
            _ => return Err("svc-ledger historyPage: nextCursor".to_owned()),
        };
        Ok(Page {
            entries,
            next_cursor,
        })
    }
}

pub fn amount_text(a: Amount) -> String {
    format_amount(a)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn the_test_fault_runs_only_on_an_explicit_dev_or_test_process() {
        assert_eq!(test_fault(None, None, None), Ok(false));
        assert_eq!(test_fault(Some(""), Some("prod"), None), Ok(false));
        assert_eq!(test_fault(Some("on"), Some("dev"), None), Ok(true));
        assert!(test_fault(Some("on"), Some("staging"), None).is_err());
        assert!(test_fault(Some("on"), Some("test"), Some("production")).is_err());
        assert!(test_fault(Some("yes"), Some("dev"), None).is_err());
    }

    #[test]
    fn an_entry_keeps_what_the_ledger_sent_and_refuses_a_malformed_amount() {
        let e = service_kit::json::parse(
            r#"{"txId":"t","module":"bank","reason":"bank.transfer.manual","direction":"debit","amount":"1.50","postedAt":"2026-01-01T00:00:00.000Z","assetId":"USDC","entryId":"12","rail":null,"orderId":"","fee":"0.1"}"#,
        )
        .unwrap();
        let got = entry_of(&e).unwrap();
        assert_eq!(amount_text(got.amount), "1.5");
        assert_eq!(got.entry_id.as_deref(), Some("12"));
        assert_eq!(got.rail, Some(None));
        assert_eq!(got.product, None);
        assert_eq!(got.order_id, None);
        assert_eq!(got.fee, Some(Some(parse_amount("0.1").unwrap())));
        let bad = service_kit::json::parse(
            r#"{"txId":"t","module":"m","reason":"r","direction":"debit","amount":"x","postedAt":"2026-01-01T00:00:00.000Z","assetId":"A"}"#,
        )
        .unwrap();
        assert!(entry_of(&bad).is_err());
    }
}

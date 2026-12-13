use service_kit::json::Json;
use service_kit::schema::Value;

use crate::errors::{AcademyError, Refusal};

pub const PAPER_REAL_MONEY_BANNED_KEYS: [&str; 20] = [
    "availableBalance",
    "available",
    "balance",
    "balances",
    "ledgerBalance",
    "ledgerTxId",
    "ledgerEntryId",
    "idempotencyKey",
    "holdAmount",
    "holdAsset",
    "settlementId",
    "custodyBalance",
    "withdrawableBalance",
    "withdrawableAmount",
    "realMoneyBalance",
    "fundedAmount",
    "reservedAmount",
    "walletBalance",
    "cashBalance",
    "buyingPower",
];

pub const PAPER_SEAL_FALSE_KEYS: [&str; 5] =
    ["realMoney", "realLedger", "withdrawable", "live", "isLive"];

const PAPER_VENUE: &str = "paper";

fn refuse(why: &str) -> Refusal {
    AcademyError::new(
        format!(
            "Paper payload refused — {why}. A paper flag must never be readable as real money."
        ),
        "academy.paper_looks_like_real_money",
    )
    .into()
}

pub fn is_paper_real_money_banned_key(key: &str) -> bool {
    PAPER_REAL_MONEY_BANNED_KEYS.contains(&key)
}

fn check_key(here: &str, key: &str, is_true: bool, venue: Option<String>) -> Result<(), Refusal> {
    if is_paper_real_money_banned_key(key) {
        return Err(refuse(&format!("{here} claims real custody (\"{key}\")")));
    }
    if PAPER_SEAL_FALSE_KEYS.contains(&key) && is_true {
        return Err(refuse(&format!(
            "{here} is true — paper must keep {key}=false"
        )));
    }
    if key == "venue"
        && let Some(shown) = venue
    {
        return Err(refuse(&format!(
            "{here} is {shown} — paper doors are venue={PAPER_VENUE}"
        )));
    }
    Ok(())
}

pub fn assert_never_real_money(payload: &Json, path: &str) -> Result<(), Refusal> {
    match payload {
        Json::Array(items) => {
            for (i, item) in items.iter().enumerate() {
                assert_never_real_money(item, &format!("{path}[{i}]"))?;
            }
            Ok(())
        }
        Json::Object(fields) => {
            for (key, value) in fields {
                let here = format!("{path}.{key}");
                let venue = match value {
                    Json::String(s) if s == PAPER_VENUE => None,
                    other => Some(other.compact()),
                };
                check_key(&here, key, matches!(value, Json::Bool(true)), venue)?;
                assert_never_real_money(value, &here)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

pub fn assert_paper_never_readable_as_real_money(payload: &Json) -> Result<(), Refusal> {
    assert_never_real_money(payload, "payload")
}

fn assert_value(payload: &Value, path: &str) -> Result<(), Refusal> {
    match payload {
        Value::Array(items) => {
            for (i, item) in items.iter().enumerate() {
                assert_value(item, &format!("{path}[{i}]"))?;
            }
            Ok(())
        }
        Value::Object(fields) => {
            for (key, value) in fields {
                let here = format!("{path}.{key}");
                let venue = match value {
                    Value::String(s) if s == PAPER_VENUE => None,
                    Value::Undefined => Some("undefined".to_owned()),
                    other => Some(
                        other
                            .to_json()
                            .map_or_else(|| "undefined".to_owned(), |j| j.compact()),
                    ),
                };
                check_key(&here, key, matches!(value, Value::Bool(true)), venue)?;
                assert_value(value, &here)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

pub fn assert_paper_input_never_claims_live(payload: &Value) -> Result<(), Refusal> {
    assert_value(payload, "input")
}

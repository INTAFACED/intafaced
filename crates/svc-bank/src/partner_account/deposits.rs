pub mod pay;

use std::collections::BTreeMap;

use service_kit::http::UreqFetch;
use service_kit::json::Json;
use service_kit::money::{format_amount, js_trim, parse_amount};

use self::pay::{HttpPay, pay_base};
use super::Deps;
use super::wire::env_value;
use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::refuse;

const PENDING_CAP: usize = 100;

pub struct Wiring {
    pub pay: HttpPay,
}

impl Wiring {
    pub fn from_env(env: &BTreeMap<String, String>) -> Wiring {
        Wiring {
            pay: HttpPay {
                base: pay_base(env_value(env, "PAY_URL")),
                secret: env_value(env, "INTERNAL_SERVICE_SECRET")
                    .unwrap_or_default()
                    .to_owned(),
                fetch: Box::new(UreqFetch::new()),
            },
        }
    }
}

fn utf16(s: &str) -> usize {
    s.encode_utf16().count()
}

fn asset_ok(s: &str) -> bool {
    (1..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn network_ok(s: &str) -> bool {
    (1..=32).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn invalid(message: impl Into<String>) -> Refusal {
    refuse("bank.deposit_catalogue_invalid", message)
}

fn refuse_custody(what: &str) -> Refusal {
    refuse(
        "bank.deposit_custody_unset",
        format!(
            "{what}. Crypto custody is not connected (bank.deposit_custody_unset). No address, minimum, or confirmation count is invented."
        ),
    )
}

fn validate_pending(row: &pay::Pending) -> Result<Json, Refusal> {
    if js_trim(&row.id).is_empty() || row.id != js_trim(&row.id) || utf16(&row.id) > 128 {
        return Err(invalid("Custody pending deposit id is blank"));
    }
    if !asset_ok(&row.asset_id) || !network_ok(&row.network_id) {
        return Err(invalid(
            "Custody pending deposit asset or network is not a short token",
        ));
    }
    let amount = parse_amount(&row.amount)
        .map_err(|_| invalid("Custody pending deposit amount is not an exact decimal"))?;
    if !amount.is_positive() {
        return Err(invalid("Custody pending deposit amount must be positive"));
    }
    if row.confirmations < 0 {
        return Err(invalid(
            "Custody pending confirmations are not a non-negative integer",
        ));
    }
    if row.confirmations_required.is_some_and(|n| n < 0) {
        return Err(invalid(
            "Custody pending confirmation target is not a non-negative integer",
        ));
    }
    Ok(Json::obj([
        ("id", Json::str(row.id.clone())),
        ("assetId", Json::str(row.asset_id.clone())),
        ("networkId", Json::str(row.network_id.clone())),
        ("amount", Json::str(format_amount(amount))),
        ("confirmations", Json::int(row.confirmations)),
        (
            "confirmationsRequired",
            row.confirmations_required.map_or(Json::Null, Json::int),
        ),
    ]))
}

fn pending(w: &Wiring, user: &str) -> Result<Json, Refusal> {
    let rows = w
        .pay
        .pending(user)
        .ok_or_else(|| refuse_custody("Incoming deposits are not published"))?;
    if rows.len() > PENDING_CAP {
        return Err(refuse(
            "bank.deposit_pending_unbounded",
            format!(
                "Custody returned {} incoming deposits; this door publishes at most {PENDING_CAP} and will not drop the rest",
                rows.len()
            ),
        ));
    }
    Ok(Json::obj([(
        "items",
        Json::Array(
            rows.iter()
                .map(validate_pending)
                .collect::<Result<_, _>>()?,
        ),
    )]))
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let path = ctx.call.path.strip_prefix("deposits.")?;
    let principal = ctx.principal?;
    Some(match path {
        "assets" => Err(refuse_custody("Deposit assets are not published")),
        "pending" => pending(&d.wiring.deposits, principal.user_id.as_str()),
        _ => return None,
    })
}

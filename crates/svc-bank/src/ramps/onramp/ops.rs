use service_kit::json::Json;
use service_kit::money::{format_amount, parse_amount};
use service_kit::schema::Value;
use service_kit::time::Instant;

use super::Deps;
use crate::earn::ms;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{pg, with};

pub const QUOTES_LIST_MAX: i64 = 100;

fn quotes_limit(v: Option<f64>) -> Result<i64, Refusal> {
    match v
        .and_then(service_kit::json::whole)
        .filter(|n| (1..=100).contains(n))
    {
        Some(n) => Ok(n),
        _ => Err(refuse(
            "bank.onramp_quotes_limit_unset",
            format!(
                "This fiat buy read needs a limit from 1 to {QUOTES_LIST_MAX} (bank.onramp_quotes_limit_unset)"
            ),
        )),
    }
}

fn decimal(s: String) -> Result<Json, Refusal> {
    Ok(Json::str(format_amount(
        parse_amount(&s).map_err(Refusal::Other)?,
    )))
}

fn onramp_quotes(d: &Deps<'_>, limit: i64) -> Result<Json, Refusal> {
    with(d.store, |c| {
        let rows = c
            .query(
                &format!(
                    "SELECT id::text, user_id, asset_id, amount::text, method, country, pay_amount::text, fee::text, \
                       rate::text, pay_currency, simulated, {}, {} \
                     FROM bank.ramp_onramp_quotes ORDER BY created_at DESC, id LIMIT $1",
                    ms("created_at"),
                    ms("expires_at")
                ),
                &[&limit],
            )
            .map_err(|e| pg(&e))?;
        let out = rows
            .iter()
            .map(|r| {
                let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
                let t = |i: usize| {
                    r.try_get::<_, i64>(i)
                        .map_err(|e| pg(&e))
                        .map(|v| Json::str(Instant(v).iso()))
                };
                Ok(Json::obj([
                    ("quoteId", Json::str(s(0)?)),
                    ("userId", Json::str(s(1)?)),
                    ("assetId", Json::str(s(2)?)),
                    ("amount", decimal(s(3)?)?),
                    ("method", Json::str(s(4)?)),
                    ("country", Json::str(s(5)?)),
                    ("payAmount", decimal(s(6)?)?),
                    ("fee", decimal(s(7)?)?),
                    ("rate", decimal(s(8)?)?),
                    ("payCurrency", Json::str(s(9)?)),
                    ("simulated", Json::Bool(r.try_get(10).map_err(|e| pg(&e))?)),
                    ("createdAt", t(11)?),
                    ("expiresAt", t(12)?),
                ]))
            })
            .collect::<Result<Vec<_>, Refusal>>()?;
        Ok(Json::Array(out))
    })
}

fn fees_not_known(d: &Deps<'_>, limit: i64) -> Result<Json, Refusal> {
    let rows = with(d.store, |c| {
        let rows = c
            .query(
                &format!(
                    "SELECT id::text, user_id, asset_id, amount::text, method, country, {} \
                     FROM bank.add_money_requests \
                     WHERE status = 'refused' AND refusal_code = 'bank.onramp_fee_not_known' AND quote_id IS NULL \
                     ORDER BY created_at DESC, id LIMIT $1",
                    ms("created_at")
                ),
                &[&limit],
            )
            .map_err(|e| pg(&e))?;
        rows.iter()
            .map(|r| {
                let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
                Ok(Json::obj([
                    ("requestId", Json::str(s(0)?)),
                    ("userId", Json::str(s(1)?)),
                    ("assetId", Json::str(s(2)?)),
                    ("amount", decimal(s(3)?)?),
                    ("method", Json::str(s(4)?)),
                    ("country", Json::str(s(5)?)),
                    ("refusalCode", Json::str("bank.onramp_fee_not_known")),
                    (
                        "createdAt",
                        Json::str(Instant(r.try_get(6).map_err(|e| pg(&e))?).iso()),
                    ),
                ]))
            })
            .collect::<Result<Vec<_>, Refusal>>()
    })?;
    let label = d
        .partner
        .partner
        .as_ref()
        .map_or(Json::Null, |_| Json::str(crate::partner::label()));
    Ok(Json::obj([
        ("testPartner", label),
        ("rows", Json::Array(rows)),
    ]))
}

pub fn answer(d: &Deps<'_>, path: &str, input: &Value) -> Option<Result<Json, Refusal>> {
    let limit = || quotes_limit(input.get("limit").as_number());
    Some(match path {
        "ops.onrampQuotes" => limit().and_then(|n| onramp_quotes(d, n)),
        "ops.onrampFeesNotKnown" => limit().and_then(|n| fees_not_known(d, n)),
        _ => return None,
    })
}

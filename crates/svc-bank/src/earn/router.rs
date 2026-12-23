use service_kit::json::Json;
use service_kit::money::{format_amount, parse_amount};
use service_kit::schema::Value;
use service_kit::time::Instant;

use super::service::{self, DepositAsk};
use super::{Deps, Position};
use crate::errors::Refusal;
use crate::spaces::space::with;
use crate::transfers::schedules::assert_self;

fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

fn opt_text<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    v.get(key).as_str()
}

fn bool_of(v: &Value, key: &str) -> Option<bool> {
    match v.get(key) {
        Value::Bool(b) => Some(*b),
        _ => None,
    }
}

fn iso(t: Option<Instant>) -> Json {
    t.map_or(Json::Null, |t| Json::str(t.iso()))
}

fn amount_of(s: &str) -> Result<service_kit::money::Amount, Refusal> {
    parse_amount(s).map_err(Refusal::Other)
}

fn position_row(p: &Position, at_open: Option<i64>, s: &service::Standing) -> Json {
    let k = |k: &str, v: Json| (k.to_owned(), v);
    Json::Object(vec![
        k("id", Json::str(p.id.clone())),
        k("poolId", Json::str(p.pool_id.clone())),
        k("assetId", Json::str(p.asset_id.clone())),
        k("principal", Json::str(format_amount(p.principal))),
        k("openedAt", Json::str(p.opened_at.iso())),
        k("maturesAt", iso(p.matures_at)),
        k("rateAtOpenBps", at_open.map_or(Json::Null, Json::int)),
        k("accruesFrom", Json::str(s.accrues_from.iso())),
        k("accrual", Json::str(s.accrual)),
        k("autoRenew", Json::Bool(p.auto_renew)),
        k("renewals", Json::int(s.renewals)),
        k(
            "nextPayoutOn",
            s.next_payout_on.clone().map_or(Json::Null, Json::str),
        ),
        k("staking", s.staking.map_or(Json::Null, Json::str)),
        k("unbondingStartedAt", iso(p.unbonding_started_at)),
        k("unbondsAt", iso(p.unbonds_at)),
        k(
            "unbondingDays",
            s.unbonding_days.map_or(Json::Null, Json::int),
        ),
    ])
}

fn customer(d: &Deps<'_>, user: &str, path: &str, input: &Value) -> Option<Result<Json, Refusal>> {
    let now = d.now;
    Some(match path {
        "earn.pools" => service::pools_list_limit(input.get("limit").as_number()).and_then(|_| {
            with(d.store, |c| {
                let pools = service::list_pools(
                    c,
                    opt_text(input, "assetId"),
                    input.get("limit").as_number(),
                )?;
                Ok(Json::Array(
                    pools.iter().map(|p| Json::Object(p.view())).collect(),
                ))
            })
        }),
        "earn.deposit" => (|| {
            let amount = amount_of(text(input, "amount"))?;
            let p = service::deposit(
                d,
                &DepositAsk {
                    pool_id: text(input, "poolId"),
                    user_id: user,
                    amount,
                    position_id: text(input, "positionId"),
                },
            )?;
            Ok(Json::obj([
                ("positionId", Json::str(p.id.clone())),
                ("maturesAt", iso(p.matures_at)),
            ]))
        })(),
        "earn.withdraw" => (|| {
            let id = text(input, "positionId");
            let existing = with(d.store, |c| service::position(c, id))?;
            assert_self(user, &existing.user_id)?;
            let after = service::withdraw(d, id, now, bool_of(input, "unbond") == Some(true))?;
            Ok(Json::obj([
                ("positionId", Json::str(after.id.clone())),
                ("principal", Json::str(format_amount(after.principal))),
                (
                    "status",
                    Json::str(if after.status == "closed" {
                        "closed"
                    } else {
                        "unbonding"
                    }),
                ),
                ("unbondsAt", iso(after.unbonds_at)),
            ]))
        })(),
        "earn.positions" => {
            service::positions_list_limit(input.get("limit").as_number()).and_then(|_| {
                with(d.store, |c| {
                    let limit = input.get("limit").as_number();
                    let positions = match opt_text(input, "poolId") {
                        Some(pool) if !pool.is_empty() => {
                            service::positions_in_pool(c, user, pool, limit)?
                        }
                        _ => service::positions_of(c, user, limit)?,
                    };
                    let at_open = service::rates_at_open(c, &positions)?;
                    let states = service::accrual_states(c, &positions, now)?;
                    positions
                        .iter()
                        .map(|p| {
                            let s = states.get(&p.id).ok_or_else(|| {
                                Refusal::Other(format!("no standing for {}", p.id))
                            })?;
                            Ok(position_row(p, at_open.get(&p.id).copied().flatten(), s))
                        })
                        .collect::<Result<Vec<_>, _>>()
                        .map(Json::Array)
                })
            })
        }
        "earn.interestHistory" => service::interest_list_limit(input.get("limit").as_number())
            .and_then(|_| {
                with(d.store, |c| {
                    service::interest_history(
                        c,
                        user,
                        text(input, "poolId"),
                        input.get("limit").as_number(),
                        opt_text(input, "before"),
                    )
                })
            }),
        _ => return None,
    })
}

pub fn answer(
    d: &Deps<'_>,
    user: &str,
    path: &str,
    input: &Value,
) -> Option<Result<Json, Refusal>> {
    customer(d, user, path, input)
}

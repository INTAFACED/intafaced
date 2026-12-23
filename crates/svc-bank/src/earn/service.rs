use std::collections::{HashMap, HashSet};
use std::convert::Infallible;

use postgres::GenericClient;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::interest::{
    self, DAY_MS, DAYS_PER_YEAR, accrual_boundary, accrual_date, daily_interest,
};
use super::{
    Deps, POOL_COLS, Pool, Position, ms, pool_not_found, position_closed, position_cols,
    position_not_found, rate_unset, rates,
};
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{at, in_tx, owner_list_limit, pg, with};
use crate::transfers::no_partner_bank;

pub fn pools_list_limit(limit: Option<f64>) -> Result<i64, Refusal> {
    owner_list_limit(limit, "bank.earn_pools_list_limit_unset", "earn.pools")
}

pub fn positions_list_limit(limit: Option<f64>) -> Result<i64, Refusal> {
    owner_list_limit(
        limit,
        "bank.earn_positions_list_limit_unset",
        "earn.positions",
    )
}

pub fn interest_list_limit(limit: Option<f64>) -> Result<i64, Refusal> {
    owner_list_limit(
        limit,
        "bank.earn_interest_list_limit_unset",
        "earn.interestHistory",
    )
}

fn assert_earnable(d: &Deps<'_>, asset_id: &str) -> Result<(), Refusal> {
    if asset_id == d.settings.native_asset_id {
        return Err(refuse(
            "bank.native_asset_not_earnable",
            format!(
                "{asset_id} is staked through svc-token, not through bank earn pools (§8.1) — both would write to the same ledger stake account"
            ),
        ));
    }
    Ok(())
}

fn assert_supply_open(c: &mut impl GenericClient, asset_id: &str) -> Result<(), Refusal> {
    let rows = c
        .query(
            "SELECT supply_paused FROM bank.asset_pauses WHERE asset_id = ANY($1)",
            &[&vec![asset_id.to_owned()]],
        )
        .map_err(|_| {
            refuse(
                "bank.asset_pause_unreadable",
                "The asset pause state could not be read, so the operation was refused",
            )
        })?;
    let paused = rows
        .iter()
        .any(|r| r.try_get::<_, bool>(0).unwrap_or(false));
    if paused {
        return Err(refuse(
            "bank.asset_paused",
            format!("New deposits are paused for {asset_id}"),
        ));
    }
    Ok(())
}

pub fn pool(c: &mut impl GenericClient, pool_id: &str) -> Result<Pool, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {POOL_COLS} FROM bank.earn_pools WHERE id = $1::text::uuid"),
            &[&pool_id],
        )
        .map_err(|e| pg(&e))?;
    rows.first()
        .map(Pool::from_row)
        .transpose()?
        .ok_or_else(|| pool_not_found(pool_id))
}

pub fn list_pools(
    c: &mut impl GenericClient,
    asset_id: Option<&str>,
    limit: Option<f64>,
) -> Result<Vec<Pool>, Refusal> {
    let page = pools_list_limit(limit)?;
    let rows = match asset_id {
        Some(a) => c.query(
            &format!(
                "SELECT {POOL_COLS} FROM bank.earn_pools WHERE asset_id = $1 AND status = 'open' ORDER BY apr_bps DESC LIMIT $2"
            ),
            &[&a, &page],
        ),
        None => c.query(
            &format!(
                "SELECT {POOL_COLS} FROM bank.earn_pools WHERE status = 'open' ORDER BY asset_id ASC, apr_bps DESC LIMIT $1"
            ),
            &[&page],
        ),
    }
    .map_err(|e| pg(&e))?;
    if rows.is_empty() {
        return Err(rate_unset(asset_id));
    }
    rows.iter().map(Pool::from_row).collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewPool {
    pub id: String,
    pub asset_id: String,
    pub kind: String,
    pub name: String,
    pub apr_bps: i64,
    pub term_days: Option<i64>,
    pub min_deposit: Amount,
    pub unbonding_days: Option<i64>,
}

pub fn create_pool(d: &Deps<'_>, input: &NewPool) -> Result<Pool, Refusal> {
    assert_earnable(d, &input.asset_id)?;
    let term_days = if input.kind == "fixed" {
        input.term_days
    } else {
        None
    };
    let min_deposit = format_amount(input.min_deposit);
    if let Some(u) = input.unbonding_days
        && (input.kind != "flexible" || !(1..=365).contains(&u))
    {
        return Err(refuse(
            "bank.pool_terms_invalid",
            "Only a flexible pool unbonds, for 1 to 365 days: a fixed term already has its own lock",
        ));
    }
    in_tx(d.store, |tx| {
        let made = tx
            .query(
                &format!(
                    "INSERT INTO bank.earn_pools (id, asset_id, kind, name, apr_bps, term_days, min_deposit, unbonding_days) \
                     VALUES ($1::text::uuid, $2, $3::text::bank.pool_kind, $4, $5::int8, $6::int8::int4, $7::text::numeric, $8::int8::int4) \
                     ON CONFLICT (id) DO NOTHING \
                     RETURNING {POOL_COLS}, {}",
                    ms("created_at")
                ),
                &[
                    &input.id,
                    &input.asset_id,
                    &input.kind,
                    &input.name,
                    &input.apr_bps,
                    &term_days,
                    &min_deposit,
                    &input.unbonding_days,
                ],
            )
            .map_err(|e| pg(&e))?;
        let Some(row) = made.first() else {
            let existing = pool(tx, &input.id).ok();
            let opened = tx
                .query(
                    "SELECT rate_bps::int8 FROM bank.earn_rate_changes WHERE pool_id = $1::text::uuid ORDER BY effective_at ASC LIMIT 1",
                    &[&input.id],
                )
                .map_err(|e| pg(&e))?;
            let opened_bps: Option<i64> = match opened.first() {
                Some(r) => Some(r.try_get(0).map_err(|e| pg(&e))?),
                None => None,
            };
            return match existing {
                Some(p)
                    if opened_bps == Some(input.apr_bps)
                        && p.asset_id == input.asset_id
                        && p.kind == input.kind
                        && p.name == input.name
                        && p.term_days == term_days
                        && p.min_deposit == input.min_deposit
                        && p.unbonding_days == input.unbonding_days =>
                {
                    Ok(p)
                }
                _ => Err(refuse(
                    "bank.pool_conflict",
                    format!(
                        "Pool {} already exists on different terms; a new pool needs a new id",
                        input.id
                    ),
                )),
            };
        };
        let made = Pool::from_row(row)?;
        let created_at = Instant(row.try_get(10).map_err(|e| pg(&e))?);
        rates::record(tx, &made.id, input.apr_bps, created_at, None, None)?;
        Ok(made)
    })
}

pub fn position(c: &mut impl GenericClient, position_id: &str) -> Result<Position, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.earn_positions WHERE id = $1::text::uuid",
                position_cols()
            ),
            &[&position_id],
        )
        .map_err(|e| pg(&e))?;
    rows.first()
        .map(Position::from_row)
        .transpose()?
        .ok_or_else(|| position_not_found(position_id))
}

pub fn positions_in_pool(
    c: &mut impl GenericClient,
    user_id: &str,
    pool_id: &str,
    limit: Option<f64>,
) -> Result<Vec<Position>, Refusal> {
    let page = positions_list_limit(limit)?;
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.earn_positions WHERE user_id = $1 AND pool_id = $2::text::uuid AND status = 'active' \
                  ORDER BY opened_at DESC LIMIT $3",
                position_cols()
            ),
            &[&user_id, &pool_id, &page],
        )
        .map_err(|e| pg(&e))?;
    rows.iter().map(Position::from_row).collect()
}

pub fn positions_of(
    c: &mut impl GenericClient,
    user_id: &str,
    limit: Option<f64>,
) -> Result<Vec<Position>, Refusal> {
    let page = positions_list_limit(limit)?;
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.earn_positions WHERE user_id = $1 AND status = 'active' ORDER BY opened_at DESC LIMIT $2",
                position_cols()
            ),
            &[&user_id, &page],
        )
        .map_err(|e| pg(&e))?;
    rows.iter().map(Position::from_row).collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DepositAsk<'a> {
    pub pool_id: &'a str,
    pub user_id: &'a str,
    pub amount: Amount,
    pub position_id: &'a str,
}

/// Savings sit in no partner bank, and INTAFACED holds no customer money: once the pool's own terms are met, a deposit is
/// refused.
pub fn deposit(d: &Deps<'_>, ask: &DepositAsk<'_>) -> Result<Infallible, Refusal> {
    if ask.position_id.is_empty() {
        return Err(refuse(
            "bank.position_id_required",
            "Earn deposit needs a caller-stable position id",
        ));
    }
    let p = with(d.store, |c| {
        let p = pool(c, ask.pool_id)?;
        assert_supply_open(c, &p.asset_id)?;
        Ok(p)
    })?;
    if p.status != "open" {
        return Err(refuse(
            "bank.pool_closed",
            format!("Pool \"{}\" is closed", p.name),
        ));
    }
    assert_earnable(d, &p.asset_id)?;
    if ask.amount < p.min_deposit {
        return Err(refuse(
            "bank.below_minimum",
            format!(
                "Minimum deposit for \"{}\" is {} {}",
                p.name,
                format_amount(p.min_deposit),
                p.asset_id
            ),
        ));
    }
    Err(no_partner_bank())
}

pub fn rates_at_open(
    c: &mut impl GenericClient,
    positions: &[Position],
) -> Result<HashMap<String, Option<i64>>, Refusal> {
    let mut out = HashMap::new();
    if positions.is_empty() {
        return Ok(out);
    }
    let ids: Vec<String> = positions.iter().map(|p| p.id.clone()).collect();
    let rows = c
        .query(
            "SELECT p.id::text, ( \
               SELECT c.rate_bps::int8 FROM bank.earn_rate_changes c \
                WHERE c.pool_id = p.pool_id AND c.effective_at <= p.opened_at \
                ORDER BY c.effective_at DESC LIMIT 1) \
               FROM bank.earn_positions p WHERE p.id = ANY($1::text[]::uuid[])",
            &[&ids],
        )
        .map_err(|e| pg(&e))?;
    for r in &rows {
        out.insert(
            r.try_get::<_, String>(0).map_err(|e| pg(&e))?,
            r.try_get::<_, Option<i64>>(1).map_err(|e| pg(&e))?,
        );
    }
    Ok(out)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Standing {
    pub accrues_from: Instant,
    pub accrual: &'static str,
    pub next_payout_on: Option<String>,
    pub renewals: i64,
    pub staking: Option<&'static str>,
    pub unbonding_days: Option<i64>,
}

pub fn staking_state(
    p: &Position,
    unbonding_days: Option<i64>,
    now: Instant,
) -> Option<&'static str> {
    unbonding_days?;
    Some(match p.unbonds_at {
        None => "staked",
        Some(u) if u.0 > now.0 => "unbonding",
        Some(_) => "unbonded",
    })
}

pub fn accrual_states(
    c: &mut impl GenericClient,
    positions: &[Position],
    now: Instant,
) -> Result<HashMap<String, Standing>, Refusal> {
    let mut out = HashMap::new();
    if positions.is_empty() {
        return Ok(out);
    }
    let mut pool_ids: Vec<String> = positions.iter().map(|p| p.pool_id.clone()).collect();
    pool_ids.sort();
    pool_ids.dedup();
    let ids: Vec<String> = positions.iter().map(|p| p.id.clone()).collect();
    let mut pools: HashMap<String, (i64, Option<i64>)> = HashMap::new();
    for r in &c
        .query(
            "SELECT id::text, apr_bps::int8, unbonding_days::int8 FROM bank.earn_pools WHERE id = ANY($1::text[]::uuid[])",
            &[&pool_ids],
        )
        .map_err(|e| pg(&e))?
    {
        pools.insert(
            r.try_get(0).map_err(|e| pg(&e))?,
            (
                r.try_get(1).map_err(|e| pg(&e))?,
                r.try_get(2).map_err(|e| pg(&e))?,
            ),
        );
    }
    let mut last_paid: HashMap<String, String> = HashMap::new();
    for r in &c
        .query(
            "SELECT pool_id::text, max(accrual_date)::text FROM bank.interest_accruals \
              WHERE pool_id = ANY($1::text[]::uuid[]) AND (ledger_tx_id IS NOT NULL OR planned_payouts IS NULL) \
              GROUP BY pool_id",
            &[&pool_ids],
        )
        .map_err(|e| pg(&e))?
    {
        last_paid.insert(
            r.try_get(0).map_err(|e| pg(&e))?,
            r.try_get(1).map_err(|e| pg(&e))?,
        );
    }
    let mut renewed: HashMap<String, i64> = HashMap::new();
    for r in &c
        .query(
            "SELECT position_id::text, count(*)::int8 FROM bank.earn_renewals \
              WHERE position_id = ANY($1::text[]::uuid[]) GROUP BY position_id",
            &[&ids],
        )
        .map_err(|e| pg(&e))?
    {
        renewed.insert(
            r.try_get(0).map_err(|e| pg(&e))?,
            r.try_get(1).map_err(|e| pg(&e))?,
        );
    }
    let first = |p: &Position| Instant(accrual_boundary(p.opened_at).0 + DAY_MS);
    let ahead: Vec<String> = positions
        .iter()
        .filter(|p| first(p).0 > now.0)
        .map(|p| p.id.clone())
        .collect();
    let mut paid_ahead: HashSet<String> = HashSet::new();
    if !ahead.is_empty() {
        for r in &c
            .query(
                "SELECT p.id::text FROM bank.earn_positions p \
                  WHERE p.id = ANY($1::text[]::uuid[]) \
                    AND EXISTS ( \
                      SELECT 1 FROM bank.interest_accruals a \
                       WHERE a.pool_id = p.pool_id AND a.ledger_tx_id IS NOT NULL \
                         AND a.accrual_date > (p.opened_at AT TIME ZONE 'UTC')::date \
                         AND a.created_at > p.opened_at \
                         AND a.planned_payouts @> jsonb_build_array(jsonb_build_object('userId', p.user_id::text)))",
                &[&ahead],
            )
            .map_err(|e| pg(&e))?
        {
            paid_ahead.insert(r.try_get(0).map_err(|e| pg(&e))?);
        }
    }
    let today = accrual_date(now);
    for p in positions {
        let (apr_bps, unbonding_days) = pools
            .get(&p.pool_id)
            .copied()
            .ok_or_else(|| Refusal::Other(format!("pool {} of {} not read", p.pool_id, p.id)))?;
        let accrues_from = first(p);
        let accrual = if daily_interest(p.principal, apr_bps, DAYS_PER_YEAR).ok_or_else(|| {
            Refusal::Other(format!(
                "APR must be a non-negative integer in bps, got {apr_bps}"
            ))
        })? == Amount::ZERO
        {
            "below_unit"
        } else if p.unbonding_started_at.is_some() {
            "unbonding"
        } else if p.status == "active" && (now.0 >= accrues_from.0 || paid_ahead.contains(&p.id)) {
            "accruing"
        } else {
            "waiting"
        };
        let mut next_payout_on = None;
        if accrual != "below_unit" {
            let mut days = vec![accrual_date(accrues_from), today.clone()];
            if let Some(last) = last_paid.get(&p.pool_id) {
                let start = interest::day_start(last)
                    .ok_or_else(|| Refusal::Other(format!("accrual date {last}")))?;
                days.push(accrual_date(Instant(start.0 + DAY_MS)));
            }
            days.sort();
            let mut next = days.pop();
            if let (Some(n), Some(started)) = (&next, p.unbonding_started_at)
                && *n > accrual_date(started)
            {
                next = None;
            }
            next_payout_on = next;
        }
        out.insert(
            p.id.clone(),
            Standing {
                accrues_from,
                accrual,
                next_payout_on,
                renewals: renewed.get(&p.id).copied().unwrap_or(0),
                staking: staking_state(p, unbonding_days, now),
                unbonding_days,
            },
        );
    }
    Ok(out)
}

pub fn withdraw(
    d: &Deps<'_>,
    position_id: &str,
    now: Instant,
    unbond: bool,
) -> Result<Position, Refusal> {
    in_tx(d.store, |tx| {
        let rows = tx
            .query(
                &format!(
                    "SELECT {} FROM bank.earn_positions WHERE id = $1::text::uuid FOR UPDATE",
                    position_cols()
                ),
                &[&position_id],
            )
            .map_err(|e| pg(&e))?;
        let Some(row) = rows.first() else {
            return Err(position_not_found(position_id));
        };
        let row = Position::from_row(row)?;
        if row.status == "closed" {
            return Err(position_closed());
        }
        if row.status == "pending" {
            return Err(refuse(
                "bank.position_pending",
                format!(
                    "Position {position_id} is still pending — resume the deposit before withdrawing"
                ),
            ));
        }
        if let Some(m) = row.matures_at.filter(|m| m.0 > now.0) {
            return Err(refuse(
                "bank.position_locked",
                format!("Fixed-term position is locked until {}", m.iso()),
            ));
        }
        let pools = tx
            .query(
                "SELECT unbonding_days::int8 FROM bank.earn_pools WHERE id = $1::text::uuid",
                &[&row.pool_id],
            )
            .map_err(|e| pg(&e))?;
        let unbonding_days: Option<i64> = match pools.first() {
            Some(r) => r.try_get(0).map_err(|e| pg(&e))?,
            None => None,
        };
        if let (Some(days), None) = (unbonding_days, row.unbonds_at) {
            if !unbond {
                return Err(refuse(
                    "bank.unbond_not_confirmed",
                    format!(
                        "This saving unbonds for {days} days before it is paid back; confirm the unbonding to start it"
                    ),
                ));
            }
            let unbonds_at = Instant(now.0 + days * DAY_MS);
            tx.execute(
                &format!(
                    "UPDATE bank.earn_positions SET unbonding_started_at = {}, unbonds_at = {} \
                      WHERE id = $1::text::uuid AND unbonds_at IS NULL",
                    at("$2"),
                    at("$3")
                ),
                &[&position_id, &now.0, &unbonds_at.0],
            )
            .map_err(|e| pg(&e))?;
            return Ok(Position {
                unbonding_started_at: Some(now),
                unbonds_at: Some(unbonds_at),
                ..row
            });
        }
        if let Some(u) = row.unbonds_at.filter(|u| u.0 > now.0) {
            if unbond {
                return Ok(row);
            }
            return Err(refuse(
                "bank.position_unbonding",
                format!("This saving is unbonding until {}", u.iso()),
            ));
        }
        Err(no_partner_bank())
    })
}

pub fn interest_history(
    c: &mut impl GenericClient,
    user_id: &str,
    pool_id: &str,
    limit: Option<f64>,
    before: Option<&str>,
) -> Result<Json, Refusal> {
    let page = interest_list_limit(limit)?;
    pool(c, pool_id)?;
    let mine = Json::Array(vec![Json::obj([("userId", Json::str(user_id))])]).compact();
    let days = c
        .query(
            "SELECT a.accrual_date::text, a.rate_bps::int8, p.amount, a.ledger_tx_id \
               FROM bank.interest_accruals a \
               CROSS JOIN LATERAL jsonb_to_recordset(a.planned_payouts) AS p(\"userId\" text, amount text) \
              WHERE a.pool_id = $1::text::uuid AND a.ledger_tx_id IS NOT NULL AND a.planned_payouts @> $2::text::jsonb \
                AND p.\"userId\" = $3 \
                AND ($4::text IS NULL OR a.accrual_date < $4::text::date) \
              ORDER BY a.accrual_date DESC LIMIT $5",
            &[&pool_id, &mine, &user_id, &before, &page],
        )
        .map_err(|e| pg(&e))?;
    let total: String = c
        .query_one(
            "SELECT COALESCE(SUM(p.amount::numeric), 0)::text \
               FROM bank.interest_accruals a \
               CROSS JOIN LATERAL jsonb_to_recordset(a.planned_payouts) AS p(\"userId\" text, amount text) \
              WHERE a.pool_id = $1::text::uuid AND a.ledger_tx_id IS NOT NULL AND a.planned_payouts @> $2::text::jsonb \
                AND p.\"userId\" = $3",
            &[&pool_id, &mine, &user_id],
        )
        .map_err(|e| pg(&e))?
        .try_get(0)
        .map_err(|e| pg(&e))?;
    let unitemised: i64 = c
        .query_one(
            "SELECT count(*)::int8 FROM bank.interest_accruals \
              WHERE pool_id = $1::text::uuid AND ledger_tx_id IS NOT NULL AND planned_payouts IS NULL AND paid_amount > 0",
            &[&pool_id],
        )
        .map_err(|e| pg(&e))?
        .try_get(0)
        .map_err(|e| pg(&e))?;
    let mut rows = Vec::new();
    for r in &days {
        let amount = parse_amount(&r.try_get::<_, String>(2).map_err(|e| pg(&e))?)
            .map_err(Refusal::Other)?;
        rows.push(Json::obj([
            (
                "date",
                Json::str(r.try_get::<_, String>(0).map_err(|e| pg(&e))?),
            ),
            ("rateBps", Json::int(r.try_get(1).map_err(|e| pg(&e))?)),
            ("amount", Json::str(format_amount(amount))),
            (
                "ledgerTxId",
                Json::str(r.try_get::<_, String>(3).map_err(|e| pg(&e))?),
            ),
        ]));
    }
    Ok(Json::obj([
        ("days", Json::Array(rows)),
        (
            "total",
            Json::str(format_amount(parse_amount(&total).map_err(Refusal::Other)?)),
        ),
        ("unitemisedDays", Json::int(unitemised)),
    ]))
}

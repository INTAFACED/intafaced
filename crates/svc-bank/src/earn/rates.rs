use postgres::GenericClient;
use service_kit::time::Instant;

use crate::errors::Refusal;
use crate::spaces::space::{at, pg};

pub fn record(
    c: &mut impl GenericClient,
    pool_id: &str,
    rate_bps: i64,
    effective_at: Instant,
    reason: Option<&str>,
    approval_id: Option<&str>,
) -> Result<(), Refusal> {
    c.execute(
        &format!(
            "INSERT INTO bank.earn_rate_changes (pool_id, rate_bps, effective_at, reason, approval_id) \
             VALUES ($1::text::uuid, $2::int8::int4, {}, $4, $5)",
            at("$3")
        ),
        &[&pool_id, &rate_bps, &effective_at.0, &reason, &approval_id],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

pub fn rate_for_day(
    c: &mut impl GenericClient,
    pool_id: &str,
    boundary: Instant,
    pool_bps: i64,
) -> Result<i64, Refusal> {
    let row = c
        .query_one(
            &format!(
                "SELECT \
                   (SELECT rate_bps::int8 FROM bank.earn_rate_changes WHERE pool_id = $1::text::uuid AND effective_at <= {} \
                     ORDER BY effective_at DESC LIMIT 1), \
                   (SELECT rate_bps::int8 FROM bank.earn_rate_changes WHERE pool_id = $1::text::uuid \
                     ORDER BY effective_at ASC LIMIT 1)",
                at("$2")
            ),
            &[&pool_id, &boundary.0],
        )
        .map_err(|e| pg(&e))?;
    let in_force: Option<i64> = row.try_get(0).map_err(|e| pg(&e))?;
    let first: Option<i64> = row.try_get(1).map_err(|e| pg(&e))?;
    Ok(in_force.or(first).unwrap_or(pool_bps))
}

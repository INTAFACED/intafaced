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

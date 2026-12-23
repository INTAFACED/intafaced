use service_kit::money::{Amount, js_trim, parse_amount};
use service_kit::time::{Instant, civil_from_days, days_from_civil};

use crate::db::{Retryable, StoreError};
use crate::errors::AgentError;

/// A person's limit over all their agents. Runs still count against one that is stored; nothing writes a new one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Limits {
    pub asset_id: String,
    pub per_call: Amount,
    pub per_session: Amount,
    pub per_period: Amount,
    pub period: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SpendError {
    Agent(AgentError),
    Store(StoreError),
}

impl From<StoreError> for SpendError {
    fn from(e: StoreError) -> SpendError {
        SpendError::Store(e)
    }
}

impl From<postgres::Error> for SpendError {
    fn from(e: postgres::Error) -> SpendError {
        SpendError::Store(StoreError::from(e))
    }
}

impl Retryable for SpendError {
    fn store(&self) -> Option<&StoreError> {
        match self {
            SpendError::Store(s) => Some(s),
            SpendError::Agent(_) => None,
        }
    }
}

fn refusal(code: &'static str, key: &str, message: String) -> SpendError {
    SpendError::Agent(AgentError {
        code,
        user_key: key.to_owned(),
        message,
    })
}

fn unset(what: &str) -> SpendError {
    refusal(
        "agents.spend_limit_unset",
        "agents.refused.spend_limit_unset",
        format!("{what} is blank — refusing rather than inventing a spend limit"),
    )
}

fn invalid(what: &str) -> SpendError {
    refusal(
        "agents.spend_limit_invalid",
        "agents.refused.spend_limit_invalid",
        format!("{what} is not a usable spend limit"),
    )
}

pub fn parse_spend_amount(raw: Option<&str>, field: &str) -> Result<Amount, SpendError> {
    let Some(raw) = raw.filter(|r| !js_trim(r).is_empty()) else {
        return Err(unset(field));
    };
    match parse_amount(js_trim(raw)) {
        Ok(a) if a >= Amount::ZERO => Ok(a),
        _ => Err(invalid(field)),
    }
}

pub fn period_start(period: &str, now: Instant) -> Instant {
    let day = now.0.div_euclid(86_400_000);
    let (y, m, _) = civil_from_days(day);
    let start = match period {
        "day" => day,
        "month" => days_from_civil(y, m, 1),
        _ => day - (day + 3).rem_euclid(7),
    };
    Instant(start * 86_400_000)
}

pub fn decide_reservation(
    limits: &Limits,
    session_used: Amount,
    period_used: Amount,
    amount: Amount,
) -> Result<(), (&'static str, Amount)> {
    if amount > limits.per_call {
        return Err(("call", limits.per_call));
    }
    if session_used + amount > limits.per_session {
        return Err(("session", limits.per_session));
    }
    if period_used + amount > limits.per_period {
        return Err(("period", limits.per_period));
    }
    Ok(())
}

fn limits_of(row: &postgres::Row) -> Result<Limits, SpendError> {
    let amount = |i: usize| -> Result<Amount, SpendError> {
        let t: String = row.try_get(i)?;
        parse_amount(&t).map_err(|e| SpendError::Store(StoreError::new(e, None)))
    };
    Ok(Limits {
        asset_id: row.try_get(0)?,
        per_call: amount(1)?,
        per_session: amount(2)?,
        per_period: amount(3)?,
        period: row.try_get(4)?,
    })
}

const LIMIT_COLUMNS: &str = "asset_id, per_call::text, per_session::text, per_period::text, period";

pub fn read_limit(
    c: &mut impl postgres::GenericClient,
    user_id: &str,
) -> Result<Option<Limits>, SpendError> {
    c.query(
        &format!("SELECT {LIMIT_COLUMNS} FROM agents.user_spend_limits WHERE user_id = $1::text"),
        &[&user_id],
    )?
    .first()
    .map(limits_of)
    .transpose()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn uses_utc_day_monday_week_and_calendar_month() {
        let at = |s: &str| service_kit::time::js_date(s).unwrap();
        let friday = at("2026-10-23T15:04:00.000Z");
        assert_eq!(
            period_start("day", friday).iso(),
            "2026-10-23T00:00:00.000Z"
        );
        assert_eq!(
            period_start("week", friday).iso(),
            "2026-10-19T00:00:00.000Z"
        );
        assert_eq!(
            period_start("month", friday).iso(),
            "2026-10-01T00:00:00.000Z"
        );
        assert_eq!(
            period_start("week", at("2026-10-18T23:00:00.000Z")).iso(),
            "2026-10-12T00:00:00.000Z"
        );
    }

    fn cap() -> Limits {
        Limits {
            asset_id: "IFC".to_owned(),
            per_call: Amount::from_scaled(10),
            per_session: Amount::from_scaled(15),
            per_period: Amount::from_scaled(20),
            period: "day".to_owned(),
        }
    }

    #[test]
    fn allows_a_call_that_lands_on_each_cap() {
        assert_eq!(
            decide_reservation(&cap(), Amount::ZERO, Amount::ZERO, Amount::from_scaled(10)),
            Ok(())
        );
        assert_eq!(
            decide_reservation(
                &cap(),
                Amount::from_scaled(5),
                Amount::ZERO,
                Amount::from_scaled(10)
            ),
            Ok(())
        );
        assert_eq!(
            decide_reservation(
                &cap(),
                Amount::ZERO,
                Amount::from_scaled(10),
                Amount::from_scaled(10)
            ),
            Ok(())
        );
    }

    #[test]
    fn names_the_cap_that_would_be_exceeded() {
        assert_eq!(
            decide_reservation(&cap(), Amount::ZERO, Amount::ZERO, Amount::from_scaled(11)),
            Err(("call", Amount::from_scaled(10)))
        );
        assert_eq!(
            decide_reservation(
                &cap(),
                Amount::from_scaled(6),
                Amount::ZERO,
                Amount::from_scaled(10)
            ),
            Err(("session", Amount::from_scaled(15)))
        );
        assert_eq!(
            decide_reservation(
                &cap(),
                Amount::ZERO,
                Amount::from_scaled(11),
                Amount::from_scaled(10)
            ),
            Err(("period", Amount::from_scaled(20)))
        );
    }
}

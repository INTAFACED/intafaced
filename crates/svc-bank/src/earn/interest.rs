use service_kit::money::{Amount, Rounding, mul_ratio};
use service_kit::time::Instant;

pub const DAYS_PER_YEAR: i64 = 365;

pub const DAY_MS: i64 = 24 * 60 * 60 * 1000;

pub fn daily_interest(principal: Amount, apr_bps: i64, days_per_year: i64) -> Option<Amount> {
    if principal <= Amount::ZERO {
        return Some(Amount::ZERO);
    }
    if apr_bps < 0 {
        return None;
    }
    if apr_bps == 0 {
        return Some(Amount::ZERO);
    }
    let annual = mul_ratio(principal, i128::from(apr_bps), 10_000, Rounding::Floor);
    Some(mul_ratio(
        annual,
        1,
        i128::from(days_per_year),
        Rounding::Floor,
    ))
}

pub fn accrual_date(at: Instant) -> String {
    at.iso()[..10].to_owned()
}

pub fn accrual_boundary(at: Instant) -> Instant {
    Instant(at.0.div_euclid(DAY_MS) * DAY_MS)
}

pub fn day_start(day: &str) -> Option<Instant> {
    service_kit::time::js_date(&format!("{day}T00:00:00Z"))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use service_kit::money::parse_amount;

    fn a(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    #[test]
    fn a_day_of_interest_rounds_down_in_the_reserves_favour() {
        assert_eq!(
            daily_interest(a("1000"), 500, DAYS_PER_YEAR),
            Some(a("0.136986301369863013"))
        );
        assert_eq!(
            daily_interest(a("1000"), 0, DAYS_PER_YEAR),
            Some(Amount::ZERO)
        );
        assert_eq!(
            daily_interest(Amount::ZERO, 500, DAYS_PER_YEAR),
            Some(Amount::ZERO)
        );
        assert_eq!(daily_interest(a("1000"), -1, DAYS_PER_YEAR), None);
        assert_eq!(
            daily_interest(Amount::from_scaled(1), 1, DAYS_PER_YEAR),
            Some(Amount::ZERO)
        );
    }

    #[test]
    fn the_day_and_its_boundary_are_utc() {
        let at = service_kit::time::js_date("2026-03-04T23:59:59.999Z").unwrap();
        assert_eq!(accrual_date(at), "2026-03-04");
        assert_eq!(accrual_boundary(at).iso(), "2026-03-04T00:00:00.000Z");
        assert_eq!(day_start("2026-03-04"), Some(accrual_boundary(at)));
    }
}

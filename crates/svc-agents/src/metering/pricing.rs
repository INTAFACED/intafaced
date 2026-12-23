use std::collections::BTreeMap;

use service_kit::money::Amount;
use service_kit::time::Instant;

pub const TOKENS_PER_PRICE_UNIT: i128 = 1_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModelPrice {
    pub input_per_million: Amount,
    pub output_per_million: Amount,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UsageGroup {
    pub input_tokens: i128,
    pub output_tokens: i128,
    pub price: ModelPrice,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PricingError(pub String);

pub fn token_cost(tokens: i128, price_per_million: Amount) -> Result<Amount, PricingError> {
    if tokens < 0 {
        return Err(PricingError(format!(
            "Token count must not be negative, got {tokens}"
        )));
    }
    if price_per_million < Amount::ZERO {
        return Err(PricingError(format!(
            "Price must not be negative, got {}",
            service_kit::money::format_amount(price_per_million)
        )));
    }
    let numerator = price_per_million
        .checked_times(tokens)
        .ok_or_else(|| PricingError("Token cost overflows".to_owned()))?;
    let quotient = numerator / TOKENS_PER_PRICE_UNIT;
    Ok(if numerator.rem_count(TOKENS_PER_PRICE_UNIT).is_zero() {
        quotient
    } else {
        quotient + Amount::UNIT
    })
}

pub fn window_cost(groups: &[UsageGroup]) -> Result<Amount, PricingError> {
    let mut merged: BTreeMap<(Amount, Amount), (i128, i128)> = BTreeMap::new();
    for g in groups {
        let e = merged
            .entry((g.price.input_per_million, g.price.output_per_million))
            .or_insert((0, 0));
        e.0 += g.input_tokens;
        e.1 += g.output_tokens;
    }
    let mut total: Amount = Amount::ZERO;
    for ((input_price, output_price), (input, output)) in merged {
        total += token_cost(input, input_price)?;
        total += token_cost(output, output_price)?;
    }
    Ok(total)
}

pub fn window_id_for(at: Instant, window_minutes: i64) -> Result<String, PricingError> {
    if window_minutes < 1 || (24 * 60) % window_minutes != 0 {
        return Err(PricingError(format!(
            "Usage window must be a whole number of minutes dividing 1440, got {window_minutes}"
        )));
    }
    let ms_into_day = at.0.rem_euclid(86_400_000);
    let minutes_into_day = ms_into_day / 60_000;
    let slot = minutes_into_day / window_minutes;
    let day = at.iso().get(0..10).unwrap_or_default().to_owned();
    Ok(format!("{day}#{slot:04}"))
}

pub fn charge_key_for(session_id: &str, window_id: &str) -> String {
    format!("agent.usage:{session_id}:{window_id}")
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use service_kit::money::{format_amount, parse_amount};

    fn a(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    fn price(i: &str, o: &str) -> ModelPrice {
        ModelPrice {
            input_per_million: a(i),
            output_per_million: a(o),
        }
    }

    fn group(input_tokens: i128, output_tokens: i128, price: ModelPrice) -> UsageGroup {
        UsageGroup {
            input_tokens,
            output_tokens,
            price,
        }
    }

    fn at(iso: &str) -> Instant {
        service_kit::time::js_date(iso).unwrap()
    }

    const DUST: &str = "0.000000000000000001";

    #[test]
    fn rounds_up_so_a_non_zero_usage_is_never_free() {
        assert_eq!(token_cost(1, a(DUST)).unwrap(), Amount::from_scaled(1));
        assert_eq!(format_amount(token_cost(1, a(DUST)).unwrap()), DUST);
    }

    #[test]
    fn accepts_counts_past_a_double() {
        assert_eq!(
            format_amount(token_cost(10_000_000_000, a("1")).unwrap()),
            "10000"
        );
    }

    #[test]
    fn refuses_a_negative_count_or_rate_rather_than_pricing_it() {
        assert!(token_cost(-1, a("1")).is_err());
        assert!(token_cost(1, -Amount::from_scaled(1)).is_err());
    }

    #[test]
    fn sums_exact_token_counts_and_rounds_once_not_once_per_call() {
        let dust = price(DUST, "0");
        let per_call = window_cost(&[group(1, 0, dust)]).unwrap() * 3;
        let per_window = window_cost(&[group(3, 0, dust)]).unwrap();
        assert_eq!(format_amount(per_call), "0.000000000000000003");
        assert_eq!(format_amount(per_window), DUST);
        assert!(per_window < per_call);
    }

    #[test]
    fn merges_groups_at_the_same_rate_so_the_bill_does_not_depend_on_row_grouping() {
        let rate = price(DUST, "0");
        let split =
            window_cost(&[group(1, 0, rate), group(1, 0, rate), group(1, 0, rate)]).unwrap();
        let whole = window_cost(&[group(3, 0, rate)]).unwrap();
        assert_eq!(split, whole);
    }

    #[test]
    fn keeps_different_rates_apart() {
        let cost = window_cost(&[
            group(1_000_000, 0, price("3", "15")),
            group(1_000_000, 0, price("1", "5")),
        ])
        .unwrap();
        assert_eq!(format_amount(cost), "4");
    }

    #[test]
    fn never_straddles_midnight() {
        assert_eq!(
            window_id_for(at("2026-07-27T23:59:59.999Z"), 15).unwrap(),
            "2026-07-27#0095"
        );
        assert_eq!(
            window_id_for(at("2026-07-28T00:00:00.000Z"), 15).unwrap(),
            "2026-07-28#0000"
        );
    }

    #[test]
    fn refuses_a_window_length_that_does_not_divide_a_day() {
        assert!(window_id_for(at("2026-07-28T00:00:00.000Z"), 7).is_err());
        assert!(window_id_for(at("2026-07-28T00:00:00.000Z"), 0).is_err());
    }
}

use service_kit::money::{Amount, Rounding, mul_div, mul_ratio, mul_rounded};

use super::risk::{Round, ltv_bps};

const ONE: Amount = Amount::whole(1);
const BPS: i128 = 10_000;

pub fn quote_value(quantity: Amount, price: Amount, rounding: Round) -> Amount {
    mul_rounded(quantity, price, rounding.kit())
}

fn collateral_value(quantity: Amount, price: Amount) -> Amount {
    quote_value(quantity, price, Round::Floor)
}

pub fn minimum_collateral(
    debt_value: Amount,
    collateral_price: Amount,
    max_ltv_bps: i64,
) -> Result<Amount, String> {
    if debt_value <= Amount::ZERO || collateral_price <= Amount::ZERO || max_ltv_bps <= 0 {
        return Err("minimumCollateral needs a positive debt value, price and LTV cap".to_owned());
    }
    let fits = |c: Amount| {
        ltv_bps(debt_value, collateral_value(c, collateral_price)).is_ok_and(|l| l <= max_ltv_bps)
    };
    let per_price = mul_div(debt_value, BPS * ONE, collateral_price, Rounding::Ceil);
    let mut hi = mul_ratio(per_price, 1, i128::from(max_ltv_bps), Rounding::Ceil)
        .saturating_add(Amount::UNIT);
    while !fits(hi) {
        match hi.checked_times(2) {
            Some(next) => hi = next,
            None => {
                hi = Amount::MAX;
                break;
            }
        }
    }
    let mut lo: Amount = Amount::from_scaled(1);
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if fits(mid) {
            hi = mid;
        } else {
            lo = mid + Amount::from_scaled(1);
        }
    }
    Ok(lo)
}

pub fn liquidation_price(
    debt_value: Amount,
    collateral: Amount,
    liquidation_ltv_bps: i64,
) -> Result<Amount, String> {
    if collateral == Amount::ZERO || liquidation_ltv_bps == 0 {
        return Err("Division by zero".to_owned());
    }
    let per_collateral = mul_div(debt_value, BPS * ONE, collateral, Rounding::Ceil);
    Ok(mul_ratio(
        per_collateral,
        1,
        i128::from(liquidation_ltv_bps),
        Rounding::Ceil,
    ))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OriginationFee {
    NotSet,
    Published { bps: i64 },
}

pub fn origination_fee(raw: Option<&str>) -> OriginationFee {
    let text = service_kit::money::js_trim(raw.unwrap_or(""));
    if text.is_empty() || text.len() > 5 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return OriginationFee::NotSet;
    }
    match text.parse::<i64>() {
        Ok(bps) if bps <= 10_000 => OriginationFee::Published { bps },
        _ => OriginationFee::NotSet,
    }
}

pub fn origination_fee_on(principal: Amount, bps: i64) -> Amount {
    mul_ratio(principal, i128::from(bps), BPS, Rounding::Ceil)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::loans::risk::DEFAULT_LIQUIDATION_POLICY;
    use service_kit::money::parse_amount;

    fn amt(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    fn opens_at(debt_value: Amount, collateral: Amount, price: Amount, cap: i64) -> bool {
        ltv_bps(debt_value, mul_rounded(collateral, price, Rounding::Floor)).unwrap() <= cap
    }

    #[test]
    fn minimum_collateral_is_the_smallest_pledge_the_opening_check_accepts() {
        for (debt, price, cap) in [
            ("1000", "60000", 5_000),
            ("1000", "60000", 3_333),
            ("0.000001", "61234.56789", 5_000),
            ("250000", "0.0001", 9_000),
            ("7", "3", 1),
        ] {
            let (d, p) = (amt(debt), amt(price));
            let c = minimum_collateral(d, p, cap).unwrap();
            assert!(opens_at(d, c, p, cap), "{debt} {price} {cap}");
            assert!(
                !opens_at(d, c - Amount::from_scaled(1), p, cap),
                "{debt} {price} {cap}"
            );
        }
    }

    #[test]
    fn minimum_collateral_refuses_a_zero_debt_price_or_cap() {
        let msg = "minimumCollateral needs a positive debt value, price and LTV cap";
        assert_eq!(
            minimum_collateral(Amount::ZERO, ONE, 5_000).unwrap_err(),
            msg
        );
        assert_eq!(
            minimum_collateral(ONE, Amount::ZERO, 5_000).unwrap_err(),
            msg
        );
        assert_eq!(minimum_collateral(ONE, ONE, 0).unwrap_err(), msg);
    }

    #[test]
    fn the_quote_for_1000_usdt_against_btc_at_60000() {
        let debt_value = quote_value(amt("1000"), ONE, Round::Ceil);
        let required = minimum_collateral(debt_value, amt("60000"), 5_000).unwrap();
        assert_eq!(required, Amount::from_scaled(33_333_333_333_333_334));
        assert_eq!(
            ltv_bps(
                debt_value,
                quote_value(required, amt("60000"), Round::Floor)
            )
            .unwrap(),
            5_000
        );
        assert_eq!(
            liquidation_price(
                amt("1000"),
                required,
                DEFAULT_LIQUIDATION_POLICY.liquidation_ltv_bps
            )
            .unwrap(),
            Amount::from_scaled(35_294_117_647_058_822_823_530)
        );
        assert_eq!(
            liquidation_price(Amount::from_scaled(1), Amount::ZERO, 8_500).unwrap_err(),
            "Division by zero"
        );
    }

    #[test]
    fn the_origination_fee() {
        for raw in [
            None,
            Some(""),
            Some("   "),
            Some("abc"),
            Some("1.5"),
            Some("-1"),
            Some("10001"),
        ] {
            assert_eq!(origination_fee(raw), OriginationFee::NotSet, "{raw:?}");
        }
        assert_eq!(
            origination_fee(Some("0")),
            OriginationFee::Published { bps: 0 }
        );
        assert_eq!(
            origination_fee(Some(" 50 ")),
            OriginationFee::Published { bps: 50 }
        );
        assert_eq!(origination_fee_on(amt("1000"), 50), amt("5"));
        assert_eq!(
            origination_fee_on(Amount::from_scaled(1), 1),
            Amount::from_scaled(1)
        );
    }
}

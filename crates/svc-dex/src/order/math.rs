//! The price-trigger arithmetic (`order/trigger-math.ts`), on 18-place integers.

/// `minOutForFill`: `minOut` pro-rated to a partial fill, rounded up.
pub fn min_out_for_fill(fill_in: i128, amount_in: i128, min_out: i128) -> i128 {
    if fill_in <= 0 || amount_in <= 0 || min_out <= 0 {
        return 0;
    }
    service_kit::money::mul_div_count(
        min_out,
        fill_in,
        amount_in,
        service_kit::money::Rounding::Ceil,
    )
}

/// `percentString`: `part / whole` as a percentage, up to four places, trailing zeros dropped.
pub fn percent_string(part: i128, whole: i128) -> Result<String, String> {
    if whole <= 0 || part < 0 {
        return Err("percentage needs a positive denominator".to_owned());
    }
    let scaled = service_kit::money::mul_div_count(
        part,
        1_000_000,
        whole,
        service_kit::money::Rounding::Trunc,
    );
    let whole_part = scaled / 10_000;
    let frac = format!("{:04}", scaled % 10_000);
    let frac = frac.trim_end_matches('0');
    Ok(if frac.is_empty() {
        format!("{whole_part}")
    } else {
        format!("{whole_part}.{frac}")
    })
}

pub const VARIANTS: [&str; 4] = ["buy_above", "buy_below", "sell_above", "sell_below"];

/// `triggerReached`.
pub fn trigger_reached(variant: &str, price: i128, trigger: i128) -> bool {
    match variant {
        "buy_above" | "sell_above" => price >= trigger,
        _ => price <= trigger,
    }
}

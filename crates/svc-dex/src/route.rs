//! The smart order router's arithmetic (`router-quote.ts`): effective price after fees and settlement, greedy over the
//! venues' quotes, ties broken on venue id so routing is a function of the quote set.
//!
//! Amounts are 18-place integers as in the TypeScript. Products are formed in 256 bits (`mul_div`), so each quotient is
//! the bigint one whenever it fits an i128; an amount past that (far beyond any `numeric(38,18)` input's product) is
//! refused as an internal error rather than wrapped.

use std::cmp::Ordering;

use service_kit::json::Json;
use service_kit::money::{Amount, Rounding, format_amount, mul_div, mul_ratio};

const SCALE: Amount = Amount::ONE;
const BPS: i128 = 10_000;

/// `book` or `pool`.
pub type Kind = &'static str;

/// One venue's quote for the size it can fill.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VenueQuote {
    pub venue: String,
    pub kind: Kind,
    pub fillable_qty: Amount,
    pub quote_amount: Amount,
    pub fee_bps: i64,
    pub settlement_cost: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Leg {
    pub venue: String,
    pub kind: Kind,
    pub qty: Amount,
    pub quote_amount: Amount,
    pub effective_price: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Route {
    pub legs: Vec<Leg>,
    pub filled_qty: Amount,
    pub unfilled_qty: Amount,
    pub total_quote_amount: Amount,
}

/// A thrown `RangeError`: the call answers it as tRPC's internal error with this message.
pub type Thrown = String;

fn add(a: Amount, b: Amount) -> Result<Amount, Thrown> {
    a.scaled()
        .checked_add(b.scaled())
        .map(Amount::from_scaled)
        .ok_or_else(|| "amount out of range".to_owned())
}

fn sub(a: Amount, b: Amount) -> Result<Amount, Thrown> {
    a.scaled()
        .checked_sub(b.scaled())
        .map(Amount::from_scaled)
        .ok_or_else(|| "amount out of range".to_owned())
}

/// `priceTake`: what taking `take` of this quote costs (buy) or yields (sell), and the effective price.
fn price_take(q: &VenueQuote, side: &str, take: Amount) -> Result<(Amount, Amount), Thrown> {
    if !q.fillable_qty.is_positive() || !take.is_positive() {
        return Err("cannot price a quote with no fillable quantity".to_owned());
    }
    // Pro-rate only the venue notional. Settlement stays whole.
    let variable = mul_div(q.quote_amount, take, q.fillable_qty, Rounding::Trunc);
    let fee = i128::from(q.fee_bps);
    if side == "buy" {
        let received = sub(take, mul_ratio(take, fee, BPS, Rounding::Trunc))?;
        if !received.is_positive() {
            return Err("venue fee consumes the entire fill".to_owned());
        }
        let quote_amount = add(variable, q.settlement_cost)?;
        return Ok((
            quote_amount,
            mul_div(quote_amount, SCALE, received, Rounding::Trunc),
        ));
    }
    let proceeds = sub(
        sub(variable, mul_ratio(variable, fee, BPS, Rounding::Trunc))?,
        q.settlement_cost,
    )?;
    Ok((proceeds, mul_div(proceeds, SCALE, take, Rounding::Trunc)))
}

/// JavaScript's `<` on strings: UTF-16 code units.
fn js_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// `route(request, quotes)`.
pub fn route(side: &str, qty: Amount, quotes: &[VenueQuote]) -> Result<Route, Thrown> {
    if !qty.is_positive() {
        return Err("route quantity must be positive".to_owned());
    }
    let mut open: Vec<&VenueQuote> = quotes
        .iter()
        .filter(|q| q.fillable_qty.is_positive())
        .collect();
    let mut legs = Vec::new();
    let mut remaining = qty;
    let mut total = Amount::ZERO;
    while remaining.is_positive() && !open.is_empty() {
        let mut ranked = Vec::with_capacity(open.len());
        for (i, q) in open.iter().enumerate() {
            let take = if q.fillable_qty < remaining {
                q.fillable_qty
            } else {
                remaining
            };
            let (quote_amount, effective) = price_take(q, side, take)?;
            ranked.push((i, take, quote_amount, effective));
        }
        // Stable, as Array.prototype.sort is: buy cheapest first, sell highest proceeds first, then venue id.
        ranked.sort_by(|a, b| {
            let better = if side == "buy" {
                a.3.cmp(&b.3)
            } else {
                b.3.cmp(&a.3)
            };
            better.then_with(|| {
                let (va, vb) = (open.get(a.0), open.get(b.0));
                match (va, vb) {
                    (Some(x), Some(y)) => js_cmp(&x.venue, &y.venue),
                    _ => Ordering::Equal,
                }
            })
        });
        let Some(&(index, take, quote_amount, effective)) = ranked.first() else {
            break;
        };
        let Some(best) = open.get(index).copied() else {
            break;
        };
        legs.push(Leg {
            venue: best.venue.clone(),
            kind: best.kind,
            qty: take,
            quote_amount,
            effective_price: effective,
        });
        remaining = sub(remaining, take)?;
        total = add(total, quote_amount)?;
        open.remove(index);
    }
    Ok(Route {
        legs,
        filled_qty: sub(qty, remaining)?,
        unfilled_qty: remaining,
        total_quote_amount: total,
    })
}

/// `presentRoute(route, { kind, executable })`.
pub fn present(r: &Route, kind: &str, executable: bool) -> Json {
    Json::obj([
        ("kind", Json::str(kind)),
        ("executable", Json::Bool(executable)),
        (
            "legs",
            Json::Array(
                r.legs
                    .iter()
                    .map(|l| {
                        Json::obj([
                            ("venue", Json::str(l.venue.clone())),
                            ("kind", Json::str(l.kind)),
                            ("qty", Json::str(format_amount(l.qty))),
                            ("quoteAmount", Json::str(format_amount(l.quote_amount))),
                            (
                                "effectivePrice",
                                Json::str(format_amount(l.effective_price)),
                            ),
                        ])
                    })
                    .collect(),
            ),
        ),
        ("filledQty", Json::str(format_amount(r.filled_qty))),
        ("unfilledQty", Json::str(format_amount(r.unfilled_qty))),
        (
            "totalQuoteAmount",
            Json::str(format_amount(r.total_quote_amount)),
        ),
    ])
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use service_kit::money::parse_amount;

    fn q(venue: &str, kind: Kind, fill: &str, amount: &str, fee: i64, settle: &str) -> VenueQuote {
        VenueQuote {
            venue: venue.to_owned(),
            kind,
            fillable_qty: parse_amount(fill).unwrap(),
            quote_amount: parse_amount(amount).unwrap(),
            fee_bps: fee,
            settlement_cost: parse_amount(settle).unwrap(),
        }
    }

    #[test]
    fn routes_as_the_recording_did() {
        let quotes = [
            q("a", "book", "1", "100", 5, "0"),
            q("b", "pool", "5", "510", 30, "0.1"),
        ];
        let r = route("buy", parse_amount("2").unwrap(), &quotes).unwrap();
        assert_eq!(
            present(&r, "preview", false).compact(),
            r#"{"kind":"preview","executable":false,"legs":[{"venue":"a","kind":"book","qty":"1","quoteAmount":"100","effectivePrice":"100.050025012506253126"},{"venue":"b","kind":"pool","qty":"1","quoteAmount":"102.1","effectivePrice":"102.407221664994984954"}],"filledQty":"2","unfilledQty":"0","totalQuoteAmount":"202.1"}"#
        );
    }
}

use postgres::GenericClient;
use service_kit::money::{Amount, Rounding, format_amount, mul_div};
use service_kit::time::Instant;

use crate::errors::Refusal;
use crate::loans::prices::{MarkPolicy, MarkQuality, PriceSource, acceptable_for_liquidation};
use crate::partner::refuse;
use crate::spaces::space::pg;

const ONE: Amount = Amount::whole(1);

pub struct Policy {
    pub mark: MarkPolicy,
    pub deviation_lookback_seconds: i64,
}

pub fn default_policy() -> Policy {
    Policy {
        mark: MarkPolicy {
            max_age_seconds: 60,
            liquidation_max_age_seconds: 60,
            max_deviation_bps: 2_000,
            liquidation_qualities: vec![MarkQuality::Index, MarkQuality::Mid],
        },
        deviation_lookback_seconds: 3_600,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Quote {
    pub settlement_asset_id: String,
    pub settlement_amount: Amount,
    pub funding_asset_id: String,
    pub funding_amount: Amount,
    pub rate: Amount,
    pub quality: &'static str,
    pub rate_as_of: Instant,
}

pub fn funding_for(settlement_amount: Amount, rate: Amount) -> Result<Amount, Refusal> {
    if rate <= Amount::ZERO {
        return Err(refuse(
            "bank.mark_invalid",
            format!(
                "Refusing to convert at a non-positive rate {}",
                format_amount(rate)
            ),
        ));
    }
    Ok(mul_div(settlement_amount, ONE, rate, Rounding::Ceil))
}

pub struct Previous {
    pub rate: Amount,
    pub accepted_at: Instant,
}

pub fn quote(
    rates: &dyn PriceSource,
    funding_asset_id: &str,
    settlement_asset_id: &str,
    settlement_amount: Amount,
    previous: Option<Previous>,
    now: Instant,
    policy: &Policy,
) -> Result<Quote, Refusal> {
    let marks = rates.marks(&[funding_asset_id.to_owned()], settlement_asset_id);
    let Some(mark) = marks.get(funding_asset_id) else {
        return Err(refuse(
            "bank.mark_missing",
            format!(
                "No rate for {funding_asset_id} in {settlement_asset_id} \u{2014} refusing to convert a card spend at a rate nobody quoted"
            ),
        ));
    };
    let previous_rate = previous
        .filter(|p| {
            i128::from(now.0 - p.accepted_at.0)
                <= i128::from(policy.deviation_lookback_seconds) * 1000
        })
        .map(|p| p.rate);
    let check = acceptable_for_liquidation(mark, previous_rate, now, &policy.mark);
    if !check.ok {
        return Err(refuse(
            "bank.mark_unusable",
            format!(
                "Refusing to convert this card spend on that rate \u{2014} {}",
                check.reason.unwrap_or_default()
            ),
        ));
    }
    Ok(Quote {
        settlement_asset_id: settlement_asset_id.to_owned(),
        settlement_amount,
        funding_asset_id: funding_asset_id.to_owned(),
        funding_amount: funding_for(settlement_amount, mark.mark.price)?,
        rate: mark.mark.price,
        quality: mark.quality.as_str(),
        rate_as_of: mark.mark.as_of,
    })
}

pub fn last_accepted_rate(
    c: &mut impl GenericClient,
    card_id: &str,
) -> Result<Option<Previous>, Refusal> {
    let rows = c
        .query(
            "SELECT c.rate::text, floor(extract(epoch from c.rate_as_of) * 1000)::int8 \
               FROM bank.card_conversions c \
               JOIN bank.card_authorizations a ON a.id = c.authorization_id \
              WHERE a.card_id = $1::text::uuid AND c.rate_quality <> 'partner' \
              ORDER BY c.created_at DESC LIMIT 1",
            &[&card_id],
        )
        .map_err(|e| pg(&e))?;
    rows.first()
        .map(|r| {
            Ok(Previous {
                rate: service_kit::money::parse_amount(&r.get::<_, String>(0))
                    .map_err(Refusal::Other)?,
                accepted_at: Instant(r.get(1)),
            })
        })
        .transpose()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use crate::loans::prices::{FixedPriceSource, QuotedMark};
    use service_kit::money::parse_amount;

    fn amt(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    struct One(Option<QuotedMark>);

    impl PriceSource for One {
        fn marks(&self, _: &[String], _: &str) -> crate::loans::prices::Marks {
            self.0
                .iter()
                .map(|m| (m.mark.asset_id.clone(), m.clone()))
                .collect()
        }
    }

    const NOW: Instant = Instant(1_767_225_600_000);

    #[test]
    fn converts_a_settlement_amount_into_funding_units_at_the_quoted_rate() {
        assert_eq!(funding_for(amt("100"), amt("2")).unwrap(), amt("50"));
        assert_eq!(funding_for(amt("1.5"), amt("0.5")).unwrap(), amt("3"));
    }

    #[test]
    fn rounds_up_so_a_spend_never_leaves_the_rail_one_unit_short() {
        let funding = funding_for(amt("1"), amt("3")).unwrap();
        assert_eq!(format_amount(funding), "0.333333333333333334");
        assert!(mul_div(funding, amt("3"), ONE, Rounding::Trunc) >= amt("1"));
    }

    #[test]
    fn is_monotonic_in_the_settlement_amount_and_exact_at_the_full_amount() {
        let rate = amt("1.0837");
        let full = funding_for(amt("100"), rate).unwrap();
        let mut last = Amount::ZERO;
        for part in ["0.01", "1", "33.33", "99.99", "100"] {
            let f = funding_for(amt(part), rate).unwrap();
            assert!(f >= last && f <= full);
            last = f;
        }
        assert_eq!(funding_for(amt("100"), rate).unwrap(), full);
    }

    #[test]
    fn refuses_a_non_positive_rate_rather_than_treating_it_as_a_free_card() {
        for rate in [Amount::ZERO, -Amount::UNIT] {
            let Err(Refusal::Bank(e)) = funding_for(amt("1"), rate) else {
                panic!()
            };
            assert_eq!(e.row.code, "bank.mark_invalid");
        }
    }

    #[test]
    fn makes_quote_refuse_by_name_rather_than_return_a_number() {
        let Err(Refusal::Bank(e)) = quote(
            &FixedPriceSource::empty(),
            "USDT",
            "EUR",
            amt("10"),
            None,
            NOW,
            &default_policy(),
        ) else {
            panic!()
        };
        assert_eq!(e.row.code, "bank.mark_missing");
    }

    #[test]
    fn refuses_a_last_trade_rate_and_a_stale_rate_both_by_name() {
        for (quality, age) in [(MarkQuality::Last, 0), (MarkQuality::Mid, 61_000)] {
            let src = One(Some(QuotedMark::new(
                "USDT",
                amt("0.9"),
                Instant(NOW.0 - age),
                quality,
            )));
            let Err(Refusal::Bank(e)) =
                quote(&src, "USDT", "EUR", amt("10"), None, NOW, &default_policy())
            else {
                panic!()
            };
            assert_eq!(e.row.code, "bank.mark_unusable");
        }
    }

    #[test]
    fn trips_on_a_rate_that_jumped_since_the_last_spend_unless_that_spend_is_too_old() {
        let src = One(Some(QuotedMark::new(
            "USDT",
            amt("1.5"),
            NOW,
            MarkQuality::Mid,
        )));
        let recent = Previous {
            rate: amt("1"),
            accepted_at: Instant(NOW.0 - 60_000),
        };
        let Err(Refusal::Bank(e)) = quote(
            &src,
            "USDT",
            "EUR",
            amt("10"),
            Some(recent),
            NOW,
            &default_policy(),
        ) else {
            panic!()
        };
        assert_eq!(e.row.code, "bank.mark_unusable");
        let old = Previous {
            rate: amt("1"),
            accepted_at: Instant(NOW.0 - 3_601_000),
        };
        let q = quote(
            &src,
            "USDT",
            "EUR",
            amt("10"),
            Some(old),
            NOW,
            &default_policy(),
        )
        .unwrap();
        assert_eq!(q.rate, amt("1.5"));
    }

    // Catches: the frozen card conversion storing the time it was made instead of the time of the rate it used (rate_as_of on bank.card_conversions, kept for a dispute) (#15153); both are an Instant, so types miss it, and every other case quotes a mark timed at `now`.
    #[test]
    fn keeps_the_time_of_the_rate_not_the_time_of_the_quote() {
        let as_of = Instant(NOW.0 - 5_000);
        let src = One(Some(QuotedMark::new(
            "USDT",
            amt("0.9"),
            as_of,
            MarkQuality::Mid,
        )));
        let q = quote(&src, "USDT", "EUR", amt("10"), None, NOW, &default_policy()).unwrap();
        assert_eq!(q.rate_as_of, as_of);
    }
}

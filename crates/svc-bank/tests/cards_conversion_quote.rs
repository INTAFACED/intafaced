#![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]

use service_kit::money::{Amount, parse_amount};
use service_kit::time::Instant;
use svc_bank::cards::moves::conversion::{default_policy, quote};
use svc_bank::loans::prices::{MarkQuality, Marks, PriceSource, QuotedMark};

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

struct One(QuotedMark);

impl PriceSource for One {
    fn marks(&self, _: &[String], _: &str) -> Marks {
        Marks::from([(self.0.mark.asset_id.clone(), self.0.clone())])
    }
}

const NOW: Instant = Instant(1_767_225_600_000);

// Catches: the frozen card conversion storing the time it was made instead of the time of the rate it used (rate_as_of on bank.card_conversions, kept for a dispute); both are an Instant, so types miss it, and every other case quotes a mark timed at `now`.
#[test]
fn keeps_the_time_of_the_rate_not_the_time_of_the_quote() {
    let as_of = Instant(NOW.0 - 5_000);
    let src = One(QuotedMark::new("USDT", amt("0.9"), as_of, MarkQuality::Mid));
    let q = quote(&src, "USDT", "EUR", amt("10"), None, NOW, &default_policy()).unwrap();
    assert_eq!(q.rate_as_of, as_of);
}

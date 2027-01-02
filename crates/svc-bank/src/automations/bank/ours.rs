//! What we take when somebody pays a shop. It is part of the one total they see before they pay, and never comes on top of it.
use super::{DAY, Deps, Refusal, pg, with};
use service_kit::time::Instant;

/// Everything together costs at most this many percent more than the rupiah do at the partner's rate, and at the market's.
const MOST: i128 = 2;
/// Cents a calendar month, in Jakarta's time, on which we take nothing from somebody who trades here.
const FREE: i64 = 30_000;
/// So long ago at most somebody traded who trades here.
const TRADED: i64 = 30 * DAY;
/// A yes is asked for again after a day, a no sooner: whoever has just made a first trade gets the better price.
const YES_MS: i64 = DAY;
const NO_MS: i64 = 600_000;

const USED: &str = "
SELECT COALESCE(sum(p.debit-CASE WHEN s.back_ms IS NOT NULL THEN p.debit ELSE
    (SELECT COALESCE(sum(f.cents),0)::int8 FROM bank.shop_refunds f WHERE f.paid=o.id AND NOT f.new_guest AND f.back_ms IS NOT NULL) END),0)::int8
FROM bank.shop_payments s JOIN bank.bank_plans p ON p.id=s.plan JOIN bank.bank_orders o ON o.plan=p.id
WHERE s.user_id=$1 AND NOT bank.never_paid(o.stage) AND o.due_ms>=floor(extract(epoch FROM
    date_trunc('month',to_timestamp($2::int8/1000.0) AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')*1000)::int8";

#[derive(Debug, PartialEq, Eq)]
pub(super) struct Ours {
    pub cents: i64,
    /// What is left of this month's part without ours. Nothing: they don't trade here, or nobody could say.
    pub free: Option<i64>,
}

/// Whether so many cents for so many rupiah are more than that. `rate`: hundredths of a rupiah for a dollar, `times` over.
pub(super) fn over((cost, minor): (i64, i64), rate: i128, times: i128) -> bool {
    i128::from(cost) * rate > i128::from(minor) * (100 + MOST) * 100 * times
}
/// `rate`: hundredths of a rupiah for a dollar. Rounded down, and nothing where the partner's own rounding has used it up.
fn most(cost: i64, minor: i64, rate: i64) -> i64 {
    let cap = i128::from(minor) * (100 + MOST) * 100 / i128::from(rate.max(1));
    i64::try_from(cap - i128::from(cost)).unwrap_or(0).max(0)
}
/// Cents that the partner asks beyond the rupiah at the rate it names itself. Those are rounded up, as its price is, so the lines that somebody reads add up
/// to what leaves. `per_dollar`: whole rupiah.
pub(super) fn theirs((cost, minor): (i64, i64), per_dollar: i64) -> i64 {
    let rate = i128::from(per_dollar.max(1));
    let at_rate = (i128::from(minor) * 100 + rate - 1) / rate;
    i64::try_from((i128::from(cost) - at_rate).max(0)).unwrap_or(0)
}
/// Only on what goes beyond the free part, rounded down.
fn beyond(ours: i64, cost: i64, free: i64) -> i64 {
    let over = cost.saturating_sub(free.max(0)).max(0);
    let part = i128::from(ours) * i128::from(over) / i128::from(cost.max(1));
    i64::try_from(part).unwrap_or(0)
}

/// `may`: the partner allows it. `cost`: the cents it asks for `minor` rupiah. `plan`: a payment that may be written down already, and then its price stands.
pub(super) fn of(
    d: &Deps<'_>,
    user: &str,
    (cost, minor, rate): (i64, i64, i64),
    plan: Option<&str>,
    may: bool,
) -> Result<Ours, Refusal> {
    let most = most(cost, minor, rate);
    with(d.store(), |c| {
        if let Some(plan) = plan
            && let Some(row) = c
                .query_opt(
                    "SELECT ours FROM bank.shop_payments WHERE plan=$1::text::uuid AND user_id=$2",
                    &[&plan, &user],
                )
                .map_err(|e| pg(&e))?
        {
            return Ok(Ours {
                cents: row.get(0),
                free: None,
            });
        }
        if !may {
            return Ok(Ours {
                cents: 0,
                free: None,
            });
        }
        let trades = c
            .query_opt(
                "SELECT trades FROM bank.shop_guests WHERE user_id=$1",
                &[&user],
            )
            .map_err(|e| pg(&e))?
            .map(|row| row.get::<_, bool>(0));
        Ok(match trades {
            Some(false) => Ours {
                cents: most,
                free: None,
            },
            Some(true) => {
                let used: i64 = c
                    .query_one(USED, &[&user, &d.now().0])
                    .map_err(|e| pg(&e))?
                    .get(0);
                let free = (FREE - used).max(0);
                Ours {
                    cents: beyond(most, cost, free),
                    free: Some(free),
                }
            }
            // What we can't know costs them nothing.
            None => Ours {
                cents: 0,
                free: None,
            },
        })
    })
}

/// Asks the trading service, and keeps what it said before where it doesn't answer. The price itself only reads what is written, so it
/// can't change between the screen and the hold.
pub(super) fn learn(d: &Deps<'_>, user: &str) -> Result<(), Refusal> {
    let now = d.now().0;
    let fresh = with(d.store(), |c| {
        c.query_opt(
            "SELECT 1 FROM bank.shop_guests WHERE user_id=$1 AND asked_ms>$2-CASE WHEN trades THEN $3::int8 ELSE $4::int8 END",
            &[&user, &now, &YES_MS, &NO_MS],
        )
        .map(|row| row.is_some())
        .map_err(|e| pg(&e))
    })?;
    if fresh {
        return Ok(());
    }
    let asked = d.w.pay_yourself.realised.as_ref();
    let Some(trades) = asked.and_then(|source| source.trades(user, Instant(now - TRADED))) else {
        return Ok(());
    };
    with(d.store(), |c| {
        c.execute(
            "INSERT INTO bank.shop_guests(user_id,trades,asked_ms) VALUES($1,$2,$3)
             ON CONFLICT(user_id) DO UPDATE SET trades=excluded.trades,asked_ms=excluded.asked_ms",
            &[&user, &trades, &now],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}

#[cfg(test)]
mod tests {
    use super::{beyond, most, theirs};

    #[test]
    fn the_total_is_never_more_than_two_percent_over_the_rate() {
        // Rp 45,000 at 18,522 are $2.4295…: the partner asks for $2.43, and $2.478… is the most it may be.
        assert_eq!(most(243, 45_000, 1_852_200), 4);
        // The market gives more rupiah for a dollar than the partner says, so less is left for us.
        assert_eq!(most(243, 45_000, 1_861_400), 3);
        // The partner's rounding has used up what two percent of a small price are.
        assert_eq!(most(27, 5_000, 1_852_200), 0);
        for minor in (1..=3_000_000).step_by(977) {
            let cost = (minor * 100 + 18_521) / 18_522;
            let total = cost + most(cost, minor, 1_852_200);
            assert!(total == cost || total * 18_522 <= minor * 102, "{minor}");
        }
    }

    // Catches: cents that leave a wallet and that no line names.
    #[test]
    fn what_the_partner_asks_over_its_own_rate_is_its_part() {
        assert_eq!(theirs((504, 92_500), 18_500), 4);
        assert_eq!(theirs((333, 61_000), 18_500), 3);
        // Nothing but its rounding up to the cent: no part.
        assert_eq!(theirs((243, 45_000), 18_522), 0);
        assert_eq!(theirs((500, 92_500), 18_500), 0);
        // Less than its own rate says is no part below nothing.
        assert_eq!(theirs((499, 92_500), 18_500), 0);
    }

    #[test]
    fn only_what_is_over_the_free_part_has_ours() {
        assert_eq!(beyond(100, 5_000, 30_000), 0);
        assert_eq!(beyond(100, 5_000, 5_000), 0);
        assert_eq!(beyond(100, 5_000, 2_500), 50);
        assert_eq!(beyond(100, 5_000, 0), 100);
        assert_eq!(beyond(3, 5_000, 4_999), 0);
    }
}

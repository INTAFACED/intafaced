//! What a dollar is worth in rupiah, from a market the partner has no part in. Without it a partner could hide a margin in the rate it states,
//! and our ceiling of two percent would be measured against that. Rates are hundredths of a rupiah for one dollar.
use super::{Bank, Deps, Json, Refusal, field, ours, pg, positive, rail, refuse, with};
use service_kit::http::{Fetch, HttpRequest, UreqFetch};
use service_kit::json;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicI64, Ordering};

/// So often the market is asked while nothing is wrong, and so long after a try that failed.
const EVERY_MS: i64 = 20_000;
const AGAIN_MS: i64 = 10_000;
/// A jump is measured against everything heard within this time.
const CALM_MS: i64 = 600_000;
/// Nobody has traded for so long: the feed stands still, whatever it answers. Measured over ten days, the longest pause was 20 minutes.
const ASLEEP_MS: i64 = 1_800_000;
const KEEPS_MS: i64 = 604_800_000;
/// Prices follow the market in steps of one in a thousand.
const STEP: i128 = 1_000;

enum Source {
    /// The best offers of a public market, as `{"bidPrice","askPrice","closeTime"}`.
    Market(String),
    /// A test stack without a network has one rate for good.
    Fixed(i64),
}
pub(super) struct Rate {
    source: Source,
    old_ms: i64,
    /// Hundredths of a percent.
    apart: i64,
    jump: i64,
    tried: AtomicI64,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Heard {
    asked: i64,
    traded: i64,
    bid: i64,
    ask: i64,
    steady: i64,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Why {
    /// None, too old, or the market itself can't say: nobody guesses one.
    Unknown,
    Jumped,
    Apart,
    /// Its rate is fair, and with what it adds to it the payment isn't.
    Dear,
}
const KINDS: [(Why, &str, &str); 4] = [
    (
        Why::Unknown,
        "rate_unknown",
        "No fresh market rate for the rupiah. Payments at shops wait until there is one.",
    ),
    (
        Why::Jumped,
        "rate_jumped",
        "The rupiah has jumped against the dollar. Payments at shops wait until it has been calm for ten minutes.",
    ),
    (
        Why::Apart,
        "rate_apart",
        "The partner’s rupiah rate is too far from the market’s. Payments at shops wait until they agree.",
    ),
    (
        Why::Dear,
        "rate_dear",
        "The partner asks for more than two percent over the market. A payment at a shop was refused, and nothing left the customer.",
    ),
];
/// What one payment costs at the partner, in cents, and its rupiah.
pub(super) type Bill = (i64, i64);

/// Whether `a` is more than `most` hundredths of a percent away from `b`.
fn beyond(a: i128, b: i128, most: i64) -> bool {
    (a - b).abs() * 10_000 > b * i128::from(most)
}
impl Heard {
    /// Twice the middle, so that nothing is rounded.
    fn twice(self) -> i128 {
        i128::from(self.bid) + i128::from(self.ask)
    }
    fn middle(self) -> i64 {
        // Up: the guest's ceiling only gets lower by it.
        i64::try_from((self.twice() + 1) / 2).unwrap_or(self.ask)
    }
}
/// `heard`: the newest first.
fn market(rate: &Rate, heard: &[Heard], now: i64) -> Result<Heard, Why> {
    let newest = *heard.first().ok_or(Why::Unknown)?;
    if !(0..=rate.old_ms).contains(&(now - newest.asked))
        || now - newest.traded > ASLEEP_MS
        || beyond(i128::from(newest.ask), i128::from(newest.bid), rate.apart)
    {
        return Err(Why::Unknown);
    }
    let jumped = heard.iter().any(|was| {
        now - was.asked <= CALM_MS
            && (newest.twice() - was.twice()).abs() * 10_000 >= was.twice() * i128::from(rate.jump)
    });
    if jumped {
        return Err(Why::Jumped);
    }
    Ok(newest)
}
/// `partner`: whole rupiah for a dollar, as it states them. A fixed fee shows in the whole price only, so that is judged as well. Its last cent may
/// come from rounding up.
fn agrees(rate: &Rate, market: Heard, partner: i64, bill: Option<Bill>) -> Result<(), Why> {
    if beyond(i128::from(partner) * 200, market.twice(), rate.apart) {
        return Err(Why::Apart);
    }
    match bill {
        Some((cost, minor)) if ours::over((cost - 1, minor), market.twice(), 2) => Err(Why::Dear),
        _ => Ok(()),
    }
}
/// "18582.00" in hundredths. Anything finer or stranger isn't read.
fn hundredths(text: &str) -> Option<i64> {
    let (whole, part) = text.split_once('.').unwrap_or((text, ""));
    let (cents, rest) = part.split_at_checked(2).unwrap_or((part, ""));
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty()
        || whole.len() > 9
        || !digits(whole)
        || !digits(cents)
        || rest.bytes().any(|b| b != b'0')
    {
        return None;
    }
    format!("{whole}{cents:0<2}")
        .parse()
        .ok()
        .filter(|n| *n > 0)
}
fn read(body: &str, asked: i64, before: Option<Heard>) -> Option<Heard> {
    let said = json::parse(body).ok()?;
    let side = |name| field(&said, name).ok().and_then(hundredths);
    let (bid, ask) = (side("bidPrice")?, side("askPrice")?);
    let traded = said.get("closeTime")?.as_whole().filter(|at| *at > 0)?;
    if ask < bid {
        return None;
    }
    let mut heard = Heard {
        asked,
        traded,
        bid,
        ask,
        steady: 0,
    };
    let middle = i128::from(heard.middle());
    heard.steady = before
        .map(|was| was.steady)
        .filter(|was| (middle - i128::from(*was)).abs() * STEP <= i128::from(*was))
        .unwrap_or_else(|| heard.middle());
    Some(heard)
}

impl Rate {
    /// Nothing filled in: no rate, and so no payment at a shop.
    pub(super) fn setting(env: &BTreeMap<String, String>) -> Result<Option<Self>, String> {
        let read = |name: &str| env.get(name).map_or("", String::as_str);
        let source = read("BANK_SHOP_RATE_SOURCE");
        if source.is_empty() {
            return Ok(None);
        }
        let number = |name: &str, most: i64| {
            read(name)
                .parse::<i64>()
                .ok()
                .filter(|n| (1..=most).contains(n))
                .ok_or_else(|| format!("{name} has to be a whole number from 1 to {most}"))
        };
        let source = match source.strip_prefix("fixed:") {
            Some(rate) => Source::Fixed(
                hundredths(rate).ok_or("BANK_SHOP_RATE_SOURCE has no rate after fixed:")?,
            ),
            None if source.starts_with("https://") => Source::Market(source.to_owned()),
            None => return Err("BANK_SHOP_RATE_SOURCE has to be an https address".to_owned()),
        };
        Ok(Some(Self {
            source,
            old_ms: number("BANK_SHOP_RATE_OLD_SECONDS", 3_600)? * 1_000,
            apart: number("BANK_SHOP_RATE_APART_BP", 1_000)?,
            jump: number("BANK_SHOP_RATE_JUMP_BP", 5_000)?,
            tried: AtomicI64::new(0),
        }))
    }
    fn heard(d: &Deps<'_>) -> Result<Vec<Heard>, Refusal> {
        with(d.store(), |c| {
            c.query(
                "SELECT asked_ms,traded_ms,bid,ask,steady FROM bank.shop_rates WHERE asked_ms>$1 ORDER BY asked_ms DESC",
                &[&(d.now().0 - CALM_MS)],
            )
            .map_err(|e| pg(&e))
        })
        .map(|rows| {
            rows.iter()
                .map(|r| Heard {
                    asked: r.get(0),
                    traded: r.get(1),
                    bid: r.get(2),
                    ask: r.get(3),
                    steady: r.get(4),
                })
                .collect()
        })
    }
    /// What the market says now. It is asked where what we have is `old` and no try has just failed.
    fn now(&self, d: &Deps<'_>, old: i64) -> Result<Result<Heard, Why>, Refusal> {
        let now = d.now().0;
        let url = match &self.source {
            Source::Market(url) => url,
            Source::Fixed(rate) => {
                return Ok(Ok(Heard {
                    asked: now,
                    traded: now,
                    bid: *rate,
                    ask: *rate,
                    steady: *rate,
                }));
            }
        };
        let mut heard = Self::heard(d)?;
        let is_old = heard.first().is_none_or(|one| now - one.asked >= old);
        let tried = self.tried.load(Ordering::Relaxed);
        // One asks for everybody, and a try that failed isn't repeated by every customer.
        if is_old
            && now - tried >= AGAIN_MS
            && self
                .tried
                .compare_exchange(tried, now, Ordering::Relaxed, Ordering::Relaxed)
                .is_ok()
        {
            let said = UreqFetch::new()
                .fetch(&HttpRequest {
                    method: "GET".into(),
                    url: url.clone(),
                    headers: Vec::new(),
                    body: None,
                    timeout_ms: Some(2000),
                    refuse_redirect: true,
                })
                .ok()
                .filter(|reply| reply.ok() && reply.body.len() < 65_536)
                .and_then(|reply| read(&reply.body, now, heard.first().copied()));
            if let Some(new) = said {
                with(d.store(), |c| {
                    c.execute(
                        "INSERT INTO bank.shop_rates(asked_ms,traded_ms,bid,ask,steady) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
                        &[&new.asked, &new.traded, &new.bid, &new.ask, &new.steady],
                    )
                    .and_then(|_| {
                        c.execute(
                            "DELETE FROM bank.shop_rates WHERE asked_ms<$1",
                            &[&(now - KEEPS_MS)],
                        )
                    })
                    .map_err(|e| pg(&e))
                })?;
                heard.insert(0, new);
            }
        }
        Ok(market(self, &heard, now))
    }
}
/// One alarm for what is wrong, and the end of every other that was looked at.
fn tell(d: &Deps<'_>, wrong: Option<Why>, looked: &[Why]) -> Result<(), Refusal> {
    for (why, kind, says) in KINDS {
        if wrong == Some(why) {
            rail::alarm(d, kind, "", Some(says))?;
        } else if looked.contains(&why) {
            rail::alarm(d, kind, "", None)?;
        }
    }
    Ok(())
}

impl Bank {
    /// The market's rate for prices, in hundredths, and whether this partner's price may be used. `None`: nobody knows one now.
    pub(super) fn market_rate(
        &self,
        d: &Deps<'_>,
        partner: i64,
        bill: Bill,
    ) -> Result<Option<(i64, bool)>, Refusal> {
        let Some(rate) = &self.rate else {
            return Ok(None);
        };
        let Ok(heard) = rate.now(d, rate.old_ms * 3 / 4)? else {
            return Ok(None);
        };
        // The step that prices lag behind goes against us and never against the guest.
        let lag = match rate.source {
            Source::Fixed(_) => 0,
            Source::Market(_) => heard.steady / 1_000 + 1,
        };
        Ok(Some((
            heard.steady + lag,
            agrees(rate, heard, partner, Some(bill)).is_ok(),
        )))
    }
    /// Right before a payment starts. Nothing has left anybody yet.
    pub(super) fn fair_rate(&self, d: &Deps<'_>, partner: &str, bill: Bill) -> Result<(), Refusal> {
        let partner = positive(partner)?;
        let wrong = match &self.rate {
            None => Some(Why::Unknown),
            Some(rate) => rate
                .now(d, rate.old_ms * 3 / 4)?
                .and_then(|heard| agrees(rate, heard, partner, Some(bill)))
                .err(),
        };
        tell(
            d,
            wrong,
            &[Why::Unknown, Why::Jumped, Why::Apart, Why::Dear],
        )?;
        match wrong {
            None => Ok(()),
            Some(_) => Err(refuse(
                "bank.shop_not_now",
                "The rupiah rate can’t be confirmed right now. Nothing was sent. Pay another way.",
            )),
        }
    }
    /// Keeps the rate fresh while nobody pays, so that nobody waits for it at a till.
    pub(super) fn watch_rate(&self, d: &Deps<'_>) -> Result<(), Refusal> {
        let Some(rate) = &self.rate else {
            return Ok(());
        };
        if matches!(rate.source, Source::Fixed(_)) {
            return Ok(());
        }
        let heard = match rate.now(d, EVERY_MS)? {
            Err(why) => return tell(d, Some(why), &[Why::Unknown, Why::Jumped]),
            Ok(heard) if heard.asked != d.now().0 => return Ok(()),
            Ok(heard) => heard,
        };
        // Heard in this very round: the partner says its own rate to it. A pretend one follows the market, as a real one would.
        let partner = self
            .ask(Json::obj([
                ("op", Json::str("rate")),
                ("market", Json::str((heard.middle() / 100).to_string())),
            ]))
            .ok()
            .and_then(|said| positive(field(&said, "perDollar").ok()?).ok());
        match partner {
            None => tell(d, None, &[Why::Unknown, Why::Jumped]),
            Some(partner) => tell(
                d,
                agrees(rate, heard, partner, None).err(),
                &[Why::Unknown, Why::Jumped, Why::Apart],
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::{AtomicI64, Heard, Rate, Source, Why, agrees, hundredths, market, read};

    const NOW: i64 = 1_800_000_000_000;
    fn rate() -> Rate {
        Rate {
            source: Source::Fixed(1),
            old_ms: 60_000,
            apart: 50,
            jump: 200,
            tried: AtomicI64::new(0),
        }
    }
    fn at(ago: i64, rupiah: i64) -> Heard {
        Heard {
            asked: NOW - ago,
            traded: NOW - ago,
            bid: rupiah * 100,
            ask: rupiah * 100,
            steady: rupiah * 100,
        }
    }

    #[test]
    fn a_rate_that_is_old_or_missing_or_asleep_is_unknown() {
        let says = |heard: &[Heard]| market(&rate(), heard, NOW).map(|one| one.bid);
        assert_eq!(says(&[]), Err(Why::Unknown));
        assert_eq!(says(&[at(60_000, 18_582)]), Ok(1_858_200));
        assert_eq!(says(&[at(60_001, 18_582)]), Err(Why::Unknown));
        // From a clock that is ahead of ours.
        assert_eq!(says(&[at(-1, 18_582)]), Err(Why::Unknown));
        let asleep = Heard {
            traded: NOW - 1_800_001,
            ..at(0, 18_582)
        };
        assert_eq!(says(&[asleep]), Err(Why::Unknown));
        // Buyers and sellers are so far apart that the middle says nothing.
        let torn = Heard {
            ask: 1_884_200,
            ..at(0, 18_583)
        };
        assert_eq!(says(&[torn]), Err(Why::Unknown));
    }

    #[test]
    fn a_jump_stops_until_ten_calm_minutes_are_over() {
        let says = |heard: &[Heard]| market(&rate(), heard, NOW).map(|one| one.bid);
        assert_eq!(says(&[at(0, 10_199), at(20_000, 10_000)]), Ok(1_019_900));
        for to in [10_200, 9_800] {
            assert_eq!(
                says(&[at(0, to), at(20_000, 10_000)]),
                Err(Why::Jumped),
                "{to}"
            );
        }
        // In small steps it is a jump as well.
        assert_eq!(
            says(&[at(0, 10_200), at(20_000, 10_100), at(600_000, 10_000)]),
            Err(Why::Jumped)
        );
        assert_eq!(says(&[at(0, 10_200), at(600_001, 10_000)]), Ok(1_020_000));
    }

    #[test]
    fn a_partner_may_be_half_a_percent_away_and_no_rupiah_more() {
        let says = |partner| agrees(&rate(), at(0, 10_000), partner, None);
        for fine in [9_950, 10_000, 10_050] {
            assert_eq!(says(fine), Ok(()), "{fine}");
        }
        for hidden in [9_949, 10_051] {
            assert_eq!(says(hidden), Err(Why::Apart), "{hidden}");
        }
    }

    #[test]
    fn a_fixed_fee_is_caught_though_the_rate_is_the_markets() {
        let says = |cost, minor| agrees(&rate(), at(0, 10_000), 10_000, Some((cost, minor)));
        // Rp 50,000 are $5.00. Two percent are 10 cents, and one cent more may come from rounding.
        assert_eq!(says(500, 50_000), Ok(()));
        assert_eq!(says(511, 50_000), Ok(()));
        assert_eq!(says(512, 50_000), Err(Why::Dear));
        assert_eq!(says(530, 50_000), Err(Why::Dear));
        // The same 30 cents are fine on a bill of Rp 1,500,000, and a small bill may be rounded up to its cent.
        assert_eq!(says(15_030, 1_500_000), Ok(()));
        assert_eq!(says(11, 1_001), Ok(()));
        assert_eq!(says(12, 1_001), Err(Why::Dear));
    }

    #[test]
    fn what_the_market_says_is_read_exactly_or_not_at_all() {
        assert_eq!(hundredths("18582.00"), Some(1_858_200));
        assert_eq!(hundredths("18582.5"), Some(1_858_250));
        assert_eq!(hundredths("18582.50000000"), Some(1_858_250));
        for no in [
            "",
            "0",
            "0.00",
            "-1",
            "1e4",
            ".5",
            "18582.005",
            "18,582",
            "18582.é",
        ] {
            assert_eq!(hundredths(no), None, "{no}");
        }
        let body = |bid: &str, ask: &str| {
            format!(r#"{{"bidPrice":"{bid}","askPrice":"{ask}","closeTime":1798842974969}}"#)
        };
        let first = read(&body("18582.00", "18583.00"), NOW, None).unwrap();
        assert_eq!((first.middle(), first.steady), (1_858_250, 1_858_250));
        assert_eq!(first.traded, 1_798_842_974_969);
        // A price stays where it was until the market is a step away from it.
        let near = read(&body("18600.00", "18600.00"), NOW, Some(first)).unwrap();
        assert_eq!(near.steady, 1_858_250);
        let far = read(&body("18602.00", "18602.00"), NOW, Some(near)).unwrap();
        assert_eq!(far.steady, 1_860_200);
        for no in [
            body("18583.00", "18582.00"),
            "{}".to_owned(),
            "<html>".to_owned(),
            r#"{"bidPrice":18582,"askPrice":18583,"closeTime":1}"#.to_owned(),
        ] {
            assert_eq!(read(&no, NOW, None), None, "{no}");
        }
    }

    #[test]
    fn a_blank_source_is_no_rate_and_a_half_filled_one_starts_nothing() {
        let all = [
            ("BANK_SHOP_RATE_SOURCE", "https://example.org/rate"),
            ("BANK_SHOP_RATE_OLD_SECONDS", "60"),
            ("BANK_SHOP_RATE_APART_BP", "50"),
            ("BANK_SHOP_RATE_JUMP_BP", "200"),
        ]
        .map(|(k, v)| (k.to_owned(), v.to_owned()));
        let env = std::collections::BTreeMap::from(all);
        assert!(Rate::setting(&env).unwrap().is_some());
        assert!(
            Rate::setting(&std::collections::BTreeMap::new())
                .unwrap()
                .is_none()
        );
        for (name, value) in [
            ("BANK_SHOP_RATE_SOURCE", "http://example.org/rate"),
            ("BANK_SHOP_RATE_SOURCE", "fixed:"),
            ("BANK_SHOP_RATE_OLD_SECONDS", ""),
            ("BANK_SHOP_RATE_APART_BP", "0"),
            ("BANK_SHOP_RATE_JUMP_BP", "2%"),
        ] {
            let mut other = env.clone();
            other.insert(name.into(), value.into());
            assert!(Rate::setting(&other).is_err(), "{name}={value}");
        }
    }
}

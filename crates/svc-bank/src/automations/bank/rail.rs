//! The partner that gives shops their rupiah: whether it has enough, and what somebody here has to hear about it.
use super::{Bank, Deps, Json, Refusal, field, invalid, pg, refuse, with};

/// The partner has too few rupiah for a payment, or it can't say. Either way nothing has left the customer.
fn not_now() -> Refusal {
    refuse(
        "bank.shop_not_now",
        "This shop can’t be paid right now. Nothing was sent. Pay another way.",
    )
}
pub(super) fn whole(said: &Json, name: &str) -> Result<i64, Refusal> {
    field(said, name)?
        .parse()
        .ok()
        .filter(|n: &i64| *n >= 0)
        .ok_or_else(invalid)
}
pub(crate) fn rupiah(minor: i64) -> String {
    let digits = minor.to_string();
    let mut out = String::from("Rp ");
    for (n, c) in digits.chars().enumerate() {
        if n > 0 && (digits.len() - n).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}
/// One alarm for one thing, until it is over. What somebody here has settled isn't raised anew by the next look at the same thing.
pub(super) fn alarm(
    d: &Deps<'_>,
    kind: &str,
    about: &str,
    says: Option<&str>,
) -> Result<(), Refusal> {
    let now = d.now().0;
    with(d.store(), |c| {
        match says {
            Some(says) => c.execute(
                "INSERT INTO bank.shop_alarms(kind,ref,says,at_ms) SELECT $1::text,$2::text,$3::text,$4::int8
                 WHERE NOT COALESCE((SELECT a.settled_by IS NOT NULL FROM bank.shop_alarms a
                   WHERE a.kind=$1 AND a.ref=$2 ORDER BY a.id DESC LIMIT 1),false) ON CONFLICT DO NOTHING",
                &[&kind, &about, &says, &now],
            ),
            None => c.execute(
                "UPDATE bank.shop_alarms SET ended_ms=GREATEST($3,at_ms) WHERE kind=$1 AND ref=$2 AND ended_ms IS NULL",
                &[&kind, &about, &now],
            ),
        }
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}

/// A payment was sent and no answer came. Two of them within a minute stop new ones, for everybody, until each has its end.
pub(super) fn unsure(d: &Deps<'_>, plan: &str) -> Result<(), Refusal> {
    let now = d.now().0;
    let others = with(d.store(), |c| {
        c.execute(
            "UPDATE bank.shop_payments SET unsure_ms=$2 WHERE plan=$1::text::uuid AND unsure_ms IS NULL",
            &[&plan, &now],
        )
        .map_err(|e| pg(&e))?;
        c.query_one(&format!("{UNSURE} AND s.unsure_ms>$1"), &[&(now - 60_000)])
            .map(|r| r.get::<_, i64>(0))
            .map_err(|e| pg(&e))
    })?;
    if others < 2 {
        return Ok(());
    }
    alarm(d, "silence", "", Some(SILENCE))
}
const SILENCE: &str = "The partner that pays shops doesn’t answer. New payments have stopped until every open one has its end.";
const UNSURE: &str =
    "SELECT count(*) FROM bank.shop_payments s JOIN bank.bank_orders o ON o.plan=s.plan
    WHERE s.unsure_ms IS NOT NULL AND o.stage<>'arrived' AND NOT bank.never_paid(o.stage)";
/// Nobody starts a payment at a till while this is true. Switching shops off ends the alarm and not its reason: once they are on again, a payment
/// that was open then still has to have its end.
pub(super) fn stopped(d: &Deps<'_>) -> Result<bool, Refusal> {
    with(d.store(), |c| {
        c.query_one(
            &format!(
                "SELECT COALESCE((SELECT a.ended_ms IS NULL OR a.shops_off AND ({UNSURE} AND s.unsure_ms<=a.ended_ms)>0
                 FROM bank.shop_alarms a WHERE a.kind='silence' ORDER BY a.id DESC LIMIT 1),false)"
            ),
            &[],
        )
        .map(|r| r.get(0))
        .map_err(|e| pg(&e))
    })
}
/// Shops are switched off, so nobody waits for their partner. What is about it alone (`ref` empty) is over, and comes back with the first look if
/// it still holds when they are switched on. What is about a payment stays.
pub(crate) fn switched_off(d: &Deps<'_>) -> Result<(), Refusal> {
    with(d.store(), |c| {
        c.execute(
            "UPDATE bank.shop_alarms SET ended_ms=GREATEST($1,at_ms),shops_off=true WHERE ref='' AND ended_ms IS NULL",
            &[&d.now().0],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}
/// The partner doesn't say what became of a refund. Asking goes on by itself. Somebody here can answer instead, from its statement (`ops_desk/shops.rs`).
pub(super) fn unanswered(d: &Deps<'_>, paid: &str, number: &str) -> Result<(), Refusal> {
    let since = d.now().0.saturating_sub(super::orders::HOUR_MS);
    let open = with(d.store(), |c| {
        c.query_opt(
            "SELECT minor FROM bank.shop_refunds WHERE ref=$1::text::uuid AND made_ms<$2 AND gave_ms IS NULL AND refused_ms IS NULL",
            &[&number, &since],
        )
        .map_err(|e| pg(&e))
    })?;
    let Some(row) = open else { return Ok(()) };
    let says = format!(
        "{} of payment {paid}: the partner hasn’t said for more than an hour whether the shop has given them back.",
        rupiah(row.get(0))
    );
    alarm(d, "refund_open", &format!("{paid}/{number}"), Some(&says))
}
pub(super) fn answered(d: &Deps<'_>, paid: &str, number: &str) -> Result<(), Refusal> {
    alarm(d, "refund_open", &format!("{paid}/{number}"), None)
}
/// Somebody was told that these dollars come, and after an hour they aren't there: the partner signs nothing, or what we send doesn't get through.
pub(super) fn dollars_late(
    d: &Deps<'_>,
    paid: &str,
    number: &str,
    cents: i64,
) -> Result<(), Refusal> {
    let says = format!(
        "${} of payment {paid} has been on its way back to the customer for more than an hour. It goes on by itself.",
        super::orders::dollars(cents)
    );
    alarm(d, "dollars_late", &format!("{paid}/{number}"), Some(&says))
}
pub(super) fn dollars_there(d: &Deps<'_>, paid: &str, number: &str) -> Result<(), Refusal> {
    with(d.store(), |c| {
        c.execute(
            "UPDATE bank.dollars_back SET there_ms=$2 WHERE number=$1::text::uuid AND there_ms IS NULL",
            &[&number, &d.now().0],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })?;
    alarm(d, "dollars_late", &format!("{paid}/{number}"), None)
}
/// They had been told to pay another way by the time we heard that it went through, so they can still say that they did.
pub(super) fn settled_late(d: &Deps<'_>, plan: &str) -> Result<(), Refusal> {
    with(d.store(), |c| {
        c.execute(
            "UPDATE bank.shop_payments SET late_ms=$2 WHERE plan=$1::text::uuid AND late_ms IS NULL",
            &[&plan, &d.now().0],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}
const GAVE_ALL: &str = "SELECT COALESCE(sum(r.minor),0)>=p.minor FROM bank.bank_plans p JOIN bank.bank_orders o ON o.plan=p.id
    LEFT JOIN bank.shop_refunds r ON r.paid=o.id AND r.gave_ms IS NOT NULL WHERE p.id=$1::text::uuid GROUP BY p.minor";
/// The shop was paid, and so was it another way: the customer has their dollars back, and somebody here asks the shop for its rupiah.
/// It is over when the shop has given all of them back. Each look at the payment asks again, so it isn't raised anew after that.
pub(super) fn paid_twice(d: &Deps<'_>, plan: &str) -> Result<(), Refusal> {
    let gave_all = with(d.store(), |c| {
        c.query_opt(GAVE_ALL, &[&plan])
            .map(|r| r.is_some_and(|r| r.get(0)))
            .map_err(|e| pg(&e))
    })?;
    let says = (!gave_all).then(|| {
        format!(
            "Payment {plan} reached its shop after the customer had paid another way. They have their dollars back."
        )
    });
    alarm(d, "paid_twice", plan, says.as_deref())?;
    with(d.store(), |c| {
        c.execute(
            "UPDATE bank.shop_payments SET back_ms=$2 WHERE plan=$1::text::uuid AND back_ms IS NULL",
            &[&plan, &d.now().0],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}

/// A shop gave rupiah back. If that was all of a payment that had been made twice, nobody has to ask it any more.
pub(super) fn gave_back(d: &Deps<'_>, paid: &str) -> Result<(), Refusal> {
    let done = with(d.store(), |c| {
        c.query_opt(
            "SELECT s.plan::text FROM bank.shop_payments s JOIN bank.bank_orders o ON o.plan=s.plan WHERE o.id=$1::text::uuid",
            &[&paid],
        )
        .and_then(|r| {
            let Some(plan) = r.map(|r| r.get::<_, String>(0)) else {
                return Ok(None);
            };
            let all = c.query_opt(GAVE_ALL, &[&plan])?;
            Ok(all.is_some_and(|r| r.get(0)).then_some(plan))
        })
        .map_err(|e| pg(&e))
    })?;
    done.map_or(Ok(()), |plan| alarm(d, "paid_twice", &plan, None))
}

/// The partner takes the guest's dollars directly.
pub(super) fn of_guests(said: &Json) -> bool {
    field(said, "from").is_ok_and(|from| from == "guest")
}
/// The number that the partner gave this person once it had checked who they are. None: it doesn't know them.
pub(super) fn known_as(d: &Deps<'_>, user: &str) -> Result<Option<String>, Refusal> {
    with(d.store(), |c| {
        c.query_opt(
            "SELECT guest FROM bank.partner_guests WHERE user_id=$1",
            &[&user],
        )
        .map(|row| row.map(|r| r.get(0)))
        .map_err(|e| pg(&e))
    })
}
/// Whose dollars go straight to the partner: its own number for them, and the wallet they come from.
pub(super) struct Guest<'a> {
    pub number: &'a str,
    pub wallet: &'a str,
}
/// What the partner has set aside for one payment.
pub(super) struct Aside {
    /// How long this partner may take before whoever stands at the till hears that nobody knows: its exam measured that.
    pub doubt: i64,
    /// Where a guest's dollars go, how many and until when, with the partner's signature.
    pub pays: Option<Json>,
}

/// A doubt that comes sooner makes people pay twice, and nobody waits longer than that at a till.
const DOUBTS: std::ops::RangeInclusive<i64> = 20_000..=300_000;

impl Bank {
    /// Whether the partner that takes guests' own dollars knows this person. One without a number yet is asked about by our number for them, and what it
    /// gives stays. No answer, or none that is a number: it doesn't know them, and nothing is paid.
    pub(super) fn knows(&self, d: &Deps<'_>, user: &str) -> Result<bool, Refusal> {
        if known_as(d, user)?.is_some() {
            return Ok(true);
        }
        let said = self.ask(Json::obj([
            ("op", Json::str("guest")),
            ("person", Json::str(user)),
        ]));
        let is_number = |text: &&str| {
            (1..=64).contains(&text.len())
                && text
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        };
        let Some(number) = said.ok().and_then(|said| {
            field(&said, "guest")
                .ok()
                .filter(is_number)
                .map(str::to_owned)
        }) else {
            return Ok(false);
        };
        with(d.store(), |c| {
            c.execute(
                "INSERT INTO bank.partner_guests(user_id,guest,since_ms) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
                &[&user, &number, &d.now().0],
            )
            .map(|_| true)
            .map_err(|e| pg(&e))
        })
    }
    /// How many payments the partner has and which day it is there, before this one goes there for the first time.
    pub(super) fn note_head(&self, d: &Deps<'_>, plan: &str, answer: &Json) -> Result<(), Refusal> {
        let has = whole(answer, "orders")?;
        let day = field(answer, "day")?;
        with(d.store(), |c| {
            c.execute(
                "UPDATE bank.shop_payments s SET head=$2,sent_day=$3 WHERE plan=$1::text::uuid AND head IS NULL
                 AND NOT EXISTS (SELECT 1 FROM bank.bank_orders o WHERE o.plan=s.plan AND o.attempted)",
                &[&plan, &has, &day],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        })
    }

    fn note_rupiah(d: &Deps<'_>, said: &Json) -> Result<(), Refusal> {
        // Guests pay it with their own dollars, so nothing of ours lies there and nothing can run out.
        if of_guests(said) {
            alarm(d, "rupiah_short", "", None)?;
            return alarm(d, "rupiah_low", "", None);
        }
        let (balance, free) = (whole(said, "balance")?, whole(said, "free")?);
        let low = said.get("low") == Some(&Json::Bool(true));
        let now = d.now().0;
        with(d.store(), |c| {
            c.execute(
                "INSERT INTO bank.shop_rail(balance,free,low,read_ms) VALUES($1,$2,$3,$4)
                 ON CONFLICT(singleton) DO UPDATE SET balance=$1,free=$2,low=$3,read_ms=$4 WHERE shop_rail.read_ms<=$4",
                &[&balance, &free, &low, &now],
            )
            .map_err(|e| pg(&e))
        })?;
        let says = low.then(|| {
            format!(
                "{} left for shops. Send rupiah before it runs out.",
                rupiah(free)
            )
        });
        if !low {
            alarm(d, "rupiah_short", "", None)?;
        }
        alarm(d, "rupiah_low", "", says.as_deref())
    }

    /// The rupiah for one payment, set aside under its number before any dollars move. Asked again, it stays the same rupiah.
    pub(super) fn set_aside(
        &self,
        d: &Deps<'_>,
        id: &str,
        code: &str,
        minor: &str,
        guest: Option<&Guest<'_>>,
    ) -> Result<Aside, Refusal> {
        if stopped(d)? {
            return Err(not_now());
        }
        let id = id.to_ascii_lowercase();
        let mut ask = vec![
            ("op".to_owned(), Json::str("hold")),
            ("ref".to_owned(), Json::str(&id)),
            ("code".to_owned(), Json::str(code)),
            ("minor".to_owned(), Json::str(minor)),
        ];
        if let Some(guest) = guest {
            ask.push(("guest".to_owned(), Json::str(guest.number)));
            ask.push(("from".to_owned(), Json::str(guest.wallet)));
        }
        let said = self.ask(Json::Object(ask)).map_err(|_| not_now())?;
        // One kind never stands in for the other: it would be paid with somebody else's dollars.
        if of_guests(&said) != guest.is_some() {
            return Err(not_now());
        }
        Self::note_rupiah(d, &said)?;
        if field(&said, "state")? == "held" {
            // One that doesn't say how long it takes isn't paid through: nobody would know when to doubt.
            let doubt = whole(&said, "doubtMs")
                .ok()
                .filter(|ms| DOUBTS.contains(ms));
            let pays = said.get("pays").cloned();
            return match doubt {
                Some(doubt) if pays.is_some() == guest.is_some() => Ok(Aside { doubt, pays }),
                _ => {
                    self.give_back(&id);
                    Err(not_now())
                }
            };
        }
        // It doesn't know them, or its price has moved. Nobody here can do anything about either.
        if guest.is_some() {
            return Err(not_now());
        }
        let says = format!(
            "A payment of {} was refused: the partner has too few rupiah. Nothing left the customer.",
            rupiah(super::positive(minor)?)
        );
        alarm(d, "rupiah_short", "", Some(&says))?;
        Err(not_now())
    }

    /// A payment that wasn't written down after all. Without an answer its rupiah come free by themselves in a few minutes.
    pub(super) fn give_back(&self, id: &str) {
        let _free = self.ask(Json::obj([
            ("op", Json::str("release")),
            ("ref", Json::str(id.to_ascii_lowercase())),
        ]));
    }

    /// Twice no answer: phones say that shops can't be paid before anybody scans. It is over once the partner answers and every open payment has its end.
    pub(super) fn watch(&self, d: &Deps<'_>) -> Result<(), Refusal> {
        self.watch_rate(d)?;
        let ask = || self.ask(Json::obj([("op", Json::str("rupiah"))]));
        let Ok(said) = ask().or_else(|_| ask()) else {
            return alarm(d, "silence", "", Some(SILENCE));
        };
        Self::note_rupiah(d, &said)?;
        let open = with(d.store(), |c| {
            c.query_one(UNSURE, &[])
                .map(|r| r.get::<_, i64>(0))
                .map_err(|e| pg(&e))
        })?;
        if open == 0 {
            alarm(d, "silence", "", None)?;
        } else if stopped(d)? {
            alarm(d, "silence", "", Some(SILENCE))?;
        }
        Ok(())
    }
}

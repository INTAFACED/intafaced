//! The partner that gives shops their rupiah: whether it has enough, and what somebody here has to hear about it.
use super::{Bank, Deps, Json, Refusal, field, invalid, pg, refuse, unavailable, with};

/// The partner has too few rupiah for a payment, or it can't say. Either way nothing has left the customer.
fn not_now() -> Refusal {
    refuse(
        "bank.shop_not_now",
        "This shop can’t be paid right now. Nothing was sent. Pay another way.",
    )
}
fn whole(said: &Json, name: &str) -> Result<i64, Refusal> {
    field(said, name)?
        .parse()
        .ok()
        .filter(|n: &i64| *n >= 0)
        .ok_or_else(invalid)
}
pub(super) fn rupiah(minor: i64) -> String {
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
/// One alarm for one thing, until it is over.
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
                "INSERT INTO bank.shop_alarms(kind,ref,says,at_ms) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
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

impl Bank {
    fn note_rupiah(d: &Deps<'_>, said: &Json) -> Result<(), Refusal> {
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
    ) -> Result<(), Refusal> {
        let id = id.to_ascii_lowercase();
        let said = self
            .ask(Json::obj([
                ("op", Json::str("hold")),
                ("ref", Json::str(&id)),
                ("code", Json::str(code)),
                ("minor", Json::str(minor)),
            ]))
            .map_err(|_| not_now())?;
        Self::note_rupiah(d, &said)?;
        if field(&said, "state")? == "held" {
            return Ok(());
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

    pub(super) fn watch(&self, d: &Deps<'_>) -> Result<(), Refusal> {
        let said = self
            .ask(Json::obj([("op", Json::str("rupiah"))]))
            .map_err(|_| unavailable())?;
        Self::note_rupiah(d, &said)
    }
}

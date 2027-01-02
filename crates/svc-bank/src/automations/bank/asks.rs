//! Somebody at the till who typed too much asks to have it given back. Asking moves nothing. Whoever may give it back does so as always, under the number
//! of the ask, so that pressing yes on two devices gives back once. Or they say no.
use super::{Bank, DAY, Deps, Json, Refusal, dollars, gives, invalid, pg, positive, refund};
use super::{refuse, staff, staff::At, text, with};
use crate::{door::Ctx, spaces::space::in_tx, transfers::notices::RefundAsked};
use postgres::GenericClient;
use service_kit::edge::Principal;

/// Nothing of that sale went back since. With a null `no_ms` nobody has answered at all.
const SINCE: &str = "NOT EXISTS (SELECT 1 FROM bank.till_refunds r WHERE r.user_id=a.user_id AND r.sale=a.sale
      AND NOT r.new_guest AND r.refused_ms IS NULL AND r.made_ms>=a.asked_ms)
    AND NOT EXISTS (SELECT 1 FROM bank.till_cash c WHERE c.user_id=a.user_id AND c.sale=a.sale AND c.kind='back' AND c.at_ms>=a.asked_ms)";
const ASKS: &str = "SELECT a.id::text,a.sale::text,a.minor,w.name,a.asked_ms,a.no_ms IS NOT NULL,a.user_id,a.agreed_ms IS NOT NULL,a.staff::text FROM bank.till_refund_asks a
    JOIN bank.till_staff w ON w.id=a.staff";

fn no(message: impl Into<String>) -> Refusal {
    refuse("bank.shop_refund_refused", message)
}
fn view(r: &postgres::Row) -> Json {
    Json::obj([
        ("id", Json::str(r.get::<_, String>(0))),
        ("sale", Json::str(r.get::<_, String>(1))),
        ("minor", Json::str(r.get::<_, i64>(2).to_string())),
        ("by", Json::str(r.get::<_, String>(3))),
        ("atMs", Json::str(r.get::<_, i64>(4).to_string())),
        ("no", Json::Bool(r.get(5))),
        ("agreed", Json::Bool(r.get(7))),
    ])
}
/// What waits for an answer, and of their own (`mine`) also what was declined or is signed already. A cashier reads only those.
pub(super) fn at_till(d: &Deps<'_>, at: &At) -> Result<Json, Refusal> {
    let since = d.now().0 - refund::DAYS * DAY;
    with(d.store(), |c| {
        c.query(
            &format!(
                "{ASKS} WHERE a.user_id=$1 AND a.asked_ms>$3 AND (a.staff=$4::text::uuid OR $4::text IS NULL)
                 AND (a.no_ms IS NULL AND a.agreed_ms IS NULL OR a.staff=$2::text::uuid) AND {SINCE} ORDER BY a.asked_ms DESC,a.id LIMIT 100"
            ),
            &[&at.shop, &at.staff, &since, &at.only()],
        )
        .map(|rows| {
            let one = |r: &postgres::Row| {
                let mut ask = view(r);
                if let Json::Object(fields) = &mut ask {
                    let mine = at.staff.as_deref() == Some(r.get(8));
                    fields.push(("mine".to_owned(), Json::Bool(mine)));
                }
                ask
            };
            Json::Array(rows.iter().map(one).collect())
        })
        .map_err(|e| pg(&e))
    })
}
/// So long a manager has for an answer before the owner hears of it too.
const MANAGERS_MS: i64 = 600_000;
/// The managers who are at this till now. One whose shift is over answers nobody.
fn managers(
    c: &mut impl GenericClient,
    shop: &str,
    now: i64,
) -> Result<Vec<(String, String)>, Refusal> {
    c.query(
        "SELECT DISTINCT s.id::text,x.user_id FROM bank.till_staff s JOIN bank.till_shifts x ON x.staff=s.id
         WHERE s.user_id=$1 AND s.active AND s.role='manager' AND x.ends_ms>$2 ORDER BY 1,2",
        &[&shop, &now],
    )
    .map(|rows| rows.iter().map(|r| (r.get(0), r.get(1))).collect())
    .map_err(|e| pg(&e))
}
/// Who of them can give this back themselves, by their accounts.
fn answer(
    c: &mut impl GenericClient,
    shop: &str,
    (sale, minor): (&str, i64),
    now: i64,
) -> Result<Vec<String>, Refusal> {
    let mut all = Vec::new();
    for (staff, worker) in managers(c, shop, now)? {
        let left = gives::up_to(c, shop, &staff, &[sale.to_owned()], now)?;
        if left.get(sale).is_some_and(|most| *most >= minor) {
            all.push(worker);
        }
    }
    Ok(all)
}
/// For Home, over both shops of this person, also while they work at somebody else's till: at once what only they can answer, and the rest when no manager
/// has answered for a while. And over the shop that they manage on this phone: what they can give back. `sells` false: nobody asks them.
pub(super) fn waiting(d: &Deps<'_>, p: &Principal) -> Result<Json, Refusal> {
    let (user, now) = (p.user_id.as_str(), d.now().0);
    let usd = dollars::shop_of(user);
    let shops = vec![user.to_owned(), usd.clone()];
    let since = now - refund::DAYS * DAY;
    // In dollars the owner answers in their own wallet, which only the network's side knows of. When that can't be read, what was known last stands.
    let of_usd = with(d.store(), |c| {
        c.query(
            &format!(
                "SELECT DISTINCT a.sale::text FROM bank.till_refund_asks a JOIN bank.till_sales t ON t.user_id=a.user_id AND t.id=a.sale
                 WHERE a.user_id=$1 AND a.asked_ms>$2 AND a.no_ms IS NULL AND t.code IS NOT NULL AND {SINCE} LIMIT 20"
            ),
            &[&usd, &since],
        )
        .map(|rows| rows.iter().map(|r| r.get(0)).collect::<Vec<String>>())
        .map_err(|e| pg(&e))
    })?;
    if !of_usd.is_empty() {
        let _read = dollars::there(d, &usd, &of_usd);
    }
    let here = staff::manages(d, p)?;
    with(d.store(), |c| {
        let sells = c
            .query_one(
                "SELECT EXISTS(SELECT 1 FROM bank.till_staff WHERE user_id=ANY($1))",
                &[&shops],
            )
            .map(|r| r.get::<_, bool>(0))
            .map_err(|e| pg(&e))?;
        let mut asks = Vec::new();
        for (shop, staff) in shops
            .iter()
            .map(|shop| (shop, None))
            .chain(here.iter().map(|(shop, staff)| (shop, Some(staff))))
        {
            for r in &open(c, shop, since)? {
                let (sale, minor): (String, i64) = (r.get(1), r.get(2));
                let theirs = match staff {
                    Some(staff) => gives::up_to(c, shop, staff, std::slice::from_ref(&sale), now)?
                        .get(&sale)
                        .is_some_and(|most| *most >= minor),
                    None => {
                        now - r.get::<_, i64>(4) >= MANAGERS_MS
                            || answer(c, shop, (&sale, minor), now)?.is_empty()
                    }
                };
                if !theirs {
                    continue;
                }
                let mut ask = view(r);
                if dollars::is(shop)
                    && let Json::Object(fields) = &mut ask
                {
                    fields.push(("till".to_owned(), Json::str("usd")));
                }
                asks.push(ask);
            }
        }
        Ok(Json::obj([
            ("sells", Json::Bool(sells || !here.is_empty())),
            ("asks", Json::Array(asks)),
        ]))
    })
}
/// What waits for an answer in this shop, the oldest first.
fn open(c: &mut impl GenericClient, shop: &str, since: i64) -> Result<Vec<postgres::Row>, Refusal> {
    c.query(
        &format!(
            "{ASKS} WHERE a.user_id=$1 AND a.asked_ms>$2 AND a.no_ms IS NULL AND a.agreed_ms IS NULL AND {SINCE} ORDER BY a.asked_ms,a.id LIMIT 20"
        ),
        &[&shop, &since],
    )
    .map_err(|e| pg(&e))
}
/// Tells the owner's phone of what no manager can answer, or hasn't for a while. Written down after it was told, and told under one number, so it rings once.
pub(super) fn tell(d: &Deps<'_>) -> Result<(), Refusal> {
    let now = d.now().0;
    let asks = with(d.store(), |c| {
        c.query(
            &format!(
                "{ASKS} WHERE a.told_ms IS NULL AND a.asked_ms>$1 AND a.no_ms IS NULL AND a.agreed_ms IS NULL AND {SINCE} ORDER BY a.asked_ms,a.id LIMIT 50"
            ),
            &[&(now - refund::DAYS * DAY)],
        )
        .map_err(|e| pg(&e))
    })?;
    for r in &asks {
        let (id, sale, minor): (String, String, i64) = (r.get(0), r.get(1), r.get(2));
        let (asked, shop): (i64, String) = (r.get(4), r.get(6));
        let waits = now - asked < MANAGERS_MS
            && !with(d.store(), |c| answer(c, &shop, (&sale, minor), now))?.is_empty();
        if !waits {
            owner_told(d, &shop, &(id, sale, r.get(3), minor))?;
        }
    }
    Ok(())
}
fn notice(shop: &str, (id, sale, name, minor): &(String, String, String, i64)) -> RefundAsked {
    RefundAsked {
        ask_id: id.clone(),
        user_id: dollars::owner_of(shop).to_owned(),
        sale_id: sale.clone(),
        cashier: name.clone(),
        amount: dollars::says(shop, *minor),
        dollars: dollars::is(shop),
        manages: false,
    }
}
fn owner_told(
    d: &Deps<'_>,
    shop: &str,
    ask: &(String, String, String, i64),
) -> Result<(), Refusal> {
    // It stands at the top of their Home either way. Where nobody could be told, the next round tries again.
    if d.t.notices().refund_asked(&notice(shop, ask)).is_err() {
        return Ok(());
    }
    with(d.store(), |c| {
        c.execute(
            "UPDATE bank.till_refund_asks SET told_ms=$3 WHERE user_id=$1 AND id=$2::text::uuid AND told_ms IS NULL",
            &[&shop, &ask.0, &d.now().0],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}

impl Bank {
    /// Asked again after a lost answer, it stays one.
    pub(super) fn till_ask(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        // The owner gives back without asking anybody.
        let (Some(staff), Some(name)) = (&at.staff, &at.name) else {
            return Err(invalid());
        };
        let [id, sale] = ["id", "sale"].map(|k| text(&ctx.input, k).to_ascii_lowercase());
        let minor = positive(text(&ctx.input, "minor"))?;
        let now = d.now().0;
        // Dollars are there before the sale is final. The owner can sign their refund at once, so a cashier can ask at once.
        let there = if dollars::is(&at.shop) {
            dollars::there(d, &at.shop, std::slice::from_ref(&sale))
                .ok()
                .and_then(|all| all.get(&sale).copied())
        } else {
            None
        };
        in_tx(d.store(), |tx| {
            // Two asks for one sale wait for each other here.
            let sold = tx
                .query_opt(
                    "SELECT minor,arrived_ms,given IS NOT NULL FROM bank.till_sales WHERE user_id=$1 AND id=$2::text::uuid AND (staff=$3::text::uuid OR $3::text IS NULL) FOR UPDATE",
                    &[&at.shop, &sale, &at.only()],
                )
                .map_err(|e| pg(&e))?
                .ok_or_else(invalid)?;
            if let Some(was) = tx
                .query_opt(
                    "SELECT sale::text,minor,staff::text FROM bank.till_refund_asks WHERE user_id=$1 AND id=$2::text::uuid",
                    &[&at.shop, &id],
                )
                .map_err(|e| pg(&e))?
            {
                let same = was.get::<_, String>(0) == sale
                    && was.get::<_, i64>(1) == minor
                    && was.get::<_, String>(2) == *staff;
                return if same { Ok(()) } else { Err(invalid()) };
            }
            let (whole, arrived, cash): (i64, Option<i64>, bool) =
                (sold.get(0), sold.get(1), sold.get(2));
            if !cash && arrived.is_none() && there.is_none() {
                return Err(no(
                    "This sale isn’t paid yet, so there is nothing to give back.",
                ));
            }
            if !cash
                && !dollars::is(&at.shop)
                && arrived.is_some_and(|ms| now > ms.saturating_add(refund::DAYS * DAY))
            {
                return Err(no(
                    "This sale is older than seven days. It can’t be given back here.",
                ));
            }
            if there.is_some_and(|open| open > 0) {
                return Err(no("The owner is giving money of this sale back already."));
            }
            let row = tx
                .query_one(
                    &format!(
                        "SELECT (SELECT COALESCE(sum(minor),0) FROM bank.till_refunds WHERE user_id=$1 AND sale=$2::text::uuid AND refused_ms IS NULL)::int8,
                           (SELECT COALESCE(-sum(delta),0) FROM bank.till_cash WHERE user_id=$1 AND sale=$2::text::uuid AND kind='back')::int8,
                           EXISTS(SELECT 1 FROM bank.till_refund_asks a WHERE a.user_id=$1 AND a.sale=$2::text::uuid AND a.no_ms IS NULL AND {SINCE})"
                    ),
                    &[&at.shop, &sale],
                )
                .map_err(|e| pg(&e))?;
            if row.get(2) {
                return Err(no("The owner has been asked already."));
            }
            let left = whole - row.get::<_, i64>(0) - row.get::<_, i64>(1);
            if minor > left {
                return Err(no(format!(
                    "Only {} of this sale can still go back.",
                    dollars::says(&at.shop, left.max(0))
                )));
            }
            tx.execute(
                "INSERT INTO bank.till_refund_asks(user_id,id,sale,staff,minor,asked_ms) VALUES($1,$2::text::uuid,$3::text::uuid,$4::text::uuid,$5,$6)",
                &[&at.shop, &id, &sale, &staff, &minor, &now],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        })?;
        // Whoever can answer hears of it: the managers at the till who can give that much, or else the owner at once. Under one number each, so a second press
        // rings no second time.
        let ask = (id, sale, name.clone(), minor);
        let workers = with(d.store(), |c| answer(c, &at.shop, (&ask.1, minor), now))?;
        for worker in &workers {
            let _told = d.t.notices().refund_asked(&RefundAsked {
                user_id: worker.clone(),
                manages: true,
                ..notice(&at.shop, &ask)
            });
        }
        if workers.is_empty() {
            owner_told(d, &at.shop, &ask)?;
        }
        at_till(d, at)
    }
    /// The first no stands. It can be said again, and never takes back what went back already.
    pub(super) fn till_ask_no(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        at.same_hand(ctx)?;
        let (id, now) = (text(&ctx.input, "id"), d.now().0);
        let found = with(d.store(), |c| {
            c.execute(
                "UPDATE bank.till_refund_asks SET no_ms=COALESCE(no_ms,$3),no_staff=CASE WHEN no_ms IS NULL THEN $4::text::uuid ELSE no_staff END
                 WHERE user_id=$1 AND id=$2::text::uuid",
                &[&at.shop, &id, &now, &at.staff],
            )
            .map_err(|e| pg(&e))
        })?;
        if found == 0 {
            return Err(invalid());
        }
        Ok(Json::obj([("ok", Json::Bool(true))]))
    }
}

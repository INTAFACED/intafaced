//! A shop gives rupiah back, and whoever paid gets their own dollars back. First it is written down, then the partner is asked under a number that
//! never changes, and only its yes moves dollars. Refunds under way count, so all of them together are never more than the sale.
use super::{Bank, DAY, Deps, Json, Refusal, field, invalid, orders, pg, positive, refuse, text};
use super::{staff::At, unavailable, with};
use crate::{
    door::Ctx,
    locks::with_lock,
    partner::{AccountRef, MoveRequest, payouts_account},
    spaces::space::in_tx,
};
use service_kit::money::Amount;

/// So long the person gets exactly the dollars they paid, whatever the rate does.
pub(super) const DAYS: i64 = 7;
pub(super) const REFUNDS: &str = "SELECT user_id,id::text,sale::text,minor,refused_ms IS NOT NULL,gave_ms,ref::text,paid::text,cents,back_ms,
    (SELECT name FROM bank.till_staff WHERE id=f.staff) AS by,bank.refund_asked_by(user_id,sale,id,made_ms) AS asked FROM bank.shop_refunds f";
/// The guest still stands there, so for two minutes it is asked sooner. Once they have it, only the network's last word is waited for.
const SOON: &str = "CASE WHEN back_ms IS NOT NULL THEN 60000 WHEN made_ms>$1::int8-120000 THEN 5000 ELSE 15000 END";
/// Also one that came and could still be lost with its block: then it is made anew.
const OPEN: &str = "refused_ms IS NULL AND sure_ms IS NULL";

/// The partner took the sale back, and with it all that was left.
pub(super) const REVERSED: &str = "This payment was reversed. There is nothing to give back.";

fn no(message: impl Into<String>) -> Refusal {
    refuse("bank.shop_refund_refused", message)
}
/// `by`: the manager who gave it back, and none for the owner. `asked`: who asked for it.
/// `done` only once whoever paid has their dollars. Before that `onWayMs` says since when the partner has its rupiah, so they are sure to come.
pub(super) fn view(r: &postgres::Row) -> Json {
    let back = r.get::<_, Option<i64>>("back_ms");
    let state = match (r.get::<_, bool>(4), back) {
        (true, _) => "refused",
        (_, Some(_)) => "done",
        _ => "checking",
    };
    let name = |of: &str| r.get::<_, Option<String>>(of).map_or(Json::Null, Json::str);
    let mut view = Json::obj([
        ("by", name("by")),
        ("asked", name("asked")),
        ("id", Json::str(r.get::<_, String>(1))),
        ("sale", Json::str(r.get::<_, String>(2))),
        ("minor", Json::str(r.get::<_, i64>(3).to_string())),
        ("state", Json::str(state)),
        (
            "atMs",
            back.map_or(Json::Null, |ms| Json::str(ms.to_string())),
        ),
    ]);
    if let (None, Some(gave), Json::Object(fields)) =
        (back, r.get::<_, Option<i64>>("gave_ms"), &mut view)
    {
        fields.push(("onWayMs".to_owned(), Json::str(gave.to_string())));
    }
    view
}
/// The dollars of this part. What came back before counts, so the parts add up to what was paid, to the cent.
fn share(debit: i64, whole: i64, before: i64, part: i64, returned: i64) -> Result<i64, Refusal> {
    let so_far = i128::from(debit) * (i128::from(before) + i128::from(part)) / i128::from(whole);
    i64::try_from(so_far)
        .map(|cents| (cents - returned).max(0))
        .map_err(|_| invalid())
}

impl Bank {
    pub(super) fn refund(&self, d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        at.same_hand(ctx)?;
        let (user, staff) = (at.shop.as_str(), &at.staff);
        let v = |k| text(&ctx.input, k);
        let (id, sale) = (v("id").to_ascii_lowercase(), v("sale").to_ascii_lowercase());
        let minor = positive(v("minor"))?;
        let number = service_kit::approvals::random_uuid().map_err(|_| unavailable())?;
        let now = d.now().0;
        in_tx(d.store(), |tx| {
            // Everything a manager gives back at this shop waits for each other, so that it stays within the day.
            if staff.is_some() {
                super::cash::lock(tx, user)?;
            }
            // Two refunds of one sale wait for each other here.
            let sold = tx
                .query_opt(
                    "SELECT minor,arrived_ms,receipt,cash_back FROM bank.till_sales WHERE user_id=$1 AND id=$2::text::uuid FOR UPDATE",
                    &[&user, &sale],
                )
                .map_err(|e| pg(&e))?
                .ok_or_else(invalid)?;
            if let Some(was) = tx
                .query_opt(
                    "SELECT sale::text,minor FROM bank.shop_refunds WHERE user_id=$1 AND id=$2::text::uuid",
                    &[&user, &id],
                )
                .map_err(|e| pg(&e))?
            {
                let same = was.get::<_, String>(0) == sale && was.get::<_, i64>(1) == minor;
                return if same { Ok(()) } else { Err(invalid()) };
            }
            at.still(tx)?;
            super::gives::allows(tx, at, (&id, &sale, minor), now)?;
            let whole: i64 = sold.get(0);
            let (Some(arrived), Some(paid)) = (
                sold.get::<_, Option<i64>>(1),
                sold.get::<_, Option<String>>(2),
            ) else {
                return Err(no(
                    "This sale isn’t paid yet, so there is nothing to give back.",
                ));
            };
            if now > arrived.saturating_add(DAYS * DAY) {
                return Err(no(
                    "This sale is older than seven days. It can’t be given back here.",
                ));
            }
            let sums = tx
                .query_one(
                    "SELECT COALESCE(sum(minor),0)::int8,COALESCE(sum(cents),0)::int8,COALESCE(bool_or(new_guest),false),COALESCE(sum(ours),0)::int8 FROM bank.shop_refunds
                     WHERE user_id=$1 AND sale=$2::text::uuid AND refused_ms IS NULL",
                    &[&user, &sale],
                )
                .map_err(|e| pg(&e))?;
            let (before, returned, ours_gone): (i64, i64, i64) =
                (sums.get(0), sums.get(1), sums.get(3));
            // Taken after those seven days, so only a clock that went back could ask this.
            if sums.get(2) {
                return Err(invalid());
            }
            if minor > whole - before {
                return Err(no(format!(
                    "Only {} of this sale can still go back.",
                    super::rail::rupiah(whole - before)
                )));
            }
            tx.execute(
                "SELECT 1 FROM bank.shop_payments s JOIN bank.bank_orders o ON o.plan=s.plan WHERE o.id::text=$1 FOR UPDATE OF s",
                &[&paid],
            )
            .map_err(|e| pg(&e))?;
            // Its dollars never came to us or to a contract of ours, so only the partner can give any of them back. Whether it does, the shop heard with the code.
            let (is_straight, is_reversed) = tx
                .query_opt(
                    "SELECT s.straight,CASE WHEN s.straight THEN o.stage IN ('returning','returned') ELSE o.stage='returned' AND NOT o.wallet OR s.came_ms IS NOT NULL END
                     FROM bank.bank_orders o JOIN bank.shop_payments s ON s.plan=o.plan WHERE o.id::text=$1",
                    &[&paid],
                )
                .map_err(|e| pg(&e))?
                .map_or((false, false), |r| (r.get(0), r.get(1)));
            if is_straight && sold.get::<_, bool>(3) {
                return Err(no(
                    "This sale can’t be given back here. Give the money back in cash.",
                ));
            }
            if is_reversed {
                return Err(no(REVERSED));
            }
            // Dollars that came back already, because they paid another way too, don't come back a second time. From a wallet the shop has its rupiah before the
            // network has the last step: it is written down now, and the dollars leave as soon as they can.
            let paid_with = tx
                .query_opt(
                    "SELECT CASE WHEN s.elsewhere_ms IS NOT NULL THEN 0 ELSE p.debit END,s.ours FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan
                     JOIN bank.shop_payments s ON s.plan=p.id WHERE o.id::text=$1 AND p.minor=$2
                     AND (o.stage='arrived' OR o.wallet AND o.stage='on_way')",
                    &[&paid, &whole],
                )
                .map_err(|e| pg(&e))?
                .ok_or_else(unavailable)?;
            let (debit, ours): (i64, i64) = (paid_with.get(0), paid_with.get(1));
            let cents = share(debit, whole, before, minor, returned)?;
            if is_straight && cents == 0 {
                return Err(no("This is less than a cent. Give it back in cash."));
            }
            tx.execute(
                "INSERT INTO bank.shop_refunds(user_id,id,sale,ref,paid,minor,cents,made_ms,retry_ms,staff,ours)
                 VALUES($1,$2::text::uuid,$3::text::uuid,$4::text::uuid,$5::text::uuid,$6,$7::int8,$8,$9,$14::text::uuid,
                   CASE WHEN $10::int8=0 THEN 0 ELSE GREATEST(0,LEAST($7::int8,bank.ours_back($11,$10::int8,$12::int8+$7::int8)-$13::int8)) END)",
                &[&user, &id, &sale, &number, &paid, &minor, &cents, &now, &(now + orders::SHOP_RETRY_MS), &debit, &ours, &returned, &ours_gone, staff],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        })?;
        // A lost answer leaves it open. The timer asks again under the same number.
        let _later = self.settle(d, user, &id);
        let row = with(d.store(), |c| {
            c.query_one(
                &format!("{REFUNDS} WHERE user_id=$1 AND id=$2::text::uuid"),
                &[&user, &id],
            )
            .map_err(|e| pg(&e))
        })?;
        Ok(view(&row))
    }

    /// Takes one refund as far as it can go. Everything in here can be repeated.
    fn settle(&self, d: &Deps<'_>, user: &str, id: &str) -> Result<(), Refusal> {
        with_lock(d.store(), "shop-refund", &format!("{user}:{id}"), || {
            let Some(row) = with(d.store(), |c| {
                c.query_opt(
                    &format!("{REFUNDS} WHERE user_id=$1 AND id=$2::text::uuid AND {OPEN}"),
                    &[&user, &id],
                )
                .map_err(|e| pg(&e))
            })?
            else {
                return Ok(());
            };
            let (minor, number, paid, asked): (i64, String, String, i64) =
                (row.get(3), row.get(6), row.get(7), row.get(8));
            if row.get::<_, Option<i64>>(5).is_none() {
                let gave = self
                    .ask_back(d, user, &number, (&paid, minor, asked))
                    .inspect_err(|_| {
                        // Nobody has to wait for a log line: the next round raises it just the same.
                        let _next = super::rail::unanswered(d, &paid, &number);
                    })?;
                let (what, at) = gave.map_or(("refused_ms", d.now().0), |at| ("gave_ms", at));
                // First the alarm, then the answer. Stopped in between, the next round asks again. The other way round nobody would ever end it.
                super::rail::answered(d, &paid, &number)?;
                mark(d, user, id, what, at)?;
                if gave.is_none() {
                    return Ok(());
                }
            }
            super::rail::gave_back(d, &paid)?;
            // Read only now. If the whole payment came back first, these dollars went with it.
            let cents = with(d.store(), |c| {
                c.query_one(
                    "SELECT cents FROM bank.shop_refunds WHERE ref=$1::text::uuid",
                    &[&number],
                )
                .map(|r| r.get(0))
                .map_err(|e| pg(&e))
            })?;
            let sure = self.credit(d, &paid, &number, cents)?;
            mark(d, user, id, "back_ms", d.now().0)?;
            if sure {
                mark(d, user, id, "sure_ms", d.now().0)?;
            }
            Ok(())
        })
    }

    /// When the partner had the rupiah. None: a clear no. An error is neither.
    fn ask_back(
        &self,
        d: &Deps<'_>,
        user: &str,
        number: &str,
        (paid, minor, cents): (&str, i64, i64),
    ) -> Result<Option<i64>, Refusal> {
        let (day, straight) = with(d.store(), |c| {
            c.query_one(
                "SELECT f.asked_day,EXISTS(SELECT 1 FROM bank.bank_orders o JOIN bank.shop_payments s ON s.plan=o.plan WHERE o.id=f.paid AND s.straight)
                 FROM bank.shop_refunds f WHERE f.ref=$1::text::uuid",
                &[&number],
            )
            .map(|r| (r.get::<_, Option<String>>(0), r.get::<_, bool>(1)))
            .map_err(|e| pg(&e))
        })?;
        let asked = day.is_some();
        let mut query = Json::obj([
            ("op", Json::str("refund_lookup")),
            ("ref", Json::str(number)),
        ]);
        if let (Some(day), Json::Object(fields)) = (day, &mut query) {
            fields.push(("day".to_owned(), Json::str(day)));
        }
        let mut said = self.ask(query)?;
        if field(&said, "state")? == "missing" {
            // Without an answer to the first one, only a partner that takes a number once and for ever is asked again.
            if asked && !super::wire::once_for_ever(&said) {
                return Err(unavailable());
            }
            let today = field(&said, "day")?;
            with(d.store(), |c| {
                c.execute(
                    "UPDATE bank.shop_refunds SET asked_day=COALESCE(asked_day,$2) WHERE ref=$1::text::uuid",
                    &[&number, &today],
                )
                .map_err(|e| pg(&e))
            })?;
            let owner = with(d.store(), |c| {
                c.query_one(
                    "SELECT owner::text FROM bank.till_shops WHERE user_id=$1",
                    &[&user],
                )
                .map(|r| r.get::<_, String>(0))
                .map_err(|e| pg(&e))
            })?;
            let mut asks = Json::obj([
                ("op", Json::str("refund")),
                ("ref", Json::str(number)),
                ("of", Json::str(paid)),
                ("owner", Json::str(owner)),
                ("minor", Json::str(minor.to_string())),
            ]);
            // It sends these itself, to the wallet they came from.
            if let (true, Json::Object(fields)) = (straight, &mut asks) {
                fields.push(("debit".to_owned(), Json::str(cents.to_string())));
            }
            said = self.ask(asks)?;
        }
        if field(&said, "ref")? != number
            || field(&said, "of")? != paid
            || field(&said, "minor")? != minor.to_string()
        {
            return Err(unavailable());
        }
        match field(&said, "state")? {
            "refused" => Ok(None),
            "done" => {
                let gave = super::positive_ms(field(&said, "atMs")?)?;
                if straight {
                    if field(&said, "debit")? != cents.to_string() {
                        return Err(unavailable());
                    }
                    came(d, number, field(&said, "came")?)?;
                }
                Ok(Some(gave))
            }
            _ => Err(unavailable()),
        }
    }

    pub(super) fn refunds(&self, d: &Deps<'_>) -> Result<(), Refusal> {
        let now = d.now().0;
        let rows = with(d.store(), |c| {
            c.query(
                &format!(
                    "UPDATE bank.shop_refunds SET retry_ms=$1::int8+{SOON} WHERE ref IN
                     (SELECT ref FROM bank.shop_refunds WHERE {OPEN} AND retry_ms<=$1 ORDER BY retry_ms,ref LIMIT 16)
                     RETURNING user_id,id::text"
                ),
                &[&now],
            )
            .map_err(|e| pg(&e))
        })?;
        // One that can't be settled holds up no other.
        let mut all = Ok(());
        for row in rows {
            all = all.and(self.settle(d, row.get(0), row.get(1)));
        }
        all
    }
}

/// The transaction that the partner names. Whether it brought them, the network says.
fn came(d: &Deps<'_>, number: &str, tx: &str) -> Result<(), Refusal> {
    with(d.store(), |c| {
        c.execute(
            "UPDATE bank.shop_refunds SET came=$2 WHERE ref=$1::text::uuid",
            &[&number, &tx],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}
fn mark(d: &Deps<'_>, user: &str, id: &str, what: &str, at: i64) -> Result<(), Refusal> {
    with(d.store(), |c| {
        c.execute(
            &format!("UPDATE bank.shop_refunds SET {what}=$3 WHERE user_id=$1 AND id=$2::text::uuid AND {what} IS NULL"),
            &[&user, &id, &at],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    })
}
impl Bank {
    /// To where they paid from: Spending, or their own wallet. True once nothing can take it away again.
    fn credit(&self, d: &Deps<'_>, paid: &str, number: &str, cents: i64) -> Result<bool, Refusal> {
        if cents == 0 {
            return Ok(true);
        }
        let (buyer, wallet, all_back) = with(d.store(), |c| {
            c.query_one(
                "SELECT p.user_id,o.wallet,o.wallet AND o.stage='returned' AND NOT EXISTS(SELECT 1 FROM bank.shop_payments s WHERE s.plan=o.plan AND (s.straight OR s.came_ms IS NOT NULL)) FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan WHERE o.id=$1::text::uuid",
                &[&paid],
            )
            .map(|r| (r.get::<_, String>(0), r.get::<_, bool>(1), r.get::<_, bool>(2)))
            .map_err(|e| pg(&e))
        })?;
        // The network never took the shop's word, so every dollar of it is back in their wallet already, this part too.
        // So this refund moves none, and the books count none for it. A sale that was taken back after it had arrived is another thing (`came_ms`): then only
        // what was left went to them, and this part still has to.
        if all_back {
            return with(d.store(), |c| {
                c.execute(
                    "UPDATE bank.shop_refunds SET cents=0,ours=0 WHERE ref=$1::text::uuid AND back_ms IS NULL",
                    &[&number],
                )
                .map(|_| ())
                .map_err(|e| pg(&e))
            })
            .and_then(|()| super::rail::dollars_there(d, paid, number))
            .map(|()| true);
        }
        if wallet {
            self.dollars_back(d, paid, number, cents, false)
        } else {
            to_spending(d, &buyer, (paid, number), cents).map(|()| true)
        }
    }
}
/// Under the payment's own key, so their statement names the shop and a second try finds the first.
fn to_spending(
    d: &Deps<'_>,
    buyer: &str,
    (paid, number): (&str, &str),
    cents: i64,
) -> Result<(), Refusal> {
    let back = MoveRequest {
        key: format!("dated-bill:{paid}:refund:{number}"),
        from: payouts_account("USDC"),
        to: AccountRef::main(buyer, "USDC"),
        amount: Amount::from_scaled(i128::from(cents) * orders::CENT),
        payees: None,
    };
    let observed = d.t.custody.observe(buyer);
    let custody = d.t.custody.observed(&observed);
    let held = custody.bank_for(buyer).ok_or_else(unavailable)?;
    d.t.partner
        .partner
        .as_ref()
        .ok_or_else(unavailable)?
        .lock()
        .sure()?;
    if let Some(prior) = held.move_by_key(&back.key) {
        let same = prior.amount == back.amount && prior.from == back.from && prior.to == back.to;
        return if same { Ok(()) } else { Err(invalid()) };
    }
    held.move_(&back, d.now()).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::share;

    #[test]
    fn parts_add_up_to_the_cents_that_were_paid() {
        for (debit, whole, parts) in [
            (1620, 300_000, vec![100_000, 200_000]),
            (243, 45_000, vec![15_000, 15_000, 15_000]),
            (1, 90, vec![30, 30, 30]),
            (999_999_999_999, 999_999_999_999, vec![1, 999_999_999_998]),
        ] {
            let (mut before, mut returned) = (0, 0);
            for part in parts {
                returned += share(debit, whole, before, part, returned).unwrap_or(-1);
                before += part;
                assert!(returned <= debit);
            }
            assert_eq!((before, returned), (whole, debit));
        }
    }
}

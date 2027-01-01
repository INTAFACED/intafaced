//! The till of somebody who sells here. A bill is in whole rupiah and has a shop code of its own, which can be paid once. The partner that
//! gives the shop its rupiah says when they came. What the customer paid with is never read here.
use super::{
    Bank, Deps, Json, Refusal, field, invalid, pg, positive, refund,
    staff::{self, At},
    text, with,
};
use crate::{door::Ctx, spaces::space::in_tx};
use std::fmt::Write;

const SALES: &str =
    "SELECT t.id::text,t.minor,t.what,t.code,t.made_ms,t.arrived_ms,t.receipt,w.name FROM bank.till_sales t
    LEFT JOIN bank.till_staff w ON w.id=t.staff WHERE t.user_id=$1 AND t.code IS NOT NULL
    AND ($2::text IS NULL OR t.staff=$2::text::uuid)";

fn sale(row: &postgres::Row, refunds: &[postgres::Row]) -> Json {
    let or_null = |text: Option<String>| text.map_or(Json::Null, Json::str);
    let id = row.get::<_, String>(0);
    let of_it: Vec<_> = refunds
        .iter()
        .filter(|r| r.get::<_, String>(2) == id)
        .collect();
    let gone: i64 = of_it
        .iter()
        .filter(|r| r.get::<_, Option<i64>>(5).is_some())
        .map(|r| r.get::<_, i64>(3))
        .sum();
    Json::obj([
        ("id", Json::str(&id)),
        ("minor", Json::str(row.get::<_, i64>(1).to_string())),
        ("what", Json::str(row.get::<_, String>(2))),
        ("code", Json::str(row.get::<_, String>(3))),
        ("madeMs", Json::str(row.get::<_, i64>(4).to_string())),
        (
            "arrivedMs",
            or_null(row.get::<_, Option<i64>>(5).map(|ms| ms.to_string())),
        ),
        ("receipt", or_null(row.get(6))),
        ("refunded", Json::str(gone.to_string())),
        (
            "refunds",
            Json::Array(of_it.into_iter().map(refund::view).collect()),
        ),
        ("by", or_null(row.get(7))),
    ])
}
/// A name as a shop code can carry it: plain letters, digits and signs, and so many of them at most.
fn plain(text: &str, most: usize) -> Result<&str, Refusal> {
    let text = text.trim();
    let fits =
        (1..=most).contains(&text.len()) && text.bytes().all(|b| b == b' ' || b.is_ascii_graphic());
    if fits { Ok(text) } else { Err(invalid()) }
}
/// The shop of this person, once it has a name.
fn shop_of(d: &Deps<'_>, user: &str) -> Result<Option<postgres::Row>, Refusal> {
    with(d.store(), |c| {
        c.query_opt(
            "SELECT name,city,number,owner::text FROM bank.till_shops WHERE user_id=$1 AND name IS NOT NULL",
            &[&user],
        )
        .map_err(|e| pg(&e))
    })
}
fn shop(row: &postgres::Row) -> Json {
    Json::obj([
        ("name", Json::str(row.get::<_, String>(0))),
        ("city", Json::str(row.get::<_, String>(1))),
        ("number", Json::str(row.get::<_, String>(2))),
    ])
}

impl Bank {
    /// Opens the shop, or changes what its customers read from now on. Asked again after a lost answer, it is the same shop with the same number.
    pub(super) fn till_shop(
        &self,
        d: &Deps<'_>,
        user: &str,
        ctx: &Ctx<'_>,
    ) -> Result<Json, Refusal> {
        let name = plain(text(&ctx.input, "name"), 25)?;
        let city = plain(text(&ctx.input, "city"), 15)?;
        let owner = service_kit::approvals::random_uuid().map_err(|_| super::unavailable())?;
        let owner = with(d.store(), |c| {
            c.execute(
                "INSERT INTO bank.till_shops(user_id,owner) VALUES($1,$2::text::uuid) ON CONFLICT(user_id) DO NOTHING",
                &[&user, &owner],
            )
            .map_err(|e| pg(&e))?;
            let row = c
                .query_one(
                    "SELECT owner::text FROM bank.till_shops WHERE user_id=$1",
                    &[&user],
                )
                .map_err(|e| pg(&e))?;
            Ok(row.get::<_, String>(0))
        })?;
        let said = self.ask(Json::obj([
            ("op", Json::str("claim")),
            ("owner", Json::str(owner)),
            ("name", Json::str(name)),
            ("city", Json::str(city)),
        ]))?;
        let number = field(&said, "number")?;
        with(d.store(), |c| {
            c.execute(
                "UPDATE bank.till_shops SET name=$2,city=$3,number=$4 WHERE user_id=$1",
                &[&user, &name, &city, &number],
            )
            .map_err(|e| pg(&e))
        })?;
        shop_of(d, user)?
            .as_ref()
            .map(shop)
            .ok_or_else(super::unavailable)
    }

    /// The same sale asked for again has the same code, also after a lost answer.
    pub(super) fn till(&self, d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let (user, staff) = (&at.shop, &at.staff);
        let v = |k| text(&ctx.input, k);
        let id = v("id");
        let what = v("what").trim();
        let minor = positive(v("minor"))?;
        if what.chars().count() > 60 || what.chars().any(char::is_control) {
            return Err(invalid());
        }
        // A shop has a name before it takes anything.
        let named = shop_of(d, user)?.ok_or_else(invalid)?;
        let name: String = named.get(0);
        let owner: String = named.get(3);
        let number = service_kit::approvals::random_uuid().map_err(|_| super::unavailable())?;
        let mut bill = String::from("B");
        for c in number.chars().filter(|c| *c != '-').take(20) {
            write!(bill, "{}", c.to_ascii_uppercase()).map_err(|_| super::unavailable())?;
        }
        let now = d.now().0;
        let bill = in_tx(d.store(), |tx| {
            tx.execute(
                "INSERT INTO bank.till_sales(id,user_id,bill,minor,what,name,made_ms,staff) VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7,$8::text::uuid)
                 ON CONFLICT(user_id,id) DO NOTHING",
                &[&id, &user, &bill, &minor, &what, &name, &now, &staff],
            )
            .map_err(|e| pg(&e))?;
            let row = tx
                .query_opt(
                    "SELECT bill FROM bank.till_sales WHERE user_id=$1 AND id=$2::text::uuid AND minor=$3 AND what=$4
                     AND staff IS NOT DISTINCT FROM $5::text::uuid",
                    &[&user, &id, &minor, &what, &staff],
                )
                .map_err(|e| pg(&e))?
                .ok_or_else(invalid)?;
            Ok(row.get::<_, String>(0))
        })?;
        let said = self.ask(Json::obj([
            ("op", Json::str("bill")),
            ("owner", Json::str(owner)),
            ("bill", Json::str(bill)),
            ("minor", Json::str(minor.to_string())),
        ]))?;
        let code = field(&said, "code")?;
        with(d.store(), |c| {
            c.execute(
                "UPDATE bank.till_sales SET code=$3 WHERE user_id=$1 AND id=$2::text::uuid AND code IS NULL",
                &[&user, &id, &code],
            )
            .map_err(|e| pg(&e))?;
            c.query_opt(
                &format!("{SALES} AND t.id=$3::text::uuid AND t.code=$4"),
                &[&user, &staff, &id, &code],
            )
            .map_err(|e| pg(&e))
        })?
        .as_ref()
        .map(|row| sale(row, &[]))
        .ok_or_else(super::unavailable)
    }

    /// Writes down which of this seller's open bills have their rupiah. What is written stays, whoever asks again.
    fn collect(&self, d: &Deps<'_>, user: &str) -> Result<(), Refusal> {
        let open = with(d.store(), |c| {
            c.query(
                "SELECT s.owner::text,t.bill FROM bank.till_sales t JOIN bank.till_shops s USING(user_id)
                 WHERE t.user_id=$1 AND t.code IS NOT NULL AND t.arrived_ms IS NULL ORDER BY t.made_ms DESC LIMIT 100",
                &[&user],
            )
            .map_err(|e| pg(&e))
        })?;
        let Some(first) = open.first() else {
            return Ok(());
        };
        let bills = open.iter().map(|r| Json::str(r.get::<_, String>(1)));
        let said = self.ask(Json::obj([
            ("op", Json::str("received")),
            ("owner", Json::str(first.get::<_, String>(0))),
            ("bills", Json::Array(bills.collect())),
        ]))?;
        let Some(Json::Array(came)) = said.get("bills") else {
            return Err(super::unavailable());
        };
        for one in came {
            let minor = positive(field(one, "minor")?)?;
            let at = super::positive_ms(field(one, "atMs")?)?;
            with(d.store(), |c| {
                c.execute(
                    "UPDATE bank.till_sales SET arrived_ms=$4,receipt=$5
                     WHERE user_id=$1 AND bill=$2 AND minor=$3 AND arrived_ms IS NULL",
                    &[
                        &user,
                        &field(one, "bill")?,
                        &minor,
                        &at,
                        &field(one, "receipt")?,
                    ],
                )
                .map_err(|e| pg(&e))
            })?;
        }
        Ok(())
    }

    /// `checked` false: the partner didn't answer, so a bill that looks open may have been paid. A cashier reads what they sold, and the owner all of it.
    pub(super) fn till_sales(&self, d: &Deps<'_>, at: &At) -> Result<Json, Refusal> {
        let user = &at.shop;
        let checked = self.collect(d, user).is_ok();
        let rows = with(d.store(), |c| {
            c.query(
                &format!("{SALES} ORDER BY t.made_ms DESC,t.id LIMIT 100"),
                &[&user, &at.staff],
            )
            .map_err(|e| pg(&e))
        })?;
        let refunds = with(d.store(), |c| {
            c.query(
                &format!(
                    "{} WHERE user_id=$1 ORDER BY made_ms DESC,id",
                    refund::REFUNDS
                ),
                &[&user],
            )
            .map_err(|e| pg(&e))
        })?;
        let sales = rows.iter().map(|row| sale(row, &refunds)).collect();
        let staff = match at.staff {
            None => staff::all(d, user)?,
            Some(_) => Json::Array(Vec::new()),
        };
        Ok(Json::obj([
            ("checked", Json::Bool(checked)),
            ("me", at.name.as_ref().map_or(Json::Null, Json::str)),
            ("staff", staff),
            ("shop", shop_of(d, user)?.as_ref().map_or(Json::Null, shop)),
            ("sales", Json::Array(sales)),
        ]))
    }
}

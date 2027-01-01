//! The till of somebody who sells here. A bill is in whole rupiah and has a shop code of its own, which can be paid once. The partner that
//! gives the shop its rupiah says when they came. What the customer paid with is never read here.
use super::{Bank, Deps, Json, Refusal, field, invalid, pg, positive, text, with};
use crate::{door::Ctx, spaces::space::in_tx};
use std::fmt::Write;

const SALES: &str =
    "SELECT id::text,minor,what,code,made_ms,arrived_ms,receipt FROM bank.till_sales
    WHERE user_id=$1 AND code IS NOT NULL";

fn sale(row: &postgres::Row) -> Json {
    let or_null = |text: Option<String>| text.map_or(Json::Null, Json::str);
    Json::obj([
        ("id", Json::str(row.get::<_, String>(0))),
        ("minor", Json::str(row.get::<_, i64>(1).to_string())),
        ("what", Json::str(row.get::<_, String>(2))),
        ("code", Json::str(row.get::<_, String>(3))),
        ("madeMs", Json::str(row.get::<_, i64>(4).to_string())),
        (
            "arrivedMs",
            or_null(row.get::<_, Option<i64>>(5).map(|ms| ms.to_string())),
        ),
        ("receipt", or_null(row.get(6))),
    ])
}
/// What customers read when they scan: the seller's name here, never one that the phone sends.
fn name_of(d: &Deps<'_>, user: &str) -> Result<String, Refusal> {
    let handle = match &d.t.w.handles {
        Some(port) => port.handle_of(user).map_err(|_| super::unavailable())?,
        None => None,
    };
    let plain: String = handle
        .unwrap_or_default()
        .chars()
        .filter(char::is_ascii_graphic)
        .take(30)
        .collect();
    Ok(if plain.is_empty() {
        "shop".to_owned()
    } else {
        plain
    })
}

impl Bank {
    /// The same sale asked for again has the same code, also after a lost answer.
    pub(super) fn till(&self, d: &Deps<'_>, user: &str, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let v = |k| text(&ctx.input, k);
        let id = v("id");
        let what = v("what").trim();
        let minor = positive(v("minor"))?;
        if what.chars().count() > 60 || what.chars().any(char::is_control) {
            return Err(invalid());
        }
        let name = name_of(d, user)?;
        let random = || service_kit::approvals::random_uuid().map_err(|_| super::unavailable());
        let (owner, number) = (random()?, random()?);
        let mut bill = String::from("B");
        for c in number.chars().filter(|c| *c != '-').take(20) {
            write!(bill, "{}", c.to_ascii_uppercase()).map_err(|_| super::unavailable())?;
        }
        let now = d.now().0;
        let (owner, bill, name) = in_tx(d.store(), |tx| {
            tx.execute(
                "INSERT INTO bank.till_shops(user_id,owner) VALUES($1,$2::text::uuid) ON CONFLICT(user_id) DO NOTHING",
                &[&user, &owner],
            )
            .map_err(|e| pg(&e))?;
            tx.execute(
                "INSERT INTO bank.till_sales(id,user_id,bill,minor,what,name,made_ms) VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7)
                 ON CONFLICT(user_id,id) DO NOTHING",
                &[&id, &user, &bill, &minor, &what, &name, &now],
            )
            .map_err(|e| pg(&e))?;
            let row = tx
                .query_opt(
                    "SELECT s.owner::text,t.bill,t.name FROM bank.till_sales t JOIN bank.till_shops s USING(user_id)
                     WHERE t.user_id=$1 AND t.id=$2::text::uuid AND t.minor=$3 AND t.what=$4",
                    &[&user, &id, &minor, &what],
                )
                .map_err(|e| pg(&e))?
                .ok_or_else(invalid)?;
            Ok((
                row.get::<_, String>(0),
                row.get::<_, String>(1),
                row.get::<_, String>(2),
            ))
        })?;
        let said = self.ask(Json::obj([
            ("op", Json::str("bill")),
            ("owner", Json::str(owner)),
            ("name", Json::str(name)),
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
                &format!("{SALES} AND id=$2::text::uuid AND code=$3"),
                &[&user, &id, &code],
            )
            .map_err(|e| pg(&e))
        })?
        .as_ref()
        .map(sale)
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

    /// `checked` false: the partner didn't answer, so a bill that looks open may have been paid.
    pub(super) fn till_sales(&self, d: &Deps<'_>, user: &str) -> Result<Json, Refusal> {
        let checked = self.collect(d, user).is_ok();
        let rows = with(d.store(), |c| {
            c.query(
                &format!("{SALES} ORDER BY made_ms DESC,id LIMIT 100"),
                &[&user],
            )
            .map_err(|e| pg(&e))
        })?;
        Ok(Json::obj([
            ("checked", Json::Bool(checked)),
            ("sales", Json::Array(rows.iter().map(sale).collect())),
        ]))
    }
}

//! What a manager gives back without the owner. The owner sets how much of one sale, and how much within 24 hours for all managers together. Nothing until
//! then, nothing of a sale that the partner took back, nothing of a sale the manager took, paid or asked about, and nothing of dollars that came with a code: those leave from the owner's own wallet.
use super::{Bank, DAY, Deps, Json, Refusal, dollars, invalid, pg, positive, refuse};
use super::{may::Role, staff::At, text, with};
use crate::door::Ctx;
use postgres::GenericClient;
use std::collections::BTreeMap;

/// `mine`: everybody this manager has been at a till, under an older link too. What the owner has declined stays the owner's.
const GIVES: &str = "WITH mine AS (
    SELECT $2::text::uuid AS staff UNION SELECT o.staff FROM bank.till_worked m JOIN bank.till_worked o ON o.worker=m.worker WHERE m.staff=$2::text::uuid),
  gone AS (
    SELECT sale,minor,made_ms AS at_ms FROM bank.shop_refunds WHERE user_id=$1 AND staff IS NOT NULL AND refused_ms IS NULL
    UNION ALL SELECT sale,-delta,at_ms FROM bank.till_cash WHERE user_id=$1 AND staff IS NOT NULL AND kind='back')
  SELECT t.id::text,LEAST(s.most_refund-(SELECT COALESCE(sum(minor),0) FROM gone WHERE sale=t.id),
    s.most_day-(SELECT COALESCE(sum(minor),0) FROM gone WHERE at_ms>$4))::int8
  FROM bank.till_sales t JOIN bank.till_shops s ON s.user_id=t.user_id
  WHERE t.user_id=$1 AND t.id=ANY($3::text[]::uuid[]) AND s.most_day IS NOT NULL
    AND (t.given IS NOT NULL OR NOT starts_with(t.user_id,'usd:'))
    AND NOT EXISTS (SELECT 1 FROM bank.till_reversals v WHERE v.user_id=$1 AND v.sale=t.id)
    AND (t.staff IS NULL OR t.staff NOT IN (SELECT staff FROM mine))
    AND NOT EXISTS (SELECT 1 FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.till_worked w ON w.worker=p.user_id
      WHERE o.id::text=t.receipt AND w.staff IN (SELECT staff FROM mine))
    AND NOT EXISTS (SELECT 1 FROM bank.till_refund_asks a WHERE a.user_id=$1 AND a.sale=t.id
      AND (a.staff IN (SELECT staff FROM mine) OR a.no_ms IS NOT NULL AND a.no_staff IS NULL))";

fn no(message: impl Into<String>) -> Refusal {
    refuse("bank.shop_refund_refused", message)
}
/// How much of each of these sales this manager may give back now. What isn't in it is the owner's to give.
pub(super) fn up_to(
    c: &mut impl GenericClient,
    shop: &str,
    staff: &str,
    sales: &[String],
    now: i64,
) -> Result<BTreeMap<String, i64>, Refusal> {
    c.query(GIVES, &[&shop, &staff, &sales, &(now - DAY)])
        .map(|rows| {
            rows.iter()
                .map(|r| (r.get::<_, String>(0), r.get::<_, i64>(1)))
                .filter(|(_, left)| *left > 0)
                .collect()
        })
        .map_err(|e| pg(&e))
}
/// Asked where the refund is written down, with the shop locked, so that many at once never give more than the owner allows. The owner gives what they want.
pub(super) fn allows(
    tx: &mut postgres::Transaction<'_>,
    at: &At,
    (id, sale, minor): (&str, &str, i64),
    now: i64,
) -> Result<(), Refusal> {
    let Some(staff) = &at.staff else {
        return Ok(());
    };
    let declined = tx
        .query_opt(
            "SELECT 1 FROM bank.till_refund_asks WHERE user_id=$1 AND id=$2::text::uuid AND no_ms IS NOT NULL",
            &[&at.shop, &id],
        )
        .map_err(|e| pg(&e))?;
    if declined.is_some() {
        return Err(no("This was declined already. Nothing has moved."));
    }
    let left = up_to(tx, &at.shop, staff, &[sale.to_owned()], now)?
        .get(sale)
        .copied()
        .unwrap_or(0);
    if left == 0 {
        return Err(no("Only the owner can give this back."));
    }
    if minor > left {
        return Err(no(format!(
            "You can give back up to {} of this sale now. Ask the owner for more.",
            dollars::says(&at.shop, left)
        )));
    }
    Ok(())
}
/// For a manager, each sale of these that they can give something back of.
pub(super) fn listed(d: &Deps<'_>, at: &At, sales: &[String]) -> Result<Json, Refusal> {
    let (Role::Manager, Some(staff)) = (at.role, &at.staff) else {
        return Ok(Json::Array(Vec::new()));
    };
    let all = with(d.store(), |c| up_to(c, &at.shop, staff, sales, d.now().0))?;
    let one = |(sale, left): (&String, &i64)| {
        Json::obj([
            ("sale", Json::str(sale)),
            ("upTo", Json::str(left.to_string())),
        ])
    };
    Ok(Json::Array(all.iter().map(one).collect()))
}
/// What the owner has set, and how much of it is used. Null: nothing, or a cashier asks.
pub(super) fn limits(d: &Deps<'_>, at: &At) -> Result<Json, Refusal> {
    if at.role == Role::Cashier {
        return Ok(Json::Null);
    }
    let row = with(d.store(), |c| {
        c.query_opt(
            "SELECT most_refund,most_day,((SELECT COALESCE(sum(minor),0) FROM bank.shop_refunds WHERE user_id=$1 AND staff IS NOT NULL AND refused_ms IS NULL AND made_ms>$2)
               +(SELECT COALESCE(-sum(delta),0) FROM bank.till_cash WHERE user_id=$1 AND staff IS NOT NULL AND kind='back' AND at_ms>$2))::int8
             FROM bank.till_shops WHERE user_id=$1 AND most_day IS NOT NULL",
            &[&at.shop, &(d.now().0 - DAY)],
        )
        .map_err(|e| pg(&e))
    })?;
    let sum = |r: &postgres::Row, at| Json::str(r.get::<_, i64>(at).to_string());
    Ok(row.map_or(Json::Null, |r| {
        Json::obj([
            ("one", sum(&r, 0)),
            ("day", sum(&r, 1)),
            ("used", sum(&r, 2)),
        ])
    }))
}

impl Bank {
    /// The owner says how much, or with two zeros that managers give nothing back any more.
    pub(super) fn till_limits(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let most = match ["one", "day"].map(|k| text(&ctx.input, k)) {
            ["0", "0"] => None,
            [one, day] => Some((positive(one)?, positive(day)?)),
        };
        if most.is_some_and(|(one, day)| one > day) {
            return Err(invalid());
        }
        let set = with(d.store(), |c| {
            c.execute(
                "UPDATE bank.till_shops SET most_refund=$2,most_day=$3 WHERE user_id=$1 AND name IS NOT NULL",
                &[&at.shop, &most.map(|m| m.0), &most.map(|m| m.1)],
            )
            .map_err(|e| pg(&e))
        })?;
        if set == 0 {
            return Err(invalid());
        }
        limits(d, at)
    }
}

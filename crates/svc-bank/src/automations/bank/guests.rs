//! Why a shop joins: it gives a tenth of a new guest's first bill, half to the guest and half to us. The promise is written with the payment, one
//! for each guest and shop. Nothing moves until the sale can't be given back any more. Then it is taken once, on what the shop has kept, and goes
//! the way every refund goes: the same partner, the same statement, the same book. The shop never reads who the guest is or what they paid with.
use super::{Bank, DAY, Deps, Json, Refusal, invalid, orders, pg, positive, refund, refuse, text};
use super::{unavailable, with};
use crate::{door::Ctx, spaces::space::in_tx};
use service_kit::schema::Value;

/// A shop isn't shown for less than a tenth of this, and whoever sees it there reads down to so many rupiah what it still covers.
const STEP: i64 = 50_000;
const LEAST: i64 = STEP / 10;
const SHOPS_SHOWN: i64 = 50;
const GUESTS_SHOWN: i64 = 100;

/// What new guests cost within seven days counts against the most that the owner set.
const WEEK: i64 = 7 * DAY;
/// `o`: the shop's offer. `$1`: who asks. `$2`: now.
const IN_HOURS: &str = "(o.from_min=o.to_min OR ($2::int8/60000+o.zone-o.from_min)%1440<(o.to_min-o.from_min+1440)%1440)";
fn spent() -> String {
    format!(
        "(SELECT COALESCE(sum(n.cost),0)::int8 FROM bank.new_guests n WHERE n.user_id=o.user_id AND n.made_ms>$2::int8-{WEEK})"
    )
}
/// The owner, whoever ever worked at the till and whoever has paid there before are no new guests.
const IS_NEW: &str = "o.user_id<>$1 AND NOT EXISTS(SELECT 1 FROM bank.till_hands h WHERE h.user_id=o.user_id AND h.worker=$1)
  AND NOT EXISTS(SELECT 1 FROM bank.shop_payments s JOIN bank.till_sales e ON e.code=s.code AND e.user_id=o.user_id
    JOIN bank.bank_orders b ON b.plan=s.plan WHERE s.user_id=$1 AND NOT bank.never_paid(b.stage))";

fn clock(text: &str) -> Result<i32, Refusal> {
    let (hour, minute) = text.split_once(':').ok_or_else(invalid)?;
    let number = |part: &str| part.parse::<i32>().map_err(|_| invalid());
    Ok(number(hour)? * 60 + number(minute)?)
}
fn hours(row: &postgres::Row, from: usize) -> [(&'static str, Json); 3] {
    let at = |n: i32| Json::str(format!("{:02}:{:02}", n / 60, n % 60));
    [
        ("from", at(row.get(from))),
        ("to", at(row.get(from + 1))),
        ("zone", Json::str(row.get::<_, i32>(from + 2).to_string())),
    ]
}
fn whole(row: &postgres::Row, at: usize) -> Json {
    Json::str(row.get::<_, i64>(at).to_string())
}

/// The cents that come back to this person for this bill. `price`: what the partner asks for it. None: nothing does.
fn offered(
    c: &mut impl postgres::GenericClient,
    guest: &str,
    (code, minor, price): (&str, i64, i64),
    now: i64,
) -> Result<Option<(String, String, i64)>, Refusal> {
    let row = c
        .query_opt(
            &format!(
                "SELECT t.user_id,t.id::text,bank.new_guest_cents($5::int8,t.minor,bank.new_guest_cost(t.minor)) FROM bank.till_sales t JOIN bank.till_offers o ON o.user_id=t.user_id
                 WHERE t.code=$3 AND t.minor=$4 AND o.is_on AND {IN_HOURS} AND {IS_NEW} AND {}+bank.new_guest_cost(t.minor)<=o.most",
                spent()
            ),
            &[&guest, &now, &code, &minor, &price],
        )
        .map_err(|e| pg(&e))?;
    Ok(row
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .filter(|(_, _, cents)| *cents > 0))
}
/// What somebody reads before they pay.
pub(super) fn quote(
    d: &Deps<'_>,
    guest: &str,
    bill: (&str, i64, i64),
) -> Result<Option<Json>, Refusal> {
    let now = d.now().0;
    let found = with(d.store(), |c| offered(c, guest, bill, now))?;
    Ok(found.map(|(_, _, cents)| {
        Json::obj([
            ("cents", Json::str(cents.to_string())),
            ("atMs", Json::str((now + refund::DAYS * DAY).to_string())),
        ])
    }))
}
/// Written with the payment itself. Two first bills at one moment wait for each other at the shop's offer, and so do two that share what is left of
/// its week. Whoever wouldn't get what they read pays nothing.
pub(super) fn claim(
    tx: &mut postgres::Transaction<'_>,
    (plan, guest): (&str, &str),
    bill: (&str, i64, i64),
    read: &str,
    now: i64,
) -> Result<(), Refusal> {
    tx.execute(
        "SELECT 1 FROM bank.till_offers o JOIN bank.till_sales t ON t.user_id=o.user_id WHERE t.code=$1 FOR UPDATE OF o",
        &[&bill.0],
    )
    .map_err(|e| pg(&e))?;
    let Some((shop, sale, _)) =
        offered(tx, guest, bill, now)?.filter(|(_, _, cents)| cents.to_string() == read)
    else {
        return Err(refuse(
            "bank.shop_back_changed",
            "What comes back to you has changed. Look at the price again. Nothing was sent.",
        ));
    };
    // Nothing of an earlier one is left: it would have made this guest a known one.
    tx.execute(
        "INSERT INTO bank.till_firsts(user_id,guest,plan,sale,made_ms,retry_ms) VALUES($1,$2,$3::text::uuid,$4::text::uuid,$5,$6)
         ON CONFLICT(user_id,guest) DO UPDATE SET plan=excluded.plan,sale=excluded.sale,made_ms=excluded.made_ms,retry_ms=excluded.retry_ms,done_ms=NULL",
        &[&shop, &guest, &plan, &sale, &now, &(now + refund::DAYS * DAY)],
    )
    .map(|_| ())
    .map_err(|e| pg(&e))
}
/// Shops where this person would be a new guest, those that are open to it now first.
pub(super) fn shops(d: &Deps<'_>, guest: &str) -> Result<Json, Refusal> {
    let now = d.now().0;
    let rows = with(d.store(), |c| {
        c.query(
            &format!(
                "SELECT name,city,from_min,to_min,zone,is_now,up_to FROM (
                   SELECT s.name,s.city,o.from_min,o.to_min,o.zone,{IN_HOURS} AS is_now,(o.most-{})*10/$3::int8*$3::int8 AS up_to
                   FROM bank.till_offers o JOIN bank.till_shops s ON s.user_id=o.user_id WHERE o.is_on AND s.number IS NOT NULL AND {IS_NEW}
                 ) all_of_them WHERE up_to>0 ORDER BY is_now DESC,name,city LIMIT $4",
                spent()
            ),
            &[&guest, &now, &STEP, &SHOPS_SHOWN],
        )
        .map_err(|e| pg(&e))
    })?;
    let one = |r: &postgres::Row| {
        let [from, to, zone] = hours(r, 2);
        Json::obj([
            ("name", Json::str(r.get::<_, String>(0))),
            ("city", Json::str(r.get::<_, String>(1))),
            from,
            to,
            zone,
            ("now", Json::Bool(r.get(5))),
            ("upTo", whole(r, 6)),
        ])
    };
    Ok(Json::Array(rows.iter().map(one).collect()))
}

impl Bank {
    /// The owner's own page of it. Who the guests are isn't in it.
    pub(super) fn till_guests(&self, d: &Deps<'_>, owner: &str) -> Result<Json, Refusal> {
        // Without an answer, who has just paid is missing until the next time.
        let _came = self.collect(d, owner);
        let now = d.now().0;
        let (set, guests) = with(d.store(), |c| {
            let set = c
                .query_opt(
                    &format!("SELECT is_on,from_min,to_min,zone,most,{} FROM bank.till_offers o WHERE user_id=$1", spent()),
                    &[&owner, &now],
                )
                .map_err(|e| pg(&e))?;
            let guests = c
                .query(
                    "SELECT receipt,arrived_ms,minor,cost,CASE WHEN gave_ms IS NOT NULL THEN 'taken' WHEN cost=0 THEN 'none' WHEN refused_ms IS NOT NULL THEN 'owed' ELSE 'waiting' END,
                       COALESCE(gave_ms,arrived_ms+$2::int8) FROM bank.new_guests WHERE user_id=$1 AND receipt IS NOT NULL ORDER BY made_ms DESC,plan LIMIT $3",
                    &[&owner, &(refund::DAYS * DAY), &GUESTS_SHOWN],
                )
                .map_err(|e| pg(&e))?;
            Ok((set, guests))
        })?;
        let one = |r: &postgres::Row| {
            Json::obj([
                ("receipt", Json::str(r.get::<_, String>(0))),
                ("atMs", whole(r, 1)),
                ("minor", whole(r, 2)),
                ("cost", whole(r, 3)),
                ("state", Json::str(r.get::<_, String>(4))),
                ("takenMs", whole(r, 5)),
            ])
        };
        let offer = set.as_ref().map_or(Json::Null, |r| {
            let [from, to, zone] = hours(r, 1);
            Json::obj([
                ("on", Json::Bool(r.get(0))),
                from,
                to,
                zone,
                ("most", whole(r, 4)),
                ("spent", whole(r, 5)),
            ])
        });
        Ok(Json::obj([
            ("offer", offer),
            ("guests", Json::Array(guests.iter().map(one).collect())),
        ]))
    }
    /// It counts for the next bill. What was promised with an earlier one stays.
    pub(super) fn till_offer(
        &self,
        d: &Deps<'_>,
        owner: &str,
        ctx: &Ctx<'_>,
    ) -> Result<Json, Refusal> {
        let v = |k| text(&ctx.input, k);
        let on = matches!(ctx.input.get("on"), Value::Bool(true));
        let (from, to, most) = (clock(v("from"))?, clock(v("to"))?, positive(v("most"))?);
        let zone: i32 = v("zone").parse().map_err(|_| invalid())?;
        if most < LEAST {
            return Err(invalid());
        }
        let set = with(d.store(), |c| {
            c.execute(
                "INSERT INTO bank.till_offers(user_id,is_on,from_min,to_min,zone,most)
                 SELECT user_id,$2,$3,$4,$5,$6 FROM bank.till_shops WHERE user_id=$1 AND name IS NOT NULL
                 ON CONFLICT(user_id) DO UPDATE SET is_on=excluded.is_on,from_min=excluded.from_min,to_min=excluded.to_min,zone=excluded.zone,most=excluded.most",
                &[&owner, &on, &from, &to, &zone, &most],
            )
            .map_err(|e| pg(&e))
        })?;
        if set == 1 {
            self.till_guests(d, owner)
        } else {
            Err(invalid())
        }
    }

    /// Takes what is due. One that can't be settled yet holds up no other.
    pub(super) fn firsts(&self, d: &Deps<'_>) -> Result<(), Refusal> {
        let now = d.now().0;
        let rows = with(d.store(), |c| {
            c.query(
                &format!(
                    "UPDATE bank.till_firsts SET retry_ms=$1::int8+{} WHERE plan IN
                     (SELECT plan FROM bank.till_firsts WHERE done_ms IS NULL AND retry_ms<=$1 ORDER BY retry_ms,plan LIMIT 16)
                     RETURNING user_id,plan::text",
                    orders::RETRY_MS
                ),
                &[&now],
            )
            .map_err(|e| pg(&e))
        })?;
        let mut all = Ok(());
        for row in rows {
            all = all.and(self.take(d, row.get(0), row.get(1)));
        }
        all
    }
    fn take(&self, d: &Deps<'_>, shop: &str, plan: &str) -> Result<(), Refusal> {
        // A shop that hasn't looked at its till since has still been paid.
        self.collect_one(d, shop, plan)?;
        let now = d.now().0;
        let number = service_kit::approvals::random_uuid().map_err(|_| unavailable())?;
        let id = service_kit::approvals::random_uuid().map_err(|_| unavailable())?;
        in_tx(d.store(), |tx| {
            let broken = |e: postgres::Error| pg(&e);
            // A refund of this sale waits here, and so does their word that they paid another way.
            tx.execute(
                "SELECT 1 FROM bank.till_firsts f JOIN bank.till_sales t ON t.user_id=f.user_id AND t.id=f.sale WHERE f.plan=$1::text::uuid FOR UPDATE OF t",
                &[&plan],
            )
            .map_err(broken)?;
            tx.execute(
                "SELECT 1 FROM bank.shop_payments WHERE plan=$1::text::uuid FOR UPDATE",
                &[&plan],
            )
            .map_err(broken)?;
            let row = tx
                .query_one(
                    "SELECT n.stage,t.arrived_ms,EXISTS(SELECT 1 FROM bank.shop_refunds r WHERE r.paid=n.paid AND r.refused_ms IS NULL AND r.back_ms IS NULL)
                     FROM bank.new_guests n JOIN bank.till_sales t ON t.user_id=n.user_id AND t.id=n.sale WHERE n.plan=$1::text::uuid",
                    &[&plan],
                )
                .map_err(broken)?;
            let (stage, arrived, open): (String, Option<i64>, bool) =
                (row.get(0), row.get(1), row.get(2));
            let dead = matches!(
                stage.as_str(),
                "cancelled" | "returned" | "stopped" | "returning" | "kept"
            );
            if !dead {
                let Some(arrived) = arrived.filter(|_| stage == "arrived" && !open) else {
                    return Ok(());
                };
                let due = arrived.saturating_add(refund::DAYS * DAY);
                if now <= due {
                    tx.execute(
                        "UPDATE bank.till_firsts SET retry_ms=$2 WHERE plan=$1::text::uuid",
                        &[&plan, &(due + 1)],
                    )
                    .map_err(broken)?;
                    return Ok(());
                }
                tx.execute(
                    "INSERT INTO bank.shop_refunds(user_id,id,sale,ref,paid,minor,cents,made_ms,retry_ms,new_guest,ours)
                     SELECT user_id,$2::text::uuid,sale,$3::text::uuid,paid,cost,cents,$4,$4,true,cost/2 FROM bank.new_guests WHERE plan=$1::text::uuid AND cost>0
                     ON CONFLICT(paid) WHERE new_guest DO NOTHING",
                    &[&plan, &id, &number, &now],
                )
                .map_err(broken)?;
            }
            tx.execute(
                "UPDATE bank.till_firsts SET done_ms=$2 WHERE plan=$1::text::uuid AND done_ms IS NULL",
                &[&plan, &now],
            )
            .map(|_| ())
            .map_err(broken)
        })
    }
}

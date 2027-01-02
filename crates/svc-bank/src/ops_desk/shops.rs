//! What somebody here sees of paying shops: the rupiah that lie ready, and everything that needs a look.
use postgres::Client;
use service_kit::{json::Json, time::Instant};

use crate::{errors::Refusal, partner::refuse, spaces::space::pg};

fn when(ms: i64) -> Json {
    Json::str(Instant(ms).iso())
}
/// Null rupiah: the partner has never said how much there is, which isn't nothing. Null market: nobody has heard a rate yet, or none is asked for.
pub fn rail(c: &mut Client) -> Result<Json, Refusal> {
    let market = c
        .query_opt(
            "SELECT bid,ask,asked_ms FROM bank.shop_rates ORDER BY asked_ms DESC LIMIT 1",
            &[],
        )
        .map_err(|e| pg(&e))?;
    let side = |i: usize| {
        market.as_ref().map_or(Json::Null, |r| {
            let n: i64 = r.get(i);
            Json::str(format!("{}.{:02}", n / 100, n % 100))
        })
    };
    let row = c
        .query_opt("SELECT balance,free,low,read_ms FROM bank.shop_rail", &[])
        .map_err(|e| pg(&e))?;
    Ok(Json::obj([
        (
            "balance",
            row.as_ref()
                .map_or(Json::Null, |r| Json::str(r.get::<_, i64>(0).to_string())),
        ),
        (
            "free",
            row.as_ref()
                .map_or(Json::Null, |r| Json::str(r.get::<_, i64>(1).to_string())),
        ),
        (
            "low",
            row.as_ref().map_or(Json::Null, |r| Json::Bool(r.get(2))),
        ),
        (
            "readAt",
            row.as_ref().map_or(Json::Null, |r| when(r.get(3))),
        ),
        ("marketBid", side(0)),
        ("marketAsk", side(1)),
        (
            "marketAt",
            market.as_ref().map_or(Json::Null, |r| when(r.get(2))),
        ),
    ]))
}
/// `ends`: `settle` while somebody here has to say that it is over, `open` where they have said so and can take it back, `none` where it ends by itself
/// or has ended. The others stay out of reach: `silence`, ended by hand, would let people pay through a partner that doesn't answer.
const ALARMS: &str = "SELECT id::text,kind,says,at_ms,ended_ms,settled_by,settled_why,again_by,again_why,CASE
    WHEN kind NOT IN ('paid_twice','partner_unpaid') THEN 'none' WHEN ended_ms IS NULL THEN 'settle'
    WHEN settled_by IS NOT NULL AND NOT EXISTS(SELECT 1 FROM bank.shop_alarms n WHERE n.kind=a.kind AND n.ref=a.ref AND n.id>a.id) THEN 'open'
    ELSE 'none' END FROM bank.shop_alarms a";
fn alarm(r: &postgres::Row) -> Json {
    let maybe = |i: usize| r.get::<_, Option<String>>(i).map_or(Json::Null, Json::str);
    Json::obj([
        ("id", Json::str(r.get::<_, String>(0))),
        ("kind", Json::str(r.get::<_, String>(1))),
        ("says", Json::str(r.get::<_, String>(2))),
        ("at", when(r.get(3))),
        (
            "endedAt",
            r.get::<_, Option<i64>>(4).map_or(Json::Null, when),
        ),
        ("settledBy", maybe(5)),
        ("settledWhy", maybe(6)),
        ("againBy", maybe(7)),
        ("againWhy", maybe(8)),
        ("ends", Json::str(r.get::<_, String>(9))),
    ])
}
/// What still holds first, then the newest.
pub fn alarms(c: &mut Client) -> Result<Json, Refusal> {
    let newest = format!("{ALARMS} ORDER BY (ended_ms IS NULL) DESC,at_ms DESC,id DESC LIMIT 200");
    let rows = c.query(&newest, &[]).map_err(|e| pg(&e))?;
    Ok(Json::Array(rows.iter().map(alarm).collect()))
}
/// What somebody here says of one alarm, and why.
pub struct Said<'a> {
    pub who: &'a str,
    pub why: &'a str,
    /// False: it isn't sorted out after all.
    pub settled: bool,
    pub now: i64,
}
/// It moves no money and changes no day beside the partner's statement: only whether phones ring. Not sorted out after all is an alarm of its own, so
/// that it rings again and both words stay. Said twice, the first one counts.
pub fn settle(c: &mut Client, id: &str, said: &Said<'_>) -> Result<Json, Refusal> {
    let number: i64 = id.parse().unwrap_or(0);
    let of = |c: &mut Client, which: &str| {
        c.query_opt(&format!("{ALARMS} WHERE {which}"), &[&number])
            .map_err(|e| pg(&e))
    };
    let found = of(c, "id=$1")?
        .ok_or_else(|| refuse("bank.shop_alarm_not_found", "No alarm has that number."))?;
    if !matches!(found.get::<_, &str>(1), "paid_twice" | "partner_unpaid") {
        return Err(refuse(
            "bank.shop_alarm_ends_itself",
            "This alarm ends by itself once its reason is gone. Nothing was changed.",
        ));
    }
    let says = if said.settled {
        "UPDATE bank.shop_alarms SET ended_ms=GREATEST($2,at_ms),settled_by=$3,settled_why=$4 WHERE id=$1 AND ended_ms IS NULL"
    } else {
        "INSERT INTO bank.shop_alarms(kind,ref,says,at_ms,again_by,again_why) SELECT kind,ref,says,GREATEST($2,ended_ms),$3,$4
         FROM bank.shop_alarms a WHERE id=$1 AND settled_by IS NOT NULL
           AND NOT EXISTS(SELECT 1 FROM bank.shop_alarms n WHERE n.kind=a.kind AND n.ref=a.ref AND n.id>a.id) ON CONFLICT DO NOTHING"
    };
    c.execute(says, &[&number, &said.now, &said.who, &said.why])
        .map_err(|e| pg(&e))?;
    let now_is = of(
        c,
        "id=(SELECT max(n.id) FROM bank.shop_alarms n JOIN bank.shop_alarms o ON o.kind=n.kind AND o.ref=n.ref WHERE o.id=$1)",
    )?;
    Ok(alarm(&now_is.unwrap_or(found)))
}
/// The partner's days, the newest first: what moved, and how much of it nobody can explain yet.
pub fn days(c: &mut Client) -> Result<Json, Refusal> {
    let rows = c
        .query(
            "SELECT d.day::text,d.ended,d.unexplained,d.checked_ms,d.closed_ms,d.closing,
                COALESCE(-sum(l.minor) FILTER (WHERE l.kind='paid'),0)::int8,count(l.ref) FILTER (WHERE l.kind='paid'),
                COALESCE(sum(l.minor) FILTER (WHERE l.kind='refund'),0)::int8
             FROM bank.shop_days d LEFT JOIN bank.shop_lines l ON l.day=d.day GROUP BY d.day ORDER BY d.day DESC LIMIT 60",
            &[],
        )
        .map_err(|e| pg(&e))?;
    let whole = |r: &postgres::Row, i: usize| Json::str(r.get::<_, i64>(i).to_string());
    Ok(Json::Array(
        rows.iter()
            .map(|r| {
                let closed = r.get::<_, Option<i64>>(4);
                let state = match (r.get::<_, bool>(1), closed) {
                    (_, Some(_)) => "closed",
                    (true, None) => "open",
                    (false, None) => "running",
                };
                Json::obj([
                    ("day", Json::str(r.get::<_, String>(0))),
                    ("state", Json::str(state)),
                    ("unexplained", whole(r, 2)),
                    ("payments", Json::int(r.get::<_, i64>(7))),
                    ("paid", whole(r, 6)),
                    ("refunded", whole(r, 8)),
                    ("balance", whole(r, 5)),
                    ("checkedAt", when(r.get(3))),
                    ("closedAt", closed.map_or(Json::Null, when)),
                ])
            })
            .collect(),
    ))
}
/// Exact dollars of so many cents.
fn dollars(cents: i64) -> Json {
    let sign = if cents < 0 { "-" } else { "" };
    let whole = cents.unsigned_abs();
    Json::str(format!("{sign}{}.{:02}", whole / 100, whole % 100))
}
/// What every payment, refund and first bill was made of, the newest first. Below zero: it went back. Our dollars lie at the bank that holds Spending,
/// our rupiah at the partner that pays shops. `bookedAt` null beside a part of ours: the ledger hasn't said yet that it has it.
pub fn money(c: &mut Client) -> Result<Json, Refusal> {
    let rows = c
        .query(
            "SELECT x.what||':'||x.ref::text,x.paid::text,x.what,x.at_ms,x.guest,x.shop,x.partner,x.asked,x.ours,x.ours_minor,b.booked_ms
             FROM bank.shop_parts x LEFT JOIN bank.shop_booked b ON b.what=x.what AND b.ref=x.ref ORDER BY x.at_ms DESC,1 LIMIT 200",
            &[],
        )
        .map_err(|e| pg(&e))?;
    let one = |r: &postgres::Row| {
        let at = |i: usize| r.get::<_, i64>(i);
        Json::obj([
            ("id", Json::str(r.get::<_, String>(0))),
            ("payment", Json::str(r.get::<_, String>(1))),
            ("what", Json::str(r.get::<_, String>(2))),
            ("at", when(at(3))),
            ("guest", dollars(at(4))),
            ("shop", Json::str(at(5).to_string())),
            ("partner", dollars(at(6))),
            ("asked", dollars(at(7))),
            ("ours", dollars(at(8))),
            ("oursRupiah", Json::str(at(9).to_string())),
            (
                "bookedAt",
                r.get::<_, Option<i64>>(10).map_or(Json::Null, when),
            ),
        ])
    };
    Ok(Json::Array(rows.iter().map(one).collect()))
}

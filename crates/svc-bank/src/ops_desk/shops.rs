//! What somebody here sees of paying shops: the rupiah that lie ready, and everything that needs a look.
use postgres::Client;
use service_kit::{json::Json, time::Instant};

use crate::{errors::Refusal, spaces::space::pg};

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
/// What still holds first, then the newest.
pub fn alarms(c: &mut Client) -> Result<Json, Refusal> {
    let rows = c
        .query(
            "SELECT id::text,kind,says,at_ms,ended_ms FROM bank.shop_alarms
             ORDER BY (ended_ms IS NULL) DESC,at_ms DESC,id DESC LIMIT 200",
            &[],
        )
        .map_err(|e| pg(&e))?;
    Ok(Json::Array(
        rows.iter()
            .map(|r| {
                Json::obj([
                    ("id", Json::str(r.get::<_, String>(0))),
                    ("kind", Json::str(r.get::<_, String>(1))),
                    ("says", Json::str(r.get::<_, String>(2))),
                    ("at", when(r.get(3))),
                    (
                        "endedAt",
                        r.get::<_, Option<i64>>(4).map_or(Json::Null, when),
                    ),
                ])
            })
            .collect(),
    ))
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

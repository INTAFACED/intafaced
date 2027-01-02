//! What somebody here sees of paying shops: the rupiah that lie ready, and everything that needs a look.
use std::collections::BTreeMap;

use postgres::Client;
use service_kit::{json::Json, time::Instant};

use crate::{
    automations::bank::rupiah,
    errors::Refusal,
    partner::refuse,
    spaces::{ports::Directory, space::pg},
};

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
/// or has ended. `answer` where they have to say what became of a refund (`answer`). The others stay out of reach: `silence`, ended by hand, would let people pay through a partner that doesn't answer.
/// `w` is the payment it is about, if it is about one: its `ref` names the order or its plan.
const ALARMS: &str = "SELECT a.id::text,a.kind,a.says,a.at_ms,a.ended_ms,a.settled_by,a.settled_why,a.again_by,a.again_why,CASE
    WHEN a.kind='refund_open' AND a.ended_ms IS NULL AND NOT w.straight THEN 'answer'
    WHEN a.kind NOT IN ('paid_twice','partner_unpaid') THEN 'none' WHEN a.ended_ms IS NULL THEN 'settle'
    WHEN a.settled_by IS NOT NULL AND NOT EXISTS(SELECT 1 FROM bank.shop_alarms n WHERE n.kind=a.kind AND n.ref=a.ref AND n.id>a.id) THEN 'open'
    ELSE 'none' END,w.id,w.plan,w.name,w.minor,w.debit,w.at
    FROM bank.shop_alarms a LEFT JOIN LATERAL (
      SELECT o.id::text AS id,o.plan::text AS plan,s.straight,t.name,p.minor,p.debit,
        to_char(to_timestamp(o.due_ms/1000) AT TIME ZONE 'UTC','FMDD Mon YYYY, HH24:MI')||' UTC' AS at
      FROM (SELECT substring(a.ref FROM '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')::uuid AS n) x
      JOIN bank.bank_orders o ON o.id=x.n OR o.plan=x.n JOIN bank.bank_plans p ON p.id=o.plan
      JOIN bank.shop_payments s ON s.plan=p.id JOIN bank.test_payees t ON t.id=p.payee LIMIT 1) w ON true";
/// What the phones say to do about it (`tooling/alarm/facts.mjs`), in the words of whoever has it open. A kind without any shows none.
pub fn to_do(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "paid_twice" => {
            "Ask the shop to refund the rupiah at its till. If it is sorted out another way, press Settled here."
        }
        "partner_unpaid" => "Sort it out with the partner, then press Settled here.",
        "refund_open" => {
            "Look in the partner’s own statement, then say here whether the shop gave it back. The customer gets these dollars once at most."
        }
        "dollars_late" => {
            "Look whether the partner answers and whether svc-personal-pay can send. It goes on by itself, so send nobody these dollars another way."
        }
        "silence" => {
            "Call the partner. This ends by itself once it answers and every open payment has its end."
        }
        "rupiah_short" | "rupiah_low" => "Send rupiah to the partner.",
        "difference" => "Ask the partner about it if it is still here tomorrow.",
        "our_part" => "Compare the two sums before anything is paid out of it.",
        "rate_unknown" => {
            "Open the source of the market rate. This ends by itself once that answers."
        }
        "rate_apart" => "Compare the partner’s rate with the market’s, then ask the partner.",
        "rate_dear" => "Ask the partner about its fee.",
        "rate_jumped" => "Look at the rate before you change anything.",
        _ => return None,
    })
}
/// Nobody finds a payment by its number. So the sentence names the shop, both amounts and the time where the number was, and the number stands beside it.
fn told(r: &postgres::Row) -> String {
    let says: String = r.get(2);
    let (Some(order), Some(plan)) = (
        r.get::<_, Option<String>>(10),
        r.get::<_, Option<String>>(11),
    ) else {
        return says;
    };
    let (shop, minor, cents, at): (String, i64, i64, String) =
        (r.get(12), r.get(13), r.get(14), r.get(15));
    let name = format!(
        "he payment of {} (${}.{:02}) to {shop} on {at}",
        rupiah(minor),
        cents / 100,
        cents % 100
    );
    [order, plan].iter().fold(says, |says, number| {
        says.replace(&format!("Payment {number}"), &format!("T{name}"))
            .replace(&format!("payment {number}"), &format!("t{name}"))
            .replace(number, &format!("T{name}"))
    })
}
fn alarm(r: &postgres::Row, names: &BTreeMap<String, String>) -> Json {
    let maybe = |i: usize| r.get::<_, Option<String>>(i).map_or(Json::Null, Json::str);
    let name = |i: usize| {
        r.get::<_, Option<String>>(i)
            .and_then(|id| names.get(&id))
            .map_or(Json::Null, Json::str)
    };
    let (kind, ended): (String, Option<i64>) = (r.get(1), r.get(4));
    Json::obj([
        ("id", Json::str(r.get::<_, String>(0))),
        ("says", Json::str(told(r))),
        ("payment", maybe(10)),
        (
            "todo",
            to_do(&kind)
                .filter(|_| ended.is_none())
                .map_or(Json::Null, Json::str),
        ),
        ("kind", Json::str(kind)),
        ("at", when(r.get(3))),
        ("endedAt", ended.map_or(Json::Null, when)),
        ("settledBy", maybe(5)),
        ("settledByName", name(5)),
        ("settledWhy", maybe(6)),
        ("againBy", maybe(7)),
        ("againByName", name(7)),
        ("againWhy", maybe(8)),
        ("ends", Json::str(r.get::<_, String>(9))),
    ])
}
/// With the names of whoever settled one. Identity knows those: while it doesn't answer, the alarms stand there without them.
pub fn shown(rows: &[postgres::Row], people: &dyn Directory) -> Vec<Json> {
    let who: Vec<String> = rows
        .iter()
        .flat_map(|r| [r.get::<_, Option<String>>(5), r.get(7)])
        .flatten()
        .collect();
    let names = if who.is_empty() {
        BTreeMap::new()
    } else {
        people.handles_of(&who).unwrap_or_default()
    };
    rows.iter().map(|r| alarm(r, &names)).collect()
}
/// What still holds first, then the newest.
pub fn alarms(c: &mut Client) -> Result<Vec<postgres::Row>, Refusal> {
    let newest =
        format!("{ALARMS} ORDER BY (a.ended_ms IS NULL) DESC,a.at_ms DESC,a.id DESC LIMIT 200");
    c.query(&newest, &[]).map_err(|e| pg(&e))
}
/// What somebody here says of one alarm, and why.
pub struct Said<'a> {
    pub who: &'a str,
    pub why: &'a str,
    /// False: it isn't sorted out after all.
    pub settled: bool,
    /// Of a refund without an answer: whether the partner's own statement has it.
    pub gave: Option<bool>,
    pub now: i64,
}
/// It moves no money and changes no day beside the partner's statement: only whether phones ring. Not sorted out after all is an alarm of its own, so
/// that it rings again and both words stay. Said twice, the first one counts.
pub fn settle(c: &mut Client, id: &str, said: &Said<'_>) -> Result<postgres::Row, Refusal> {
    let number: i64 = id.parse().unwrap_or(0);
    let of = |c: &mut Client, which: &str| {
        c.query_opt(&format!("{ALARMS} WHERE {which}"), &[&number])
            .map_err(|e| pg(&e))
    };
    let found = of(c, "a.id=$1")?
        .ok_or_else(|| refuse("bank.shop_alarm_not_found", "No alarm has that number."))?;
    if found.get::<_, &str>(1) == "refund_open" {
        return answer(c, number, said)
            .map(|()| of(c, "a.id=$1"))?
            .map(|now_is| now_is.unwrap_or(found));
    }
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
        "a.id=(SELECT max(n.id) FROM bank.shop_alarms n JOIN bank.shop_alarms o ON o.kind=n.kind AND o.ref=n.ref WHERE o.id=$1)",
    )?;
    Ok(now_is.unwrap_or(found))
}
/// What became of a refund that the partner says nothing about, said once. It is written down where the partner's own answer would stand, and whichever comes
/// first counts: then nobody asks any more, and what follows is the same as after that answer. So the customer gets these dollars once at most, and none
/// where all of their payment came back already. Nothing of this hides a mistake: the partner's statement is still compared with it, and a no
/// that it contradicts later is taken back by itself (`found_late` in `days.rs`).
fn answer(c: &mut Client, number: i64, said: &Said<'_>) -> Result<(), Refusal> {
    let unclear = |why: &str| Err(refuse("bank.shop_refund_unclear", why));
    let mut tx = c.transaction().map_err(|e| pg(&e))?;
    let row = tx
        .query_one(
            "SELECT ended_ms IS NOT NULL,split_part(ref,'/',2) FROM bank.shop_alarms WHERE id=$1 FOR UPDATE",
            &[&number],
        )
        .map_err(|e| pg(&e))?;
    // Said twice, the first one counts.
    if row.get(0) {
        return Ok(());
    }
    let refund: String = row.get(1);
    let (Some(gave), true) = (said.gave, said.settled) else {
        return unclear("Say whether the partner gave it back. Nothing was changed.");
    };
    let stands: Option<i64> = tx
        .query_opt(
            "SELECT at_ms FROM bank.shop_lines WHERE kind='refund' AND ref=$1 ORDER BY at_ms LIMIT 1",
            &[&refund],
        )
        .map_err(|e| pg(&e))?
        .map(|r| r.get(0));
    if stands.is_some() && !gave {
        return unclear(
            "The partner’s statement has this refund, so it was given back. Nothing was changed.",
        );
    }
    let written = tx
        .execute(
            "UPDATE bank.shop_refunds f SET gave_ms=CASE WHEN $2 THEN $3::int8 END,refused_ms=CASE WHEN $2 THEN NULL ELSE $3::int8 END,retry_ms=0
             WHERE f.ref=$1::text::uuid AND f.gave_ms IS NULL AND f.refused_ms IS NULL AND NOT EXISTS(
               SELECT 1 FROM bank.bank_orders o JOIN bank.shop_payments s ON s.plan=o.plan WHERE o.id=f.paid AND s.straight)",
            &[&refund, &gave, &stands.unwrap_or(said.now)],
        )
        .map_err(|e| pg(&e))?;
    if written != 1 {
        return Err(refuse(
            "bank.shop_alarm_ends_itself",
            "The partner has answered meanwhile, or only it can say. This alarm ends by itself. Nothing was changed.",
        ));
    }
    tx.execute(
        "UPDATE bank.shop_alarms SET ended_ms=GREATEST($2,at_ms),settled_by=$3,settled_why=$4 WHERE id=$1",
        &[&number, &said.now, &said.who, &format!("{} {}", if gave { "Given back." } else { "Not given back." }, said.why)],
    )
    .map_err(|e| pg(&e))?;
    tx.commit().map_err(|e| pg(&e))
}
/// The partner's days, the newest first: what moved, and how much of it nobody can explain yet.
pub fn days(c: &mut Client) -> Result<Json, Refusal> {
    let rows = c
        .query(
            "SELECT d.day::text,d.ended,d.unexplained,d.checked_ms,d.closed_ms,d.closing,
                COALESCE(-sum(l.minor) FILTER (WHERE l.kind='paid'),0)::int8,count(l.ref) FILTER (WHERE l.kind='paid'),
                COALESCE(sum(l.minor) FILTER (WHERE l.kind='refund'),0)::int8,COALESCE(sum(l.minor) FILTER (WHERE l.kind='returned'),0)::int8,d.waiting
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
                    ("reversed", whole(r, 9)),
                    ("waiting", whole(r, 10)),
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

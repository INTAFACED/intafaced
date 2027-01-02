//! The shop's own book, in rupiah and nothing else: what came, what went back, and the days that are closed. A day closes only when the partner's
//! statement explains every rupiah of it, and after the cash was counted. Cash stands beside what came, and is never added into it.
use super::{
    Bank, DAY, Deps, Json, Refusal, cash, days::Gap, dollars, invalid, may::Role, pg, refuse,
    staff::At, text, with,
};
use crate::{door::Ctx, spaces::space::in_tx};

/// Being paid is free for a shop. The owner of INTAFACED decided it.
const FEE: i64 = 0;
const DAYS_SHOWN: i64 = 60;
const MOST_LINES: i64 = 20_000;

fn number(n: i64) -> Json {
    Json::str(n.to_string())
}
fn or_null<T: ToString>(one: Option<T>) -> Json {
    one.map_or(Json::Null, |v| Json::str(v.to_string()))
}
/// `no` and `closed` are null for what came since the last close.
fn summary(
    no: Option<i32>,
    closed: Option<i64>,
    sales: i64,
    [gross, back, guests, reversed]: [i64; 4],
    (cash, by): (Option<Json>, Option<String>),
) -> Json {
    let fee = FEE * sales;
    Json::obj([
        ("no", or_null(no)),
        ("closedMs", or_null(closed)),
        ("sales", number(sales)),
        ("gross", number(gross)),
        ("fee", number(fee)),
        ("back", number(back)),
        ("guests", number(guests)),
        // What the partner took back of sales, of this day or an earlier one.
        ("reversed", number(reversed)),
        ("net", number(gross - fee - back - guests - reversed)),
        // Null: no drawer was open.
        ("cash", cash.unwrap_or(Json::Null)),
        // The manager who closed it. Null: the owner, or nobody yet.
        ("by", or_null(by)),
    ])
}
/// How many sales, and then what came, what the shop gave back, what it gave for new guests and what was reversed. Everything that adds up sales reads these
/// lines, and the day that closes reads the same sums.
const SUMS: &str = "count(*) FILTER (WHERE kind='sale'),COALESCE(sum(minor) FILTER (WHERE kind='sale'),0)::int8,
  COALESCE(sum(minor) FILTER (WHERE kind='back'),0)::int8,COALESCE(sum(minor) FILTER (WHERE kind='guest'),0)::int8,
  COALESCE(sum(minor) FILTER (WHERE kind='reversed'),0)::int8,count(*) FROM bank.till_lines WHERE user_id=$1 AND day IS NULL";
/// Every rupiah that came, less what went back. Nothing is paid out from the partner, so all of it lies there.
const HELD: &str = "SELECT COALESCE(sum(CASE WHEN kind='sale' THEN minor ELSE -minor END),0)::int8 FROM bank.till_lines WHERE user_id=$1";
pub(super) fn held(d: &Deps<'_>, owner: &str) -> Result<Json, Refusal> {
    with(d.store(), |c| {
        c.query_one(HELD, &[&owner])
            .map(|r| number(r.get(0)))
            .map_err(|e| pg(&e))
    })
}
const LINES: &str = "
SELECT l.kind,l.made_ms,l.at_ms,l.ref,CASE WHEN l.kind<>'sale' THEN t.receipt END,l.minor,t.what,w.name,l.day,
  CASE WHEN l.kind='back' THEN bank.refund_asked_by(l.user_id,l.sale,l.id,l.made_ms) END FROM bank.till_lines l LEFT JOIN bank.till_staff w ON w.id=l.staff
  JOIN bank.till_sales t ON t.user_id=l.user_id AND t.id=l.sale WHERE l.user_id=$1
  AND CASE WHEN $2::int4 IS NULL THEN l.at_ms>=$3 AND l.at_ms<$4 ELSE l.day=$2 END
UNION ALL
SELECT CASE WHEN c.kind='sale' THEN 'cash' WHEN c.kind='back' THEN 'cash back' WHEN c.delta<0 THEN 'missing' ELSE 'over' END,c.at_ms,c.at_ms,c.id::text,
  CASE WHEN c.kind='back' THEN c.sale::text END,abs(c.delta),COALESCE(t.what,''),w.name,g.day,
  CASE WHEN c.kind='back' THEN bank.refund_asked_by(c.user_id,c.sale,c.id,c.at_ms) END FROM bank.till_cash c
  JOIN bank.till_drawers g ON g.user_id=c.user_id AND g.no=c.drawer LEFT JOIN bank.till_sales t ON t.user_id=c.user_id AND t.id=c.sale
  LEFT JOIN bank.till_staff w ON w.id=c.staff WHERE c.user_id=$1 AND c.kind<>'open' AND c.delta<>0
  AND CASE WHEN $2::int4 IS NULL THEN c.at_ms>=$3 AND c.at_ms<$4 ELSE g.day=$2 END
ORDER BY 3,5 NULLS FIRST,4 LIMIT $5";

/// What went back lately, the newest first, with who gave it and who asked for it. None: the owner gave it, or nobody asked. What the partner took back
/// nobody gave.
const GAVE: &str = "
SELECT g.id::text,g.at_ms,g.minor,g.kind='cash',t.what,(SELECT name FROM bank.till_staff WHERE id=g.staff),
  CASE WHEN g.kind<>'reversed' THEN bank.refund_asked_by($1,g.sale,g.id,g.made_ms) END,g.kind='reversed',CASE WHEN g.kind='reversed' THEN t.receipt END FROM (
  SELECT id,sale,minor,made_ms,at_ms,staff,kind FROM bank.till_lines WHERE user_id=$1 AND kind IN ('back','reversed') AND at_ms>$2
  UNION ALL SELECT id,sale,-delta,at_ms,at_ms,staff,'cash' FROM bank.till_cash WHERE user_id=$1 AND kind='back' AND at_ms>$2
  ORDER BY at_ms DESC,id LIMIT 50) g JOIN bank.till_sales t ON t.user_id=$1 AND t.id=g.sale ORDER BY g.at_ms DESC,g.id";
fn gave(r: &postgres::Row) -> Json {
    Json::obj([
        ("id", Json::str(r.get::<_, String>(0))),
        ("atMs", number(r.get(1))),
        ("minor", number(r.get(2))),
        ("cash", Json::Bool(r.get(3))),
        ("what", Json::str(r.get::<_, String>(4))),
        ("by", or_null(r.get::<_, Option<String>>(5))),
        ("asked", or_null(r.get::<_, Option<String>>(6))),
        ("reversed", Json::Bool(r.get(7))),
        ("of", or_null(r.get::<_, Option<String>>(8))),
    ])
}

/// What came since the last close, what is unexplained of it, and the days that are closed. `gaps` none: nobody says what came, so nobody knows.
/// `going`: what is on its way back and in no day yet.
pub(super) fn days(
    d: &Deps<'_>,
    at: &At,
    gaps: Option<Vec<Gap>>,
    going: i64,
) -> Result<Json, Refusal> {
    let owner = at.shop.as_str();
    let (open, closed, back) = with(d.store(), |c| {
        let open = c
            .query_one(&format!("SELECT {SUMS}"), &[&owner])
            .map_err(|e| pg(&e))?;
        let closed = c
            .query(
                "SELECT no,closed_ms,sales::int8,gross,back,guests,reversed,(SELECT name FROM bank.till_staff WHERE id=staff) FROM bank.till_days WHERE user_id=$1 ORDER BY no DESC LIMIT $2",
                &[&owner, &DAYS_SHOWN],
            )
            .map_err(|e| pg(&e))?;
        let back = c
            .query(GAVE, &[&owner, &(d.now().0 - 7 * DAY)])
            .map_err(|e| pg(&e))?;
        Ok((open, closed, back))
    })?;
    let mut drawers = cash::drawers(d, owner, DAYS_SHOWN)?;
    let now = drawers.remove(&None);
    let day = |r: &postgres::Row| {
        summary(
            Some(r.get(0)),
            Some(r.get(1)),
            r.get(2),
            [3, 4, 5, 6].map(|at| r.get(at)),
            (drawers.get(&Some(r.get(0))).cloned(), r.get(7)),
        )
    };
    let gap = |g: &Gap| {
        Json::obj([
            ("receipt", Json::str(&g.receipt)),
            ("ours", or_null(g.ours)),
            ("theirs", or_null(g.theirs)),
            ("reversed", Json::Bool(g.reversed)),
        ])
    };
    Ok(Json::obj([
        (
            "open",
            summary(
                None,
                None,
                open.get(0),
                [1, 2, 3, 4].map(|at| open.get(at)),
                (now, None),
            ),
        ),
        (
            "gaps",
            gaps.map_or(Json::Null, |all| Json::Array(all.iter().map(gap).collect())),
        ),
        ("going", number(going)),
        ("days", Json::Array(closed.iter().map(day).collect())),
        ("gave", Json::Array(back.iter().map(gave).collect())),
        (
            "held",
            match at.role {
                Role::Owner => held(d, owner)?,
                Role::Manager | Role::Cashier => Json::Null,
            },
        ),
    ]))
}
/// Closes what has come and gone since the last close. Asked again under the same number, it is the same day. One rupiah without an explanation, or
/// a partner that doesn't answer, keeps it open.
/// `explained` writes down what has come, and says whether it is all accounted for.
pub(super) fn close(
    d: &Deps<'_>,
    at: &At,
    ctx: &Ctx<'_>,
    collect: impl Fn() -> Result<(), Refusal>,
    explained: impl Fn() -> Result<bool, Refusal>,
) -> Result<(), Refusal> {
    at.same_hand(ctx)?;
    let (id, owner) = (text(&ctx.input, "id"), at.shop.as_str());
    let was = with(d.store(), |c| {
        c.query_opt(
            "SELECT 1 FROM bank.till_days WHERE user_id=$1 AND id=$2::text::uuid",
            &[&owner, &id],
        )
        .map_err(|e| pg(&e))
    })?;
    if was.is_some() {
        return Ok(());
    }
    collect()?;
    // What is looked through and what is closed are the same lines. Whatever comes in meanwhile is on the next day.
    let ids = |kinds: &[&str]| {
        with(d.store(), |c| {
            c.query(
                "SELECT id::text FROM bank.till_lines WHERE user_id=$1 AND kind=ANY($2) AND day IS NULL",
                &[&owner, &kinds],
            )
            .map(|rows| rows.iter().map(|r| r.get(0)).collect::<Vec<String>>())
            .map_err(|e| pg(&e))
        })
    };
    let (sold, gave, reversed) = (
        ids(&["sale"])?,
        ids(&["back", "guest"])?,
        ids(&["reversed"])?,
    );
    let cash = in_tx(d.store(), |tx| cash::is_open(tx, owner))?;
    if sold.is_empty() && gave.is_empty() && reversed.is_empty() && !cash {
        return Err(refuse(
            "bank.till_day_open",
            "Nothing has come in since you last closed.",
        ));
    }
    if !explained()? {
        return Err(refuse(
            "bank.till_day_open",
            if dollars::is(owner) {
                "Not every cent is explained yet, so this day stays open."
            } else {
                "Not every rupiah is explained yet, so this day stays open."
            },
        ));
    }
    let now = d.now().0;
    let gone = if dollars::is(owner) {
        "till_backs"
    } else {
        "shop_refunds"
    };
    in_tx(d.store(), |tx| {
        tx.execute(
            "SELECT 1 FROM bank.till_shops WHERE user_id=$1 FOR UPDATE",
            &[&owner],
        )
        .map_err(|e| pg(&e))?;
        at.still(tx)?;
        // Two presses at once: the second one finds everything closed already.
        let sums = tx
            .query_one(
                &format!(
                    "SELECT {SUMS} AND id=ANY(CASE kind WHEN 'sale' THEN $2::text[] WHEN 'reversed' THEN $4::text[] ELSE $3::text[] END::uuid[])"
                ),
                &[&owner, &sold, &gave, &reversed],
            )
            .map_err(|e| pg(&e))?;
        let sales: i64 = sums.get(0);
        let [gross, back, guests, took]: [i64; 4] = [1, 2, 3, 4].map(|at| sums.get(at));
        if sums.get::<_, i64>(5) == 0 && !cash::is_open(tx, owner)? {
            return Ok(());
        }
        let no: i32 = tx
            .query_one(
                "INSERT INTO bank.till_days(user_id,no,id,closed_ms,sales,gross,fee,back,guests,reversed,staff)
                 SELECT $1,COALESCE(max(no),0)+1,$2::text::uuid,$3,$4::int8::int4,$5,$6,$7,$8,$9,$10::text::uuid FROM bank.till_days WHERE user_id=$1 RETURNING no",
                &[&owner, &id, &now, &sales, &gross, &(FEE * sales), &back, &guests, &took, &at.staff],
            )
            .map_err(|e| pg(&e))?
            .get(0);
        for (table, day, ids) in [
            ("till_sales", "day", &sold),
            (gone, "day", &gave),
            ("till_sales", "reversed_day", &reversed),
        ] {
            tx.execute(
                &format!("UPDATE bank.{table} SET {day}=$3 WHERE user_id=$1 AND id=ANY($2::text[]::uuid[]) AND {day} IS NULL"),
                &[&owner, ids, &no],
            )
            .map_err(|e| pg(&e))?;
        }
        cash::close(tx, at, id, ctx, no, now)
    })
}

impl Bank {
    pub(super) fn till_days(&self, d: &Deps<'_>, at: &At) -> Result<Json, Refusal> {
        let owner = at.shop.as_str();
        let gaps = self
            .collect(d, owner)
            .and_then(|()| self.unexplained(d, owner));
        days(d, at, gaps.ok(), 0)
    }
    pub(super) fn till_close(&self, d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let explained = || self.unexplained(d, &at.shop).map(|gaps| gaps.is_empty());
        close(d, at, ctx, || self.collect(d, &at.shop), explained)?;
        self.till_days(d, at)
    }

    /// Every line of one closed day, or of a time: what the shop's own file is made of.
    pub(super) fn till_book(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        at.same_hand(ctx)?;
        let v = |k| text(&ctx.input, k);
        let whole = |k| v(k).parse::<i64>().map_err(|_| invalid());
        let (day, from, to) = if v("day").is_empty() {
            (None, whole("fromMs")?, whole("toMs")?)
        } else {
            let day = v("day").parse::<i32>().map_err(|_| invalid())?;
            (Some(day), 0, 0)
        };
        let rows = with(d.store(), |c| {
            c.query(LINES, &[&at.shop, &day, &from, &to, &(MOST_LINES + 1)])
                .map_err(|e| pg(&e))
        })?;
        if i64::try_from(rows.len()).map_err(|_| invalid())? > MOST_LINES {
            return Err(refuse(
                "bank.till_book_long",
                "One file has at most 20,000 lines. Take single days.",
            ));
        }
        let line = |r: &postgres::Row| {
            let (kind, minor): (&str, i64) = (r.get(0), r.get(5));
            let back = !matches!(kind, "sale" | "cash" | "over");
            Json::obj([
                ("back", Json::Bool(back)),
                ("guest", Json::Bool(kind == "guest")),
                ("reversed", Json::Bool(kind == "reversed")),
                (
                    "cash",
                    Json::Bool(!matches!(kind, "sale" | "back" | "guest" | "reversed")),
                ),
                // No sale and no refund: a count found so much less or more than the book said.
                ("off", Json::Bool(matches!(kind, "missing" | "over"))),
                ("madeMs", number(r.get(1))),
                ("bankMs", number(r.get(2))),
                ("receipt", Json::str(r.get::<_, String>(3))),
                ("of", or_null(r.get::<_, Option<String>>(4))),
                ("minor", number(minor)),
                ("fee", number(if kind == "sale" { FEE } else { 0 })),
                ("what", Json::str(r.get::<_, String>(6))),
                ("by", or_null(r.get::<_, Option<String>>(7))),
                ("asked", or_null(r.get::<_, Option<String>>(9))),
                ("day", or_null(r.get::<_, Option<i32>>(8))),
            ])
        };
        Ok(Json::Array(rows.iter().map(line).collect()))
    }
}

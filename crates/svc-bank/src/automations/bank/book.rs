//! The shop's own book, in rupiah and nothing else: what came, what went back, and the days its owner has closed. A day closes only when the partner's
//! statement explains every rupiah of it, and after the cash was counted. Cash stands beside what came, and is never added into it.
use super::{Bank, Deps, Json, Refusal, cash, days::Gap, dollars, invalid, pg, refuse, text, with};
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
    [gross, back, guests]: [i64; 3],
    cash: Option<Json>,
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
        ("net", number(gross - fee - back - guests)),
        // Null: no drawer was open.
        ("cash", cash.unwrap_or(Json::Null)),
    ])
}
const OPEN: &str = "
SELECT (SELECT count(*) FROM bank.till_sales WHERE user_id=$1 AND arrived_ms IS NOT NULL AND day IS NULL)::int8,
  (SELECT COALESCE(sum(minor),0) FROM bank.till_sales WHERE user_id=$1 AND arrived_ms IS NOT NULL AND day IS NULL)::int8,
  (SELECT COALESCE(sum(minor),0) FROM bank.till_refunds WHERE user_id=$1 AND gave_ms IS NOT NULL AND day IS NULL AND NOT new_guest)::int8,
  (SELECT COALESCE(sum(minor),0) FROM bank.till_refunds WHERE user_id=$1 AND gave_ms IS NOT NULL AND day IS NULL AND new_guest)::int8";
/// Every rupiah that came, less what went back. Nothing is paid out from the partner, so all of it lies there.
const HELD: &str = "
SELECT ((SELECT COALESCE(sum(minor),0) FROM bank.till_sales WHERE user_id=$1 AND arrived_ms IS NOT NULL)
  -(SELECT COALESCE(sum(minor),0) FROM bank.till_refunds WHERE user_id=$1 AND gave_ms IS NOT NULL))::int8";
pub(super) fn held(d: &Deps<'_>, owner: &str) -> Result<Json, Refusal> {
    with(d.store(), |c| {
        c.query_one(HELD, &[&owner])
            .map(|r| number(r.get(0)))
            .map_err(|e| pg(&e))
    })
}
const LINES: &str = "
SELECT 'sale',t.made_ms,t.arrived_ms,t.receipt,NULL::text,t.minor,t.what,w.name,t.day FROM bank.till_sales t
  LEFT JOIN bank.till_staff w ON w.id=t.staff WHERE t.user_id=$1 AND t.arrived_ms IS NOT NULL
  AND CASE WHEN $2::int4 IS NULL THEN t.arrived_ms>=$3 AND t.arrived_ms<$4 ELSE t.day=$2 END
UNION ALL
SELECT CASE WHEN f.new_guest THEN 'guest' ELSE 'back' END,f.made_ms,f.gave_ms,f.ref::text,t.receipt,f.minor,t.what,NULL,f.day FROM bank.till_refunds f
  JOIN bank.till_sales t ON t.user_id=f.user_id AND t.id=f.sale WHERE f.user_id=$1 AND f.gave_ms IS NOT NULL
  AND CASE WHEN $2::int4 IS NULL THEN f.gave_ms>=$3 AND f.gave_ms<$4 ELSE f.day=$2 END
UNION ALL
SELECT CASE WHEN c.kind='sale' THEN 'cash' WHEN c.kind='back' THEN 'cash back' WHEN c.delta<0 THEN 'missing' ELSE 'over' END,c.at_ms,c.at_ms,c.id::text,
  CASE WHEN c.kind='back' THEN c.sale::text END,abs(c.delta),COALESCE(t.what,''),w.name,g.day FROM bank.till_cash c
  JOIN bank.till_drawers g ON g.user_id=c.user_id AND g.no=c.drawer LEFT JOIN bank.till_sales t ON t.user_id=c.user_id AND t.id=c.sale
  LEFT JOIN bank.till_staff w ON w.id=c.staff WHERE c.user_id=$1 AND c.kind<>'open' AND c.delta<>0
  AND CASE WHEN $2::int4 IS NULL THEN c.at_ms>=$3 AND c.at_ms<$4 ELSE g.day=$2 END
ORDER BY 3,4 LIMIT $5";

/// What came since the last close, what is unexplained of it, and the days that are closed. `gaps` none: nobody says what came, so nobody knows.
/// `going`: what is on its way back and in no day yet.
pub(super) fn days(
    d: &Deps<'_>,
    owner: &str,
    gaps: Option<Vec<Gap>>,
    going: i64,
) -> Result<Json, Refusal> {
    let (open, closed) = with(d.store(), |c| {
        let open = c.query_one(OPEN, &[&owner]).map_err(|e| pg(&e))?;
        let closed = c
            .query(
                "SELECT no,closed_ms,sales::int8,gross,back,guests FROM bank.till_days WHERE user_id=$1 ORDER BY no DESC LIMIT $2",
                &[&owner, &DAYS_SHOWN],
            )
            .map_err(|e| pg(&e))?;
        Ok((open, closed))
    })?;
    let mut drawers = cash::drawers(d, owner, DAYS_SHOWN)?;
    let now = drawers.remove(&None);
    let day = |r: &postgres::Row| {
        summary(
            Some(r.get(0)),
            Some(r.get(1)),
            r.get(2),
            [3, 4, 5].map(|at| r.get(at)),
            drawers.get(&Some(r.get(0))).cloned(),
        )
    };
    let gap = |g: &Gap| {
        Json::obj([
            ("receipt", Json::str(&g.receipt)),
            ("ours", or_null(g.ours)),
            ("theirs", or_null(g.theirs)),
        ])
    };
    Ok(Json::obj([
        (
            "open",
            summary(
                None,
                None,
                open.get(0),
                [1, 2, 3].map(|at| open.get(at)),
                now,
            ),
        ),
        (
            "gaps",
            gaps.map_or(Json::Null, |all| Json::Array(all.iter().map(gap).collect())),
        ),
        ("going", number(going)),
        ("days", Json::Array(closed.iter().map(day).collect())),
        ("held", held(d, owner)?),
    ]))
}
/// Closes what has come and gone since the last close. Asked again under the same number, it is the same day. One rupiah without an explanation, or
/// a partner that doesn't answer, keeps it open.
/// `explained` writes down what has come, and says whether it is all accounted for.
pub(super) fn close(
    d: &Deps<'_>,
    owner: &str,
    ctx: &Ctx<'_>,
    collect: impl Fn() -> Result<(), Refusal>,
    explained: impl Fn() -> Result<bool, Refusal>,
) -> Result<(), Refusal> {
    let id = text(&ctx.input, "id");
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
    let ids = |sql: &str| {
        with(d.store(), |c| {
            c.query(sql, &[&owner])
                .map(|rows| rows.iter().map(|r| r.get(0)).collect::<Vec<String>>())
                .map_err(|e| pg(&e))
        })
    };
    let sold = ids(
        "SELECT id::text FROM bank.till_sales WHERE user_id=$1 AND arrived_ms IS NOT NULL AND day IS NULL",
    )?;
    let gave = ids(
        "SELECT id::text FROM bank.till_refunds WHERE user_id=$1 AND gave_ms IS NOT NULL AND day IS NULL",
    )?;
    let cash = in_tx(d.store(), |tx| cash::is_open(tx, owner))?;
    if sold.is_empty() && gave.is_empty() && !cash {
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
        // Two presses at once: the second one finds everything closed already.
        let sums = tx
            .query_one(
                "SELECT (SELECT count(*) FROM bank.till_sales WHERE user_id=$1 AND id=ANY($2::text[]::uuid[]) AND day IS NULL)::int8,
                   (SELECT COALESCE(sum(minor),0) FROM bank.till_sales WHERE user_id=$1 AND id=ANY($2::text[]::uuid[]) AND day IS NULL)::int8,
                   (SELECT count(*) FROM bank.till_refunds WHERE user_id=$1 AND id=ANY($3::text[]::uuid[]) AND day IS NULL)::int8,
                   (SELECT COALESCE(sum(minor),0) FROM bank.till_refunds WHERE user_id=$1 AND id=ANY($3::text[]::uuid[]) AND day IS NULL AND NOT new_guest)::int8,
                   (SELECT COALESCE(sum(minor),0) FROM bank.till_refunds WHERE user_id=$1 AND id=ANY($3::text[]::uuid[]) AND day IS NULL AND new_guest)::int8",
                &[&owner, &sold, &gave],
            )
            .map_err(|e| pg(&e))?;
        let (sales, gross, backs, back): (i64, i64, i64, i64) =
            (sums.get(0), sums.get(1), sums.get(2), sums.get(3));
        let guests: i64 = sums.get(4);
        if sales == 0 && backs == 0 && !cash::is_open(tx, owner)? {
            return Ok(());
        }
        let no: i32 = tx
            .query_one(
                "INSERT INTO bank.till_days(user_id,no,id,closed_ms,sales,gross,fee,back,guests)
                 SELECT $1,COALESCE(max(no),0)+1,$2::text::uuid,$3,$4::int8::int4,$5,$6,$7,$8 FROM bank.till_days WHERE user_id=$1 RETURNING no",
                &[&owner, &id, &now, &sales, &gross, &(FEE * sales), &back, &guests],
            )
            .map_err(|e| pg(&e))?
            .get(0);
        for (table, ids) in [("till_sales", &sold), (gone, &gave)] {
            tx.execute(
                &format!("UPDATE bank.{table} SET day=$3 WHERE user_id=$1 AND id=ANY($2::text[]::uuid[]) AND day IS NULL"),
                &[&owner, ids, &no],
            )
            .map_err(|e| pg(&e))?;
        }
        cash::close(tx, owner, id, ctx, no, now)
    })
}

impl Bank {
    pub(super) fn till_days(&self, d: &Deps<'_>, owner: &str) -> Result<Json, Refusal> {
        let gaps = self
            .collect(d, owner)
            .and_then(|()| self.unexplained(d, owner));
        days(d, owner, gaps.ok(), 0)
    }
    pub(super) fn till_close(
        &self,
        d: &Deps<'_>,
        owner: &str,
        ctx: &Ctx<'_>,
    ) -> Result<Json, Refusal> {
        let explained = || self.unexplained(d, owner).map(|gaps| gaps.is_empty());
        close(d, owner, ctx, || self.collect(d, owner), explained)?;
        self.till_days(d, owner)
    }

    /// Every line of one closed day, or of a time: what the shop's own file is made of.
    pub(super) fn till_book(d: &Deps<'_>, owner: &str, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let v = |k| text(&ctx.input, k);
        let whole = |k| v(k).parse::<i64>().map_err(|_| invalid());
        let (day, from, to) = if v("day").is_empty() {
            (None, whole("fromMs")?, whole("toMs")?)
        } else {
            let day = v("day").parse::<i32>().map_err(|_| invalid())?;
            (Some(day), 0, 0)
        };
        let rows = with(d.store(), |c| {
            c.query(LINES, &[&owner, &day, &from, &to, &(MOST_LINES + 1)])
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
                (
                    "cash",
                    Json::Bool(!matches!(kind, "sale" | "back" | "guest")),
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
                ("day", or_null(r.get::<_, Option<i32>>(8))),
            ])
        };
        Ok(Json::Array(rows.iter().map(line).collect()))
    }
}

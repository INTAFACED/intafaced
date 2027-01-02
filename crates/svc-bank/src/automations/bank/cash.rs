//! Cash at a shop's till. Whoever stands there writes down what they took and gave back, and counts the drawer. Nothing of it comes from the partner,
//! so it has sums of its own beside what arrived. What should lie in the drawer is the sum of its lines, and every count starts from what really lay there:
//! a difference belongs to whoever had the drawer since the count before it, and to nobody after that.
use super::{
    Bank, Deps, Json, Refusal, invalid, pg, positive, refuse, staff::At, text, till, with,
};
use crate::{door::Ctx, spaces::space::in_tx};
use service_kit::schema::Value;
use std::collections::BTreeMap;

fn number(n: impl ToString) -> Json {
    Json::str(n.to_string())
}
fn or_null<T: ToString>(one: Option<T>) -> Json {
    one.map_or(Json::Null, |v| Json::str(v.to_string()))
}
fn closed() -> Refusal {
    refuse("bank.till_drawer", "Open the drawer first.")
}
fn moved() -> Refusal {
    refuse(
        "bank.till_cash_moved",
        "Cash went in or out while you counted. Count again.",
    )
}
/// Nothing, or whole rupiah.
fn counted(text: &str) -> Result<i64, Refusal> {
    if text == "0" { Ok(0) } else { positive(text) }
}

/// The drawer that is open now, with everything else at this till waiting. `last`: its newest line. `has`: what should lie in it.
struct Open {
    no: i32,
    seq: i32,
    last: String,
    has: i64,
}
pub(super) fn lock(tx: &mut postgres::Transaction<'_>, shop: &str) -> Result<(), Refusal> {
    tx.query_opt(
        "SELECT 1 FROM bank.till_shops WHERE user_id=$1 AND name IS NOT NULL FOR UPDATE",
        &[&shop],
    )
    .map_err(|e| pg(&e))?
    .ok_or_else(invalid)
    .map(|_| ())
}
fn open(tx: &mut postgres::Transaction<'_>, shop: &str) -> Result<Option<Open>, Refusal> {
    let row = tx
        .query_opt(
            "SELECT d.no,c.seq,c.id::text,(SELECT sum(delta) FROM bank.till_cash WHERE user_id=$1 AND drawer=d.no)::int8 FROM bank.till_drawers d
             JOIN LATERAL (SELECT seq,id FROM bank.till_cash WHERE user_id=$1 AND drawer=d.no ORDER BY seq DESC LIMIT 1) c ON true
             WHERE d.user_id=$1 AND d.closed_ms IS NULL",
            &[&shop],
        )
        .map_err(|e| pg(&e))?;
    Ok(row.map(|r| Open {
        no: r.get(0),
        seq: r.get(1),
        last: r.get(2),
        has: r.get(3),
    }))
}
struct Line<'a> {
    id: &'a str,
    kind: &'a str,
    delta: i64,
    counted: Option<i64>,
    sale: Option<&'a str>,
}
fn write(
    tx: &mut postgres::Transaction<'_>,
    shop: &str,
    staff: Option<&str>,
    (drawer, seq): (i32, i32),
    line: &Line<'_>,
    now: i64,
) -> Result<(), Refusal> {
    tx.execute(
        "INSERT INTO bank.till_cash(user_id,drawer,seq,id,kind,delta,counted,sale,staff,at_ms)
         VALUES($1,$2,$3,$4::text::uuid,$5,$6,$7,$8::text::uuid,$9::text::uuid,$10)",
        &[
            &shop,
            &drawer,
            &seq,
            &line.id,
            &line.kind,
            &line.delta,
            &line.counted,
            &line.sale,
            &staff,
            &now,
        ],
    )
    .map(|_| ())
    .map_err(|e| pg(&e))
}
/// A line that is written already, asked for again after a lost answer: what it says, if it is the same.
fn again(
    tx: &mut postgres::Transaction<'_>,
    shop: &str,
    staff: Option<&str>,
    line: &Line<'_>,
) -> Result<Option<i64>, Refusal> {
    let Some(r) = tx
        .query_opt(
            "SELECT kind,delta,counted,sale::text,staff::text FROM bank.till_cash WHERE user_id=$1 AND id=$2::text::uuid",
            &[&shop, &line.id],
        )
        .map_err(|e| pg(&e))?
    else {
        return Ok(None);
    };
    let (kind, delta): (String, i64) = (r.get(0), r.get(1));
    // Two people can say yes to one ask. Whoever was first gave it back, and the other one reads that.
    let same_hand = kind == "back" || r.get::<_, Option<String>>(4).as_deref() == staff;
    let same = kind == line.kind
        && r.get::<_, Option<i64>>(2) == line.counted
        && r.get::<_, Option<String>>(3).as_deref() == line.sale
        && same_hand
        && (kind == "count" || delta == line.delta);
    if same {
        Ok(Some(delta))
    } else {
        Err(invalid())
    }
}

/// Writes the last count of a drawer and closes it with the day.
pub(super) fn close(
    tx: &mut postgres::Transaction<'_>,
    at: &At,
    id: &str,
    ctx: &Ctx<'_>,
    day: i32,
    now: i64,
) -> Result<(), Refusal> {
    let (shop, staff) = (&at.shop, at.staff.as_deref());
    let Some(drawer) = open(tx, shop)? else {
        return Ok(());
    };
    let said = text(&ctx.input, "counted");
    if said.is_empty() {
        return Err(refuse(
            "bank.till_drawer",
            "Count the cash in the drawer first.",
        ));
    }
    let counted = counted(said)?;
    if text(&ctx.input, "last") != drawer.last {
        return Err(moved());
    }
    let line = Line {
        id,
        kind: "count",
        delta: counted - drawer.has,
        counted: Some(counted),
        sale: None,
    };
    write(tx, shop, staff, (drawer.no, drawer.seq + 1), &line, now)?;
    tx.execute(
        "UPDATE bank.till_drawers SET closed_ms=$3,day=$4 WHERE user_id=$1 AND no=$2",
        &[&shop, &drawer.no, &now, &day],
    )
    .map(|_| ())
    .map_err(|e| pg(&e))
}
pub(super) fn is_open(tx: &mut postgres::Transaction<'_>, shop: &str) -> Result<bool, Refusal> {
    open(tx, shop).map(|one| one.is_some())
}

/// What one person did with the drawer between two counts.
#[derive(Default)]
struct Hands(BTreeMap<Option<String>, i64>);
impl Hands {
    fn view(&self) -> Json {
        let one = |(name, minor): (&Option<String>, &i64)| {
            Json::obj([("by", or_null(name.as_ref())), ("minor", number(minor))])
        };
        Json::Array(self.0.iter().map(one).collect())
    }
}
#[derive(Default)]
struct Drawer {
    day: Option<i32>,
    opened: Opened,
    sales: i64,
    gross: i64,
    back: i64,
    off: i64,
    has: i64,
    counts: Vec<Json>,
    since: Hands,
    last: (i32, String),
}
/// When and by whom, and how much was in it.
#[derive(Default)]
struct Opened {
    at: i64,
    by: Option<String>,
    minor: i64,
}
impl Drawer {
    fn view(&self) -> Json {
        Json::obj([
            ("openedMs", number(self.opened.at)),
            ("openedBy", or_null(self.opened.by.as_ref())),
            ("float", number(self.opened.minor)),
            ("sales", number(self.sales)),
            ("gross", number(self.gross)),
            ("back", number(self.back)),
            ("off", number(self.off)),
            ("has", number(self.has)),
            ("counts", Json::Array(self.counts.clone())),
            ("since", self.since.view()),
            ("last", Json::str(&self.last.1)),
        ])
    }
}
/// Every drawer of this shop that is open or belongs to one of its newest days, by its day. None: the open one.
pub(super) fn drawers(
    d: &Deps<'_>,
    shop: &str,
    days: i64,
) -> Result<BTreeMap<Option<i32>, Json>, Refusal> {
    let rows = with(d.store(), |c| {
        c.query(
            "SELECT c.drawer,d.day,c.part,c.kind,w.name,count(*)::int8,sum(c.delta)::int8,max(c.at_ms)::int8,max(c.counted)::int8,
               max(c.seq),(array_agg(c.id::text ORDER BY c.seq DESC))[1] FROM
               (SELECT *,count(*) FILTER (WHERE kind='count') OVER (PARTITION BY drawer ORDER BY seq ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS part
                FROM bank.till_cash WHERE user_id=$1) c
             JOIN bank.till_drawers d ON d.user_id=$1 AND d.no=c.drawer LEFT JOIN bank.till_staff w ON w.id=c.staff
             WHERE d.day IS NULL OR d.day>(SELECT COALESCE(max(no),0) FROM bank.till_days WHERE user_id=$1)-$2::int8
             GROUP BY c.drawer,d.day,c.part,c.kind,c.staff,w.name ORDER BY c.drawer,c.part,c.kind='count',w.name NULLS FIRST",
            &[&shop, &days],
        )
        .map_err(|e| pg(&e))
    })?;
    let mut all: BTreeMap<i32, Drawer> = BTreeMap::new();
    for r in &rows {
        let one = all.entry(r.get(0)).or_default();
        one.day = r.get(1);
        let (kind, name): (String, Option<String>) = (r.get(3), r.get(4));
        let (many, sum, at): (i64, i64, i64) = (r.get(5), r.get(6), r.get(7));
        one.has += sum;
        one.last = std::mem::take(&mut one.last).max((r.get(9), r.get(10)));
        match kind.as_str() {
            "open" => {
                one.opened = Opened {
                    at,
                    by: name,
                    minor: sum,
                }
            }
            "count" => {
                one.off += sum;
                one.counts.push(Json::obj([
                    ("atMs", number(at)),
                    ("by", or_null(name)),
                    ("counted", or_null(r.get::<_, Option<i64>>(8))),
                    ("off", number(sum)),
                    ("hands", std::mem::take(&mut one.since).view()),
                ]));
            }
            _ => {
                if kind == "sale" {
                    one.sales += many;
                    one.gross += sum;
                } else {
                    one.back -= sum;
                }
                *one.since.0.entry(name).or_default() += sum;
            }
        }
    }
    Ok(all.into_values().map(|one| (one.day, one.view())).collect())
}

const SALES: &str = "SELECT t.id::text,t.minor,t.what,t.made_ms,t.given,w.name,t.split::text,t.split_minor FROM bank.till_sales t
    LEFT JOIN bank.till_staff w ON w.id=t.staff WHERE t.user_id=$1 AND t.given IS NOT NULL
    AND ($2::text IS NULL OR t.staff=$2::text::uuid)";
fn back(r: &postgres::Row) -> Json {
    Json::obj([
        ("id", Json::str(r.get::<_, String>(0))),
        ("sale", Json::str(r.get::<_, String>(1))),
        ("minor", number(-r.get::<_, i64>(2))),
        ("state", Json::str("done")),
        ("atMs", number(r.get::<_, i64>(3))),
        ("by", or_null(r.get::<_, Option<String>>(4))),
        ("asked", or_null(r.get::<_, Option<String>>(5))),
    ])
}
const BACK: &str = "SELECT id::text,sale::text,delta,at_ms,(SELECT name FROM bank.till_staff WHERE id=c.staff),
    bank.refund_asked_by(user_id,sale,id,at_ms) FROM bank.till_cash c WHERE user_id=$1 AND kind='back'";
fn sale(r: &postgres::Row, gone: &[postgres::Row]) -> Json {
    let id: String = r.get(0);
    let of_it: Vec<_> = gone
        .iter()
        .filter(|one| one.get::<_, String>(1) == id)
        .collect();
    let refunded: i64 = of_it.iter().map(|one| -one.get::<_, i64>(2)).sum();
    Json::obj([
        ("id", Json::str(&id)),
        ("minor", number(r.get::<_, i64>(1))),
        ("what", Json::str(r.get::<_, String>(2))),
        ("atMs", number(r.get::<_, i64>(3))),
        ("given", or_null(r.get::<_, Option<i64>>(4))),
        ("by", or_null(r.get::<_, Option<String>>(5))),
        (
            "split",
            r.get::<_, Option<String>>(6).map_or(Json::Null, |id| {
                let whole = r.get::<_, Option<i64>>(7).unwrap_or(0);
                Json::obj([("id", Json::str(id)), ("minor", number(whole))])
            }),
        ),
        ("refunded", number(refunded)),
        (
            "refunds",
            Json::Array(of_it.into_iter().map(back).collect()),
        ),
    ])
}
/// What whoever stands here may read of the cash: a cashier their own sales and that the drawer is open, and the others all of it.
pub(super) fn at_till(d: &Deps<'_>, at: &At) -> Result<(Json, Json), Refusal> {
    let (rows, gone, now) = with(d.store(), |c| {
        let rows = c
            .query(
                &format!("{SALES} ORDER BY t.made_ms DESC,t.id LIMIT 100"),
                &[&at.shop, &at.only()],
            )
            .map_err(|e| pg(&e))?;
        let shown: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
        let gone = c
            .query(
                &format!("{BACK} AND sale=ANY($2::text[]::uuid[]) ORDER BY at_ms DESC,id"),
                &[&at.shop, &shown],
            )
            .map_err(|e| pg(&e))?;
        let now = c
            .query_opt(
                "SELECT o.at_ms,w.name,(SELECT id::text FROM bank.till_cash WHERE user_id=$1 AND drawer=d.no ORDER BY seq DESC LIMIT 1),
                   (SELECT max(at_ms) FROM bank.till_cash WHERE user_id=$1 AND drawer=d.no AND kind='count')
                 FROM bank.till_drawers d JOIN bank.till_cash o ON o.user_id=$1 AND o.drawer=d.no AND o.seq=1
                 LEFT JOIN bank.till_staff w ON w.id=o.staff WHERE d.user_id=$1 AND d.closed_ms IS NULL",
                &[&at.shop],
            )
            .map_err(|e| pg(&e))?;
        Ok((rows, gone, now))
    })?;
    let drawer = now.map_or(Json::Null, |r| {
        Json::obj([
            ("openedMs", number(r.get::<_, i64>(0))),
            ("openedBy", or_null(r.get::<_, Option<String>>(1))),
            ("last", Json::str(r.get::<_, String>(2))),
            ("countedMs", or_null(r.get::<_, Option<i64>>(3))),
        ])
    });
    Ok((
        drawer,
        Json::Array(rows.iter().map(|r| sale(r, &gone)).collect()),
    ))
}

impl Bank {
    /// Opens the drawer with what lies in it. Anybody at the till may, because whoever is first in the morning counts it.
    pub(super) fn till_drawer(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        at.same_hand(ctx)?;
        let counted = counted(text(&ctx.input, "counted"))?;
        let line = Line {
            id: text(&ctx.input, "id"),
            kind: "open",
            delta: counted,
            counted: Some(counted),
            sale: None,
        };
        let now = d.now().0;
        in_tx(d.store(), |tx| {
            lock(tx, &at.shop)?;
            if again(tx, &at.shop, at.staff.as_deref(), &line)?.is_some() {
                return Ok(());
            }
            if is_open(tx, &at.shop)? {
                return Err(refuse("bank.till_drawer", "The drawer is open already."));
            }
            let no: i32 = tx
                .query_one(
                    "INSERT INTO bank.till_drawers(user_id,no) SELECT $1,COALESCE(max(no),0)+1 FROM bank.till_drawers WHERE user_id=$1 RETURNING no",
                    &[&at.shop],
                )
                .map_err(|e| pg(&e))?
                .get(0);
            write(tx, &at.shop, at.staff.as_deref(), (no, 1), &line, now)
        })?;
        Ok(Json::obj([("ok", Json::Bool(true))]))
    }

    /// One sale in cash. Asked for again, it is the same one and lies in the drawer once.
    pub(super) fn till_cash(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        at.same_hand(ctx)?;
        let v = |k| text(&ctx.input, k);
        let (id, what) = (&*v("id").to_ascii_lowercase(), v("what").trim());
        let (minor, given) = (positive(v("minor"))?, positive(v("given"))?);
        if given < minor || what.chars().count() > 60 || what.chars().any(char::is_control) {
            return Err(invalid());
        }
        let split = match ctx.input.get("split") {
            of @ Value::Object(_) => Some((text(of, "id"), positive(text(of, "minor"))?)),
            _ => None,
        };
        let (split_id, whole) = (split.map(|s| s.0), split.map(|s| s.1));
        let (shop, staff, now) = (&at.shop, at.staff.as_deref(), d.now().0);
        let bill = format!(
            "C{}",
            service_kit::approvals::random_uuid().map_err(|_| super::unavailable())?
        );
        let line = Line {
            id,
            kind: "sale",
            delta: minor,
            counted: None,
            sale: Some(id),
        };
        let row = in_tx(d.store(), |tx| {
            lock(tx, shop)?;
            if again(tx, shop, staff, &line)?.is_none() {
                let drawer = open(tx, shop)?.ok_or_else(closed)?;
                if let Some(of) = split {
                    till::part_fits(tx, shop, id, minor, of)?;
                }
                let new = tx
                    .execute(
                        "INSERT INTO bank.till_sales(id,user_id,bill,minor,what,name,made_ms,staff,split,split_minor,given)
                         SELECT $1::text::uuid,$2,$3,$4,$5,name,$6,$7::text::uuid,$8::text::uuid,$9,$10 FROM bank.till_shops WHERE user_id=$2
                         ON CONFLICT(user_id,id) DO NOTHING",
                        &[&id, &shop, &bill, &minor, &what, &now, &staff, &split_id, &whole, &given],
                    )
                    .map_err(|e| pg(&e))?;
                // That number is a sale with a code already.
                if new == 0 {
                    return Err(invalid());
                }
                write(tx, shop, staff, (drawer.no, drawer.seq + 1), &line, now)?;
            }
            tx.query_opt(
                &format!(
                    "{SALES} AND t.id=$3::text::uuid AND t.what=$4 AND t.given=$5 AND t.split IS NOT DISTINCT FROM $6::text::uuid
                     AND t.split_minor IS NOT DISTINCT FROM $7"
                ),
                &[&shop, &staff, &id, &what, &given, &split_id, &whole],
            )
            .map_err(|e| pg(&e))?
            .ok_or_else(invalid)
        })?;
        let gone = with(d.store(), |c| {
            c.query(&format!("{BACK} AND sale=$2::text::uuid"), &[&shop, &id])
                .map_err(|e| pg(&e))
        })?;
        Ok(sale(&row, &gone))
    }

    /// Cash of a cash sale goes back out of the drawer that is open now. None: that sale wasn't paid in cash.
    pub(super) fn cash_back(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Option<Json>, Refusal> {
        at.same_hand(ctx)?;
        let (owner, staff) = (at.shop.as_str(), at.staff.as_deref());
        let [id, of] = ["id", "sale"].map(|k| text(&ctx.input, k).to_ascii_lowercase());
        let (id, of) = (id.as_str(), of.as_str());
        let minor = positive(text(&ctx.input, "minor"))?;
        let no = |words: String| refuse("bank.shop_refund_refused", words);
        let now = d.now().0;
        let line = Line {
            id,
            kind: "back",
            delta: -minor,
            counted: None,
            sale: Some(of),
        };
        in_tx(d.store(), |tx| {
            let Some(whole) = tx
                .query_opt(
                    "SELECT minor FROM bank.till_sales WHERE user_id=$1 AND id=$2::text::uuid AND given IS NOT NULL",
                    &[&owner, &of],
                )
                .map_err(|e| pg(&e))?
                .map(|r| r.get::<_, i64>(0))
            else {
                return Ok(None);
            };
            lock(tx, owner)?;
            if again(tx, owner, staff, &line)?.is_none() {
                at.still(tx)?;
                super::gives::allows(tx, at, (id, of, minor), now)?;
                let drawer = open(tx, owner)?.ok_or_else(|| {
                    no("Open the drawer first. Cash goes back out of it.".to_owned())
                })?;
                let gone: i64 = tx
                    .query_one(
                        "SELECT COALESCE(-sum(delta),0)::int8 FROM bank.till_cash WHERE user_id=$1 AND sale=$2::text::uuid AND kind='back'",
                        &[&owner, &of],
                    )
                    .map_err(|e| pg(&e))?
                    .get(0);
                if minor > whole - gone {
                    return Err(no(format!(
                        "Only {} of this sale can still go back.",
                        super::dollars::says(owner, whole - gone)
                    )));
                }
                if minor > drawer.has {
                    return Err(no(format!(
                        "By the book only {} lies in the drawer.",
                        super::dollars::says(owner, drawer.has.max(0))
                    )));
                }
                write(tx, owner, staff, (drawer.no, drawer.seq + 1), &line, now)?;
            }
            tx.query_one(&format!("{BACK} AND id=$2::text::uuid"), &[&owner, &id])
                .map(|r| Some(back(&r)))
                .map_err(|e| pg(&e))
        })
    }

    /// Somebody counts while the till stays open, mostly at the end of their shift. They hear whether it fits, and what doesn't is
    /// written down once they are sure. By how much is the owner's to read.
    pub(super) fn till_count(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        at.same_hand(ctx)?;
        let counted = counted(text(&ctx.input, "counted"))?;
        let now = d.now().0;
        let mut line = Line {
            id: text(&ctx.input, "id"),
            kind: "count",
            delta: 0,
            counted: Some(counted),
            sale: None,
        };
        let off = in_tx(d.store(), |tx| {
            lock(tx, &at.shop)?;
            if let Some(off) = again(tx, &at.shop, at.staff.as_deref(), &line)? {
                return Ok(off);
            }
            let drawer = open(tx, &at.shop)?.ok_or_else(closed)?;
            if text(&ctx.input, "last") != drawer.last {
                return Err(moved());
            }
            line.delta = counted - drawer.has;
            // A miscount is counted again before it stands in the book, or the right count after it would look wrong.
            if line.delta != 0 && !matches!(ctx.input.get("sure"), Value::Bool(true)) {
                return Ok(line.delta);
            }
            write(
                tx,
                &at.shop,
                at.staff.as_deref(),
                (drawer.no, drawer.seq + 1),
                &line,
                now,
            )?;
            Ok(line.delta)
        })?;
        Ok(Json::obj([("fits", Json::Bool(off == 0))]))
    }
}

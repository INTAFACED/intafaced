//! Every morning, and all day long: the partner's statement beside our book, number by number. A day is closed when every rupiah has its
//! explanation, and not before. Dates decide nothing: midnight in Jakarta is one o'clock in Bali.
use super::{Bank, Deps, Json, Refusal, field, invalid, pg, rail, share, unavailable, with};
use crate::spaces::space::in_tx;

/// So often a day that is still open is looked at again.
const EVERY_MS: i64 = 60_000;
/// What is younger may not have reached both sides yet.
const SETTLES_MS: i64 = 60_000;
/// A payment that the partner took back: our books follow within a minute or two, because this look tells its order. Until then it waits, and only what
/// takes longer is a difference that somebody has to look at.
const FOLLOWS_MS: i64 = 600_000;

struct Line {
    seq: i64,
    reference: String,
    kind: String,
    minor: i64,
    /// What it moved in the balance that the partner keeps for us: the same rupiah, or dollars in their smallest unit.
    moved: i64,
    at: i64,
}
struct Day {
    day: String,
    ended: bool,
    since: i64,
    until: i64,
    now: i64,
    opening: i64,
    closing: i64,
    /// What that balance is kept in, where it isn't rupiah: its name.
    unit: Option<String>,
    lines: Vec<Line>,
}
/// One thing that the two books say differently. `ours` or `theirs` zero: that side doesn't have it.
struct Found {
    about: String,
    says: String,
    off: i64,
}

/// One payment or refund of a shop that the partner's statement has otherwise. None: that side doesn't have it. What went back is below zero.
pub(super) struct Gap {
    pub receipt: String,
    pub ours: Option<i64>,
    pub theirs: Option<i64>,
    /// It is about a sale that the partner took back.
    pub reversed: bool,
}

fn number(said: &Json, name: &str) -> Result<i64, Refusal> {
    field(said, name)?.parse().map_err(|_| invalid())
}

impl Bank {
    pub(super) fn days(&self, d: &Deps<'_>) -> Result<(), Refusal> {
        let now = d.now().0;
        let due = with(d.store(), |c| {
            c.query_one(
                "SELECT NOT EXISTS(SELECT 1 FROM bank.shop_days WHERE checked_ms>$1)",
                &[&(now - EVERY_MS)],
            )
            .map(|r| r.get::<_, bool>(0))
            .map_err(|e| pg(&e))
        })?;
        if due {
            self.look(d).and(share::compare(d))
        } else {
            Ok(())
        }
    }

    /// Every rupiah of this shop that the partner's newest statement doesn't say as our book does. Empty: all of it is explained. An error
    /// means that the partner didn't say, and then nobody knows.
    pub(super) fn unexplained(&self, d: &Deps<'_>, shop: &str) -> Result<Vec<Gap>, Refusal> {
        self.look(d)?;
        with(d.store(), |c| {
            c.query(OF_SHOP, &[&shop])
                .map(|rows| {
                    rows.iter()
                        .map(|r| Gap {
                            receipt: r.get(0),
                            ours: r.get(1),
                            theirs: r.get(2),
                            reversed: r.get(3),
                        })
                        .collect()
                })
                .map_err(|e| pg(&e))
        })
    }

    /// Reads every day again that isn't closed yet.
    fn look(&self, d: &Deps<'_>) -> Result<(), Refusal> {
        let said = self.ask(Json::obj([("op", Json::str("days"))]))?;
        let Some(Json::Array(days)) = said.get("days") else {
            return Err(unavailable());
        };
        let closed: Vec<String> = with(d.store(), |c| {
            c.query(
                "SELECT day::text FROM bank.shop_days WHERE closed_ms IS NOT NULL",
                &[],
            )
            .map(|rows| rows.iter().map(|r| r.get(0)).collect())
            .map_err(|e| pg(&e))
        })?;
        let mut all = Ok(());
        for day in days {
            let Json::String(day) = day else {
                return Err(unavailable());
            };
            if !closed.contains(day) {
                all = all.and(self.read_day(day).and_then(|read| check(d, &read)));
            }
        }
        all
    }

    fn read_day(&self, day: &str) -> Result<Day, Refusal> {
        let mut lines = Vec::new();
        loop {
            let after = lines.last().map_or(0, |l: &Line| l.seq);
            let said = self.ask(Json::obj([
                ("op", Json::str("daybook")),
                ("day", Json::str(day)),
                ("after", Json::str(after.to_string())),
            ]))?;
            if field(&said, "day")? != day {
                return Err(unavailable());
            }
            let Some(Json::Array(page)) = said.get("lines") else {
                return Err(unavailable());
            };
            for one in page {
                lines.push(Line {
                    seq: number(one, "seq")?,
                    reference: field(one, "ref")?.to_owned(),
                    kind: field(one, "kind")?.to_owned(),
                    minor: number(one, "minor")?,
                    moved: match said.get("unit") {
                        Some(_) => number(one, "moved")?,
                        None => number(one, "minor")?,
                    },
                    at: number(one, "atMs")?,
                });
            }
            if said.get("more") != Some(&Json::Bool(true)) || page.is_empty() {
                let is = |name: &str| said.get(name) == Some(&Json::Bool(true));
                return Ok(Day {
                    day: day.to_owned(),
                    ended: is("ended"),
                    since: number(&said, "sinceMs")?,
                    until: number(&said, "untilMs")?,
                    now: number(&said, "nowMs")?,
                    opening: number(&said, "opening")?,
                    closing: number(&said, "closing")?,
                    unit: match said.get("unit") {
                        Some(_) => Some(field(&said, "unit")?.to_owned()),
                        None => None,
                    },
                    lines,
                });
            }
        }
    }
}

/// `kind`, its number, our rupiah and theirs, and for a number that stood in a statement before, the line that says it again. Ours are read by
/// number from whatever day they are on, and one of ours explains one line of theirs. Filling up explains itself only where it brings rupiah. Last, whether
/// it only waits until our book has it too.
const GAPS: &str = "
WITH gave AS (
  -- What came back of a payment before all of it did. The partner brings only the rest then.
  SELECT paid,sum(minor)::int8 AS minor FROM bank.shop_refunds WHERE gave_ms IS NOT NULL GROUP BY paid
), ours AS (
  SELECT 'paid' AS kind,o.id::text AS ref,-p.minor AS minor,o.arrived_ms AS at_ms
  FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.shop_payments s ON s.plan=p.id WHERE o.stage='arrived'
  UNION ALL
  SELECT 'refund',ref::text,minor,gave_ms FROM bank.shop_refunds WHERE gave_ms IS NOT NULL
  UNION ALL
  -- Under way, and the partner says so: its rupiah have left it. Or it arrived, and the partner took it back later: two lines there.
  -- Its own line has to say that. A guest's dollars can go back to their wallet while the shop keeps the rupiah, and that isn't explained.
  SELECT x.kind,o.id::text,x.minor,NULL FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.shop_payments s ON s.plan=p.id
    LEFT JOIN gave g ON g.paid=o.id CROSS JOIN LATERAL (VALUES('paid',-p.minor),('returned',p.minor-COALESCE(g.minor,0))) x(kind,minor)
    WHERE o.stage IN ('accepted','on_way') AND x.kind='paid'
      OR o.stage='returned' AND NOT s.straight AND EXISTS(SELECT 1 FROM bank.shop_lines b WHERE b.kind='returned' AND b.ref=o.id::text)
  UNION ALL
  -- A guest's own dollars that the shop never got anything for, and what came back of them or of a payment that was paid first. They are back only once the
  -- network shows it: until then a line that says so explains nothing.
  SELECT CASE WHEN o.stage='kept' THEN 'kept' WHEN o.arrived_ms IS NULL THEN 'taken' ELSE 'paid' END,o.id::text,-p.minor,COALESCE(o.arrived_ms,s.taken_ms)
    FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.shop_payments s ON s.plan=p.id
    WHERE s.straight AND o.stage IN ('returning','returned','kept')
  UNION ALL
  SELECT 'returned',o.id::text,p.minor-COALESCE(g.minor,0),s.came_ms FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.shop_payments s ON s.plan=p.id
    LEFT JOIN gave g ON g.paid=o.id WHERE s.straight AND o.stage='returned'
), theirs AS (
  SELECT l.kind,l.ref,l.minor,l.at_ms,CASE WHEN EXISTS(
    SELECT 1 FROM bank.shop_lines b WHERE b.kind=l.kind AND b.ref=l.ref AND b.seq<l.seq) THEN l.seq ELSE 0 END AS again
  FROM bank.shop_lines l WHERE l.day=$1::text::date AND (l.kind<>'filled' OR l.minor<=0)
)
SELECT t.kind,t.ref,COALESCE(u.minor,0)::int8,t.minor,t.again,w.waits FROM theirs t LEFT JOIN ours u ON u.kind=t.kind AND u.ref=t.ref AND t.again=0
  CROSS JOIN LATERAL (SELECT t.kind='returned' AND t.again=0 AND u.ref IS NULL AND t.at_ms>$5 AND EXISTS(SELECT 1 FROM bank.bank_orders o
    JOIN bank.shop_payments s ON s.plan=o.plan WHERE o.id::text=t.ref AND o.stage IN ('arrived','returning')) AS waits) w
  WHERE u.minor IS DISTINCT FROM t.minor AND (t.at_ms<=$4 OR w.waits)
UNION ALL
SELECT u.kind,u.ref,u.minor,0::int8,0::int8,false FROM ours u WHERE u.at_ms>=$2 AND u.at_ms<$3 AND u.at_ms<=$4
  AND NOT EXISTS(SELECT 1 FROM bank.shop_lines l WHERE l.kind=u.kind AND l.ref=u.ref)
ORDER BY 1,2,5";
/// The same for one shop, from every day that it hasn't closed. A refund that is still under way counts as ours, so nothing closes over it.
const OF_SHOP: &str = "
WITH ours AS (
  SELECT 'paid' AS kind,receipt AS ref,minor FROM bank.till_sales WHERE user_id=$1 AND arrived_ms IS NOT NULL AND day IS NULL
  UNION ALL
  SELECT 'refund',ref::text,-minor FROM bank.shop_refunds WHERE user_id=$1 AND refused_ms IS NULL AND day IS NULL
  UNION ALL
  SELECT 'returned',ref,-minor FROM bank.till_lines WHERE user_id=$1 AND kind='reversed' AND day IS NULL
), theirs AS (
  SELECT l.kind,l.ref,-l.minor AS minor,row_number() OVER(PARTITION BY l.ref ORDER BY l.seq) AS n
    FROM bank.shop_lines l WHERE l.kind='paid' AND EXISTS(
    SELECT 1 FROM bank.bank_orders o JOIN bank.shop_payments s ON s.plan=o.plan JOIN bank.till_sales t ON t.code=s.code
    WHERE o.id::text=l.ref AND t.user_id=$1 AND t.day IS NULL)
  UNION ALL
  SELECT l.kind,l.ref,-l.minor,row_number() OVER(PARTITION BY l.ref ORDER BY l.seq)
    FROM bank.shop_lines l WHERE l.kind='refund' AND EXISTS(
    SELECT 1 FROM bank.shop_refunds f WHERE f.ref::text=l.ref AND f.user_id=$1 AND f.day IS NULL)
  UNION ALL
  SELECT l.kind,l.ref,-l.minor,row_number() OVER(PARTITION BY l.ref ORDER BY l.seq)
    FROM bank.shop_lines l WHERE l.kind='returned' AND l.minor<>0 AND EXISTS(
    SELECT 1 FROM bank.till_sales t WHERE t.receipt=l.ref AND t.user_id=$1 AND t.arrived_ms IS NOT NULL AND t.reversed_day IS NULL)
)
SELECT COALESCE(u.ref,t.ref),u.minor,t.minor,COALESCE(u.kind,t.kind)='returned' FROM ours u FULL JOIN theirs t ON t.kind=u.kind AND t.ref=u.ref AND t.n=1
  WHERE u.minor IS DISTINCT FROM t.minor ORDER BY 1";
/// Payments and refunds of the day whose dollars aren't in the book as they should be (of one from a wallet the network says it, before it counts as paid
/// or as back): the number, and the cents that should be there. `$2`:
/// the day is over, so dollars still on their way back are missing too.
const DOLLARS: &str = "
SELECT l.ref,p.debit FROM bank.shop_lines l JOIN bank.bank_orders o ON o.id::text=l.ref JOIN bank.bank_plans p ON p.id=o.plan
  WHERE l.day=$1::text::date AND l.kind='paid' AND o.stage='arrived' AND NOT o.wallet AND NOT EXISTS(
    SELECT 1 FROM bank.partner_moves m WHERE m.key='dated-bill:'||l.ref||':pay' AND m.amount*100=p.debit)
UNION ALL
SELECT l.ref,f.cents FROM bank.shop_lines l JOIN bank.shop_refunds f ON f.ref::text=l.ref
  WHERE l.day=$1::text::date AND l.kind='refund' AND (f.back_ms IS NOT NULL OR $2) AND f.cents>0 AND NOT EXISTS(
    SELECT 1 FROM bank.bank_orders o WHERE o.id=f.paid AND o.wallet AND f.back_ms IS NOT NULL) AND NOT EXISTS(
    SELECT 1 FROM bank.partner_moves m WHERE m.key='dated-bill:'||f.paid||':refund:'||l.ref AND m.amount*100=f.cents)
ORDER BY 1";

const UNDER_WAY: &str =
    "SELECT EXISTS(SELECT 1 FROM bank.shop_lines l JOIN bank.bank_orders o ON o.id::text=l.ref
  WHERE l.day=$1::text::date AND l.kind='paid' AND o.stage IN ('accepted','on_way'))";

fn named(kind: &str, number: &str, ours: i64, theirs: i64, again: bool) -> String {
    let what = match kind {
        "paid" => format!("Payment {number}"),
        "refund" => format!("Refund {number}"),
        "returned" => format!("Return of payment {number}"),
        "taken" => format!("Payment {number}, which the shop never got"),
        "kept" => format!("Payment {number}, kept in the guest’s name"),
        _ => format!("Move {number}"),
    };
    let off = rail::rupiah((ours - theirs).abs());
    if again {
        return format!(
            "{what} stands in the partner’s statements more than once. {off} unexplained."
        );
    }
    let side = |who: &str, minor: i64| match minor {
        0 => format!("{who} doesn’t have it"),
        minor => format!("{who} says {}", rail::rupiah(minor.abs())),
    };
    format!(
        "{what}: {}, {}. {off} unexplained.",
        side("our book", ours),
        side("the partner’s statement", theirs),
    )
}

/// Somebody here said of a refund without an answer that it wasn't given back, and now the partner's statement has it. So it was, and whoever paid gets its
/// dollars after all, as far as they don't have them already: because all of the payment came back, or because they had paid another way.
fn found_late(tx: &mut postgres::Transaction<'_>, day: &str) -> Result<(), Refusal> {
    let found = tx
        .query(
            "SELECT f.ref::text,f.paid::text,l.at_ms,a.id FROM bank.shop_lines l JOIN bank.shop_refunds f ON f.ref::text=l.ref AND f.minor=l.minor
               JOIN bank.shop_alarms a ON a.kind='refund_open' AND a.ref=f.paid||'/'||f.ref AND a.settled_by IS NOT NULL
             WHERE l.day=$1::text::date AND l.kind='refund' AND f.refused_ms IS NOT NULL ORDER BY f.ref",
            &[&day],
        )
        .map_err(|e| pg(&e))?;
    for row in found {
        let (number, paid): (String, String) = (row.get(0), row.get(1));
        let (at, alarm): (i64, i64) = (row.get(2), row.get(3));
        // Another refund of it, its return and "paid another way" wait for this row too.
        tx.execute(
            "SELECT 1 FROM bank.shop_payments s JOIN bank.bank_orders o ON o.plan=s.plan WHERE o.id=$1::text::uuid FOR UPDATE OF s",
            &[&paid],
        )
        .map_err(|e| pg(&e))?;
        let changed = tx
            .execute(
                "UPDATE bank.shop_refunds f SET refused_ms=NULL,gave_ms=$2,retry_ms=0,cents=x.cents,
                   ours=CASE WHEN f.new_guest THEN f.ours ELSE LEAST(f.ours,x.cents,x.ours) END
                 FROM (SELECT CASE WHEN s.elsewhere_ms IS NOT NULL OR s.came_ms IS NOT NULL OR o.stage='returned' THEN 0
                       ELSE GREATEST(0,LEAST(r.cents,p.debit-g.cents)) END AS cents,GREATEST(0,s.ours-g.ours) AS ours
                     FROM bank.shop_refunds r JOIN bank.bank_orders o ON o.id=r.paid JOIN bank.bank_plans p ON p.id=o.plan
                       JOIN bank.shop_payments s ON s.plan=o.plan
                       CROSS JOIN LATERAL (SELECT COALESCE(sum(b.cents),0)::int8 AS cents,
                         COALESCE(sum(b.ours) FILTER (WHERE NOT b.new_guest),0)::int8 AS ours
                         FROM bank.shop_refunds b WHERE b.paid=r.paid AND b.refused_ms IS NULL) g
                     WHERE r.ref=$1::text::uuid) x
                 WHERE f.ref=$1::text::uuid AND f.refused_ms IS NOT NULL",
                &[&number, &at],
            )
            .map_err(|e| pg(&e))?;
        if changed == 1 {
            tx.execute(
                "UPDATE bank.shop_alarms SET settled_why=settled_why||' Later the partner’s statement had it, so it was given back.' WHERE id=$1",
                &[&alarm],
            )
            .map_err(|e| pg(&e))?;
        }
    }
    Ok(())
}

fn check(d: &Deps<'_>, read: &Day) -> Result<(), Refusal> {
    let now = d.now().0;
    let (numbers, kinds): (Vec<&str>, Vec<&str>) = read
        .lines
        .iter()
        .map(|l| (l.reference.as_str(), l.kind.as_str()))
        .unzip();
    let (minors, times): (Vec<i64>, Vec<i64>) = read.lines.iter().map(|l| (l.minor, l.at)).unzip();
    let places: Vec<i64> = read.lines.iter().map(|l| l.seq).collect();
    let gaps = in_tx(d.store(), |tx| {
        let broken = |e: postgres::Error| pg(&e);
        tx.execute(
            "INSERT INTO bank.shop_days(day,opening,closing,ended,unexplained,checked_ms) VALUES($1::text::date,$2,$3,$4,0,$5)
             ON CONFLICT(day) DO UPDATE SET opening=$2,closing=$3,ended=$4,checked_ms=$5",
            &[&read.day, &read.opening, &read.closing, &read.ended, &now],
        )
        .map_err(broken)?;
        // The newest statement of a day takes the place of the one before it.
        tx.execute(
            "DELETE FROM bank.shop_lines WHERE day=$1::text::date",
            &[&read.day],
        )
        .map_err(broken)?;
        tx.execute(
            "INSERT INTO bank.shop_lines(ref,kind,day,minor,at_ms,seq) SELECT r,k,$1::text::date,m,t,s
             FROM unnest($2::text[],$3::text[],$4::int8[],$5::int8[],$6::int8[]) AS l(r,k,m,t,s)",
            &[&read.day, &numbers, &kinds, &minors, &times, &places],
        )
        .map_err(broken)?;
        // A payment that the partner took back: whoever paid, and the shop, hear it in the next round and not when it is asked about again by itself. Where that
        // look comes at the same time, both find the same return under the same number.
        tx.execute(
            "UPDATE bank.bank_orders o SET retry_ms=LEAST(o.retry_ms,$2) FROM bank.shop_payments s, bank.shop_lines l
             WHERE s.plan=o.plan AND o.stage IN ('arrived','returning') AND l.day=$1::text::date AND l.kind='returned' AND l.ref=o.id::text",
            &[&read.day, &now],
        )
        .map_err(broken)?;
        found_late(tx, &read.day)?;
        // On a day that is over, nothing is under way any more.
        let settled = if read.ended {
            i64::MAX
        } else {
            read.now - SETTLES_MS
        };
        let follows = read.now - FOLLOWS_MS;
        let (coming, off): (Vec<_>, Vec<_>) = tx
            .query(
                GAPS,
                &[&read.day, &read.since, &read.until, &settled, &follows],
            )
            .map_err(broken)?
            .into_iter()
            .partition(|r| r.get::<_, bool>(5));
        let waiting: i64 = coming.iter().map(|r| r.get::<_, i64>(3).abs()).sum();
        let mut gaps: Vec<Found> = off
            .iter()
            .map(|r| {
                let (kind, number): (String, String) = (r.get(0), r.get(1));
                let (ours, theirs, again): (i64, i64, i64) = (r.get(2), r.get(3), r.get(4));
                Found {
                    says: named(&kind, &number, ours, theirs, again > 0),
                    about: match again {
                        0 => format!("{kind}:{number}"),
                        line => format!("{kind}:{number}:{line}"),
                    },
                    off: (ours - theirs).abs(),
                }
            })
            .collect();
        // The balance is a figure of its own: it has to follow from the lines as the partner wrote them before anybody changed one.
        let sum: i64 = read.lines.iter().map(|l| l.moved).sum();
        let left = read.closing - read.opening - sum;
        let wrong_lines: i64 = tx
            .query(
                GAPS,
                &[&read.day, &read.since, &read.until, &i64::MAX, &follows],
            )
            .map_err(broken)?
            .iter()
            .map(|r| r.get::<_, i64>(2) - r.get::<_, i64>(3))
            .sum();
        // Wrong lines are counted in rupiah, so they explain nothing in another balance.
        if left != 0 && (read.unit.is_some() || left != wrong_lines) {
            gaps.push(Found {
                about: "balance".to_owned(),
                says: format!(
                    "The partner’s balance is off by {} against its own lines.",
                    match &read.unit {
                        Some(unit) => format!("{} of the smallest part of {unit}", left.abs()),
                        None => rail::rupiah(left.abs()),
                    }
                ),
                off: left.abs(),
            });
        }
        for r in tx
            .query(DOLLARS, &[&read.day, &read.ended])
            .map_err(broken)?
        {
            let (number, cents): (String, i64) = (r.get(0), r.get(1));
            gaps.push(Found {
                about: format!("dollars:{number}"),
                says: format!(
                    "{number}: its ${}.{:02} aren’t in our book as they should be.",
                    cents / 100,
                    cents % 100
                ),
                off: 1,
            });
        }
        // A day stays open until each of its payments has its end.
        let mut waits = !coming.is_empty()
            || tx
                .query_one(UNDER_WAY, &[&read.day])
                .map_err(broken)?
                .get::<_, bool>(0);
        for one in share::unexplained(tx, &read.day, (read.since, read.until), now - SETTLES_MS)? {
            match one {
                Some((about, says, off)) => gaps.push(Found { about, says, off }),
                None => waits = true,
            }
        }
        let off: i64 = gaps.iter().map(|g| g.off).sum();
        tx.execute(
            "UPDATE bank.shop_days SET unexplained=$2::int8,waiting=$5::int8,closed_ms=CASE WHEN ended AND $2::int8=0 AND NOT $4 THEN COALESCE(closed_ms,$3) END WHERE day=$1::text::date",
            &[&read.day, &off, &now, &waits, &waiting],
        )
        .map_err(broken)?;
        Ok(gaps)
    })?;
    let scope = format!("{}:", read.day);
    let still: Vec<String> = gaps.iter().map(|g| format!("{scope}{}", g.about)).collect();
    with(d.store(), |c| {
        c.execute(
            "UPDATE bank.shop_alarms SET ended_ms=GREATEST($3,at_ms) WHERE kind='difference' AND starts_with(ref,$1) AND NOT ref=ANY($2::text[]) AND ended_ms IS NULL",
            &[&scope, &still, &now],
        )
        .map_err(|e| pg(&e))
    })?;
    for (gap, about) in gaps.iter().zip(&still) {
        rail::alarm(
            d,
            "difference",
            about,
            Some(&format!("{}. {}", read.day, gap.says)),
        )?;
    }
    Ok(())
}

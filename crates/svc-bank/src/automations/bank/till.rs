//! The till of somebody who sells here. A bill is in whole rupiah and has a shop code of its own, which can be paid once. The partner that
//! gives the shop its rupiah says when they came. What the customer paid with is never read here.
use super::{
    Bank, Deps, Json, Refusal, field, invalid,
    may::Role,
    pg, positive, refund, refuse,
    staff::{self, At},
    text, with,
};
use crate::{door::Ctx, spaces::space::in_tx};
use service_kit::schema::Value;
use std::fmt::Write;

const SALES: &str =
    "SELECT t.id::text,t.minor,t.what,t.code,t.made_ms,t.arrived_ms,t.receipt,w.name,t.split::text,t.split_minor,t.closed_ms IS NOT NULL,t.cash_back,v.minor,v.at_ms FROM bank.till_sales t
    LEFT JOIN bank.till_staff w ON w.id=t.staff LEFT JOIN bank.till_reversals v ON v.user_id=t.user_id AND v.sale=t.id WHERE t.user_id=$1 AND t.code IS NOT NULL
    AND ($2::text IS NULL OR t.staff=$2::text::uuid)";

/// What went back, in rupiah or in dollars, as `refund::view` reads it.
const BACKS: &str = "SELECT user_id,id::text,sale::text,minor,refused_ms IS NOT NULL,gave_ms,back_ms,
    (SELECT name FROM bank.till_staff WHERE id=f.staff) AS by,bank.refund_asked_by(user_id,sale,id,made_ms) AS asked FROM bank.till_refunds f";

/// What the network says of a sale in dollars at this moment.
#[derive(Clone, Copy, Default)]
pub(super) struct Now<'a> {
    /// How far a payment is that isn't final yet.
    pub on_way: Option<&'a str>,
    /// A payment was refused, and until then nobody can pay the code.
    pub refused_until: Option<i64>,
    /// Cents that the owner has signed to go back, and that no guest has yet.
    pub back_agreed: Option<i64>,
    /// Somebody has said yes to a code in rupiah, and its end isn't known yet.
    pub paying: bool,
    /// The last payment for it that isn't there: it never got to the shop, or in dollars, it was taken back later. In rupiah the sale itself says that.
    pub unpaid: Option<&'a str>,
}
fn sale(row: &postgres::Row, refunds: &[postgres::Row], now: Now<'_>) -> Json {
    let or_null = |text: Option<String>| text.map_or(Json::Null, Json::str);
    let id = row.get::<_, String>(0);
    let of_it: Vec<_> = refunds
        .iter()
        .filter(|r| r.get::<_, String>(2) == id)
        .collect();
    let reversed = row
        .get::<_, Option<i64>>(12)
        .zip(row.get::<_, Option<i64>>(13));
    let unpaid = if reversed.is_some() {
        Some("reversed")
    } else {
        now.unpaid
    };
    let gone: i64 = of_it
        .iter()
        .filter(|r| r.get::<_, Option<i64>>("back_ms").is_some())
        .map(|r| r.get::<_, i64>(3))
        .sum();
    Json::obj([
        ("id", Json::str(&id)),
        ("minor", Json::str(row.get::<_, i64>(1).to_string())),
        ("what", Json::str(row.get::<_, String>(2))),
        ("code", Json::str(row.get::<_, String>(3))),
        ("madeMs", Json::str(row.get::<_, i64>(4).to_string())),
        (
            "arrivedMs",
            or_null(row.get::<_, Option<i64>>(5).map(|ms| ms.to_string())),
        ),
        ("receipt", or_null(row.get(6))),
        ("by", or_null(row.get(7))),
        (
            "split",
            row.get::<_, Option<String>>(8).map_or(Json::Null, |id| {
                let whole = row.get::<_, Option<i64>>(9).unwrap_or(0);
                Json::obj([
                    ("id", Json::str(id)),
                    ("minor", Json::str(whole.to_string())),
                ])
            }),
        ),
        ("closed", Json::Bool(row.get(10))),
        ("onWay", now.on_way.map_or(Json::Null, Json::str)),
        (
            "refusedUntilMs",
            or_null(now.refused_until.map(|ms| ms.to_string())),
        ),
        (
            "backAgreed",
            or_null(now.back_agreed.map(|minor| minor.to_string())),
        ),
        ("paying", Json::Bool(now.paying)),
        ("unpaid", unpaid.map_or(Json::Null, Json::str)),
        (
            "reversed",
            reversed.map_or(Json::Null, |(minor, at)| {
                Json::obj([
                    ("minor", Json::str(minor.to_string())),
                    ("atMs", Json::str(at.to_string())),
                ])
            }),
        ),
        ("cashBack", Json::Bool(row.get(11))),
        ("refunded", Json::str(gone.to_string())),
        (
            "refunds",
            Json::Array(of_it.into_iter().map(refund::view).collect()),
        ),
    ])
}
/// The parts of one bill together are never more than the bill. A part counts from when it has a code, or its cash, until the shop calls it off or the
/// partner takes it back. Whoever asks
/// holds the shop's row, so two parts at once are added up one after the other.
pub(super) fn part_fits(
    tx: &mut postgres::Transaction<'_>,
    user: &str,
    id: &str,
    minor: i64,
    (split, whole): (&str, i64),
) -> Result<(), Refusal> {
    tx.execute(
        "SELECT 1 FROM bank.till_shops WHERE user_id=$1 FOR UPDATE",
        &[&user],
    )
    .map_err(|e| pg(&e))?;
    let row = tx
        .query_one(
            "SELECT COALESCE(sum(minor) FILTER (WHERE closed_ms IS NULL AND NOT EXISTS(SELECT 1 FROM bank.till_reversals v WHERE v.user_id=t.user_id AND v.sale=t.id)),0)::int8,COALESCE(bool_and(split_minor=$4),true)
             FROM bank.till_sales t WHERE user_id=$1 AND split=$2::text::uuid AND id<>$3::text::uuid AND (code IS NOT NULL OR given IS NOT NULL)",
            &[&user, &split, &id, &whole],
        )
        .map_err(|e| pg(&e))?;
    let (others, same): (i64, bool) = (row.get(0), row.get(1));
    if !same {
        return Err(invalid());
    }
    if minor > whole - others {
        return Err(refuse(
            "bank.till_split_over",
            "That is more than what is left of this bill.",
        ));
    }
    Ok(())
}
/// A name as a shop code can carry it: plain letters, digits and signs, and so many of them at most.
fn plain(text: &str, most: usize) -> Result<&str, Refusal> {
    let text = text.trim();
    let fits =
        (1..=most).contains(&text.len()) && text.bytes().all(|b| b == b' ' || b.is_ascii_graphic());
    if fits { Ok(text) } else { Err(invalid()) }
}
/// The shop of this person, once it has a name.
fn row_of(d: &Deps<'_>, user: &str) -> Result<Option<postgres::Row>, Refusal> {
    with(d.store(), |c| {
        c.query_opt(
            "SELECT name,city,number,owner::text FROM bank.till_shops WHERE user_id=$1 AND name IS NOT NULL",
            &[&user],
        )
        .map_err(|e| pg(&e))
    })
}
/// Empty in dollars: a national number belongs to rupiah.
pub(super) fn shop(d: &Deps<'_>, user: &str) -> Result<Option<Json>, Refusal> {
    let said = |row: &postgres::Row, at| row.get::<_, Option<String>>(at).unwrap_or_default();
    Ok(row_of(d, user)?.map(|row| {
        Json::obj([
            ("name", Json::str(said(&row, 0))),
            ("city", Json::str(said(&row, 1))),
            ("number", Json::str(said(&row, 2))),
        ])
    }))
}
/// One sale with a code, as whoever stands here may read it.
pub(super) fn one(d: &Deps<'_>, at: &At, id: &str, now: Now<'_>) -> Result<Option<Json>, Refusal> {
    with(d.store(), |c| {
        c.query_opt(
            &format!("{SALES} AND t.id=$3::text::uuid"),
            &[&at.shop, &at.only(), &id],
        )
        .map_err(|e| pg(&e))
    })
    .map(|row| row.as_ref().map(|row| sale(row, &[], now)))
}
/// A sale that is written down and has no code yet.
pub(super) struct New<'a> {
    pub owner: &'a str,
    pub name: &'a str,
    pub bill: &'a str,
    pub minor: i64,
    pub what: &'a str,
}
/// What a guest pays it with. `cash_back`: whoever stands behind it gives guests nothing back, and the shop hears that before anybody pays.
pub(super) struct Code {
    pub is: String,
    pub cash_back: bool,
}
/// Writes the sale down and then asks for its code, so that the same sale asked for again has the same code, also after a lost answer.
pub(super) fn sell(
    d: &Deps<'_>,
    at: &At,
    ctx: &Ctx<'_>,
    code_of: impl FnOnce(&New<'_>) -> Result<Code, Refusal>,
) -> Result<Json, Refusal> {
    let (user, staff) = (&at.shop, &at.staff);
    let v = |k| text(&ctx.input, k);
    let id = v("id");
    let what = v("what").trim();
    let minor = positive(v("minor"))?;
    if what.chars().count() > 60 || what.chars().any(char::is_control) {
        return Err(invalid());
    }
    let split = match ctx.input.get("split") {
        of @ Value::Object(_) => Some((text(of, "id"), positive(text(of, "minor"))?)),
        _ => None,
    };
    let (split_id, whole) = (split.map(|s| s.0), split.map(|s| s.1));
    // A shop has a name before it takes anything.
    let named = row_of(d, user)?.ok_or_else(invalid)?;
    let name: String = named.get(0);
    let owner: String = named.get(3);
    let number = service_kit::approvals::random_uuid().map_err(|_| super::unavailable())?;
    let mut bill = String::from("B");
    for c in number.chars().filter(|c| *c != '-').take(20) {
        write!(bill, "{}", c.to_ascii_uppercase()).map_err(|_| super::unavailable())?;
    }
    let now = d.now().0;
    let bill = in_tx(d.store(), |tx| {
        if let Some(of) = split {
            part_fits(tx, user, id, minor, of)?;
        }
        tx.execute(
            "INSERT INTO bank.till_sales(id,user_id,bill,minor,what,name,made_ms,staff,split,split_minor)
             VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7,$8::text::uuid,$9::text::uuid,$10) ON CONFLICT(user_id,id) DO NOTHING",
            &[&id, &user, &bill, &minor, &what, &name, &now, &staff, &split_id, &whole],
        )
        .map_err(|e| pg(&e))?;
        let row = tx
            .query_opt(
                "SELECT bill FROM bank.till_sales WHERE user_id=$1 AND id=$2::text::uuid AND minor=$3 AND what=$4
                 AND staff IS NOT DISTINCT FROM $5::text::uuid AND split IS NOT DISTINCT FROM $6::text::uuid
                 AND split_minor IS NOT DISTINCT FROM $7",
                &[&user, &id, &minor, &what, &staff, &split_id, &whole],
            )
            .map_err(|e| pg(&e))?
            .ok_or_else(invalid)?;
        Ok(row.get::<_, String>(0))
    })?;
    let Code {
        is: code,
        cash_back,
    } = code_of(&New {
        owner: &owner,
        name: &name,
        bill: &bill,
        minor,
        what,
    })?;
    in_tx(d.store(), |tx| {
        // Another part may have got its code meanwhile.
        if let Some(of) = split {
            part_fits(tx, user, id, minor, of)?;
        }
        tx.execute(
            "UPDATE bank.till_sales SET code=$3,cash_back=$4 WHERE user_id=$1 AND id=$2::text::uuid AND code IS NULL",
            &[&user, &id, &code, &cash_back],
        )
        .map_err(|e| pg(&e))?;
        tx.query_opt(
            &format!("{SALES} AND t.id=$3::text::uuid AND t.code=$4"),
            &[&user, &staff, &id, &code],
        )
        .map_err(|e| pg(&e))
    })?
    .as_ref()
    .map(|row| sale(row, &[], Now::default()))
    .ok_or_else(super::unavailable)
}
/// What whoever stands here reads. `checked` false: nobody could say what came, so a bill that looks open may have been paid. A cashier reads what they
/// sold, and the others all of it.
pub(super) fn listed<'n>(
    d: &Deps<'_>,
    at: &At,
    checked: bool,
    now: impl Fn(&str) -> Now<'n>,
) -> Result<Json, Refusal> {
    let user = &at.shop;
    let rows = with(d.store(), |c| {
        c.query(
            &format!("{SALES} ORDER BY t.made_ms DESC,t.id LIMIT 100"),
            &[&user, &at.only()],
        )
        .map_err(|e| pg(&e))
    })?;
    let shown: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    // What lies with the partner is the owner's alone to read.
    let held = match at.role {
        Role::Owner => super::book::held(d, user)?,
        Role::Manager | Role::Cashier => Json::Null,
    };
    let refunds = with(d.store(), |c| {
        c.query(
            &format!(
                "{BACKS} WHERE user_id=$1 AND NOT new_guest AND sale=ANY($2::text[]::uuid[]) ORDER BY made_ms DESC,id"
            ),
            &[&user, &shown],
        )
        .map_err(|e| pg(&e))
    })?;
    let sales = rows
        .iter()
        .map(|row| sale(row, &refunds, now(row.get(0))))
        .collect();
    let (drawer, cash) = super::cash::at_till(d, at)?;
    let in_cash = match &cash {
        Json::Array(all) => all.as_slice(),
        _ => &[],
    };
    let ids: Vec<String> = in_cash
        .iter()
        .filter_map(|one| super::field(one, "id").ok().map(str::to_owned))
        .chain(shown)
        .collect();
    Ok(Json::obj([
        ("checked", Json::Bool(checked)),
        ("nowMs", Json::str(d.now().0.to_string())),
        ("me", at.name.as_ref().map_or(Json::Null, Json::str)),
        ("link", at.staff.as_ref().map_or(Json::Null, Json::str)),
        ("manages", Json::Bool(at.role == Role::Manager)),
        ("staff", staff::all(d, user, at.role)?),
        ("held", held),
        ("shop", shop(d, user)?.unwrap_or(Json::Null)),
        ("sales", Json::Array(sales)),
        ("drawer", drawer),
        ("cash", cash),
        ("asks", super::asks::at_till(d, at)?),
        ("gives", super::gives::listed(d, at, &ids)?),
        ("limits", super::gives::limits(d, at)?),
    ]))
}

/// What became of the last payment for each code of this shop, as far as the till can't see it by itself. Whose it is stays out of it.
struct Last {
    sale: String,
    /// Somebody has said yes, and its end isn't known yet, so the till looks again sooner.
    paying: bool,
    unpaid: Option<&'static str>,
}
fn last_of_each(d: &Deps<'_>, user: &str) -> Result<Vec<Last>, Refusal> {
    with(d.store(), |c| {
        c.query(
            "SELECT DISTINCT ON (t.id) t.id::text,t.arrived_ms IS NOT NULL,bank.never_paid(o.stage) OR p.came_ms IS NOT NULL
             FROM (SELECT id,code,arrived_ms FROM bank.till_sales WHERE user_id=$1 AND code IS NOT NULL AND closed_ms IS NULL ORDER BY made_ms DESC,id LIMIT 100) t
             JOIN bank.shop_payments p ON p.code=t.code JOIN bank.bank_orders o ON o.plan=p.plan
             WHERE o.stage<>'cancelled' ORDER BY t.id,bank.never_paid(o.stage) OR p.came_ms IS NOT NULL,o.due_ms DESC,o.id",
            &[&user],
        )
        .map(|rows| {
            rows.iter()
                .map(|r| {
                    let (is_in, never): (bool, bool) = (r.get(1), r.get(2));
                    Last {
                        sale: r.get(0),
                        paying: !is_in && !never,
                        // What came stays the shop's, whatever became of the payer's dollars, unless the partner took it back (`till_reversals`).
                        unpaid: (!is_in && never).then_some("missed"),
                    }
                })
                .collect()
        })
        .map_err(|e| pg(&e))
    })
}

impl Bank {
    /// Opens the shop, or changes what its customers read from now on. Asked again after a lost answer, it is the same shop with the same number.
    pub(super) fn till_shop(
        &self,
        d: &Deps<'_>,
        user: &str,
        ctx: &Ctx<'_>,
    ) -> Result<Json, Refusal> {
        let name = plain(text(&ctx.input, "name"), 25)?;
        let city = plain(text(&ctx.input, "city"), 15)?;
        let owner = service_kit::approvals::random_uuid().map_err(|_| super::unavailable())?;
        let owner = with(d.store(), |c| {
            c.execute(
                "INSERT INTO bank.till_shops(user_id,owner) VALUES($1,$2::text::uuid) ON CONFLICT(user_id) DO NOTHING",
                &[&user, &owner],
            )
            .map_err(|e| pg(&e))?;
            let row = c
                .query_one(
                    "SELECT owner::text FROM bank.till_shops WHERE user_id=$1",
                    &[&user],
                )
                .map_err(|e| pg(&e))?;
            Ok(row.get::<_, String>(0))
        })?;
        let said = self.ask(Json::obj([
            ("op", Json::str("claim")),
            ("owner", Json::str(owner)),
            ("name", Json::str(name)),
            ("city", Json::str(city)),
        ]))?;
        let number = field(&said, "number")?;
        with(d.store(), |c| {
            c.execute(
                "UPDATE bank.till_shops SET name=$2,city=$3,number=$4 WHERE user_id=$1",
                &[&user, &name, &city, &number],
            )
            .map_err(|e| pg(&e))
        })?;
        shop(d, user)?.ok_or_else(super::unavailable)
    }

    pub(super) fn till(&self, d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        sell(d, at, ctx, |of| {
            let said = self.ask(Json::obj([
                ("op", Json::str("bill")),
                ("owner", Json::str(of.owner)),
                ("bill", Json::str(of.bill)),
                ("minor", Json::str(of.minor.to_string())),
            ]))?;
            Ok(Code {
                is: field(&said, "code")?.to_owned(),
                cash_back: said.get("refunds") == Some(&Json::Bool(false)),
            })
        })
    }

    /// Calls off a code that nobody has paid. The partner decides between this and a payment that comes at the same moment: if that one was first,
    /// the sale comes back as paid. Asked again, it stays called off.
    pub(super) fn till_void(&self, d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let (user, id) = (&at.shop, text(&ctx.input, "id"));
        let row = with(d.store(), |c| {
            c.query_opt(
                "SELECT s.owner::text,t.bill FROM bank.till_sales t JOIN bank.till_shops s USING(user_id)
                 WHERE t.user_id=$1 AND t.id=$2::text::uuid AND t.code IS NOT NULL AND ($3::text IS NULL OR t.staff=$3::text::uuid)",
                &[&user, &id, &at.only()],
            )
            .map_err(|e| pg(&e))
        })?
        .ok_or_else(invalid)?;
        let said = self.ask(Json::obj([
            ("op", Json::str("close")),
            ("owner", Json::str(row.get::<_, String>(0))),
            ("bill", Json::str(row.get::<_, String>(1))),
        ]))?;
        if field(&said, "state")? == "closed" {
            with(d.store(), |c| {
                c.execute(
                    "UPDATE bank.till_sales SET closed_ms=$3 WHERE user_id=$1 AND id=$2::text::uuid AND closed_ms IS NULL AND arrived_ms IS NULL",
                    &[&user, &id, &d.now().0],
                )
                .map_err(|e| pg(&e))
            })?;
        } else {
            self.collect(d, user)?;
        }
        one(d, at, id, Now::default())?.ok_or_else(super::unavailable)
    }

    /// Writes down which of this seller's open bills have their rupiah. What is written stays, whoever asks again.
    pub(super) fn collect(&self, d: &Deps<'_>, user: &str) -> Result<(), Refusal> {
        let open = with(d.store(), |c| {
            c.query(
                "SELECT s.owner::text,t.bill FROM bank.till_sales t JOIN bank.till_shops s USING(user_id)
                 WHERE t.user_id=$1 AND t.code IS NOT NULL AND t.arrived_ms IS NULL AND t.closed_ms IS NULL ORDER BY t.made_ms DESC LIMIT 100",
                &[&user],
            )
            .map_err(|e| pg(&e))
        })?;
        self.ask_came(d, user, &open)
    }
    /// The same for the bill of one payment, however many others are open.
    pub(super) fn collect_one(&self, d: &Deps<'_>, user: &str, plan: &str) -> Result<(), Refusal> {
        let open = with(d.store(), |c| {
            c.query(
                "SELECT s.owner::text,t.bill FROM bank.shop_payments p JOIN bank.till_sales t ON t.code=p.code JOIN bank.till_shops s ON s.user_id=t.user_id
                 WHERE p.plan=$2::text::uuid AND t.user_id=$1 AND t.arrived_ms IS NULL AND t.closed_ms IS NULL",
                &[&user, &plan],
            )
            .map_err(|e| pg(&e))
        })?;
        self.ask_came(d, user, &open)
    }
    fn ask_came(&self, d: &Deps<'_>, user: &str, open: &[postgres::Row]) -> Result<(), Refusal> {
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

    pub(super) fn till_sales(&self, d: &Deps<'_>, at: &At) -> Result<Json, Refusal> {
        let checked = self.collect(d, &at.shop).is_ok();
        let last = last_of_each(d, &at.shop)?;
        listed(d, at, checked, |id| {
            let one = last.iter().find(|one| one.sale == id);
            Now {
                paying: one.is_some_and(|one| one.paying),
                unpaid: one.and_then(|one| one.unpaid),
                ..Now::default()
            }
        })
    }
}

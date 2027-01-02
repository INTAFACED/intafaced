//! Who stands at a shop's till: its owner, or somebody with a link and a PIN from the owner. They work from an account of their own, so the owner's
//! money, name and settings are never within their reach. What each of them may do stands in one list, `may.rs`.
use super::{
    Bank, Deps, Json, Refusal, invalid,
    may::{May, Role, may},
    pg, text, unavailable, with,
};
use crate::{cards::issuer::sha256_hex, door::Ctx, partner::refuse, spaces::space::in_tx};
use scrypt::{Params, scrypt};
use service_kit::edge::Principal;

const SHIFT_MS: i64 = 12 * 60 * 60 * 1000;
const MINUTE: i64 = 60 * 1000;
/// Wrong PINs in a row before a cashier's link rests, and for how long.
const TRIES: i32 = 5;
const REST_MS: i64 = 5 * MINUTE;
/// An account rests longer each time it has typed five wrong ones within a day, at whatever shop. One right PIN doesn't make up for them.
const ACCOUNT_RESTS: [i64; 4] = [5 * MINUTE, 15 * MINUTE, 60 * MINUTE, 240 * MINUTE];
const MOST_STAFF: i64 = 50;

/// Whose till this is, and who stands at it with the right to make this call. `staff` none: its owner.
pub(super) struct At {
    pub shop: String,
    pub staff: Option<String>,
    pub name: Option<String>,
    pub role: Role,
    is_part: bool,
}
impl At {
    /// Whose sales this call is about: a cashier's are their own. None: everybody's.
    pub fn only(&self) -> Option<&str> {
        self.staff.as_deref().filter(|_| self.is_part)
    }
    /// Whoever pressed has to be who stands here now. What waited on a phone is never done in another shop, or under another name.
    pub fn same_hand(&self, ctx: &Ctx<'_>) -> Result<(), Refusal> {
        if text(&ctx.input, "staff") == self.staff.as_deref().unwrap_or("") {
            Ok(())
        } else {
            Err(refuse(
                "bank.till_shift_over",
                "This shift is over. Open your link again and type your PIN.",
            ))
        }
    }
    /// Asked once more where something is written down: whoever lets them go at this moment waits for that, or was first.
    pub fn still(&self, tx: &mut postgres::Transaction<'_>) -> Result<(), Refusal> {
        let Some(staff) = &self.staff else {
            return Ok(());
        };
        tx.query_opt(
            "SELECT role FROM bank.till_staff WHERE id=$1::text::uuid AND user_id=$2 AND active FOR SHARE",
            &[staff, &self.shop],
        )
        .map_err(|e| pg(&e))?
        .filter(|r| Role::of(r.get(0)) == Some(self.role))
        .map(|_| ())
        .ok_or_else(invalid)
    }
}
enum Tried {
    In,
    Wrong,
    Rests(i64),
}

fn hash(pin: &str, salt: &[u8]) -> Result<Vec<u8>, Refusal> {
    let params = Params::new(14, 8, 1, 32).map_err(|_| unavailable())?;
    let mut out = vec![0; 32];
    scrypt(pin.as_bytes(), salt, &params, &mut out).map_err(|_| unavailable())?;
    Ok(out)
}
/// Takes as long wherever the two differ.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |diff, (x, y)| diff | (x ^ y)) == 0
}
fn pin_of(text: &str) -> Result<&str, Refusal> {
    let fits = (6..=8).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit());
    if fits { Ok(text) } else { Err(invalid()) }
}
fn rests(wait: i64) -> Refusal {
    let minutes = (wait + MINUTE - 1) / MINUTE;
    refuse(
        "bank.till_pin_locked",
        format!("Too many wrong PINs. Try again in {minutes} min."),
    )
}

/// The sign-in on this one phone, as a hash. A session ends whenever the page loads again or its token is renewed, and the sign-in goes on.
fn phone(p: &Principal) -> String {
    sha256_hex(p.fam.as_deref().unwrap_or(&p.sid))
}
/// Asked with every call and never kept, so that whoever is let go is out at once.
/// `dollars`: which of a person's two shops is meant, the one in rupiah or the one in dollars. A shift at the other one says nothing here.
/// No answer for a call that their line in the list doesn't allow.
pub(super) fn at(d: &Deps<'_>, p: &Principal, path: &str, dollars: bool) -> Result<At, Refusal> {
    let (user, session, now) = (p.user_id.as_str(), phone(p), d.now().0);
    let row = with(d.store(), |c| {
        c.query_opt(
            "SELECT s.user_id,s.id::text,s.name,s.role FROM bank.till_shifts x JOIN bank.till_staff s ON s.id=x.staff
             WHERE x.user_id=$1 AND x.session=$2 AND x.ends_ms>$3 AND s.active AND starts_with(s.user_id,'usd:')=$4",
            &[&user, &session, &now, &dollars],
        )
        .map_err(|e| pg(&e))
    })?;
    let here = row.and_then(|r| Role::of(r.get(3)).map(|role| (r, role)));
    let role = here.as_ref().map_or(Role::Owner, |(_, role)| *role);
    let allowed = may(role, path);
    if allowed == May::No {
        return Err(invalid());
    }
    let is_part = allowed == May::Part;
    Ok(match here {
        Some((r, _)) => At {
            shop: r.get(0),
            staff: Some(r.get(1)),
            name: Some(r.get(2)),
            role,
            is_part,
        },
        None => At {
            shop: if dollars {
                super::dollars::shop_of(user)
            } else {
                user.to_owned()
            },
            staff: None,
            name: None,
            role,
            is_part,
        },
    })
}
/// The shops that this person manages on this phone now, with who they are there.
pub(super) fn manages(d: &Deps<'_>, p: &Principal) -> Result<Vec<(String, String)>, Refusal> {
    with(d.store(), |c| {
        c.query(
            "SELECT s.user_id,s.id::text FROM bank.till_shifts x JOIN bank.till_staff s ON s.id=x.staff
             WHERE x.user_id=$1 AND x.session=$2 AND x.ends_ms>$3 AND s.active AND s.role='manager'",
            &[&p.user_id, &phone(p), &d.now().0],
        )
        .map(|rows| rows.iter().map(|r| (r.get(0), r.get(1))).collect())
        .map_err(|e| pg(&e))
    })
}
/// Everybody who works at this till now and whom this person can let go.
pub(super) fn all(d: &Deps<'_>, shop: &str, role: Role) -> Result<Json, Refusal> {
    let most = may(role, "bankPay.tillFire");
    if most == May::No {
        return Ok(Json::Array(Vec::new()));
    }
    let rows = with(d.store(), |c| {
        c.query(
            "SELECT id::text,name,role FROM bank.till_staff WHERE user_id=$1 AND active AND ($2 OR role='cashier') ORDER BY made_ms,id",
            &[&shop, &(most == May::All)],
        )
        .map_err(|e| pg(&e))
    })?;
    let one = |r: &postgres::Row| {
        Json::obj([
            ("id", Json::str(r.get::<_, String>(0))),
            ("name", Json::str(r.get::<_, String>(1))),
            (
                "manages",
                Json::Bool(Role::of(r.get(2)) == Some(Role::Manager)),
            ),
        ])
    };
    Ok(Json::Array(rows.iter().map(one).collect()))
}

impl Bank {
    /// Asked again after a lost answer, it is the same cashier with the PIN of the first time.
    pub(super) fn till_hire(d: &Deps<'_>, owner: &str, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let v = |k| text(&ctx.input, k);
        let (id, name, pin) = (v("id"), v("name").trim(), pin_of(v("pin"))?);
        if !(1..=40).contains(&name.chars().count()) || name.chars().any(char::is_control) {
            return Err(invalid());
        }
        let mut salt = vec![0; 16];
        getrandom::fill(&mut salt).map_err(|_| unavailable())?;
        let (hashed, now) = (hash(pin, &salt)?, d.now().0);
        in_tx(d.store(), |tx| {
            tx.query_opt(
                "SELECT 1 FROM bank.till_shops WHERE user_id=$1 AND name IS NOT NULL FOR UPDATE",
                &[&owner],
            )
            .map_err(|e| pg(&e))?
            .ok_or_else(invalid)?;
            tx.execute(
                "INSERT INTO bank.till_staff(id,user_id,name,salt,pin,made_ms) SELECT $1::text::uuid,$2,$3,$4,$5,$6
                 WHERE (SELECT count(*) FROM bank.till_staff WHERE user_id=$2 AND active)<$7 ON CONFLICT(id) DO NOTHING",
                &[&id, &owner, &name, &salt, &hashed, &now, &MOST_STAFF],
            )
            .map_err(|e| pg(&e))?;
            tx.query_opt(
                "SELECT 1 FROM bank.till_staff WHERE id=$1::text::uuid AND user_id=$2 AND name=$3 AND active",
                &[&id, &owner, &name],
            )
            .map_err(|e| pg(&e))?
            .ok_or_else(invalid)
        })?;
        all(d, owner, Role::Owner)
    }
    /// Makes somebody who works here a manager, or a cashier again. Their shift goes on, and the next call asks for the new word.
    pub(super) fn till_role(d: &Deps<'_>, owner: &str, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let (id, role) = (text(&ctx.input, "id"), text(&ctx.input, "role"));
        Role::of(role).ok_or_else(invalid)?;
        let found = with(d.store(), |c| {
            c.execute(
                "UPDATE bank.till_staff SET role=$3 WHERE id=$1::text::uuid AND user_id=$2 AND active",
                &[&id, &owner, &role],
            )
            .map_err(|e| pg(&e))
        })?;
        if found == 0 {
            return Err(invalid());
        }
        all(d, owner, Role::Owner)
    }
    /// They are out at once. What they sold stays the shop's, with their name. Only the owner lets a manager go.
    pub(super) fn till_fire(d: &Deps<'_>, at: &At, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        at.same_hand(ctx)?;
        let id = text(&ctx.input, "id");
        in_tx(d.store(), |tx| {
            at.still(tx)?;
            let gone = tx
                .execute(
                    "UPDATE bank.till_staff SET active=false WHERE id=$1::text::uuid AND user_id=$2 AND ($3 OR role='cashier')",
                    &[&id, &at.shop, &!at.is_part],
                )
                .map_err(|e| pg(&e))?;
            if gone == 0 {
                return Err(invalid());
            }
            tx.execute(
                "DELETE FROM bank.till_shifts WHERE staff=$1::text::uuid",
                &[&id],
            )
            .map_err(|e| pg(&e))
        })?;
        all(d, &at.shop, at.role)
    }
    /// A link that leads nowhere, one of somebody who was let go and a wrong PIN all get the same answer.
    pub(super) fn till_enter(d: &Deps<'_>, p: &Principal, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let (id, pin) = (text(&ctx.input, "staff"), pin_of(text(&ctx.input, "pin"))?);
        let (user, session, now) = (p.user_id.as_str(), phone(p), d.now().0);
        // Each try waits for the one before it, so many at once are counted one by one.
        let tried = in_tx(d.store(), |tx| {
            tx.execute(
                "SELECT pg_advisory_xact_lock(hashtextextended('till-pins:'||$1,0))",
                &[&user],
            )
            .map_err(|e| pg(&e))?;
            tx.execute(
                "DELETE FROM bank.till_wrong_pins WHERE user_id=$1 AND at_ms<$2",
                &[&user, &(now - super::DAY)],
            )
            .map_err(|e| pg(&e))?;
            let wrong = tx
                .query_one(
                    "SELECT count(*),coalesce(max(at_ms),0) FROM bank.till_wrong_pins WHERE user_id=$1",
                    &[&user],
                )
                .map_err(|e| pg(&e))?;
            let (count, last): (i64, i64) = (wrong.get(0), wrong.get(1));
            if count > 0 && count % i64::from(TRIES) == 0 {
                let nth = usize::try_from(count / i64::from(TRIES) - 1).unwrap_or(0);
                let rest = ACCOUNT_RESTS.get(nth).or(ACCOUNT_RESTS.last());
                let wait = last + rest.copied().unwrap_or(REST_MS) - now;
                if wait > 0 {
                    return Ok(Tried::Rests(wait));
                }
            }
            let row = tx
                .query_opt(
                    "SELECT salt,pin,locked_ms,active,role FROM bank.till_staff WHERE id=$1::text::uuid FOR UPDATE",
                    &[&id],
                )
                .map_err(|e| pg(&e))?;
            if let Some(wait) = row.as_ref().map(|r| r.get::<_, i64>(2) - now)
                && wait > 0
            {
                return Ok(Tried::Rests(wait));
            }
            let salt = row.as_ref().map_or_else(|| vec![0; 16], |r| r.get(0));
            let given = hash(pin, &salt)?;
            let works = |r: &postgres::Row| r.get(3) && Role::of(r.get(4)).is_some();
            if !row.is_some_and(|r| works(&r) && same(&given, r.get(1))) {
                tx.execute(
                    "UPDATE bank.till_staff SET locked_ms=CASE WHEN tries+1>=$2 THEN $3::bigint ELSE 0 END,
                       tries=CASE WHEN tries+1>=$2 THEN 0 ELSE tries+1 END WHERE id=$1::text::uuid",
                    &[&id, &TRIES, &(now + REST_MS)],
                )
                .map_err(|e| pg(&e))?;
                tx.execute(
                    "INSERT INTO bank.till_wrong_pins(user_id,at_ms) VALUES($1,$2)",
                    &[&user, &now],
                )
                .map_err(|e| pg(&e))?;
                return Ok(Tried::Wrong);
            }
            tx.execute(
                "UPDATE bank.till_staff SET tries=0,locked_ms=0 WHERE id=$1::text::uuid",
                &[&id],
            )
            .map_err(|e| pg(&e))?;
            tx.execute(
                "DELETE FROM bank.till_shifts WHERE user_id=$1 AND ends_ms<=$2",
                &[&user, &now],
            )
            .map_err(|e| pg(&e))?;
            tx.execute(
                "INSERT INTO bank.till_shifts(user_id,session,staff,ends_ms) VALUES($1,$2,$3::text::uuid,$4)
                 ON CONFLICT(user_id,session) DO UPDATE SET staff=excluded.staff,ends_ms=excluded.ends_ms",
                &[&user, &session, &id, &(now + SHIFT_MS)],
            )
            .map_err(|e| pg(&e))?;
            tx.execute(
                "INSERT INTO bank.till_hands(user_id,worker) SELECT user_id,$1 FROM bank.till_staff WHERE id=$2::text::uuid ON CONFLICT DO NOTHING",
                &[&user, &id],
            )
            .map_err(|e| pg(&e))?;
            tx.execute(
                "INSERT INTO bank.till_worked(staff,worker) VALUES($1::text::uuid,$2) ON CONFLICT DO NOTHING",
                &[&id, &user],
            )
            .map_err(|e| pg(&e))?;
            Ok(Tried::In)
        })?;
        match tried {
            Tried::In => Ok(Json::obj([("ok", Json::Bool(true))])),
            Tried::Rests(wait) => Err(rests(wait)),
            Tried::Wrong => Err(refuse(
                "bank.till_pin_wrong",
                "This PIN and link don’t belong together.",
            )),
        }
    }
    pub(super) fn till_leave(d: &Deps<'_>, p: &Principal) -> Result<Json, Refusal> {
        let (user, session) = (p.user_id.as_str(), phone(p));
        with(d.store(), |c| {
            c.execute(
                "DELETE FROM bank.till_shifts WHERE user_id=$1 AND session=$2",
                &[&user, &session],
            )
            .map_err(|e| pg(&e))
        })?;
        Ok(Json::obj([("ok", Json::Bool(true))]))
    }
}

//! An account belongs to one customer before the bank sees its opaque handle.
//! Only the signed statement can credit Spending. A mismatched reference never
//! changes ownership, and a recall cannot draw from another pot or create debt.
use super::{Bank, Deps, Json, Refusal, field, in_tx, invalid, pg, positive, unavailable, with};
use crate::{
    locks::with_lock,
    partner::{
        AccountRef, MoveRequest, PARTNER_ID,
        custody::{Observed, assert_posting_enabled, assert_stop_open},
        pay_ins_account,
    },
};
use service_kit::money::Amount;
pub(super) fn open(bank: &Bank, d: &Deps<'_>, user: &str) -> Result<Json, Refusal> {
    // Save the empty account before handing out details. Recovery can find
    // its owner even if the service stops before their first payment.
    d.t.custody
        .bank_for(user)
        .ok_or_else(unavailable)?
        .open_currency(user, "USDC", d.now())?;
    let fresh = service_kit::approvals::random_uuid().map_err(|_| unavailable())?;
    let owner:String=with(d.store(),|c|c.query_one("INSERT INTO bank.receiving_accounts(user_id,owner) VALUES($1,$2::text::uuid) ON CONFLICT(user_id) DO UPDATE SET user_id=excluded.user_id RETURNING owner::text",&[&user,&fresh]).map_err(|e|pg(&e)))?.get(0);
    let details = bank.ask(Json::obj([
        ("op", Json::str("assign")),
        ("owner", Json::str(&owner)),
    ]))?;
    let account = field(&details, "account")?;
    let reference = field(&details, "reference")?;
    if !account.starts_with("TEST-") || !reference.starts_with("IN-") {
        return Err(unavailable());
    }
    let n = with(d.store(), |c| {
        c.execute("UPDATE bank.receiving_accounts SET account=$2,reference=$3 WHERE user_id=$1 AND (account IS NULL OR (account=$2 AND reference=$3))",&[&user,&account,&reference]).map_err(|e|pg(&e))
    })?;
    if n != 1 {
        return Err(unavailable());
    }
    view(d, user)
}
pub(super) fn view(d: &Deps<'_>, user: &str) -> Result<Json, Refusal> {
    with(d.store(), |c| {
        let Some(row)=c.query_opt("SELECT account,reference FROM bank.receiving_accounts WHERE user_id=$1 AND account IS NOT NULL",&[&user]).map_err(|e|pg(&e))? else{return Ok(Json::Null)};
        let arrivals=c.query("SELECT bank_id,cents::text,stage FROM bank.arrivals WHERE user_id=$1 ORDER BY seq DESC LIMIT 100",&[&user]).map_err(|e|pg(&e))?;
        let events = arrivals
            .iter()
            .map(|r| {
                Json::obj([
                    ("id", Json::str(r.get::<_, String>(0))),
                    ("cents", Json::str(r.get::<_, String>(1))),
                    ("stage", Json::str(r.get::<_, String>(2))),
                ])
            })
            .collect();
        Ok(Json::obj([
            ("account", Json::str(row.get::<_, String>(0))),
            ("reference", Json::str(row.get::<_, String>(1))),
            ("events", Json::Array(events)),
        ]))
    })
}
fn post(
    d: &Deps<'_>,
    observed: &Observed,
    user: &str,
    id: &str,
    cents: i64,
    recall: bool,
) -> Result<&'static str, Refusal> {
    let main = AccountRef::main(user, "USDC");
    let amount = Amount::from_scaled(i128::from(cents) * 10000000000000000);
    let partner = d.t.partner.partner.as_ref().ok_or_else(unavailable)?;
    let custody = d.t.custody.observed(observed);
    let key = format!("incoming:{id}:credit");
    if !recall {
        assert_stop_open(d.store(), PARTNER_ID, "bank_move")?;
        assert_posting_enabled(observed, d.store(), "bank_move", true)?;
        let mut state = partner.lock();
        state.sure()?;
        // Older assignments may predate the empty account. We have matched
        // the signed statement to its stored owner, account and reference.
        // Only a successful, durable credit can restore that missing switch.
        if state.board.knows(user) && state.board.read(user, |s| s.custody != "off") {
            return Err(unavailable());
        }
        state.receive(&main, &key, amount, d.now())?;
        state.restore_spending(user);
        return Ok("credited");
    }
    let held = custody.bank_for(user).ok_or_else(unavailable)?;
    partner.lock().sure()?;
    let prior = held.move_by_key(&key).ok_or_else(unavailable)?;
    if prior.to != main || prior.amount != amount || prior.from != pay_ins_account("USDC") {
        return Err(invalid());
    }
    let reversal = MoveRequest {
        key: format!("incoming:{id}:recall"),
        from: main,
        to: prior.from,
        amount,
        payees: None,
    };
    if held.move_by_key(&reversal.key).is_none() && held.free_now(&reversal.from, d.now())? < amount
    {
        return Ok("review");
    }
    held.move_(&reversal, d.now())?;
    Ok("recalled")
}
fn mark(event: &Json) -> Result<&str, Refusal> {
    let id = field(event, "mark")?;
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(unavailable());
    }
    Ok(id)
}
fn apply(
    d: &Deps<'_>,
    observed: &Observed,
    user: &str,
    after: i64,
    event: &Json,
) -> Result<i64, Refusal> {
    let seq = super::positive_ms(field(event, "seq")?)?;
    let stamp = mark(event)?;
    let id = field(event, "ref")?;
    let cents = positive(field(event, "cents")?)?;
    let status = field(event, "state")?;
    if seq <= after
        || id.is_empty()
        || id.len() > 96
        || !id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
    {
        return Err(invalid());
    }
    let prior = with(d.store(), |c| {
        c.query_opt(
            "SELECT user_id,cents,stage FROM bank.arrivals WHERE bank_id=$1",
            &[&id],
        )
        .map_err(|e| pg(&e))
    })?;
    let stage = match (status, prior) {
        ("missing" | "different", None) => status,
        ("matched", None) => post(d, observed, user, id, cents, false)?,
        ("recalled", Some(r)) if r.get::<_, String>(0) == user && r.get::<_, i64>(1) == cents => {
            match r.get::<_, String>(2).as_str() {
                "credited" => post(d, observed, user, id, cents, true)?,
                "missing" | "different" => "recalled",
                _ => return Err(invalid()),
            }
        }
        _ => return Err(invalid()),
    };
    in_tx(d.store(), |tx| {
        let n = tx
            .execute(
                "UPDATE bank.receiving_accounts SET last_seq=$3,last_mark=$4 WHERE user_id=$1 AND last_seq=$2",
                &[&user, &after, &seq, &stamp],
            )
            .map_err(|e| pg(&e))?;
        if n != 1 {
            return Err(unavailable());
        }
        if status == "recalled" {
            let changed = tx
                .execute(
                    "UPDATE bank.arrivals SET stage=$3,seq=$4 WHERE user_id=$1 AND bank_id=$2",
                    &[&user, &id, &stage, &seq],
                )
                .map_err(|e| pg(&e))?;
            if changed != 1 {
                return Err(unavailable());
            }
        } else {
            tx.execute(
                "INSERT INTO bank.arrivals(bank_id,user_id,seq,cents,stage) VALUES($1,$2,$3,$4,$5)",
                &[&id, &user, &seq, &cents, &stage],
            )
            .map_err(|e| pg(&e))?;
        }
        Ok(seq)
    })
}
fn sync(bank: &Bank, d: &Deps<'_>, user: &str) -> Result<(), Refusal> {
    let row = with(d.store(), |c| {
        c.query_one("UPDATE bank.receiving_accounts SET retry_ms=$2 WHERE user_id=$1 RETURNING owner::text,account,reference,last_seq",&[&user,&(d.now().0+15000)]).map_err(|e|pg(&e))
    })?;
    let mut after: i64 = row.get(3);
    let result = bank.ask(Json::obj([
        ("op", Json::str("arrivals")),
        ("owner", Json::str(row.get::<_, String>(0))),
        ("after", Json::str(after.to_string())),
    ]))?;
    if field(&result, "account")? != row.get::<_, String>(1)
        || field(&result, "reference")? != row.get::<_, String>(2)
    {
        return Err(unavailable());
    }
    let book = field(&result, "bookId")?;
    let head = field(&result, "headSeq")?
        .parse::<i64>()
        .map_err(|_| unavailable())?;
    if head < after {
        return Err(unavailable());
    }
    // Read the saved entry and the page in one bank snapshot. For a cursor
    // from before marks existed, check the local receipt before adopting one.
    let (stamp, id, cents, status) = if after > 0 {
        let a = result.get("anchor").ok_or_else(unavailable)?;
        (
            Some(mark(a)?),
            field(a, "ref")?,
            positive(field(a, "cents")?)?,
            field(a, "state")?,
        )
    } else {
        (None, "", 0, "")
    };
    let same = with(d.store(), |c| {
        c.execute(
            "UPDATE bank.receiving_accounts SET book_id=$2::text::uuid,last_mark=$4
            WHERE user_id=$1 AND (book_id IS NULL OR book_id=$2::text::uuid) AND last_seq=$3
            AND (last_mark IS NULL OR last_mark=$4)
            AND ($3=0 OR EXISTS (SELECT 1 FROM bank.arrivals a
                WHERE a.user_id=$1 AND a.seq=$3 AND a.bank_id=$5 AND a.cents=$6
                AND CASE WHEN a.stage='credited' THEN 'matched'
                         WHEN a.stage='review' THEN 'recalled' ELSE a.stage END=$7))",
            &[&user, &book, &after, &stamp, &id, &cents, &status],
        )
        .map_err(|e| pg(&e))
    })?;
    if same != 1 {
        return Err(unavailable());
    }
    let Some(Json::Array(events)) = result.get("events") else {
        return Err(unavailable());
    };
    for event in events {
        if super::positive_ms(field(event, "seq")?)? > head {
            return Err(unavailable());
        }
        let observed = d.t.custody.observe(user);
        let next = with_lock(d.store(), "bank-incoming", user, || {
            let current = with(d.store(), |c| {
                c.query_one("SELECT last_seq FROM bank.receiving_accounts WHERE user_id=$1 AND owner=$2::text::uuid AND account=$3 AND reference=$4", &[&user,&row.get::<_,String>(0),&row.get::<_,String>(1),&row.get::<_,String>(2)]).map(|r|r.get::<_,i64>(0)).map_err(|e|pg(&e))
            })?;
            if current != after {
                return Ok(None);
            }
            apply(d, &observed, user, after, event).map(Some)
        })?;
        let Some(next) = next else {
            return Ok(());
        };
        after = next;
    }
    Ok(())
}
pub(super) fn run(bank: &Bank, d: &Deps<'_>) -> Result<(), Refusal> {
    let rows = with(d.store(), |c| {
        c.query("SELECT user_id FROM bank.receiving_accounts WHERE account IS NOT NULL AND retry_ms<=$1 ORDER BY retry_ms,owner LIMIT 16",&[&d.now().0]).map_err(|e|pg(&e))
    })?;
    let mut result = Ok(());
    for row in rows {
        if let Err(e) = sync(bank, d, row.get(0)) {
            result = Err(e)
        }
    }
    result
}

//! Each plan has one calendar cursor. It moves in the transaction that writes
//! the next ordinary bank order. No reservation or rail call precedes commit.
use super::{
    Ctx, Deps, Json, Refusal, in_tx, invalid, orders, pg, refuse, text, unavailable, with,
};
use crate::locks::with_lock;
use postgres::Transaction;

fn conflict() -> Refusal {
    refuse(
        "bank.partner_move_conflict",
        "Check the existing bill first.",
    )
}

pub(super) fn start(
    tx: &mut Transaction<'_>,
    plan: &str,
    zone: &str,
    next: i64,
) -> Result<(), Refusal> {
    if zone != "UTC"
        && (!zone.contains('/') || zone.starts_with("posix/") || zone.starts_with("right/"))
    {
        return Err(invalid());
    }
    let valid = tx
        .query_opt("SELECT 1 FROM pg_timezone_names WHERE name=$1", &[&zone])
        .map_err(|e| pg(&e))?;
    if valid.is_none() {
        return Err(invalid());
    }
    let row = tx.query_one("UPDATE bank.bank_plans SET monthly_zone=$2,
        monthly_start=timezone($2::text,timestamptz 'epoch'+first_ms*interval '1 millisecond'),monthly_due_ms=first_ms
        WHERE id=$1::text::uuid RETURNING bank.monthly_due(monthly_start,monthly_zone,1)",
        &[&plan,&zone]).map_err(|e| if e.code()==Some(&postgres::error::SqlState::UNIQUE_VIOLATION){ conflict() } else { pg(&e) })?;
    if row.get::<_, i64>(0) != next {
        return Err(invalid());
    }
    Ok(())
}

// Lock the plan first, then read its latest committed occurrence. The next key
// belongs to (plan, occurrence), never to the month a worker's clock shows.
fn extend(
    tx: &mut Transaction<'_>,
    plan: &str,
    now: i64,
    skip: Option<&str>,
) -> Result<(), Refusal> {
    if tx.query_opt("SELECT 1 FROM bank.bank_plans WHERE id=$1::text::uuid AND monthly_zone IS NOT NULL AND NOT monthly_stopped FOR UPDATE", &[&plan]).map_err(|e|pg(&e))?.is_none() { return Ok(()); }
    let last = tx.query_one("SELECT o.id::text,o.due_ms,o.occurrence::int8+1,bank.monthly_due(p.monthly_start,p.monthly_zone,o.occurrence::integer+1),
        p.user_id,p.payee::text,p.minor FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan
        WHERE o.plan=$1::text::uuid ORDER BY o.occurrence DESC LIMIT 1", &[&plan]).map_err(|e|pg(&e))?;
    let prior: i64 = last.get(1);
    if skip.map_or(prior > now, |id| id != last.get::<_, &str>(0)) {
        return Ok(());
    }
    let n: i64 = last.get(2);
    let due: i64 = last.get(3);
    let user: &str = last.get(4);
    let payee: &str = last.get(5);
    let minor: i64 = last.get(6);
    let scope = format!("dated-recipient:{user}:{payee}:{minor}");
    tx.execute("SELECT pg_advisory_xact_lock(hashtext($1))", &[&scope])
        .map_err(|e| pg(&e))?;
    // A separate transfer may already cover this month. Never infer another
    // confirmation for a nearby duplicate from the original monthly consent.
    let duplicate = tx
        .query_opt(
            "SELECT 1 FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan
        WHERE p.user_id=$1 AND p.payee=$2::text::uuid AND p.minor=$3
        AND o.due_ms BETWEEN $4::bigint-60000 AND $4::bigint+60000
        AND o.stage NOT IN ('cancelled','returned','stopped') LIMIT 1",
            &[&user, &payee, &minor, &due],
        )
        .map_err(|e| pg(&e))?;
    let stage = if duplicate.is_some() {
        "cancelled"
    } else {
        "waiting"
    };
    let id = service_kit::approvals::random_uuid().map_err(|_| unavailable())?;
    let wrote = tx.execute("INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee,set_up_at,told,rang,notice,wait_from,heard_at,second,sure)
        SELECT $1::text::uuid,p.user_id,p.bill_label,p.debit::numeric/100,timestamptz 'epoch'+$3::bigint*interval '1 millisecond',
            $4,now(),true,b.payee,b.set_up_at,true,b.rang,b.notice,b.wait_from,b.heard_at,b.second,b.sure
        FROM bank.bank_plans p JOIN bank.dated_bills b ON b.id=p.id AND b.user_id=p.user_id
        JOIN bank.test_payees t ON t.id=p.payee AND t.user_id=p.user_id AND t.token=b.payee
        WHERE p.id=$2::text::uuid AND t.currency='USD' AND b.amount=p.debit::numeric/100",
        &[&id,&plan,&due,&stage]).map_err(|e|pg(&e))?;
    if wrote != 1 {
        return Err(invalid());
    }
    tx.execute(
        "INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,stage)
        VALUES($1::text::uuid,$2::text::uuid,$3::bigint::smallint,$4,$5,$6)",
        &[&id, &plan, &n, &due, &prior, &stage],
    )
    .map_err(|e| pg(&e))?;
    tx.execute(
        "UPDATE bank.bank_plans SET monthly_due_ms=$2 WHERE id=$1::text::uuid",
        &[&plan, &due],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

pub(super) fn advance(d: &Deps<'_>) -> Result<(), Refusal> {
    if !d.can_pay_monthly() {
        return Ok(());
    }
    let now = d.now().0;
    let plans = with(d.store(), |c| {
        c.query(
            "SELECT id::text FROM bank.bank_plans WHERE monthly_zone IS NOT NULL
        AND NOT monthly_stopped AND monthly_due_ms<=$1 ORDER BY monthly_due_ms,id LIMIT 16",
            &[&now],
        )
        .map_err(|e| pg(&e))
    })?;
    let mut result = Ok(());
    for row in plans {
        let plan: &str = row.get(0);
        result = result.and(in_tx(d.store(), |tx| extend(tx, plan, now, None)));
    }
    result
}

pub(super) fn cancel(
    bank: Option<&super::Bank>,
    d: &Deps<'_>,
    user: &str,
    ctx: &Ctx<'_>,
) -> Option<Result<Json, Refusal>> {
    let skip = ctx.input.get("skip").as_str().map(str::to_ascii_lowercase);
    // A skip also starts the next month. Stopping the whole plan remains available.
    if skip.is_some() && !d.monthly_bills {
        return Some(Err(unavailable()));
    }
    let plan = text(
        &ctx.input,
        if skip.is_some() { "monthlyPlan" } else { "id" },
    )
    .to_ascii_lowercase();
    let found = with(d.store(), |c| {
        c.query_opt("SELECT 1 FROM bank.bank_plans WHERE id=$1::text::uuid AND user_id=$2 AND monthly_zone IS NOT NULL", &[&plan,&user]).map_err(|e|pg(&e))
    });
    match found {
        Err(e) => Some(Err(e)),
        Ok(None) if skip.is_some() => Some(Err(invalid())),
        Ok(None) => None,
        Ok(Some(_)) => Some(stop(bank, d, user, &plan, skip.as_deref())),
    }
}

fn stop(
    bank: Option<&super::Bank>,
    d: &Deps<'_>,
    user: &str,
    plan: &str,
    skip: Option<&str>,
) -> Result<Json, Refusal> {
    let pending = with_lock(d.store(), "bank-pay", plan, || {
        in_tx(d.store(), |tx| {
            tx.query_one("SELECT 1 FROM bank.bank_plans WHERE id=$1::text::uuid AND user_id=$2 AND monthly_zone IS NOT NULL FOR UPDATE", &[&plan,&user]).map_err(|e|pg(&e))?;
            if let Some(id) = skip {
                let row=tx.query_opt("SELECT o.stage,b.sent_at IS NOT NULL FROM bank.bank_orders o JOIN bank.dated_bills b ON b.id=o.id
                WHERE o.plan=$1::text::uuid AND o.id=$2::text::uuid", &[&plan,&id]).map_err(|e|pg(&e))?.ok_or_else(invalid)?;
                match row.get::<_, &str>(0) {
                    "cancelled" => return Ok(vec![]),
                    "waiting" | "reserved" | "cancelling" if !row.get::<_, bool>(1) => (),
                    _ => return Err(conflict()),
                }
            } else {
                tx.execute(
                    "UPDATE bank.bank_plans SET monthly_stopped=true WHERE id=$1::text::uuid",
                    &[&plan],
                )
                .map_err(|e| pg(&e))?;
            }
            let rows=tx.query("WITH pending AS (
            UPDATE bank.bank_orders SET stage='cancelling',retry_ms=0
            WHERE plan=$1::text::uuid AND ($2::text IS NULL OR id=$2::text::uuid)
            AND stage IN ('waiting','reserved','cancelling')
            AND EXISTS (SELECT 1 FROM bank.dated_bills b WHERE b.id=bank_orders.id AND b.sent_at IS NULL)
            RETURNING id,occurrence)
            UPDATE bank.dated_bills b SET stage='cancelling' FROM pending p WHERE b.id=p.id RETURNING p.occurrence::int8",
            &[&plan,&skip]).map_err(|e|pg(&e))?;
            if skip.is_some() {
                extend(tx, plan, d.now().0, skip)?;
            }
            Ok(rows)
        })
    })?;
    // The stop already stands. Try to return reserved money locally. The
    // worker reconciles any handoff that still needs the remote bank.
    for row in pending {
        let _release = orders::process(bank, d, user, plan, row.get(0));
    }
    orders::list(d, user)
}

//! Payment groups, their expenses, balances and settling up (J-pay-07 #4 to #6, PP-send-request-16 and -17).
//!
//! A group, its members and its expenses are svc-bank's own bookkeeping (`bank.pay_groups`,
//! `bank.pay_group_members`, `bank.pay_group_expenses`, `bank.pay_group_expense_parts`); none of it is money held.
//! Each membership change and each expense locks the group's row first, so a member never leaves while an expense
//! that names them is being written. Only a current member reads or changes a group; to anyone else it does not exist.
//!
//! Settling up moves money only through `transfers.toUser`. A settlement is a posted person-to-person send between two
//! of the group's members (current or past), in the group's asset, carrying the reference `group:<group id>`. The group
//! reads those sends from `bank.personal_transfers`, the send path's own record, and keeps no copy: a send that never
//! posted counts nothing, and one that posted counts once, whatever crashed around it.

use std::collections::BTreeMap;

use postgres::GenericClient;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::schema::Value;
use service_kit::time::Instant;

use super::netting::{self, Expense, Settlement};
use super::split::{self, Ask, Mode};
use super::{amount_of, asks, handle_for, opt, terms, text};
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{at, in_tx, pg, with};
use crate::transfers::Deps;
use crate::transfers::requests;

pub const NOT_FOUND: &str = "bank.pay_group_not_found";
pub const NAME_INVALID: &str = "bank.pay_group_name_invalid";
pub const CONFLICT: &str = "bank.pay_group_conflict";
pub const NOT_MEMBER: &str = "bank.pay_group_not_member";
pub const FULL: &str = "bank.pay_group_full";
pub const BALANCE_OPEN: &str = "bank.pay_group_balance_open";
pub const EXPENSE_CONFLICT: &str = "bank.pay_group_expense_conflict";

const NAME_MAX: usize = 60;

/// The reference a settling send carries, which is how the group knows the send is for it.
pub fn reference(group_id: &str) -> String {
    format!("group:{group_id}")
}

/// The transfer id the plan names for the `n`th send from one member to another in a group: a business key, the same
/// on every retry until that send posts.
pub fn settle_transfer_id(group_id: &str, from_ordinal: i32, to_ordinal: i32, n: i64) -> String {
    format!("gs:{group_id}:{from_ordinal}:{to_ordinal}:{n}")
}

fn plain_name(name: &str) -> Result<String, Refusal> {
    let n = name.trim();
    let count = n.chars().count();
    if count == 0 || count > NAME_MAX || n.chars().any(char::is_control) {
        return Err(refuse(
            NAME_INVALID,
            format!("A group's name is plain text of 1 to {NAME_MAX} characters ({NAME_INVALID})"),
        ));
    }
    Ok(n.to_owned())
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct GroupRow {
    id: String,
    name: String,
    asset_id: String,
    created_by: String,
    created_at: Instant,
}

const COLS: &str = "g.id::text, g.name, g.asset_id, g.created_by, floor(extract(epoch from g.created_at) * 1000)::int8";

fn group_row(r: &postgres::Row) -> Result<GroupRow, Refusal> {
    let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
    Ok(GroupRow {
        id: s(0)?,
        name: s(1)?,
        asset_id: s(2)?,
        created_by: s(3)?,
        created_at: Instant(r.try_get::<_, i64>(4).map_err(|e| pg(&e))?),
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct MemberRow {
    user_id: String,
    handle: Option<String>,
    ordinal: i32,
    added_at: Instant,
    left: bool,
}

fn not_found(id: &str) -> Refusal {
    refuse(NOT_FOUND, format!("Group {id} not found ({NOT_FOUND})"))
}

/// The group, if `actor` is one of its current members; otherwise it does not exist for them.
fn as_member(
    c: &mut impl GenericClient,
    id: &str,
    actor: &str,
    lock: bool,
) -> Result<GroupRow, Refusal> {
    if !service_kit::tokens::is_guid(id) {
        return Err(not_found(id));
    }
    let rows = c
        .query(
            &format!(
                "SELECT {COLS} FROM bank.pay_groups g WHERE g.id = $1::text::uuid AND EXISTS ( \
                 SELECT 1 FROM bank.pay_group_members m WHERE m.group_id = g.id AND m.user_id = $2 AND m.left_at IS NULL){}",
                if lock { " FOR UPDATE OF g" } else { "" }
            ),
            &[&id, &actor],
        )
        .map_err(|e| pg(&e))?;
    rows.first()
        .map(group_row)
        .transpose()?
        .ok_or_else(|| not_found(id))
}

fn members_of(c: &mut impl GenericClient, group_id: &str) -> Result<Vec<MemberRow>, Refusal> {
    let rows = c
        .query(
            "SELECT user_id, handle, ordinal, floor(extract(epoch from added_at) * 1000)::int8, left_at IS NOT NULL \
             FROM bank.pay_group_members WHERE group_id = $1::text::uuid ORDER BY ordinal",
            &[&group_id],
        )
        .map_err(|e| pg(&e))?;
    rows.iter()
        .map(|r| {
            Ok(MemberRow {
                user_id: r.try_get(0).map_err(|e| pg(&e))?,
                handle: r.try_get(1).map_err(|e| pg(&e))?,
                ordinal: r.try_get(2).map_err(|e| pg(&e))?,
                added_at: Instant(r.try_get::<_, i64>(3).map_err(|e| pg(&e))?),
                left: r.try_get(4).map_err(|e| pg(&e))?,
            })
        })
        .collect()
}

fn group_view(g: &GroupRow, members: &[MemberRow]) -> Json {
    let member = |m: &MemberRow| {
        Json::obj([
            ("userId", Json::str(m.user_id.clone())),
            ("handle", opt(m.handle.as_ref())),
            ("joinedAt", Json::str(m.added_at.iso())),
            ("left", Json::Bool(m.left)),
        ])
    };
    Json::obj([
        ("groupId", Json::str(g.id.clone())),
        ("name", Json::str(g.name.clone())),
        ("assetId", Json::str(g.asset_id.clone())),
        ("createdBy", Json::str(g.created_by.clone())),
        ("createdAt", Json::str(g.created_at.iso())),
        ("members", Json::Array(members.iter().map(member).collect())),
    ])
}

fn view_of(c: &mut impl GenericClient, g: &GroupRow) -> Result<Json, Refusal> {
    let members = members_of(c, &g.id)?;
    Ok(group_view(g, &members))
}

fn others(actor: &str, ids: &[String]) -> Vec<String> {
    let mut seen = std::collections::BTreeSet::new();
    ids.iter()
        .filter(|id| id.as_str() != actor && seen.insert(id.as_str()))
        .cloned()
        .collect()
}

pub struct NewGroup<'a> {
    pub actor: &'a str,
    pub idempotency_key: &'a str,
    pub name: &'a str,
    pub asset_id: &'a str,
    pub member_user_ids: Vec<String>,
}

fn by_key(c: &mut impl GenericClient, actor: &str, key: &str) -> Result<Option<GroupRow>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {COLS} FROM bank.pay_groups g WHERE g.created_by = $1 AND g.idempotency_key = $2"
            ),
            &[&actor, &key],
        )
        .map_err(|e| pg(&e))?;
    rows.first().map(group_row).transpose()
}

fn replay(d: &Deps<'_>, g: &NewGroup<'_>, name: &str) -> Result<Option<Json>, Refusal> {
    let Some(prior) = with(d.store, |c| by_key(c, g.actor, g.idempotency_key))? else {
        return Ok(None);
    };
    if prior.name != name || prior.asset_id != g.asset_id {
        return Err(refuse(
            CONFLICT,
            format!(
                "Group key {} was already used on different terms ({CONFLICT})",
                g.idempotency_key
            ),
        ));
    }
    with(d.store, |c| view_of(c, &prior)).map(Some)
}

pub fn create(d: &Deps<'_>, g: &NewGroup<'_>) -> Result<Json, Refusal> {
    let name = plain_name(g.name)?;
    if let Some(prior) = replay(d, g, &name)? {
        return Ok(prior);
    }
    let invited = others(g.actor, &g.member_user_ids);
    let t = with(d.store, |c| terms(c, g.asset_id))?;
    t.allow_people(invited.len().saturating_add(1))?;
    let mut people = vec![(g.actor.to_owned(), handle_for(d, g.actor)?)];
    for id in &invited {
        people.push((id.clone(), handle_for(d, id)?));
    }
    let made = in_tx(d.store, |tx| {
        let inserted = tx
            .query(
                &format!(
                    "INSERT INTO bank.pay_groups AS g (idempotency_key, created_by, name, asset_id, created_at) \
                     VALUES ($1, $2, $3, $4, {}) ON CONFLICT (created_by, idempotency_key) DO NOTHING RETURNING {COLS}",
                    at("$5")
                ),
                &[&g.idempotency_key, &g.actor, &name, &g.asset_id, &d.now.0],
            )
            .map_err(|e| pg(&e))?;
        let Some(row) = inserted.first().map(group_row).transpose()? else {
            return Ok(None);
        };
        for (i, (user, handle)) in people.iter().enumerate() {
            let ordinal = i32::try_from(i).map_err(|e| Refusal::Other(e.to_string()))?;
            tx.execute(
                &format!(
                    "INSERT INTO bank.pay_group_members (group_id, user_id, handle, ordinal, added_by, added_at) \
                     VALUES ($1::text::uuid, $2, $3, $4, $5, {})",
                    at("$6")
                ),
                &[&row.id, user, handle, &ordinal, &g.actor, &d.now.0],
            )
            .map_err(|e| pg(&e))?;
        }
        Ok(Some(row))
    })?;
    match made {
        Some(row) => with(d.store, |c| view_of(c, &row)),
        None => replay(d, g, &name)?
            .ok_or_else(|| Refusal::Other("a group vanished after insert".to_owned())),
    }
}

pub fn get(d: &Deps<'_>, actor: &str, id: &str) -> Result<Json, Refusal> {
    with(d.store, |c| {
        let g = as_member(c, id, actor, false)?;
        view_of(c, &g)
    })
}

pub fn list(d: &Deps<'_>, actor: &str, limit: i64) -> Result<Json, Refusal> {
    with(d.store, |c| {
        let rows = c
            .query(
                &format!(
                    "SELECT {COLS} FROM bank.pay_groups g JOIN bank.pay_group_members m ON m.group_id = g.id \
                     WHERE m.user_id = $1 AND m.left_at IS NULL ORDER BY g.created_at DESC, g.id LIMIT $2"
                ),
                &[&actor, &limit],
            )
            .map_err(|e| pg(&e))?;
        let mut out = Vec::with_capacity(rows.len());
        for r in &rows {
            let g = group_row(r)?;
            out.push(view_of(c, &g)?);
        }
        Ok(Json::obj([("groups", Json::Array(out))]))
    })
}

pub fn add_members(d: &Deps<'_>, actor: &str, id: &str, ids: &[String]) -> Result<Json, Refusal> {
    let (g, members) = with(d.store, |c| {
        let g = as_member(c, id, actor, false)?;
        let members = members_of(c, &g.id)?;
        Ok((g, members))
    })?;
    let current = |u: &str| members.iter().any(|m| m.user_id == u && !m.left);
    let joining: Vec<String> = others(actor, ids)
        .into_iter()
        .filter(|u| !current(u))
        .collect();
    if joining.is_empty() {
        return with(d.store, |c| view_of(c, &g));
    }
    let t = with(d.store, |c| terms(c, &g.asset_id))?;
    let mut handles = Vec::with_capacity(joining.len());
    for u in &joining {
        handles.push(handle_for(d, u)?);
    }
    in_tx(d.store, |tx| {
        let g = as_member(tx, id, actor, true)?;
        let members = members_of(tx, &g.id)?;
        let staying = members.iter().filter(|m| !m.left).count();
        let new: Vec<_> = joining
            .iter()
            .zip(&handles)
            .filter(|(u, _)| !members.iter().any(|m| &m.user_id == *u && !m.left))
            .collect();
        t.allow_people(staying.saturating_add(new.len()))
            .map_err(|_| full(t.max_people))?;
        let mut next = members.iter().map(|m| m.ordinal).max().unwrap_or(-1);
        for (user, handle) in new {
            if members.iter().any(|m| &m.user_id == user) {
                tx.execute(
                    &format!(
                        "UPDATE bank.pay_group_members SET left_at = NULL, handle = $3, added_by = $4, added_at = {} \
                         WHERE group_id = $1::text::uuid AND user_id = $2",
                        at("$5")
                    ),
                    &[&g.id, user, handle, &actor, &d.now.0],
                )
                .map_err(|e| pg(&e))?;
                continue;
            }
            next = next.checked_add(1).ok_or_else(|| full(t.max_people))?;
            tx.execute(
                &format!(
                    "INSERT INTO bank.pay_group_members (group_id, user_id, handle, ordinal, added_by, added_at) \
                     VALUES ($1::text::uuid, $2, $3, $4, $5, {})",
                    at("$6")
                ),
                &[&g.id, user, handle, &next, &actor, &d.now.0],
            )
            .map_err(|e| pg(&e))?;
        }
        view_of(tx, &g)
    })
}

fn full(max: i64) -> Refusal {
    refuse(FULL, format!("A group has at most {max} members ({FULL})"))
}

/// Everything a group's balances are made of: its members (current and past), its expenses, and the posted sends
/// between members that carry its reference.
struct Book {
    members: Vec<MemberRow>,
    expenses: Vec<Expense>,
    settlements: Vec<Settlement>,
}

fn book(c: &mut impl GenericClient, g: &GroupRow) -> Result<Book, Refusal> {
    let members = members_of(c, &g.id)?;
    let rows = c
        .query(
            "SELECT e.id::text, e.paid_by, e.amount::text, p.user_id, p.amount::text \
             FROM bank.pay_group_expenses e JOIN bank.pay_group_expense_parts p ON p.expense_id = e.id \
             WHERE e.group_id = $1::text::uuid ORDER BY e.created_at, e.id, p.position",
            &[&g.id],
        )
        .map_err(|e| pg(&e))?;
    let mut expenses: Vec<(String, Expense)> = Vec::new();
    for r in &rows {
        let id: String = r.try_get(0).map_err(|e| pg(&e))?;
        let part = (
            r.try_get::<_, String>(3).map_err(|e| pg(&e))?,
            amount_of(r, 4)?,
        );
        match expenses.last_mut() {
            Some((last, e)) if *last == id => e.parts.push(part),
            _ => expenses.push((
                id,
                Expense {
                    paid_by: r.try_get(1).map_err(|e| pg(&e))?,
                    amount: amount_of(r, 2)?,
                    parts: vec![part],
                },
            )),
        }
    }
    let ids: Vec<String> = members.iter().map(|m| m.user_id.clone()).collect();
    let sent = c
        .query(
            "SELECT from_user_id, to_user_id, amount::text FROM bank.personal_transfers \
             WHERE reference = $1 AND status = 'posted' AND asset_id = $2 \
             AND from_user_id = ANY($3::text[]) AND to_user_id = ANY($3::text[]) AND from_user_id <> to_user_id \
             ORDER BY created_at, transfer_id",
            &[&reference(&g.id), &g.asset_id, &ids],
        )
        .map_err(|e| pg(&e))?;
    let settlements = sent
        .iter()
        .map(|r| {
            Ok(Settlement {
                from: r.try_get(0).map_err(|e| pg(&e))?,
                to: r.try_get(1).map_err(|e| pg(&e))?,
                amount: amount_of(r, 2)?,
            })
        })
        .collect::<Result<Vec<_>, Refusal>>()?;
    Ok(Book {
        members,
        expenses: expenses.into_iter().map(|(_, e)| e).collect(),
        settlements,
    })
}

fn out_of_range() -> Refusal {
    Refusal::Other("a group balance past the range of money".to_owned())
}

/// Each member's position, and the balance it comes to.
type Balances = (
    BTreeMap<String, netting::Position>,
    BTreeMap<String, Amount>,
);

fn balances_of(b: &Book) -> Result<Balances, Refusal> {
    let ids: Vec<String> = b.members.iter().map(|m| m.user_id.clone()).collect();
    let positions =
        netting::positions(&ids, &b.expenses, &b.settlements).ok_or_else(out_of_range)?;
    let mut balances = BTreeMap::new();
    for (who, p) in &positions {
        balances.insert(who.clone(), p.balance().ok_or_else(out_of_range)?);
    }
    Ok((positions, balances))
}

pub fn leave(d: &Deps<'_>, actor: &str, id: &str) -> Result<Json, Refusal> {
    in_tx(d.store, |tx| {
        let g = as_member(tx, id, actor, true)?;
        let b = book(tx, &g)?;
        let (_, balances) = balances_of(&b)?;
        let mine = balances.get(actor).copied().unwrap_or(Amount::ZERO);
        if !mine.is_zero() {
            return Err(refuse(
                BALANCE_OPEN,
                format!(
                    "Settle your balance of {} before leaving the group ({BALANCE_OPEN})",
                    format_amount(mine)
                ),
            ));
        }
        tx.execute(
            &format!(
                "UPDATE bank.pay_group_members SET left_at = {} WHERE group_id = $1::text::uuid AND user_id = $2 \
                 AND left_at IS NULL",
                at("$3")
            ),
            &[&g.id, &actor, &d.now.0],
        )
        .map_err(|e| pg(&e))?;
        view_of(tx, &g)
    })
}

pub struct NewExpense<'a> {
    pub actor: &'a str,
    pub group_id: &'a str,
    pub idempotency_key: &'a str,
    pub paid_by: &'a str,
    pub amount: &'a str,
    pub mode: Mode,
    pub parts: Vec<Ask>,
    pub note: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ExpenseRow {
    id: String,
    paid_by: String,
    amount: Amount,
    mode: String,
    note: Option<String>,
    created_by: String,
    created_at: Instant,
    parts: Vec<(String, Amount)>,
}

const EXPENSE_COLS: &str = "e.id::text, e.paid_by, e.amount::text, e.mode, e.note, e.created_by, \
     floor(extract(epoch from e.created_at) * 1000)::int8";

fn expense_rows(
    c: &mut impl GenericClient,
    where_sql: &str,
    params: &[&(dyn postgres::types::ToSql + Sync)],
) -> Result<Vec<ExpenseRow>, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {EXPENSE_COLS} FROM bank.pay_group_expenses e WHERE {where_sql}"),
            params,
        )
        .map_err(|e| pg(&e))?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let id: String = r.try_get(0).map_err(|e| pg(&e))?;
        let parts = c
            .query(
                "SELECT user_id, amount::text FROM bank.pay_group_expense_parts \
                 WHERE expense_id = $1::text::uuid ORDER BY position",
                &[&id],
            )
            .map_err(|e| pg(&e))?
            .iter()
            .map(|p| {
                Ok((
                    p.try_get::<_, String>(0).map_err(|e| pg(&e))?,
                    amount_of(p, 1)?,
                ))
            })
            .collect::<Result<Vec<_>, Refusal>>()?;
        out.push(ExpenseRow {
            id,
            paid_by: r.try_get(1).map_err(|e| pg(&e))?,
            amount: amount_of(r, 2)?,
            mode: r.try_get(3).map_err(|e| pg(&e))?,
            note: r.try_get(4).map_err(|e| pg(&e))?,
            created_by: r.try_get(5).map_err(|e| pg(&e))?,
            created_at: Instant(r.try_get::<_, i64>(6).map_err(|e| pg(&e))?),
            parts,
        });
    }
    Ok(out)
}

fn expense_view(group_id: &str, e: &ExpenseRow) -> Json {
    Json::obj([
        ("expenseId", Json::str(e.id.clone())),
        ("groupId", Json::str(group_id.to_owned())),
        ("paidByUserId", Json::str(e.paid_by.clone())),
        ("amount", Json::str(format_amount(e.amount))),
        ("mode", Json::str(e.mode.clone())),
        ("note", opt(e.note.as_ref())),
        ("createdBy", Json::str(e.created_by.clone())),
        ("createdAt", Json::str(e.created_at.iso())),
        (
            "parts",
            Json::Array(
                e.parts
                    .iter()
                    .map(|(u, a)| {
                        Json::obj([
                            ("userId", Json::str(u.clone())),
                            ("amount", Json::str(format_amount(*a))),
                        ])
                    })
                    .collect(),
            ),
        ),
    ])
}

fn same_expense(
    e: &ExpenseRow,
    x: &NewExpense<'_>,
    total: Amount,
    note: Option<&str>,
    cut: &[(String, Amount)],
) -> bool {
    e.paid_by == x.paid_by
        && e.amount == total
        && e.mode == x.mode.name()
        && e.note.as_deref() == note
        && e.parts.as_slice() == cut
}

fn expense_by_key(
    c: &mut impl GenericClient,
    group_id: &str,
    key: &str,
) -> Result<Option<ExpenseRow>, Refusal> {
    Ok(expense_rows(
        c,
        "e.group_id = $1::text::uuid AND e.idempotency_key = $2",
        &[&group_id, &key],
    )?
    .into_iter()
    .next())
}

fn expense_conflict(key: &str) -> Refusal {
    refuse(
        EXPENSE_CONFLICT,
        format!("Expense key {key} was already used on different terms ({EXPENSE_CONFLICT})"),
    )
}

pub fn add_expense(d: &Deps<'_>, x: &NewExpense<'_>) -> Result<Json, Refusal> {
    let note = requests::plain_note(x.note)?;
    let g = with(d.store, |c| as_member(c, x.group_id, x.actor, false))?;
    let cut = split::cut(x.amount, x.mode, &x.parts)?;
    let total = cut
        .iter()
        .map(|(_, a)| *a)
        .try_fold(Amount::ZERO, Amount::checked_add)
        .ok_or_else(out_of_range)?;
    if let Some(prior) = with(d.store, |c| expense_by_key(c, &g.id, x.idempotency_key))? {
        if !same_expense(&prior, x, total, note.as_deref(), &cut) {
            return Err(expense_conflict(x.idempotency_key));
        }
        return Ok(expense_view(&g.id, &prior));
    }
    let t = with(d.store, |c| terms(c, &g.asset_id))?;
    t.allow_people(cut.len())?;
    t.allow_amount(total)?;
    let made = in_tx(d.store, |tx| {
        let g = as_member(tx, x.group_id, x.actor, true)?;
        let members = members_of(tx, &g.id)?;
        let current = |u: &str| members.iter().any(|m| m.user_id == u && !m.left);
        if !current(x.paid_by) || cut.iter().any(|(u, _)| !current(u)) {
            return Err(refuse(
                NOT_MEMBER,
                format!(
                    "Everyone in an expense, and whoever paid it, is a member of the group ({NOT_MEMBER})"
                ),
            ));
        }
        let inserted = tx
            .query(
                &format!(
                    "INSERT INTO bank.pay_group_expenses (group_id, idempotency_key, paid_by, amount, mode, note, \
                     created_by, created_at) VALUES ($1::text::uuid, $2, $3, $4::text::numeric, $5, $6, $7, {}) \
                     ON CONFLICT (group_id, idempotency_key) DO NOTHING RETURNING id::text",
                    at("$8")
                ),
                &[
                    &g.id,
                    &x.idempotency_key,
                    &x.paid_by,
                    &format_amount(total),
                    &x.mode.name(),
                    &note,
                    &x.actor,
                    &d.now.0,
                ],
            )
            .map_err(|e| pg(&e))?;
        let Some(r) = inserted.first() else {
            return Ok(false);
        };
        let id: String = r.try_get(0).map_err(|e| pg(&e))?;
        for (i, (user, amount)) in cut.iter().enumerate() {
            let position = i32::try_from(i).map_err(|e| Refusal::Other(e.to_string()))?;
            tx.execute(
                "INSERT INTO bank.pay_group_expense_parts (expense_id, position, user_id, amount) \
                 VALUES ($1::text::uuid, $2, $3, $4::text::numeric)",
                &[&id, &position, user, &format_amount(*amount)],
            )
            .map_err(|e| pg(&e))?;
        }
        Ok(true)
    })?;
    let saved = with(d.store, |c| expense_by_key(c, &g.id, x.idempotency_key))?
        .ok_or_else(|| Refusal::Other("an expense vanished after insert".to_owned()))?;
    if !made && !same_expense(&saved, x, total, note.as_deref(), &cut) {
        return Err(expense_conflict(x.idempotency_key));
    }
    Ok(expense_view(&g.id, &saved))
}

pub fn expenses(d: &Deps<'_>, actor: &str, id: &str, limit: i64) -> Result<Json, Refusal> {
    with(d.store, |c| {
        let g = as_member(c, id, actor, false)?;
        let rows = expense_rows(
            c,
            "e.group_id = $1::text::uuid ORDER BY e.created_at DESC, e.id LIMIT $2",
            &[&g.id, &limit],
        )?;
        Ok(Json::obj([(
            "expenses",
            Json::Array(rows.iter().map(|e| expense_view(&g.id, e)).collect()),
        )]))
    })
}

fn posted_with_prefix(c: &mut impl GenericClient, prefix: &str) -> Result<i64, Refusal> {
    let row = c
        .query_one(
            "SELECT count(*)::int8 FROM bank.personal_transfers WHERE transfer_id LIKE $1 AND status = 'posted'",
            &[&format!("{prefix}%")],
        )
        .map_err(|e| pg(&e))?;
    row.try_get(0).map_err(|e| pg(&e))
}

pub fn balances(d: &Deps<'_>, actor: &str, id: &str) -> Result<Json, Refusal> {
    with(d.store, |c| {
        let g = as_member(c, id, actor, false)?;
        let b = book(c, &g)?;
        let (positions, balances) = balances_of(&b)?;
        let sends = netting::plan(&balances).ok_or_else(out_of_range)?;
        let member = |u: &str| b.members.iter().find(|m| m.user_id == u);
        let handle = |u: &str| opt(member(u).and_then(|m| m.handle.as_ref()));
        let rows: Vec<Json> = b
            .members
            .iter()
            .map(|m| {
                let p = positions.get(&m.user_id).copied().unwrap_or_default();
                let bal = balances.get(&m.user_id).copied().unwrap_or(Amount::ZERO);
                Json::obj([
                    ("userId", Json::str(m.user_id.clone())),
                    ("handle", opt(m.handle.as_ref())),
                    ("left", Json::Bool(m.left)),
                    ("paid", Json::str(format_amount(p.paid))),
                    ("owed", Json::str(format_amount(p.owed))),
                    ("sent", Json::str(format_amount(p.sent))),
                    ("received", Json::str(format_amount(p.received))),
                    ("balance", Json::str(format_amount(bal))),
                ])
            })
            .collect();
        let plan: Vec<Json> = sends
            .iter()
            .map(|s| {
                Json::obj([
                    ("fromUserId", Json::str(s.from.clone())),
                    ("fromHandle", handle(&s.from)),
                    ("toUserId", Json::str(s.to.clone())),
                    ("toHandle", handle(&s.to)),
                    ("amount", Json::str(format_amount(s.amount))),
                ])
            })
            .collect();
        let mut mine = Vec::new();
        for s in sends.iter().filter(|s| s.from == actor) {
            let (Some(from), Some(to)) = (member(&s.from), member(&s.to)) else {
                continue;
            };
            let prefix = format!("gs:{}:{}:{}:", g.id, from.ordinal, to.ordinal);
            let n = posted_with_prefix(c, &prefix)?.saturating_add(1);
            mine.push(Json::obj([
                ("toUserId", Json::str(s.to.clone())),
                ("toHandle", handle(&s.to)),
                ("amount", Json::str(format_amount(s.amount))),
                ("reference", Json::str(reference(&g.id))),
                (
                    "transferId",
                    Json::str(settle_transfer_id(&g.id, from.ordinal, to.ordinal, n)),
                ),
            ]));
        }
        Ok(Json::obj([
            ("groupId", Json::str(g.id.clone())),
            ("assetId", Json::str(g.asset_id.clone())),
            ("settled", Json::Bool(sends.is_empty())),
            ("members", Json::Array(rows)),
            ("plan", Json::Array(plan)),
            ("mine", Json::Array(mine)),
        ]))
    })
}

fn ids(v: &Value) -> Vec<String> {
    v.as_array()
        .unwrap_or_default()
        .iter()
        .filter_map(|x| x.as_str().map(str::to_owned))
        .collect()
}

pub fn answer(
    d: &Deps<'_>,
    user: &str,
    path: &str,
    input: &Value,
) -> Option<Result<Json, Refusal>> {
    let id = text(input, "groupId");
    let limit = || input.get("limit").as_whole().unwrap_or(1);
    Some(match path {
        "paymentGroup.create" => create(
            d,
            &NewGroup {
                actor: user,
                idempotency_key: text(input, "idempotencyKey"),
                name: text(input, "name"),
                asset_id: text(input, "assetId"),
                member_user_ids: ids(input.get("memberUserIds")),
            },
        ),
        "paymentGroup.get" => get(d, user, id),
        "paymentGroup.list" => list(d, user, limit()),
        "paymentGroup.addMembers" => add_members(d, user, id, &ids(input.get("userIds"))),
        "paymentGroup.leave" => leave(d, user, id),
        "paymentGroup.expense.add" => Mode::parse(text(input, "mode")).and_then(|mode| {
            add_expense(
                d,
                &NewExpense {
                    actor: user,
                    group_id: id,
                    idempotency_key: text(input, "idempotencyKey"),
                    paid_by: text(input, "paidByUserId"),
                    amount: text(input, "amount"),
                    mode,
                    parts: asks(input.get("parts")),
                    note: input.get("note").as_str(),
                },
            )
        }),
        "paymentGroup.expense.list" => expenses(d, user, id, limit()),
        "paymentGroup.balances" => balances(d, user, id),
        _ => return None,
    })
}

use postgres::{GenericClient, Row};
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, js_trim};
use service_kit::time::Instant;

use super::policy::{self, Capability};
use crate::errors::Refusal;
use crate::global::{Sql, amount, get_s, get_t, ms};
use crate::partner::refuse;
use crate::spaces::space::{self, in_tx, owner_list_limit, with};
use crate::transfers::Deps;

fn account_cols(p: &str) -> String {
    format!(
        "{p}id::text, {p}name, {p}asset_id, {p}spend_threshold::text, {p}status, {}",
        ms(&format!("{p}created_at"))
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub asset_id: String,
    pub spend_threshold: Amount,
    pub status: String,
    pub created_at: Instant,
}

impl Account {
    fn from_row(r: &Row) -> Result<Account, Refusal> {
        Ok(Account {
            id: get_s(r, 0)?,
            name: get_s(r, 1)?,
            asset_id: get_s(r, 2)?,
            spend_threshold: amount(&get_s(r, 3)?)?,
            status: get_s(r, 4)?,
            created_at: get_t(r, 5)?.unwrap_or(Instant(0)),
        })
    }

    pub fn json(&self) -> Json {
        Json::obj([
            ("id", Json::str(self.id.clone())),
            ("name", Json::str(self.name.clone())),
            ("assetId", Json::str(self.asset_id.clone())),
            (
                "spendThreshold",
                Json::str(format_amount(self.spend_threshold)),
            ),
            ("status", Json::str(self.status.clone())),
            ("createdAt", Json::str(self.created_at.iso())),
        ])
    }
}

fn account_in(c: &mut impl GenericClient, id: &str) -> Result<Account, Refusal> {
    let rows = c.rows(
        &format!(
            "SELECT {} FROM bank.business_accounts WHERE id = $1::text::uuid",
            account_cols("")
        ),
        &[&id],
    )?;
    match rows.first() {
        Some(r) => Account::from_row(r),
        None => Err(refuse(
            "bank.business_not_found",
            format!("Business account {id} not found"),
        )),
    }
}

pub struct NewAccount<'a> {
    pub account_id: &'a str,
    pub name: &'a str,
    pub asset_id: &'a str,
    pub spend_threshold: Amount,
    pub creator_user_id: &'a str,
}

pub fn create_account(d: &Deps<'_>, ask: &NewAccount<'_>) -> Result<Account, Refusal> {
    if ask.account_id.is_empty() {
        return Err(refuse(
            "bank.business_request_id_required",
            "Business create needs a caller-stable account id",
        ));
    }
    if ask.spend_threshold <= Amount::ZERO {
        return Err(refuse(
            "bank.business_invalid_threshold",
            "Business spend threshold must be positive",
        ));
    }
    let name = js_trim(ask.name);
    if name.is_empty() {
        return Err(refuse(
            "bank.business_invalid_name",
            "Business account needs a name",
        ));
    }
    let threshold = format_amount(ask.spend_threshold);
    let account = in_tx(d.store, |tx| {
        let inserted = tx
            .rows(
                &format!(
                    "INSERT INTO bank.business_accounts (id, name, asset_id, spend_threshold, status, owner_user_id) \
                     VALUES ($1::text::uuid, $2, $3, $4::text::numeric, 'active', $5) \
                     ON CONFLICT DO NOTHING RETURNING {}",
                    account_cols("")
                ),
                &[&ask.account_id, &name, &ask.asset_id, &threshold, &ask.creator_user_id],
            )?;
        if let Some(r) = inserted.first() {
            let a = Account::from_row(r)?;
            tx.exec(
                "INSERT INTO bank.business_members (account_id, user_id, role) VALUES ($1::text::uuid, $2, 'admin')",
                &[&a.id, &ask.creator_user_id],
            )?;
            return Ok(a);
        }
        let existing = account_in(tx, ask.account_id)?;
        let role = tx
            .rows(
                "SELECT role::text FROM bank.business_members WHERE account_id = $1::text::uuid AND user_id = $2",
                &[&ask.account_id, &ask.creator_user_id],
            )?
            .first()
            .map(|r| get_s(r, 0))
            .transpose()?;
        let same_owner = role.as_deref() == Some("admin");
        let same_rules = existing.name == name
            && existing.asset_id == ask.asset_id
            && existing.spend_threshold == ask.spend_threshold;
        if !same_owner || !same_rules {
            return Err(refuse(
                "bank.business_conflict",
                "This business id is already in use on different terms (bank.business_conflict)",
            ));
        }
        Ok(existing)
    })?;
    with(d.store, |c| {
        space::ensure_primary(c, ask.creator_user_id, ask.asset_id)
    })?;
    Ok(account)
}

pub fn accounts_of(
    d: &Deps<'_>,
    user_id: &str,
    limit: Option<f64>,
) -> Result<Vec<Account>, Refusal> {
    let page = owner_list_limit(limit, "bank.business_list_limit_unset", "business.list")?;
    with(d.store, |c| {
        let rows = c
            .rows(
                &format!(
                    "SELECT {} FROM bank.business_accounts a JOIN bank.business_members m ON m.account_id = a.id \
                     WHERE m.user_id = $1 ORDER BY a.created_at DESC LIMIT $2",
                    account_cols("a.")
                ),
                &[&user_id, &page],
            )?;
        rows.iter().map(Account::from_row).collect()
    })
}

pub fn approver_eligibility(
    d: &Deps<'_>,
    account_id: &str,
    user_id: &str,
) -> Result<Json, Refusal> {
    with(d.store, |c| {
        let state = |s: &str| Json::obj([("state", Json::str(s))]);
        let rows = c.rows(
            "SELECT status FROM bank.business_accounts WHERE id = $1::text::uuid",
            &[&account_id],
        )?;
        let Some(a) = rows.first() else {
            return Ok(state("no_such_account"));
        };
        if get_s(a, 0)? != "active" {
            return Ok(state("account_closed"));
        }
        let rows = c
            .rows(
                "SELECT role::text FROM bank.business_members WHERE account_id = $1::text::uuid AND user_id = $2",
                &[&account_id, &user_id],
            )?;
        let Some(m) = rows.first() else {
            return Ok(state("not_a_member"));
        };
        let role = get_s(m, 0)?;
        let st = if policy::ROLES.contains(&role.as_str())
            && policy::role_can(&role, Capability::Approve)
        {
            "eligible"
        } else {
            "role_cannot_approve"
        };
        Ok(Json::obj([
            ("state", Json::str(st)),
            ("role", Json::str(role)),
        ]))
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
}

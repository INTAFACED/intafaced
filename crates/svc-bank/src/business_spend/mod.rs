pub mod bills;
pub mod books;
pub mod cards;
pub mod router;

use crate::business_team::service as team;
use crate::errors::Refusal;
use crate::partner::custody::Held;
use crate::spaces::space::with;
use crate::transfers::Deps;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub asset_id: String,
    pub status: String,
}

pub struct Seat<'a> {
    pub account: Account,
    pub partner: Option<Held<'a>>,
    pub permissions: Vec<&'static str>,
}

impl Seat<'_> {
    pub fn holds(&self, permission: &str) -> bool {
        self.permissions.contains(&permission)
    }
}

pub fn seat<'a>(d: &Deps<'a>, account_id: &str, user_id: &str) -> Result<Seat<'a>, Refusal> {
    let s = with(d.store, |c| team::seat(c, account_id, user_id))?;
    Ok(Seat {
        partner: team::partner_of(d, &s),
        account: Account {
            id: s.account_id,
            name: s.name,
            asset_id: s.asset_id,
            status: s.status,
        },
        permissions: s.permissions,
    })
}

pub fn approver_pool(
    d: &Deps<'_>,
    account_id: &str,
    exclude: &str,
) -> Result<Vec<String>, Refusal> {
    with(d.store, |c| team::approver_pool(c, account_id, exclude))
}

pub fn rule_list(d: &Deps<'_>, account_id: &str) -> Result<Vec<team::TeamRule>, Refusal> {
    with(d.store, |c| team::rule_list(c, account_id))
}

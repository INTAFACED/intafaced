//! Split a bill with friends and settle up the group (J-pay-07): PP-send-request-15, -16 and -17.
//!
//! - **A bill split** (`billSplit.*`) cuts one bill, or one of the person's own past purchases, into parts
//!   (`split::cut`), and asks each other person for their part with a payment request made through
//!   `transfers::requests::create`, exactly as `personalRequest.create` makes one. Each request is paid the usual way,
//!   through `transfers.toUser` with its `requestId`.
//! - **A payment group** (`paymentGroup.*`) keeps its members and expenses in svc-bank's own tables. Only a current
//!   member reads or changes a group; anyone else is told it does not exist.
//! - **Settling up** reads the group's balances and the plan that squares them (`netting`). Nothing here moves money:
//!   a member settles by sending through `transfers.toUser`, with the reference `group:<group id>` and the transfer id
//!   the plan names, and the group counts every posted send between two of its members that carries that reference.
//!   A send that crashed before it posted counts nothing and strands nothing: it is still the sender's money.
//!
//! The owner's limits (the most people in one split or group, the largest bill or expense) are one row per asset in
//! `bank.split_pay_terms`. Without that row every call that needs it refuses `bank.split_terms_unset`; nothing is
//! invented. Members are named by user id and shown by the pay handle identity holds for them, through the same
//! handle lookup payment requests use; a person without a handle cannot be added.

pub mod bills;
pub mod groups;
pub mod netting;
pub mod split;

use postgres::GenericClient;
use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use service_kit::schema::Value;

use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::pg;
use crate::transfers::Deps;
use crate::transfers::ports::HandleUnavailable;

pub const TERMS_UNSET: &str = "bank.split_terms_unset";
pub const TOO_MANY_PEOPLE: &str = "bank.split_too_many_people";
pub const OVER_LIMIT: &str = "bank.split_over_limit";
pub const PERSON_UNKNOWN: &str = "bank.split_person_unknown";

/// The owner's limits for splits and groups in one asset (`bank.split_pay_terms`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Terms {
    pub max_people: i64,
    pub max_amount: Amount,
}

pub fn terms(c: &mut impl GenericClient, asset_id: &str) -> Result<Terms, Refusal> {
    let rows = c
        .query(
            "SELECT max_people::int8, max_amount::text FROM bank.split_pay_terms WHERE asset_id = $1",
            &[&asset_id],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Err(refuse(
            TERMS_UNSET,
            format!(
                "No limit on people or amount is published for splitting {asset_id} ({TERMS_UNSET})"
            ),
        ));
    };
    Ok(Terms {
        max_people: r.try_get::<_, i64>(0).map_err(|e| pg(&e))?,
        max_amount: parse_amount(&r.try_get::<_, String>(1).map_err(|e| pg(&e))?)
            .map_err(Refusal::Other)?,
    })
}

impl Terms {
    pub fn allow_people(&self, n: usize) -> Result<(), Refusal> {
        if i64::try_from(n).is_ok_and(|n| n <= self.max_people) {
            return Ok(());
        }
        Err(refuse(
            TOO_MANY_PEOPLE,
            format!(
                "At most {} people can share one bill or group ({TOO_MANY_PEOPLE})",
                self.max_people
            ),
        ))
    }

    pub fn allow_amount(&self, amount: Amount) -> Result<(), Refusal> {
        if amount <= self.max_amount {
            return Ok(());
        }
        Err(refuse(
            OVER_LIMIT,
            format!(
                "One bill or expense is at most {} ({OVER_LIMIT})",
                service_kit::money::format_amount(self.max_amount)
            ),
        ))
    }
}

/// The pay handle identity holds for a person, through the handle lookup payment requests use.
pub fn handle_for(d: &Deps<'_>, user_id: &str) -> Result<String, Refusal> {
    let Some(port) = d.w.handles.as_deref() else {
        return Err(refuse(
            "bank.party_handles_unset",
            "IDENTITY_URL is unset, so nobody can be named in a split or group (bank.party_handles_unset)",
        ));
    };
    let found = port.handle_of(user_id).map_err(|_: HandleUnavailable| {
        refuse(
            "bank.party_handles_unavailable",
            "Identity did not answer a handle lookup; nothing was changed (bank.party_handles_unavailable)",
        )
    })?;
    found.ok_or_else(|| {
        refuse(
            PERSON_UNKNOWN,
            format!(
                "A person named has no pay handle, so they cannot share a bill ({PERSON_UNKNOWN})"
            ),
        )
    })
}

pub(crate) fn opt(s: Option<&String>) -> Json {
    s.map_or(Json::Null, |v| Json::str(v.clone()))
}

pub(crate) fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

pub(crate) fn asks(v: &Value) -> Vec<split::Ask> {
    v.as_array()
        .unwrap_or_default()
        .iter()
        .map(|p| split::Ask {
            user_id: text(p, "userId").to_owned(),
            amount: p.get("amount").as_str().map(str::to_owned),
        })
        .collect()
}

pub(crate) fn amount_of(row: &postgres::Row, i: usize) -> Result<Amount, Refusal> {
    parse_amount(&row.try_get::<_, String>(i).map_err(|e| pg(&e))?).map_err(Refusal::Other)
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let path = ctx.call.path;
    if !path.starts_with("billSplit.") && !path.starts_with("paymentGroup.") {
        return None;
    }
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    if user.is_empty() {
        return Some(Err(Refusal::Other(format!("{path} has no principal"))));
    }
    bills::answer(d, user, path, &ctx.input).or_else(|| groups::answer(d, user, path, &ctx.input))
}

//! `bank.pay_links`: the rows, and the reads of the send records a link's state is taken from.

use postgres::{GenericClient, Row};
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::NewLink;
use crate::errors::Refusal;
use crate::spaces::space::{at, pg};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Personal,
    OneTime,
}

impl Kind {
    pub fn parse(s: &str) -> Option<Kind> {
        match s {
            "personal" => Some(Kind::Personal),
            "one_time" => Some(Kind::OneTime),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Kind::Personal => "personal",
            Kind::OneTime => "one_time",
        }
    }
}

/// Sends that reached the owner through the link, read from the send records (`personal_transfers`), never kept here.
const PAID_COUNT: &str = "(SELECT count(*) FROM bank.personal_transfers t \
     WHERE t.to_user_id = l.owner_user_id AND t.status = 'posted' \
       AND (t.transfer_id = 'paylink:' || l.link_id OR t.transfer_id LIKE 'paylink:' || l.link_id || ':%'))::int8";

/// A row's columns; `paid` adds its sends' count, which a locking read leaves out (it locks the link alone).
fn cols_with(paid: bool) -> String {
    let count = if paid { PAID_COUNT } else { "0::int8" };
    format!(
        "l.link_id, l.owner_user_id, l.kind, l.client_key, l.asset_id, l.amount::text, l.note, \
         floor(extract(epoch from l.expires_at) * 1000)::int8, l.status, l.claimed_by, l.claim_transfer_id, \
         floor(extract(epoch from l.claimed_at) * 1000)::int8, floor(extract(epoch from l.created_at) * 1000)::int8, \
         floor(extract(epoch from l.revoked_at) * 1000)::int8, {count}"
    )
}

fn cols() -> String {
    cols_with(true)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkRow {
    pub link_id: String,
    pub owner_user_id: String,
    pub kind: Kind,
    pub client_key: String,
    pub asset_id: Option<String>,
    pub amount: Option<Amount>,
    pub note: Option<String>,
    pub expires_at: Option<Instant>,
    pub status: String,
    pub claimed_by: Option<String>,
    pub claim_transfer_id: Option<String>,
    pub claimed_at: Option<Instant>,
    pub created_at: Instant,
    pub revoked_at: Option<Instant>,
    pub paid_count: i64,
}

impl LinkRow {
    fn from_row(r: &Row) -> Result<LinkRow, Refusal> {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
        let t = |i: usize| {
            r.try_get::<_, Option<i64>>(i)
                .map(|v| v.map(Instant))
                .map_err(|e| pg(&e))
        };
        let kind = s(2)?;
        Ok(LinkRow {
            link_id: s(0)?,
            owner_user_id: s(1)?,
            kind: Kind::parse(&kind)
                .ok_or_else(|| Refusal::Other(format!("a payment link of kind {kind}")))?,
            client_key: s(3)?,
            asset_id: o(4)?,
            amount: o(5)?
                .map(|a| parse_amount(&a))
                .transpose()
                .map_err(Refusal::Other)?,
            note: o(6)?,
            expires_at: t(7)?,
            status: s(8)?,
            claimed_by: o(9)?,
            claim_transfer_id: o(10)?,
            claimed_at: t(11)?,
            created_at: Instant(r.try_get::<_, i64>(12).map_err(|e| pg(&e))?),
            revoked_at: t(13)?,
            paid_count: r.try_get::<_, i64>(14).map_err(|e| pg(&e))?,
        })
    }

    /// What the owner sees: revoked first, then a one-time link claimed or paid, then expired.
    pub fn state(&self, now: Instant) -> &'static str {
        if self.status == "revoked" {
            "revoked"
        } else if self.kind == Kind::OneTime && (self.claimed_by.is_some() || self.paid_count > 0) {
            "spent"
        } else if self.expires_at.is_some_and(|e| e.0 <= now.0) {
            "expired"
        } else {
            "active"
        }
    }
}

fn first(rows: &[Row]) -> Result<Option<LinkRow>, Refusal> {
    rows.first().map(LinkRow::from_row).transpose()
}

pub fn view(row: &LinkRow, now: Instant) -> Json {
    let opt = |v: Option<String>| v.map_or(Json::Null, Json::str);
    Json::obj([
        ("linkId", Json::str(row.link_id.clone())),
        ("kind", Json::str(row.kind.name())),
        ("state", Json::str(row.state(now))),
        ("assetId", opt(row.asset_id.clone())),
        ("amount", opt(row.amount.map(format_amount))),
        ("note", opt(row.note.clone())),
        ("expiresAt", opt(row.expires_at.map(Instant::iso))),
        ("createdAt", Json::str(row.created_at.iso())),
        ("revokedAt", opt(row.revoked_at.map(Instant::iso))),
        (
            "paidCount",
            Json::Number(f64::from(u32::try_from(row.paid_count).unwrap_or(u32::MAX))),
        ),
    ])
}

pub fn by_id(c: &mut impl GenericClient, link_id: &str) -> Result<Option<LinkRow>, Refusal> {
    if !super::is_link_id(link_id) {
        return Ok(None);
    }
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.pay_links l WHERE l.link_id = $1",
                cols()
            ),
            &[&link_id],
        )
        .map_err(|e| pg(&e))?;
    first(&rows)
}

/// The link's row, locked until the transaction ends: every claim and release of a one-time link goes through it.
pub fn lock(c: &mut impl GenericClient, link_id: &str) -> Result<Option<LinkRow>, Refusal> {
    if !super::is_link_id(link_id) {
        return Ok(None);
    }
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.pay_links l WHERE l.link_id = $1 FOR UPDATE",
                cols_with(false)
            ),
            &[&link_id],
        )
        .map_err(|e| pg(&e))?;
    first(&rows)
}

pub fn by_key(
    c: &mut impl GenericClient,
    owner: &str,
    client_key: &str,
) -> Result<Option<LinkRow>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.pay_links l WHERE l.owner_user_id = $1 AND l.client_key = $2",
                cols()
            ),
            &[&owner, &client_key],
        )
        .map_err(|e| pg(&e))?;
    first(&rows)
}

pub fn live_personal(c: &mut impl GenericClient, owner: &str) -> Result<Option<LinkRow>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.pay_links l \
                 WHERE l.owner_user_id = $1 AND l.kind = 'personal' AND l.status = 'active'",
                cols()
            ),
            &[&owner],
        )
        .map_err(|e| pg(&e))?;
    first(&rows)
}

pub fn of_owner(
    c: &mut impl GenericClient,
    owner: &str,
    limit: i64,
) -> Result<Vec<LinkRow>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.pay_links l WHERE l.owner_user_id = $1 \
                 ORDER BY l.created_at DESC, l.link_id LIMIT $2",
                cols()
            ),
            &[&owner, &limit],
        )
        .map_err(|e| pg(&e))?;
    rows.iter().map(LinkRow::from_row).collect()
}

/// Inserts the link, or nothing when its id, the owner's key or the owner's live personal link is already taken.
pub fn insert(
    c: &mut impl GenericClient,
    link_id: &str,
    ask: &NewLink<'_>,
    note: Option<&str>,
    now: Instant,
) -> Result<Option<LinkRow>, Refusal> {
    let amount = ask.amount.map(format_amount);
    let expires = ask.expires_at.map(|e| e.0);
    let inserted = c
        .query(
            &format!(
                "INSERT INTO bank.pay_links (link_id, owner_user_id, kind, client_key, asset_id, amount, note, \
                   expires_at, status, created_at, updated_at) \
                 VALUES ($1, $2, $3, $4, $5, $6::text::numeric, $7, \
                   CASE WHEN $8::int8 IS NULL THEN NULL ELSE {} END, 'active', {now}, {now}) \
                 ON CONFLICT DO NOTHING RETURNING link_id",
                at("$8"),
                now = at("$9"),
            ),
            &[
                &link_id,
                &ask.owner,
                &ask.kind.name(),
                &ask.client_key,
                &ask.asset_id,
                &amount,
                &note,
                &expires,
                &now.0,
            ],
        )
        .map_err(|e| pg(&e))?;
    if inserted.is_empty() {
        return Ok(None);
    }
    by_id(c, link_id)
}

/// Revokes the owner's live link; a revoked one is returned as it is. Someone else's link reads as missing.
pub fn revoke(
    c: &mut impl GenericClient,
    owner: &str,
    link_id: &str,
    now: Instant,
) -> Result<Option<LinkRow>, Refusal> {
    if !super::is_link_id(link_id) {
        return Ok(None);
    }
    c.execute(
        &format!(
            "UPDATE bank.pay_links SET status = 'revoked', revoked_at = {ts}, updated_at = {ts} \
             WHERE link_id = $1 AND owner_user_id = $2 AND status = 'active'",
            ts = at("$3")
        ),
        &[&link_id, &owner, &now.0],
    )
    .map_err(|e| pg(&e))?;
    Ok(by_id(c, link_id)?.filter(|r| r.owner_user_id == owner))
}

pub fn set_claim(
    c: &mut impl GenericClient,
    link_id: &str,
    payer: &str,
    transfer_id: &str,
    now: Instant,
) -> Result<(), Refusal> {
    let n = c
        .execute(
            &format!(
                "UPDATE bank.pay_links SET claimed_by = $2, claim_transfer_id = $3, claimed_at = {ts}, updated_at = {ts} \
                 WHERE link_id = $1 AND kind = 'one_time'",
                ts = at("$4")
            ),
            &[&link_id, &payer, &transfer_id, &now.0],
        )
        .map_err(|e| pg(&e))?;
    if n == 1 {
        Ok(())
    } else {
        Err(Refusal::Other(format!(
            "payment link {link_id} took no claim"
        )))
    }
}

pub fn clear_claim(
    c: &mut impl GenericClient,
    link_id: &str,
    payer: &str,
    now: Instant,
) -> Result<(), Refusal> {
    c.execute(
        &format!(
            "UPDATE bank.pay_links SET claimed_by = NULL, claim_transfer_id = NULL, claimed_at = NULL, updated_at = {} \
             WHERE link_id = $1 AND claimed_by = $2",
            at("$3")
        ),
        &[&link_id, &payer, &now.0],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

pub fn send_row_exists(c: &mut impl GenericClient, transfer_id: &str) -> Result<bool, Refusal> {
    let rows = c
        .query(
            "SELECT 1 FROM bank.personal_transfers WHERE transfer_id = $1",
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))?;
    Ok(!rows.is_empty())
}

/// A send held for review that is not rejected may still be released and sent.
pub fn live_review_exists(c: &mut impl GenericClient, transfer_id: &str) -> Result<bool, Refusal> {
    let rows = c
        .query(
            "SELECT 1 FROM bank.personal_send_reviews WHERE transfer_id = $1 AND status <> 'rejected'",
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))?;
    Ok(!rows.is_empty())
}

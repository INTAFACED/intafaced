//! Split a bill, or a past purchase, into payment requests (J-pay-07 #1 to #3, PP-send-request-15).
//!
//! The person who paid names everyone who shared the bill, themselves included if they had a part. Their own part asks
//! nobody for anything; every other part becomes one payment request from them to that person, made by
//! `requests::create` under the business key `split:<split id>:<position>`. The split and its parts are written first,
//! then each request; a crash between the two leaves a part without its request, and the same call again (the same
//! idempotency key) makes exactly the missing ones. A request a part could not get (the person blocked the asker, the
//! request expired before it was made) is kept on the part with its code, never hidden.
//!
//! A past purchase is one of the person's own settled card payments (`card`, its authorization id) or posted sends
//! (`transfer`, its transfer id). The bill is then that purchase, to the unit: the same asset and amount. A purchase is
//! split once.

use postgres::GenericClient;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::schema::Value;
use service_kit::time::{Instant, js_date};

use super::split::{self, Ask, Mode};
use super::{amount_of, asks, handle_for, opt, terms, text};
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{at, in_tx, pg, with};
use crate::transfers::Deps;
use crate::transfers::requests::{self, NewRequest};

pub const CONFLICT: &str = "bank.split_conflict";
pub const NOT_FOUND: &str = "bank.split_not_found";
pub const SOURCE_NOT_FOUND: &str = "bank.split_source_not_found";
pub const SOURCE_UNSETTLED: &str = "bank.split_source_unsettled";
pub const SOURCE_MISMATCH: &str = "bank.split_source_mismatch";
pub const SOURCE_USED: &str = "bank.split_source_used";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub kind: String,
    pub id: String,
}

pub struct NewSplit<'a> {
    pub payee_user_id: &'a str,
    pub idempotency_key: &'a str,
    pub asset_id: &'a str,
    pub total: &'a str,
    pub mode: Mode,
    pub parts: Vec<Ask>,
    pub note: Option<&'a str>,
    pub expires_at: Instant,
    pub source: Option<Source>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SplitRow {
    id: String,
    payee_user_id: String,
    asset_id: String,
    total: Amount,
    mode: String,
    note: Option<String>,
    expires_at: Instant,
    source: Option<Source>,
    created_at: Instant,
}

const COLS: &str = "id::text, payee_user_id, asset_id, total::text, mode, note, \
     floor(extract(epoch from expires_at) * 1000)::int8, source_kind, source_id, \
     floor(extract(epoch from created_at) * 1000)::int8";

fn split_row(r: &postgres::Row) -> Result<SplitRow, Refusal> {
    let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
    let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
    let t = |i: usize| r.try_get::<_, i64>(i).map(Instant).map_err(|e| pg(&e));
    let source = match (o(7)?, o(8)?) {
        (Some(kind), Some(id)) => Some(Source { kind, id }),
        _ => None,
    };
    Ok(SplitRow {
        id: s(0)?,
        payee_user_id: s(1)?,
        asset_id: s(2)?,
        total: amount_of(r, 3)?,
        mode: s(4)?,
        note: o(5)?,
        expires_at: t(6)?,
        source,
        created_at: t(9)?,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct PartRow {
    position: i32,
    user_id: String,
    handle: Option<String>,
    amount: Amount,
    request_id: Option<String>,
    refusal: Option<String>,
    request_status: Option<String>,
}

fn by_key(c: &mut impl GenericClient, payee: &str, key: &str) -> Result<Option<SplitRow>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {COLS} FROM bank.bill_splits WHERE payee_user_id = $1 AND idempotency_key = $2"
            ),
            &[&payee, &key],
        )
        .map_err(|e| pg(&e))?;
    rows.first().map(split_row).transpose()
}

fn by_id(c: &mut impl GenericClient, id: &str) -> Result<Option<SplitRow>, Refusal> {
    if !service_kit::tokens::is_guid(id) {
        return Ok(None);
    }
    let rows = c
        .query(
            &format!("SELECT {COLS} FROM bank.bill_splits WHERE id = $1::text::uuid"),
            &[&id],
        )
        .map_err(|e| pg(&e))?;
    rows.first().map(split_row).transpose()
}

fn parts_of(
    c: &mut impl GenericClient,
    split_id: &str,
    now: Instant,
) -> Result<Vec<PartRow>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT p.position, p.user_id, p.handle, p.amount::text, p.request_id::text, p.refusal_code, \
                 CASE WHEN r.status = 'open' AND r.expires_at <= {} THEN 'expired' ELSE r.status END \
                 FROM bank.bill_split_parts p LEFT JOIN bank.personal_requests r ON r.id = p.request_id \
                 WHERE p.split_id = $1::text::uuid ORDER BY p.position",
                at("$2")
            ),
            &[&split_id, &now.0],
        )
        .map_err(|e| pg(&e))?;
    rows.iter()
        .map(|r| {
            let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
            Ok(PartRow {
                position: r.try_get(0).map_err(|e| pg(&e))?,
                user_id: r.try_get(1).map_err(|e| pg(&e))?,
                handle: o(2)?,
                amount: amount_of(r, 3)?,
                request_id: o(4)?,
                refusal: o(5)?,
                request_status: o(6)?,
            })
        })
        .collect()
}

fn not_found(id: &str) -> Refusal {
    refuse(NOT_FOUND, format!("Split {id} not found ({NOT_FOUND})"))
}

fn view(split: &SplitRow, parts: &[PartRow]) -> Json {
    let sum = |status: &str| -> Amount {
        parts
            .iter()
            .filter(|p| p.request_status.as_deref() == Some(status))
            .map(|p| p.amount)
            .fold(Amount::ZERO, Amount::saturating_add)
    };
    let part = |p: &PartRow| {
        let own = p.user_id == split.payee_user_id;
        Json::obj([
            ("position", Json::int(i64::from(p.position))),
            ("userId", Json::str(p.user_id.clone())),
            ("handle", opt(p.handle.as_ref())),
            ("amount", Json::str(format_amount(p.amount))),
            ("own", Json::Bool(own)),
            ("requestId", opt(p.request_id.as_ref())),
            ("requestStatus", opt(p.request_status.as_ref())),
            ("refusal", opt(p.refusal.as_ref())),
        ])
    };
    Json::obj([
        ("splitId", Json::str(split.id.clone())),
        ("payeeUserId", Json::str(split.payee_user_id.clone())),
        ("assetId", Json::str(split.asset_id.clone())),
        ("total", Json::str(format_amount(split.total))),
        ("mode", Json::str(split.mode.clone())),
        ("note", opt(split.note.as_ref())),
        ("expiresAt", Json::str(split.expires_at.iso())),
        (
            "source",
            split.source.as_ref().map_or(Json::Null, |s| {
                Json::obj([
                    ("kind", Json::str(s.kind.clone())),
                    ("id", Json::str(s.id.clone())),
                ])
            }),
        ),
        ("createdAt", Json::str(split.created_at.iso())),
        ("collected", Json::str(format_amount(sum("paid")))),
        ("outstanding", Json::str(format_amount(sum("open")))),
        ("parts", Json::Array(parts.iter().map(part).collect())),
    ])
}

fn conflict(key: &str) -> Refusal {
    refuse(
        CONFLICT,
        format!("Split key {key} was already used on different terms ({CONFLICT})"),
    )
}

fn same_split(
    row: &SplitRow,
    parts: &[PartRow],
    ask: &NewSplit<'_>,
    note: Option<&str>,
    cut: &[(String, Amount)],
) -> bool {
    row.asset_id == ask.asset_id
        && row.mode == ask.mode.name()
        && row.note.as_deref() == note
        && row.expires_at == ask.expires_at
        && row.source == ask.source
        && parts.len() == cut.len()
        && parts
            .iter()
            .zip(cut)
            .all(|(p, (u, a))| &p.user_id == u && p.amount == *a)
}

fn source_mismatch() -> Refusal {
    refuse(
        SOURCE_MISMATCH,
        format!(
            "A split of a past purchase is that purchase: the same asset and amount ({SOURCE_MISMATCH})"
        ),
    )
}

/// The purchase is the person's own, settled, and the bill to the unit.
fn check_source(
    c: &mut impl GenericClient,
    payee: &str,
    source: &Source,
    asset_id: &str,
    total: Amount,
) -> Result<(), Refusal> {
    let missing = || {
        refuse(
            SOURCE_NOT_FOUND,
            format!(
                "No purchase of yours is {} {} ({SOURCE_NOT_FOUND})",
                source.kind, source.id
            ),
        )
    };
    let rows = match source.kind.as_str() {
        "card" if service_kit::tokens::is_guid(&source.id) => c
            .query(
                "SELECT c.asset_id, a.amount::text, (a.decision::text = 'approved' AND a.status::text = 'settled') \
                 FROM bank.card_authorizations a JOIN bank.cards c ON c.id = a.card_id \
                 WHERE a.id = $1::text::uuid AND c.user_id = $2",
                &[&source.id, &payee],
            )
            .map_err(|e| pg(&e))?,
        "transfer" => c
            .query(
                "SELECT asset_id, amount::text, status = 'posted' FROM bank.personal_transfers \
                 WHERE transfer_id = $1 AND from_user_id = $2",
                &[&source.id, &payee],
            )
            .map_err(|e| pg(&e))?,
        _ => Vec::new(),
    };
    let Some(r) = rows.first() else {
        return Err(missing());
    };
    if !r.try_get::<_, bool>(2).map_err(|e| pg(&e))? {
        return Err(refuse(
            SOURCE_UNSETTLED,
            format!(
                "That purchase has not settled, so it cannot be split yet ({SOURCE_UNSETTLED})"
            ),
        ));
    }
    let asset: String = r.try_get(0).map_err(|e| pg(&e))?;
    if asset != asset_id || amount_of(r, 1)? != total {
        return Err(source_mismatch());
    }
    Ok(())
}

fn source_used(c: &mut impl GenericClient, source: &Source) -> Result<bool, Refusal> {
    let rows = c
        .query(
            "SELECT 1 FROM bank.bill_splits WHERE source_kind = $1 AND source_id = $2",
            &[&source.kind, &source.id],
        )
        .map_err(|e| pg(&e))?;
    Ok(!rows.is_empty())
}

fn used() -> Refusal {
    refuse(
        SOURCE_USED,
        format!("That purchase was already split ({SOURCE_USED})"),
    )
}

/// The request key of one part: a business key, the same on every retry of the same split.
pub fn part_key(split_id: &str, position: i32) -> String {
    format!("split:{split_id}:{position}")
}

fn code_of(r: &Refusal) -> Option<&'static str> {
    match r {
        Refusal::Bank(e) => Some(e.row.code),
        _ => None,
    }
}

/// Makes each missing request. A request the payee's side refuses is kept on its part with the code; a store or
/// network failure stops the call, and the same call again resumes it.
fn ask_each(d: &Deps<'_>, split: &SplitRow) -> Result<(), Refusal> {
    let parts = with(d.store, |c| parts_of(c, &split.id, d.now))?;
    for p in parts
        .iter()
        .filter(|p| p.user_id != split.payee_user_id && p.request_id.is_none())
    {
        let key = part_key(&split.id, p.position);
        let made = requests::create(
            d,
            &NewRequest {
                payee_user_id: &split.payee_user_id,
                payer_user_id: &p.user_id,
                asset_id: &split.asset_id,
                amount: p.amount,
                note: split.note.as_deref(),
                expires_at: split.expires_at,
                idempotency_key: &key,
            },
        );
        let (request_id, refusal): (Option<String>, Option<&str>) = match made {
            Ok(json) => match json.get("requestId") {
                Some(Json::String(id)) => (Some(id.clone()), None),
                _ => return Err(Refusal::Other("a made request has no id".to_owned())),
            },
            Err(r) => match code_of(&r) {
                Some(code) => (None, Some(code)),
                None => return Err(r),
            },
        };
        with(d.store, |c| {
            c.execute(
                "UPDATE bank.bill_split_parts SET request_id = $3::text::uuid, refusal_code = $4 \
                 WHERE split_id = $1::text::uuid AND position = $2 AND request_id IS NULL",
                &[&split.id, &p.position, &request_id, &refusal],
            )
            .map_err(|e| pg(&e))
        })?;
    }
    Ok(())
}

fn answer_with(d: &Deps<'_>, split: &SplitRow) -> Result<Json, Refusal> {
    ask_each(d, split)?;
    let parts = with(d.store, |c| parts_of(c, &split.id, d.now))?;
    Ok(view(split, &parts))
}

pub fn create(d: &Deps<'_>, ask: &NewSplit<'_>) -> Result<Json, Refusal> {
    let note = requests::plain_note(ask.note)?;
    let cut = split::cut(ask.total, ask.mode, &ask.parts)?;
    let total = cut
        .iter()
        .map(|(_, a)| *a)
        .try_fold(Amount::ZERO, Amount::checked_add)
        .ok_or_else(|| Refusal::Other("a split past the range of money".to_owned()))?;
    let prior = with(d.store, |c| {
        by_key(c, ask.payee_user_id, ask.idempotency_key)
    })?;
    if let Some(prior) = prior {
        let parts = with(d.store, |c| parts_of(c, &prior.id, d.now))?;
        if prior.total != total || !same_split(&prior, &parts, ask, note.as_deref(), &cut) {
            return Err(conflict(ask.idempotency_key));
        }
        return answer_with(d, &prior);
    }
    if ask.expires_at.0 <= d.now.0 {
        return Err(refuse(
            "bank.personal_request_expired",
            "A split's requests need an expiry in the future (bank.personal_request_expired)",
        ));
    }
    let t = with(d.store, |c| terms(c, ask.asset_id))?;
    t.allow_people(cut.len())?;
    t.allow_amount(total)?;
    if let Some(source) = &ask.source {
        with(d.store, |c| {
            check_source(c, ask.payee_user_id, source, ask.asset_id, total)?;
            if source_used(c, source)? {
                return Err(used());
            }
            Ok(())
        })?;
    }
    let mut handles = Vec::with_capacity(cut.len());
    for (user, _) in &cut {
        handles.push(handle_for(d, user)?);
    }
    let made = in_tx(d.store, |tx| {
        let (kind, id) = ask.source.as_ref().map_or((None, None), |s| {
            (Some(s.kind.as_str()), Some(s.id.as_str()))
        });
        let inserted = tx
            .query(
                &format!(
                    "INSERT INTO bank.bill_splits (idempotency_key, payee_user_id, asset_id, total, mode, note, \
                     expires_at, source_kind, source_id, created_at) \
                     VALUES ($1, $2, $3, $4::text::numeric, $5, $6, {}, $8, $9, {}) \
                     ON CONFLICT DO NOTHING RETURNING {COLS}",
                    at("$7"),
                    at("$10")
                ),
                &[
                    &ask.idempotency_key,
                    &ask.payee_user_id,
                    &ask.asset_id,
                    &format_amount(total),
                    &ask.mode.name(),
                    &note,
                    &ask.expires_at.0,
                    &kind,
                    &id,
                    &d.now.0,
                ],
            )
            .map_err(|e| pg(&e))?;
        let Some(row) = inserted.first().map(split_row).transpose()? else {
            return Ok(None);
        };
        for (i, ((user, amount), handle)) in cut.iter().zip(&handles).enumerate() {
            let position = i32::try_from(i).map_err(|e| Refusal::Other(e.to_string()))?;
            tx.execute(
                "INSERT INTO bank.bill_split_parts (split_id, position, user_id, handle, amount) \
                 VALUES ($1::text::uuid, $2, $3, $4, $5::text::numeric)",
                &[&row.id, &position, user, handle, &format_amount(*amount)],
            )
            .map_err(|e| pg(&e))?;
        }
        Ok(Some(row))
    })?;
    let row = match made {
        Some(row) => row,
        None => {
            let Some(prior) = with(d.store, |c| {
                by_key(c, ask.payee_user_id, ask.idempotency_key)
            })?
            else {
                return Err(used());
            };
            let parts = with(d.store, |c| parts_of(c, &prior.id, d.now))?;
            if prior.total != total || !same_split(&prior, &parts, ask, note.as_deref(), &cut) {
                return Err(conflict(ask.idempotency_key));
            }
            prior
        }
    };
    answer_with(d, &row)
}

fn readable(row: &SplitRow, parts: &[PartRow], actor: &str) -> bool {
    row.payee_user_id == actor || parts.iter().any(|p| p.user_id == actor)
}

pub fn get(d: &Deps<'_>, actor: &str, id: &str) -> Result<Json, Refusal> {
    let row = with(d.store, |c| by_id(c, id))?.ok_or_else(|| not_found(id))?;
    let parts = with(d.store, |c| parts_of(c, &row.id, d.now))?;
    if !readable(&row, &parts, actor) {
        return Err(not_found(id));
    }
    Ok(view(&row, &parts))
}

pub fn list(d: &Deps<'_>, actor: &str, limit: i64) -> Result<Json, Refusal> {
    let rows = with(d.store, |c| {
        c.query(
            &format!(
                "SELECT {COLS} FROM bank.bill_splits s WHERE s.payee_user_id = $1 \
                 OR EXISTS (SELECT 1 FROM bank.bill_split_parts p WHERE p.split_id = s.id AND p.user_id = $1) \
                 ORDER BY s.created_at DESC, s.id LIMIT $2"
            ),
            &[&actor, &limit],
        )
        .map_err(|e| pg(&e))
    })?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let row = split_row(r)?;
        let parts = with(d.store, |c| parts_of(c, &row.id, d.now))?;
        out.push(view(&row, &parts));
    }
    Ok(Json::obj([("splits", Json::Array(out))]))
}

pub fn answer(
    d: &Deps<'_>,
    user: &str,
    path: &str,
    input: &Value,
) -> Option<Result<Json, Refusal>> {
    Some(match path {
        "billSplit.create" => (|| {
            let expires_at = js_date(text(input, "expiresAt"))
                .ok_or_else(|| Refusal::Other("expiresAt is no date".to_owned()))?;
            let source = match input.get("source") {
                Value::Object(_) => Some(Source {
                    kind: text(input.get("source"), "kind").to_owned(),
                    id: text(input.get("source"), "id").to_owned(),
                }),
                _ => None,
            };
            create(
                d,
                &NewSplit {
                    payee_user_id: user,
                    idempotency_key: text(input, "idempotencyKey"),
                    asset_id: text(input, "assetId"),
                    total: text(input, "total"),
                    mode: Mode::parse(text(input, "mode"))?,
                    parts: asks(input.get("parts")),
                    note: input.get("note").as_str(),
                    expires_at,
                    source,
                },
            )
        })(),
        "billSplit.get" => get(d, user, text(input, "splitId")),
        "billSplit.list" => list(d, user, input.get("limit").as_whole().unwrap_or(1)),
        _ => return None,
    })
}

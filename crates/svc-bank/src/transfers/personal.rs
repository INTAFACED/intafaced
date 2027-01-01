use postgres::{GenericClient, Row, Transaction};
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::moves;
use super::notices::TransferPosted;
use super::review::{self, HeldView, ReviewRow};
use super::{Deps, safety, schedules, step_up, terms};
use crate::errors::Refusal;
use crate::locks::with_lock;
use crate::partner::custody::Held;
use crate::partner::{AccountRef, Move, refuse};
use crate::spaces::shared::assert_may_take_out;
use crate::spaces::space::{self, at, in_tx, pg, with};

const NOTE_MAX: usize = 140;
const REFERENCE_MAX: usize = 64;
const NOTICE_RETRY_AFTER_MS: i64 = 30_000;

fn plain_note(value: Option<&str>) -> Result<Option<String>, Refusal> {
    let Some(v) = value else { return Ok(None) };
    let note = v.trim();
    if note.is_empty() {
        return Ok(None);
    }
    if note.chars().count() > NOTE_MAX || note.chars().any(|c| c <= '\u{1f}' || c == '\u{7f}') {
        return Err(refuse(
            "bank.personal_note_invalid",
            format!(
                "A payment note is plain text up to {NOTE_MAX} characters (bank.personal_note_invalid)"
            ),
        ));
    }
    Ok(Some(note.to_owned()))
}

fn plain_reference(value: Option<&str>) -> Result<Option<String>, Refusal> {
    let Some(v) = value else { return Ok(None) };
    let reference = v.trim();
    if reference.is_empty() {
        return Ok(None);
    }
    if reference.encode_utf16().count() > REFERENCE_MAX
        || !reference.bytes().all(|b| (0x20..=0x7e).contains(&b))
    {
        return Err(refuse(
            "bank.personal_reference_invalid",
            format!(
                "A payment reference is printable text up to {REFERENCE_MAX} characters (bank.personal_reference_invalid)"
            ),
        ));
    }
    Ok(Some(reference.to_owned()))
}

pub fn send_key(transfer_id: &str) -> String {
    moves::bank_transfer_key("p2p", transfer_id, 0)
}

pub const COLS: &str = "transfer_id, ledger_tx_id, partner_move_id, from_user_id, from_space_id::text, to_user_id, \
     asset_id, amount::text, note, reference, from_handle, to_handle, request_id::text, status, \
     floor(extract(epoch from created_at) * 1000)::int8, floor(extract(epoch from posted_at) * 1000)::int8, \
     floor(extract(epoch from announced_at) * 1000)::int8";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransferRow {
    pub transfer_id: String,
    pub ledger_tx_id: Option<String>,
    pub partner_move_id: Option<String>,
    pub from_user_id: String,
    pub from_space_id: String,
    pub to_user_id: String,
    pub asset_id: String,
    pub amount: Amount,
    pub note: Option<String>,
    pub reference: Option<String>,
    pub from_handle: Option<String>,
    pub to_handle: Option<String>,
    pub request_id: Option<String>,
    pub status: String,
    pub created_at: Instant,
    pub posted_at: Option<Instant>,
    pub announced_at: Option<Instant>,
}

impl TransferRow {
    pub fn from_row(r: &Row) -> Result<TransferRow, Refusal> {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
        let t = |i: usize| {
            r.try_get::<_, Option<i64>>(i)
                .map(|v| v.map(Instant))
                .map_err(|e| pg(&e))
        };
        Ok(TransferRow {
            transfer_id: s(0)?,
            ledger_tx_id: o(1)?,
            partner_move_id: o(2)?,
            from_user_id: s(3)?,
            from_space_id: s(4)?,
            to_user_id: s(5)?,
            asset_id: s(6)?,
            amount: parse_amount(&s(7)?).map_err(Refusal::Other)?,
            note: o(8)?,
            reference: o(9)?,
            from_handle: o(10)?,
            to_handle: o(11)?,
            request_id: o(12)?,
            status: s(13)?,
            created_at: Instant(r.try_get::<_, i64>(14).map_err(|e| pg(&e))?),
            posted_at: t(15)?,
            announced_at: t(16)?,
        })
    }
}

pub fn transfer_rows(rows: &[Row]) -> Result<Vec<TransferRow>, Refusal> {
    rows.iter().map(TransferRow::from_row).collect()
}

fn log(event: &str, fields: Vec<(&str, Json)>) {
    let mut f = vec![
        ("level".to_owned(), Json::str("error")),
        ("service".to_owned(), Json::str("svc-bank")),
        ("event".to_owned(), Json::str(event)),
    ];
    f.extend(fields.into_iter().map(|(k, v)| (k.to_owned(), v)));
    eprintln!("{}", Json::Object(f).compact());
}

fn refusal_text(r: &Refusal) -> String {
    match r {
        Refusal::Bank(e) => e.message.clone(),
        Refusal::Trpc(e) => e.message.clone(),
        Refusal::Other(m) => m.clone(),
    }
}

pub fn announce_posted(d: &Deps<'_>, row: &TransferRow) -> bool {
    let sent = d.notices().transfer_posted(&TransferPosted {
        transfer_id: row.transfer_id.clone(),
        sender_user_id: row.from_user_id.clone(),
        recipient_user_id: row.to_user_id.clone(),
        amount: format_amount(row.amount),
        asset_id: row.asset_id.clone(),
        ledger_tx_id: row.ledger_tx_id.clone(),
        partner_move_id: row.partner_move_id.clone(),
        posted_at: row.posted_at.unwrap_or(row.created_at).iso(),
    });
    let marked = sent.map_err(Refusal::Other).and_then(|()| {
        with(d.store, |c| {
            c.execute(
                &format!(
                    "UPDATE bank.personal_transfers SET announced_at = {} \
                     WHERE transfer_id = $1 AND status = 'posted' AND announced_at IS NULL",
                    at("$2")
                ),
                &[&row.transfer_id, &d.now.0],
            )
            .map_err(|e| pg(&e))
        })
    });
    match marked {
        Ok(_) => true,
        Err(e) => {
            log(
                "bank.transfer_notice_failed",
                vec![
                    ("transferId", Json::str(row.transfer_id.clone())),
                    ("detail", Json::str(refusal_text(&e))),
                ],
            );
            false
        }
    }
}

pub fn announce_unannounced(d: &Deps<'_>, limit: i64) -> Result<Vec<Result<(), String>>, Refusal> {
    let before = d.now.0 - NOTICE_RETRY_AFTER_MS;
    let rows = with(d.store, |c| {
        c.query(
            &format!(
                "SELECT {COLS} FROM bank.personal_transfers \
                 WHERE status = 'posted' AND announced_at IS NULL AND COALESCE(posted_at, created_at) < {} \
                 ORDER BY created_at LIMIT $2",
                at("$1")
            ),
            &[&before, &limit],
        )
        .map_err(|e| pg(&e))
    })?;
    Ok(transfer_rows(&rows)?
        .iter()
        .map(|row| {
            let announced = (row.ledger_tx_id.is_some() || row.partner_move_id.is_some())
                && announce_posted(d, row);
            if announced {
                Ok(())
            } else {
                Err("bank.transfer_notice_failed".to_owned())
            }
        })
        .collect())
}

fn partner_label(d: &Deps<'_>, user_id: &str) -> String {
    d.custody
        .bank_for(user_id)
        .map_or_else(|| "partner bank".to_owned(), |p| p.label().to_owned())
}

fn opt(s: Option<&String>) -> Json {
    s.map_or(Json::Null, |v| Json::str(v.clone()))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransferView {
    pub transfer_id: String,
    pub ledger_tx_id: Option<String>,
    pub partner_move: Option<(String, String)>,
    pub amount: Amount,
    pub asset_id: String,
    pub note: Option<String>,
    pub reference: Option<String>,
    pub request_id: Option<String>,
    pub from_handle: Option<String>,
    pub to_handle: Option<String>,
    pub handles_blocker: Option<&'static str>,
    pub created_at: Instant,
}

impl TransferView {
    pub fn partner_move_json(&self) -> Json {
        self.partner_move
            .as_ref()
            .map_or(Json::Null, |(id, label)| {
                Json::obj([
                    ("id", Json::str(id.clone())),
                    ("label", Json::str(label.clone())),
                ])
            })
    }

    pub fn sent(&self) -> Json {
        Json::obj([
            ("ledgerTxId", opt(self.ledger_tx_id.as_ref())),
            ("partnerMove", self.partner_move_json()),
            ("amount", Json::str(format_amount(self.amount))),
            ("note", opt(self.note.as_ref())),
            ("reference", opt(self.reference.as_ref())),
            ("requestId", opt(self.request_id.as_ref())),
        ])
    }
}

pub fn transfer_view(d: &Deps<'_>, row: &TransferRow) -> Result<TransferView, Refusal> {
    let mut created_at = row.created_at;
    if let Some(t) = match &row.ledger_tx_id {
        Some(tx) => d.ledger.tx_by_id(tx).map_err(Refusal::Other)?,
        None => None,
    } {
        created_at = t.posted_at;
    }
    let missing = row.from_handle.is_none() || row.to_handle.is_none();
    Ok(TransferView {
        transfer_id: row.transfer_id.clone(),
        ledger_tx_id: row.ledger_tx_id.clone(),
        partner_move: row
            .partner_move_id
            .as_ref()
            .map(|id| (id.clone(), partner_label(d, &row.from_user_id))),
        amount: row.amount,
        asset_id: row.asset_id.clone(),
        note: row.note.clone(),
        reference: row.reference.clone(),
        request_id: row.request_id.clone(),
        from_handle: row.from_handle.clone(),
        to_handle: row.to_handle.clone(),
        handles_blocker: missing.then(|| {
            if d.w.handles.is_some() {
                "bank.party_handles_missing"
            } else {
                "bank.party_handles_unset"
            }
        }),
        created_at,
    })
}

fn transfer_not_found(id: &str) -> Refusal {
    refuse(
        "bank.personal_transfer_not_found",
        format!("Transfer {id} not found (bank.personal_transfer_not_found)"),
    )
}

pub fn by_id(
    c: &mut impl GenericClient,
    transfer_id: &str,
) -> Result<Option<TransferRow>, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {COLS} FROM bank.personal_transfers WHERE transfer_id = $1"),
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))?;
    Ok(transfer_rows(&rows)?.into_iter().next())
}

pub fn must_transfer(d: &Deps<'_>, transfer_id: &str) -> Result<TransferRow, Refusal> {
    with(d.store, |c| by_id(c, transfer_id))?
        .filter(|r| r.ledger_tx_id.is_some() || r.partner_move_id.is_some())
        .ok_or_else(|| transfer_not_found(transfer_id))
}

pub fn review_row(d: &Deps<'_>, transfer_id: &str) -> Result<Option<ReviewRow>, Refusal> {
    let rows = with(d.store, |c| {
        c.query(
            &format!(
                "SELECT {} FROM bank.personal_send_reviews WHERE transfer_id = $1",
                review::COLS
            ),
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))
    })?;
    rows.first().map(ReviewRow::from_row).transpose()
}

fn held_not_found() -> Refusal {
    refuse(
        "bank.held_send_not_found",
        "No held payment with that id (bank.held_send_not_found)",
    )
}

pub fn held_send(d: &Deps<'_>, user_id: &str, transfer_id: &str) -> Result<HeldView, Refusal> {
    match review_row(d, transfer_id)? {
        Some(row) if row.from_user_id == user_id => Ok(review::held_view(&row)),
        _ => Err(held_not_found()),
    }
}

pub fn sent_status(d: &Deps<'_>, user_id: &str, transfer_id: &str) -> Result<Json, Refusal> {
    let mut row = with(d.store, |c| by_id(c, transfer_id))?
        .filter(|r| r.from_user_id == user_id)
        .ok_or_else(|| transfer_not_found(transfer_id))?;
    if row.status == "reserved"
        && let Some(p) = d.custody.bank_for(user_id)
        && assert_partner_answering(d, user_id).is_ok()
        && let Some(moved) = p.move_by_key(&send_key(transfer_id))
    {
        if partner_move_is_send(
            d,
            &moved,
            &row.from_space_id,
            &row.to_user_id,
            &row.asset_id,
            row.amount,
        )? {
            row = mark_posted(d, transfer_id, &moved.id)?;
            if row.status == "posted" && row.announced_at.is_none() {
                announce_posted(d, &row);
            }
        } else {
            log_adopt_mismatch(&row, &moved.id);
        }
    }
    let completed = row.status == "posted";
    let partner_move = match (&row.partner_move_id, completed) {
        (Some(id), true) => Json::obj([
            ("id", Json::str(id.clone())),
            ("label", Json::str(partner_label(d, &row.from_user_id))),
        ]),
        _ => Json::Null,
    };
    Ok(Json::obj([
        ("transferId", Json::str(row.transfer_id.clone())),
        (
            "status",
            Json::str(if completed { "completed" } else { "confirming" }),
        ),
        ("amount", Json::str(format_amount(row.amount))),
        ("assetId", Json::str(row.asset_id.clone())),
        ("note", opt(row.note.as_ref())),
        ("toHandle", opt(row.to_handle.as_ref())),
        ("partnerMove", partner_move),
        (
            "ledgerTxId",
            if completed {
                opt(row.ledger_tx_id.as_ref())
            } else {
                Json::Null
            },
        ),
        ("createdAt", Json::str(row.created_at.iso())),
        (
            "postedAt",
            match (row.posted_at, completed) {
                (Some(t), true) => Json::str(t.iso()),
                _ => Json::Null,
            },
        ),
    ]))
}

fn abandon(d: &Deps<'_>, transfer_id: &str) -> Result<(), Refusal> {
    if let Some(p) = &d.partner.partner {
        let state = p.lock();
        state.sure()?;
        if state.book.by_key(&send_key(transfer_id)).is_some() {
            return Err(transfer_conflict(transfer_id));
        }
    }
    with(d.store, |c| {
        c.execute(
            "DELETE FROM bank.personal_transfers WHERE transfer_id = $1 AND status = 'reserved'",
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))?;
        Ok(())
    })
}

pub fn snapshot_handles(d: &Deps<'_>, from: &str, to: &str) -> (Option<String>, Option<String>) {
    let Some(port) = d.w.handles.as_deref() else {
        return (None, None);
    };
    match (port.handle_of(from), port.handle_of(to)) {
        (Ok(f), Ok(t)) => (f, t),
        _ => (None, None),
    }
}

pub fn held_for_review(
    d: &Deps<'_>,
    limit: i64,
) -> Result<Vec<(HeldView, String, String)>, Refusal> {
    let rows = with(d.store, |c| {
        c.query(
            &format!(
                "SELECT {} FROM bank.personal_send_reviews WHERE status IN ('in_review', 'releasing') \
                 ORDER BY created_at ASC LIMIT $1",
                review::COLS
            ),
            &[&limit],
        )
        .map_err(|e| pg(&e))
    })?;
    rows.iter()
        .map(|r| {
            let row = ReviewRow::from_row(r)?;
            Ok((
                review::held_view(&row),
                row.from_user_id.clone(),
                row.to_user_id.clone(),
            ))
        })
        .collect()
}

fn partner_fee_known(d: &Deps<'_>, user_id: &str) -> bool {
    d.partner
        .partner
        .as_ref()
        .is_none_or(|p| p.switches(user_id).fee == "known")
}

pub fn assert_partner_answering(d: &Deps<'_>, user_id: &str) -> Result<(), Refusal> {
    if d.partner
        .partner
        .as_ref()
        .is_some_and(|p| p.switches(user_id).down)
    {
        return Err(refuse(
            "bank.partner_unavailable",
            "The partner bank is not answering. Nothing was sent or changed.",
        ));
    }
    Ok(())
}

pub struct SendInput<'a> {
    pub actor_user_id: &'a str,
    pub transfer_id: &'a str,
    pub from_space_id: &'a str,
    pub to_user_id: &'a str,
    pub amount: Amount,
    pub note: Option<&'a str>,
    pub reference: Option<&'a str>,
    pub request_id: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(
    clippy::large_enum_variant,
    reason = "one per send, never held in bulk"
)]
pub enum Sent {
    Posted(TransferView),
    Held(HeldView),
}

#[derive(Debug)]
pub struct SendFailed {
    pub refusal: Refusal,
    pub definite: bool,
}

impl From<Refusal> for Box<SendFailed> {
    fn from(refusal: Refusal) -> Box<SendFailed> {
        let definite =
            matches!(&refusal, Refusal::Bank(e) if e.row.code != "bank.partner_reply_lost");
        Box::new(SendFailed { refusal, definite })
    }
}

fn transfer_conflict(transfer_id: &str) -> Refusal {
    refuse(
        "bank.personal_transfer_conflict",
        format!(
            "Transfer {transfer_id} already exists on different terms (bank.personal_transfer_conflict)"
        ),
    )
}

fn not_this_send(transfer_id: &str) -> Refusal {
    refuse(
        "bank.personal_transfer_conflict",
        format!("Transfer {transfer_id} is not this send (bank.personal_transfer_conflict)"),
    )
}

fn same_transfer(row: &TransferRow, ask: &review::SendAsk<'_>) -> bool {
    row.from_user_id == ask.actor_user_id
        && row.from_space_id == ask.from_space_id
        && row.to_user_id == ask.to_user_id
        && row.asset_id == ask.asset_id
        && row.amount == ask.amount
        && row.note.as_deref() == ask.note
        && row.reference.as_deref() == ask.reference
        && row.request_id.as_deref() == ask.request_id
}

pub(crate) fn lock_sender(
    tx: &mut Transaction<'_>,
    user_id: &str,
    asset_id: &str,
) -> Result<(), Refusal> {
    tx.execute(
        "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
        &[&user_id, &asset_id],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

pub fn send(d: &Deps<'_>, i: &SendInput<'_>) -> Result<Sent, Box<SendFailed>> {
    let now = d.now;
    let note = plain_note(i.note)?;
    let reference = plain_reference(i.reference)?;
    let request_id = i.request_id;
    let to_user_id = i.to_user_id.trim();
    let from = with(d.store, |c| space::get(c, i.from_space_id))?;
    if from.user_id != i.actor_user_id {
        return Err(refuse("bank.not_owner", "Not your space").into());
    }
    let partner = d.custody.bank_for(i.actor_user_id);
    if request_id.is_some() {
        return Err(moves::partner_path_not_built().into());
    }
    let ask = review::SendAsk {
        actor_user_id: i.actor_user_id,
        from_space_id: i.from_space_id,
        to_user_id,
        asset_id: &from.asset_id,
        amount: i.amount,
        note: note.as_deref(),
        reference: reference.as_deref(),
        request_id,
    };

    if let Some(held) = hold_for_review(d, i.transfer_id, &ask)? {
        return Ok(Sent::Held(held));
    }

    sweep_stale(d, i.actor_user_id)?;

    let network_fee = match &partner {
        Some(p) if partner_fee_known(d, i.actor_user_id) => {
            p.limits(i.actor_user_id, &from.asset_id, now)?.send_fee
        }
        Some(_) => None,
        None => Some(Amount::ZERO),
    };

    let handles = if with(d.store, |c| by_id(c, i.transfer_id))?.is_none() {
        crate::kyc_gates::assert_capability_active(
            d.w.kyc_gates.as_deref(),
            i.actor_user_id,
            crate::kyc_gates::transfer_capability_for_asset(&from.asset_id),
            "a send",
        )?;
        Some(snapshot_handles(d, i.actor_user_id, to_user_id))
    } else {
        None
    };

    let reserved = in_tx(d.store, |tx| {
        lock_sender(tx, i.actor_user_id, &from.asset_id)?;
        if let Some(existing) = by_id(tx, i.transfer_id)? {
            if !same_transfer(&existing, &ask) {
                return Err(transfer_conflict(i.transfer_id));
            }
            return Ok(existing);
        }
        let fee = terms::assert_within_terms(tx, i.actor_user_id, &from.asset_id, i.amount, now)?;
        let (from_handle, to_handle) = handles.ok_or_else(|| transfer_conflict(i.transfer_id))?;
        let rows = tx
            .query(
                &format!(
                    "INSERT INTO bank.personal_transfers ( \
                       transfer_id, from_user_id, from_space_id, to_user_id, asset_id, amount, note, reference, \
                       from_handle, to_handle, request_id, status, created_at, fee, network_fee \
                     ) VALUES ($1, $2, $3::text::uuid, $4, $5, $6::text::numeric, $7, $8, $9, $10, $11::text::uuid, \
                       'reserved', {}, $13::text::numeric, $14::text::numeric) \
                     RETURNING {COLS}",
                    at("$12")
                ),
                &[
                    &i.transfer_id,
                    &i.actor_user_id,
                    &i.from_space_id,
                    &to_user_id,
                    &from.asset_id,
                    &format_amount(i.amount),
                    &note,
                    &reference,
                    &from_handle,
                    &to_handle,
                    &request_id,
                    &now.0,
                    &format_amount(fee),
                    &network_fee.map(format_amount),
                ],
            )
            .map_err(|e| pg(&e))?;
        rows.first()
            .map(TransferRow::from_row)
            .transpose()?
            .ok_or_else(|| Refusal::Other("the reservation returned no row".to_owned()))
    })?;

    if reserved.status == "posted" {
        if reserved.announced_at.is_none() {
            announce_posted(d, &reserved);
        }
        return Ok(Sent::Posted(transfer_view(d, &reserved)?));
    }
    post_once(d, partner.as_ref(), i.transfer_id, &ask).map(Sent::Posted)
}

// A duplicate can have seen the original reservation before its owner
// finished posting or abandoned it. Re-read it after waiting for that owner.
const SEND_LOCK: &str = "personal-send";

fn post_once(
    d: &Deps<'_>,
    partner: Option<&Held<'_>>,
    id: &str,
    ask: &review::SendAsk<'_>,
) -> Result<TransferView, Box<SendFailed>> {
    let (row, posted_here) = with_lock(d.store, SEND_LOCK, id, || {
        let current = with(d.store, |c| by_id(c, id))?
            .filter(|r| same_transfer(r, ask))
            .ok_or_else(|| transfer_conflict(id))?;
        if current.status == "posted" {
            return Ok(Ok((current, false)));
        }
        Ok(move_reserved(d, partner, id, ask).map(|row| (row, true)))
    })??;
    if posted_here && row.status == "posted" && row.announced_at.is_none() {
        announce_posted(d, &row);
    }
    Ok(transfer_view(d, &row)?)
}

fn mark_posted(
    d: &Deps<'_>,
    transfer_id: &str,
    partner_move_id: &str,
) -> Result<TransferRow, Refusal> {
    let rows = with(d.store, |c| {
        c.query(
            &format!(
                "UPDATE bank.personal_transfers SET status = 'posted', partner_move_id = $2, posted_at = {} \
                 WHERE transfer_id = $1 AND status = 'reserved' RETURNING {COLS}",
                at("$3")
            ),
            &[&transfer_id, &partner_move_id, &d.now.0],
        )
        .map_err(|e| pg(&e))
    })?;
    match rows.first() {
        Some(r) => TransferRow::from_row(r),
        None => must_transfer(d, transfer_id),
    }
}

fn move_reserved(
    d: &Deps<'_>,
    partner: Option<&Held<'_>>,
    transfer_id: &str,
    ask: &review::SendAsk<'_>,
) -> Result<TransferRow, Box<SendFailed>> {
    let moved = match moves::transfer_to_user(
        d,
        transfer_id,
        ask.from_space_id,
        ask.to_user_id,
        ask.amount,
    ) {
        Ok(m) => m,
        Err(r) => {
            let booked =
                matches!(&r, Refusal::Bank(e) if e.row.code == "bank.personal_transfer_conflict");
            let mut failed = Box::<SendFailed>::from(r);
            failed.definite &= !booked;
            if !failed.definite {
                return Err(failed);
            }
            match partner.and_then(|p| p.move_by_key(&send_key(transfer_id))) {
                Some(prior) => prior,
                None => {
                    abandon(d, transfer_id)?;
                    return Err(failed);
                }
            }
        }
    };
    if !partner_move_is_send(
        d,
        &moved,
        ask.from_space_id,
        ask.to_user_id,
        ask.asset_id,
        ask.amount,
    )? {
        return Err(not_this_send(transfer_id).into());
    }
    Ok(mark_posted(d, transfer_id, &moved.id)?)
}

fn partner_move_is_send(
    d: &Deps<'_>,
    mv: &Move,
    from_space_id: &str,
    to_user_id: &str,
    asset_id: &str,
    amount: Amount,
) -> Result<bool, Refusal> {
    let from = with(d.store, |c| space::get(c, from_space_id))?.partner_account();
    let Some(dest) = with(d.store, |c| moves::find_primary(c, to_user_id, asset_id))? else {
        return Ok(false);
    };
    let to = dest.partner_account();
    let same = |a: &AccountRef, b: &AccountRef| {
        a.user_id == b.user_id && a.asset_id == b.asset_id && a.space_id == b.space_id
    };
    Ok(same(&mv.from, &from) && same(&mv.to, &to) && mv.amount == amount)
}

fn log_adopt_mismatch(row: &TransferRow, partner_move_id: &str) {
    log(
        "bank.personal_transfer_adopt_mismatch",
        vec![
            ("transferId", Json::str(row.transfer_id.clone())),
            ("partnerMoveId", Json::str(partner_move_id)),
        ],
    );
}

fn sweep_stale(d: &Deps<'_>, user_id: &str) -> Result<(), Refusal> {
    let cutoff = d.now.0 - terms::STALE_RESERVATION_MS;
    let rows = with(d.store, |c| {
        c.query(
            &format!(
                "SELECT {COLS} FROM bank.personal_transfers \
                 WHERE from_user_id = $1 AND status = 'reserved' AND created_at < {}",
                at("$2")
            ),
            &[&user_id, &cutoff],
        )
        .map_err(|e| pg(&e))
    })?;
    let partner = d.custody.bank_for(user_id);
    for row in transfer_rows(&rows)? {
        with_lock(d.store, SEND_LOCK, &row.transfer_id, || {
            if with(d.store, |c| by_id(c, &row.transfer_id))?.as_ref() != Some(&row) {
                return Ok(());
            }
            let key = send_key(&row.transfer_id);
            let Some(moved) = partner.as_ref().and_then(|p| p.move_by_key(&key)) else {
                abandon(d, &row.transfer_id)?;
                return Ok(());
            };
            if !partner_move_is_send(
                d,
                &moved,
                &row.from_space_id,
                &row.to_user_id,
                &row.asset_id,
                row.amount,
            )? {
                log_adopt_mismatch(&row, &moved.id);
                return Ok(());
            }
            mark_posted(d, &row.transfer_id, &moved.id)?;
            Ok(())
        })?;
    }
    Ok(())
}

fn hold_for_review(
    d: &Deps<'_>,
    transfer_id: &str,
    ask: &review::SendAsk<'_>,
) -> Result<Option<HeldView>, Refusal> {
    if let Some(earlier) = review_row(d, transfer_id)? {
        if !review::same_held_send(&earlier, ask) {
            return Err(transfer_conflict(transfer_id));
        }
        return Ok((earlier.status != "released").then(|| review::held_view(&earlier)));
    }
    let rule = review::rule_of(d.w.settings.send_review.as_deref());
    let Some(reason) = review::reason(rule.as_ref(), ask.asset_id, ask.amount) else {
        return Ok(None);
    };
    moves::assert_can_receive(d, ask.to_user_id)?;
    let (from_handle, to_handle) = snapshot_handles(d, ask.actor_user_id, ask.to_user_id);
    let held = in_tx(d.store, |tx| {
        lock_sender(tx, ask.actor_user_id, ask.asset_id)?;
        if by_id(tx, transfer_id)?.is_some() {
            return Ok(None);
        }
        terms::assert_within_terms(tx, ask.actor_user_id, ask.asset_id, ask.amount, d.now)?;
        tx.execute(
            &format!(
                "INSERT INTO bank.personal_send_reviews ( \
                   transfer_id, from_user_id, from_space_id, to_user_id, asset_id, amount, note, reference, request_id, \
                   from_handle, to_handle, reason_class, status, created_at \
                 ) VALUES ($1, $2, $3::text::uuid, $4, $5, $6::text::numeric, $7, $8, $9::text::uuid, $10, $11, $12, \
                   'in_review', {}) \
                 ON CONFLICT (transfer_id) DO NOTHING",
                at("$13")
            ),
            &[
                &transfer_id,
                &ask.actor_user_id,
                &ask.from_space_id,
                &ask.to_user_id,
                &ask.asset_id,
                &format_amount(ask.amount),
                &ask.note,
                &ask.reference,
                &ask.request_id,
                &from_handle,
                &to_handle,
                &reason,
                &d.now.0,
            ],
        )
        .map_err(|e| pg(&e))?;
        let rows = tx
            .query(
                &format!(
                    "SELECT {} FROM bank.personal_send_reviews WHERE transfer_id = $1",
                    review::COLS
                ),
                &[&transfer_id],
            )
            .map_err(|e| pg(&e))?;
        rows.first().map(ReviewRow::from_row).transpose()
    })?;
    let Some(row) = held else {
        return Ok(None);
    };
    if !review::same_held_send(&row, ask) {
        return Err(transfer_conflict(transfer_id));
    }
    Ok(Some(review::held_view(&row)))
}

fn held_decided(status: &str) -> Refusal {
    refuse(
        "bank.held_send_decided",
        format!("The held payment is {status} (bank.held_send_decided)"),
    )
}

fn review_rows(rows: &[Row]) -> Result<Option<ReviewRow>, Refusal> {
    rows.first().map(ReviewRow::from_row).transpose()
}

/// The door that pays a held send out is not built at the partner bank, and INTAFACED holds no customer money itself:
/// a held send waits until it is refused.
pub fn release_held(d: &Deps<'_>, transfer_id: &str) -> Result<HeldView, Refusal> {
    let row = review_row(d, transfer_id)?.ok_or_else(held_not_found)?;
    match row.status.as_str() {
        "released" => Ok(review::held_view(&row)),
        "in_review" | "releasing" if d.custody.bank_for(&row.from_user_id).is_some() => {
            Err(moves::partner_path_not_built())
        }
        "in_review" | "releasing" => Err(super::no_partner_bank()),
        other => Err(held_decided(other)),
    }
}

pub fn reject_held(
    d: &Deps<'_>,
    transfer_id: &str,
    operator_id: &str,
) -> Result<HeldView, Refusal> {
    let now = d.now.0;
    let rejected = in_tx(d.store, |tx| {
        let rows = tx
            .query(
                &format!(
                    "UPDATE bank.personal_send_reviews SET status = 'rejected', decided_by = $2, decided_at = {} \
                     WHERE transfer_id = $1 AND status = 'in_review' \
                     AND NOT EXISTS (SELECT 1 FROM bank.personal_transfers WHERE transfer_id = $1) RETURNING {}",
                    at("$3"),
                    review::COLS
                ),
                &[&transfer_id, &operator_id, &now],
            )
            .map_err(|e| pg(&e))?;
        let done = review_rows(&rows)?;
        if let Some(request_id) = done.as_ref().and_then(|r| r.request_id.as_deref()) {
            tx.execute(
                &format!(
                    "UPDATE bank.personal_requests SET claim_transfer_id = NULL, updated_at = {} \
                     WHERE id = $1::text::uuid AND claim_transfer_id = $2 AND status = 'open'",
                    at("$3")
                ),
                &[&request_id, &transfer_id, &now],
            )
            .map_err(|e| pg(&e))?;
        }
        Ok(done)
    })?;
    if let Some(r) = rejected {
        return Ok(review::held_view(&r));
    }
    let row = review_row(d, transfer_id)?.ok_or_else(held_not_found)?;
    if row.status == "rejected" {
        return Ok(review::held_view(&row));
    }
    Err(held_decided(&row.status))
}

fn opt_text<'v>(v: &'v service_kit::schema::Value, key: &str) -> Option<&'v str> {
    v.get(key).as_str()
}

fn to_user(d: &Deps<'_>, ctx: &crate::door::Ctx<'_>) -> Result<Json, Refusal> {
    let Some(principal) = ctx.principal else {
        return Err(Refusal::Other(
            "transfers.toUser has no principal".to_owned(),
        ));
    };
    let user = principal.user_id.as_str();
    let input = &ctx.input;
    assert_partner_answering(d, user)?;
    let from = with(d.store, |c| {
        let from = space::get(c, text(input, "fromSpaceId"))?;
        assert_may_take_out(c, user, &from.id, &from.user_id)?;
        Ok(from)
    })?;
    schedules::assert_self(user, &from.user_id)?;
    let note = plain_note(opt_text(input, "note"))?;
    let reference = plain_reference(opt_text(input, "reference"))?;
    let transfer_id = text(input, "transferId");
    let to_user_id = text(input, "toUserId");
    let request_id = opt_text(input, "requestId");
    let amount_text = text(input, "amount");
    let amount = parse_amount(amount_text).map_err(Refusal::Other)?;
    safety::assert_extras_allow(
        d.w.extras.as_ref(),
        user,
        to_user_id,
        &from.asset_id,
        amount,
    )?;
    if step_up::enforced(d) && to_user_id != user {
        let binding = step_up::to_user_binding(&step_up::ToUser {
            actor: user,
            transfer_id,
            from_space_id: text(input, "fromSpaceId"),
            to_user_id,
            asset_id: &from.asset_id,
            amount: amount_text,
            note: note.as_deref(),
            reference: reference.as_deref(),
            request_id,
        });
        step_up::require(d, principal, &binding, opt_text(input, "stepUpApprovalId"))?;
    }
    let sent = send(
        d,
        &SendInput {
            actor_user_id: user,
            transfer_id,
            from_space_id: text(input, "fromSpaceId"),
            to_user_id,
            amount,
            note: note.as_deref(),
            reference: reference.as_deref(),
            request_id,
        },
    )
    .map_err(|e| e.refusal)?;
    match sent {
        Sent::Held(held) => Err(review::held_refusal(&held)),
        Sent::Posted(view) => Ok(view.sent()),
    }
}

fn text<'v>(v: &'v service_kit::schema::Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

pub fn answer(d: &Deps<'_>, ctx: &crate::door::Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    Some(match ctx.call.path {
        "transfers.held" => held_send(d, user, text(input, "transferId")).map(|v| v.json()),
        "transfers.sent" => sent_status(d, user, text(input, "transferId")),
        "transfers.quote" => (|| {
            let asset = text(input, "assetId");
            let amount = parse_amount(text(input, "amount")).map_err(Refusal::Other)?;
            let mut q = with(d.store, |c| {
                super::terms::quote(c, user, asset, amount, d.now)
            })?;
            let network_fee = match d.custody.bank_for(user) {
                Some(p) => {
                    let limits = p.limits(user, asset, d.now)?;
                    q.restrict_to(&limits);
                    limits
                        .send_fee
                        .map_or(Json::Null, |f| Json::str(format_amount(f)))
                }
                None => Json::str("0"),
            };
            Ok(q.json(Some(if partner_fee_known(d, user) {
                network_fee
            } else {
                Json::Null
            })))
        })(),
        "transfers.toUser" => to_user(d, ctx),
        _ => return None,
    })
}

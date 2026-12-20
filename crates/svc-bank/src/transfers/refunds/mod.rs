pub mod rules;

use postgres::{GenericClient, Row, Transaction};
use service_kit::edge::Principal;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;
use service_kit::trpc::TrpcError;

use super::personal::{self, TransferRow};
use super::{Deps, moves, ports, requests, step_up};
use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::ports::{LedgerAccount, LedgerTx, PostFailure};
use crate::spaces::space::{self, at, in_tx, pg, with};
use rules::{Booked, Decision, Hold, IssueAsk};

const REFUND_COLS: &str = "refund_id, transfer_id, sequence, from_user_id, from_space_id::text, to_user_id, \
     to_space_id::text, asset_id, amount::text, ask_id::text, note, status, ledger_tx_id, \
     floor(extract(epoch from created_at) * 1000)::int8, floor(extract(epoch from posted_at) * 1000)::int8";

const ASK_COLS: &str = "id::text, idempotency_key, transfer_id, asker_user_id, recipient_user_id, asset_id, \
     amount::text, note, status, refund_id, decline_note, \
     floor(extract(epoch from created_at) * 1000)::int8, floor(extract(epoch from decided_at) * 1000)::int8";

fn opt(s: Option<&String>) -> Json {
    s.map_or(Json::Null, |v| Json::str(v.clone()))
}

fn when(t: Option<Instant>) -> Json {
    t.map_or(Json::Null, |t| Json::str(t.iso()))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefundRow {
    pub refund_id: String,
    pub transfer_id: String,
    pub sequence: i64,
    pub from_user_id: String,
    pub from_space_id: String,
    pub to_user_id: String,
    pub to_space_id: String,
    pub asset_id: String,
    pub amount: Amount,
    pub ask_id: Option<String>,
    pub note: Option<String>,
    pub status: String,
    pub ledger_tx_id: Option<String>,
    pub created_at: Instant,
    pub posted_at: Option<Instant>,
}

impl RefundRow {
    fn from_row(r: &Row) -> Result<RefundRow, Refusal> {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
        Ok(RefundRow {
            refund_id: s(0)?,
            transfer_id: s(1)?,
            sequence: i64::from(r.try_get::<_, i32>(2).map_err(|e| pg(&e))?),
            from_user_id: s(3)?,
            from_space_id: s(4)?,
            to_user_id: s(5)?,
            to_space_id: s(6)?,
            asset_id: s(7)?,
            amount: parse_amount(&s(8)?).map_err(Refusal::Other)?,
            ask_id: o(9)?,
            note: o(10)?,
            status: s(11)?,
            ledger_tx_id: o(12)?,
            created_at: Instant(r.try_get::<_, i64>(13).map_err(|e| pg(&e))?),
            posted_at: r
                .try_get::<_, Option<i64>>(14)
                .map_err(|e| pg(&e))?
                .map(Instant),
        })
    }

    pub fn posted(&self) -> bool {
        self.status == "posted"
    }

    fn booked(&self) -> Booked {
        Booked {
            sequence: self.sequence,
            amount: self.amount,
            ask_id: self.ask_id.clone(),
            note: self.note.clone(),
            posted: self.posted(),
        }
    }

    pub fn json(&self) -> Json {
        let done = self.posted();
        Json::obj([
            ("refundId", Json::str(self.refund_id.clone())),
            ("transferId", Json::str(self.transfer_id.clone())),
            ("sequence", Json::int(self.sequence)),
            ("amount", Json::str(format_amount(self.amount))),
            ("assetId", Json::str(self.asset_id.clone())),
            (
                "status",
                Json::str(if done { "completed" } else { "confirming" }),
            ),
            (
                "ledgerTxId",
                if done {
                    opt(self.ledger_tx_id.as_ref())
                } else {
                    Json::Null
                },
            ),
            ("askId", opt(self.ask_id.as_ref())),
            ("note", opt(self.note.as_ref())),
            ("createdAt", Json::str(self.created_at.iso())),
            ("postedAt", when(self.posted_at.filter(|_| done))),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AskRow {
    pub ask_id: String,
    pub idempotency_key: String,
    pub transfer_id: String,
    pub asker_user_id: String,
    pub recipient_user_id: String,
    pub asset_id: String,
    pub amount: Amount,
    pub note: Option<String>,
    pub status: String,
    pub refund_id: Option<String>,
    pub decline_note: Option<String>,
    pub created_at: Instant,
    pub decided_at: Option<Instant>,
}

impl AskRow {
    fn from_row(r: &Row) -> Result<AskRow, Refusal> {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
        Ok(AskRow {
            ask_id: s(0)?,
            idempotency_key: s(1)?,
            transfer_id: s(2)?,
            asker_user_id: s(3)?,
            recipient_user_id: s(4)?,
            asset_id: s(5)?,
            amount: parse_amount(&s(6)?).map_err(Refusal::Other)?,
            note: o(7)?,
            status: s(8)?,
            refund_id: o(9)?,
            decline_note: o(10)?,
            created_at: Instant(r.try_get::<_, i64>(11).map_err(|e| pg(&e))?),
            decided_at: r
                .try_get::<_, Option<i64>>(12)
                .map_err(|e| pg(&e))?
                .map(Instant),
        })
    }

    pub fn json(&self) -> Json {
        Json::obj([
            ("askId", Json::str(self.ask_id.clone())),
            ("transferId", Json::str(self.transfer_id.clone())),
            ("askerUserId", Json::str(self.asker_user_id.clone())),
            ("recipientUserId", Json::str(self.recipient_user_id.clone())),
            ("assetId", Json::str(self.asset_id.clone())),
            ("amount", Json::str(format_amount(self.amount))),
            ("note", opt(self.note.as_ref())),
            ("status", Json::str(self.status.clone())),
            ("refundId", opt(self.refund_id.as_ref())),
            ("declineNote", opt(self.decline_note.as_ref())),
            ("createdAt", Json::str(self.created_at.iso())),
            ("decidedAt", when(self.decided_at)),
        ])
    }
}

fn refund_rows(rows: &[Row]) -> Result<Vec<RefundRow>, Refusal> {
    rows.iter().map(RefundRow::from_row).collect()
}

fn ask_rows(rows: &[Row]) -> Result<Vec<AskRow>, Refusal> {
    rows.iter().map(AskRow::from_row).collect()
}

pub fn refunds_of(
    c: &mut impl GenericClient,
    transfer_id: &str,
) -> Result<Vec<RefundRow>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT {REFUND_COLS} FROM bank.personal_refunds WHERE transfer_id = $1 ORDER BY sequence"
            ),
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))?;
    refund_rows(&rows)
}

fn refund_by_id(c: &mut impl GenericClient, refund_id: &str) -> Result<Option<RefundRow>, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {REFUND_COLS} FROM bank.personal_refunds WHERE refund_id = $1"),
            &[&refund_id],
        )
        .map_err(|e| pg(&e))?;
    Ok(refund_rows(&rows)?.into_iter().next())
}

fn ask_query(
    c: &mut impl GenericClient,
    clause: &str,
    params: &[&(dyn postgres::types::ToSql + Sync)],
) -> Result<Vec<AskRow>, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {ASK_COLS} FROM bank.personal_refund_asks WHERE {clause}"),
            params,
        )
        .map_err(|e| pg(&e))?;
    ask_rows(&rows)
}

fn ask_by_key(
    c: &mut impl GenericClient,
    asker: &str,
    key: &str,
) -> Result<Option<AskRow>, Refusal> {
    Ok(ask_query(
        c,
        "asker_user_id = $1 AND idempotency_key = $2",
        &[&asker, &key],
    )?
    .into_iter()
    .next())
}

fn ask_for_update(tx: &mut Transaction<'_>, ask_id: &str) -> Result<Option<AskRow>, Refusal> {
    Ok(ask_query(tx, "id = $1::text::uuid FOR UPDATE", &[&ask_id])?
        .into_iter()
        .next())
}

fn asks_of(c: &mut impl GenericClient, transfer_id: &str) -> Result<Vec<AskRow>, Refusal> {
    ask_query(
        c,
        "transfer_id = $1 ORDER BY created_at DESC, id",
        &[&transfer_id],
    )
}

fn hold_of(c: &mut impl GenericClient, transfer_id: &str) -> Result<Hold, Refusal> {
    let rows = c
        .query(
            "SELECT state FROM bank.received_holds WHERE transfer_id = $1",
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))?;
    let state: Option<String> = match rows.first() {
        Some(r) => Some(r.try_get(0).map_err(|e| pg(&e))?),
        None => None,
    };
    Ok(Hold::of(state.as_deref()))
}

fn lock_payment(
    tx: &mut Transaction<'_>,
    transfer_id: &str,
) -> Result<Option<TransferRow>, Refusal> {
    let rows = tx
        .query(
            &format!(
                "SELECT {} FROM bank.personal_transfers WHERE transfer_id = $1 FOR UPDATE",
                personal::COLS
            ),
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))?;
    Ok(personal::transfer_rows(&rows)?.into_iter().next())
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

fn transfer_not_found(id: &str) -> Refusal {
    refuse(
        "bank.personal_transfer_not_found",
        format!("Transfer {id} not found (bank.personal_transfer_not_found)"),
    )
}

fn ask_not_found() -> Refusal {
    refuse(
        "bank.personal_refund_not_found",
        "No refund ask with that id (bank.personal_refund_not_found)",
    )
}

fn unconfirmed(refund_id: &str) -> Refusal {
    refuse(
        "bank.personal_refund_unconfirmed",
        format!(
            "The ledger has not yet confirmed {refund_id}. Read the payment, or retry with the same refund number: it is never sent twice."
        ),
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Role {
    Sender,
    Recipient,
    Either,
}

fn payment_for(
    d: &Deps<'_>,
    actor: &str,
    transfer_id: &str,
    role: Role,
) -> Result<TransferRow, Refusal> {
    let party = |r: &TransferRow| match role {
        Role::Sender => r.from_user_id == actor,
        Role::Recipient => r.to_user_id == actor,
        Role::Either => r.from_user_id == actor || r.to_user_id == actor,
    };
    with(d.store, |c| personal::by_id(c, transfer_id))?
        .filter(|r| r.status == "posted" && !actor.is_empty() && party(r))
        .ok_or_else(|| transfer_not_found(transfer_id))
}

fn ledger_path(d: &Deps<'_>, payment: &TransferRow) -> Result<(), Refusal> {
    let at_partner = payment.partner_move_id.is_some()
        || payment.ledger_tx_id.is_none()
        || d.custody.bank_for(&payment.from_user_id).is_some()
        || d.custody.bank_for(&payment.to_user_id).is_some();
    if at_partner {
        return Err(moves::partner_path_not_built());
    }
    Ok(())
}

fn accounts(d: &Deps<'_>, row: &RefundRow) -> Result<(LedgerAccount, LedgerAccount), Refusal> {
    with(d.store, |c| {
        Ok((
            space::get(c, &row.from_space_id)?.ledger_account(),
            space::get(c, &row.to_space_id)?.ledger_account(),
        ))
    })
}

fn is_this_refund(d: &Deps<'_>, tx: &LedgerTx, row: &RefundRow) -> Result<bool, Refusal> {
    let (from, to) = accounts(d, row)?;
    moves::booked_matches(d, tx, &from, &to, row.amount)
}

fn abandon(d: &Deps<'_>, refund_id: &str) -> Result<(), Refusal> {
    with(d.store, |c| {
        c.execute(
            "DELETE FROM bank.personal_refunds WHERE refund_id = $1 AND status = 'reserved'",
            &[&refund_id],
        )
        .map_err(|e| pg(&e))?;
        Ok(())
    })
}

fn restore_posted(
    tx: &mut Transaction<'_>,
    row: &RefundRow,
    ledger_tx_id: &str,
    now: i64,
) -> Result<RefundRow, Refusal> {
    let sequence = i32::try_from(row.sequence)
        .map_err(|_| Refusal::Other(format!("refund sequence {} is out of range", row.sequence)))?;
    let sql = format!(
        "INSERT INTO bank.personal_refunds ( \
           refund_id, transfer_id, sequence, from_user_id, from_space_id, to_user_id, to_space_id, \
           asset_id, amount, ask_id, note, status, ledger_tx_id, created_at, posted_at \
         ) VALUES ($1, $2, $3, $4, $5::text::uuid, $6, $7::text::uuid, $8, $9::text::numeric, \
           $10::text::uuid, $11, 'posted', $12, {}, {}) \
         ON CONFLICT DO NOTHING RETURNING {REFUND_COLS}",
        at("$13"),
        at("$14")
    );
    let amount = format_amount(row.amount);
    for ask_id in [row.ask_id.as_ref(), None] {
        let rows = tx
            .query(
                &sql,
                &[
                    &row.refund_id,
                    &row.transfer_id,
                    &sequence,
                    &row.from_user_id,
                    &row.from_space_id,
                    &row.to_user_id,
                    &row.to_space_id,
                    &row.asset_id,
                    &amount,
                    &ask_id,
                    &row.note,
                    &ledger_tx_id,
                    &row.created_at.0,
                    &now,
                ],
            )
            .map_err(|e| pg(&e))?;
        if let Some(r) = refund_rows(&rows)?.into_iter().next() {
            return Ok(r);
        }
        if let Some(r) = refund_by_id(tx, &row.refund_id)? {
            return Ok(r);
        }
    }
    Err(Refusal::Other(format!(
        "refund {} could not be recorded as posted",
        row.refund_id
    )))
}

pub fn mark_posted(
    d: &Deps<'_>,
    row: &RefundRow,
    ledger_tx_id: &str,
) -> Result<RefundRow, Refusal> {
    let now = d.now.0;
    in_tx(d.store, |tx| {
        let updated = tx
            .query(
                &format!(
                    "UPDATE bank.personal_refunds SET status = 'posted', ledger_tx_id = $2, posted_at = {} \
                     WHERE refund_id = $1 AND status = 'reserved' RETURNING {REFUND_COLS}",
                    at("$3")
                ),
                &[&row.refund_id, &ledger_tx_id, &now],
            )
            .map_err(|e| pg(&e))?;
        let done = match refund_rows(&updated)?.into_iter().next() {
            Some(r) => r,
            None => match refund_by_id(tx, &row.refund_id)? {
                Some(r) => r,
                None => restore_posted(tx, row, ledger_tx_id, now)?,
            },
        };
        if let Some(ask_id) = &done.ask_id {
            tx.execute(
                &format!(
                    "UPDATE bank.personal_refund_asks SET status = 'refunded', refund_id = $2, \
                     decided_at = {t}, updated_at = {t} WHERE id = $1::text::uuid AND status = 'open'",
                    t = at("$3")
                ),
                &[ask_id, &done.refund_id, &now],
            )
            .map_err(|e| pg(&e))?;
        }
        Ok(done)
    })
}

pub fn settle(d: &Deps<'_>, transfer_id: &str) -> Result<(), Refusal> {
    let rows = with(d.store, |c| refunds_of(c, transfer_id))?;
    for row in rows.iter().filter(|r| !r.posted()) {
        let Ok(found) = d
            .ledger
            .tx_by_key(&rules::ledger_key(&row.transfer_id, row.sequence))
        else {
            continue;
        };
        match found {
            Some(tx) => match is_this_refund(d, &tx, row) {
                Ok(true) => {
                    mark_posted(d, row, &tx.id)?;
                }
                Ok(false) | Err(_) => log(
                    "bank.personal_refund_adopt_mismatch",
                    vec![
                        ("refundId", Json::str(row.refund_id.clone())),
                        ("ledgerTxId", Json::str(tx.id.clone())),
                    ],
                ),
            },
            None if d.now.0.saturating_sub(row.created_at.0)
                >= personal::POST_IN_FLIGHT_BOUND_MS =>
            {
                abandon(d, &row.refund_id)?;
            }
            None => {}
        }
    }
    Ok(())
}

fn refusal_of(d: &Deps<'_>, f: &PostFailure, user_id: &str, asset_id: &str) -> Refusal {
    if f.code() == Some("ledger.frozen") {
        return Refusal::Trpc(TrpcError::caused(
            "PRECONDITION_FAILED",
            "ledger.frozen",
            "ledger.frozen",
        ));
    }
    moves::spend_refusal(d, moves::post_refusal(f), user_id, asset_id)
}

fn post(d: &Deps<'_>, row: &RefundRow, fresh: bool) -> Result<String, Refusal> {
    let (from, to) = accounts(d, row)?;
    let key = rules::ledger_key(&row.transfer_id, row.sequence);
    let other = || rules::conflict(&format!("The ledger entry under {}", row.refund_id));
    match moves::post_bank_transfer(
        d,
        &row.transfer_id,
        row.sequence,
        &from,
        &to,
        row.amount,
        rules::KEY_SPACE,
    ) {
        Ok(tx) => {
            if moves::booked_matches(d, &tx, &from, &to, row.amount)? {
                Ok(tx.id)
            } else {
                Err(other())
            }
        }
        Err(f) if f.proves_not_committed() => {
            let earlier_may_land = !fresh
                && d.now.0.saturating_sub(row.created_at.0) < personal::POST_IN_FLIGHT_BOUND_MS;
            if !earlier_may_land {
                abandon(d, &row.refund_id)?;
            }
            Err(refusal_of(d, &f, &row.from_user_id, &row.asset_id))
        }
        Err(f) => match d.ledger.tx_by_key(&key) {
            Ok(Some(tx)) => {
                if moves::booked_matches(d, &tx, &from, &to, row.amount)? {
                    Ok(tx.id)
                } else {
                    Err(other())
                }
            }
            Ok(None) | Err(_) => {
                log(
                    "bank.personal_refund_unconfirmed",
                    vec![
                        ("refundId", Json::str(row.refund_id.clone())),
                        ("detail", Json::str(f.message())),
                    ],
                );
                Err(unconfirmed(&row.refund_id))
            }
        },
    }
}

fn spaces_for(d: &Deps<'_>, payment: &TransferRow) -> Result<(String, String), Refusal> {
    let from = with(d.store, |c| {
        let Some(own) = moves::find_primary(c, &payment.to_user_id, &payment.asset_id)? else {
            return Err(refuse(
                "bank.space_not_found",
                "The account this payment arrived in is not open, so nothing can be refunded from it.",
            ));
        };
        moves::resolve_for_debit(c, &own.id, d.now)
    })?;
    let Some(dest) = moves::primary_for_credit(d, &payment.from_user_id, &payment.asset_id)? else {
        return Err(refuse(
            "bank.recipient_cannot_receive",
            moves::RECIPIENT_CANNOT_RECEIVE_MESSAGE,
        ));
    };
    let to = with(d.store, |c| {
        moves::resolve_for_credit(d, c, &dest.id, Some(&payment.to_user_id), None)
    })?;
    Ok((from.id, to.id))
}

pub struct Issue<'a> {
    pub actor: &'a str,
    pub transfer_id: &'a str,
    pub sequence: i64,
    pub amount: Amount,
    pub amount_text: &'a str,
    pub ask_id: Option<&'a str>,
    pub note: Option<&'a str>,
    pub step_up_approval_id: Option<&'a str>,
}

pub fn issue(d: &Deps<'_>, principal: &Principal, i: &Issue<'_>) -> Result<RefundRow, Refusal> {
    let note = requests::plain_note(i.note)?;
    let payment = payment_for(d, i.actor, i.transfer_id, Role::Recipient)?;
    ledger_path(d, &payment)?;
    let id = rules::refund_id(&payment.transfer_id, i.sequence);
    let ask = IssueAsk {
        sequence: i.sequence,
        amount: i.amount,
        ask_id: i.ask_id,
        note: note.as_deref(),
    };
    let earlier = with(d.store, |c| refund_by_id(c, &id))?;
    if let Some(row) = &earlier
        && row.posted()
    {
        return match rules::decide(Hold::None, payment.amount, &[row.booked()], &ask) {
            Ok(Decision::Replay) => Ok(row.clone()),
            Ok(Decision::Reserve) | Err(_) => {
                Err(rules::conflict(&format!("Refund {}", i.sequence)))
            }
        };
    }
    settle(d, &payment.transfer_id)?;
    super::custody_guard(d)?;
    ports::assert_security_lock_open(d.w.lock.as_ref(), i.actor, "a refund")?;
    crate::kyc_gates::assert_capability_active(
        d.w.kyc_gates.as_deref(),
        i.actor,
        crate::kyc_gates::transfer_capability_for_asset(&payment.asset_id),
        "a refund",
    )?;
    moves::assert_can_send(d, i.actor)?;
    let (from_space_id, to_space_id) = match with(d.store, |c| refund_by_id(c, &id))? {
        Some(r) => (r.from_space_id, r.to_space_id),
        None => spaces_for(d, &payment)?,
    };
    if step_up::enforced(d) {
        let binding = step_up::to_user_binding(&step_up::ToUser {
            actor: i.actor,
            transfer_id: &id,
            from_space_id: &from_space_id,
            to_user_id: &payment.from_user_id,
            asset_id: &payment.asset_id,
            amount: i.amount_text,
            note: note.as_deref(),
            reference: None,
            request_id: None,
        });
        step_up::require(d, principal, &binding, i.step_up_approval_id)?;
    }
    let (fresh, row) = in_tx(d.store, |tx| {
        let payment = lock_payment(tx, &payment.transfer_id)?
            .filter(|p| p.status == "posted" && p.to_user_id == i.actor)
            .ok_or_else(|| transfer_not_found(i.transfer_id))?;
        let hold = hold_of(tx, &payment.transfer_id)?;
        let rows = refunds_of(tx, &payment.transfer_id)?;
        let booked: Vec<Booked> = rows.iter().map(RefundRow::booked).collect();
        if let Some(a) = i.ask_id
            && !booked.iter().any(|b| b.sequence == i.sequence)
        {
            let asked = ask_for_update(tx, a)?
                .filter(|x| x.transfer_id == payment.transfer_id && x.recipient_user_id == i.actor)
                .ok_or_else(ask_not_found)?;
            if asked.status != "open" {
                return Err(rules::ask_closed(&asked.status));
            }
        }
        match rules::decide(hold, rules::received(payment.amount, hold), &booked, &ask)? {
            Decision::Replay => rows
                .into_iter()
                .find(|r| r.sequence == i.sequence)
                .map(|r| (false, r))
                .ok_or_else(|| Refusal::Other(format!("refund {id} vanished under its lock"))),
            Decision::Reserve => {
                let sequence = i32::try_from(i.sequence).map_err(|_| {
                    rules::sequence_refusal(i.sequence, rules::next_sequence(&booked))
                })?;
                let inserted = tx
                    .query(
                        &format!(
                            "INSERT INTO bank.personal_refunds ( \
                               refund_id, transfer_id, sequence, from_user_id, from_space_id, to_user_id, \
                               to_space_id, asset_id, amount, ask_id, note, status, created_at \
                             ) VALUES ($1, $2, $3, $4, $5::text::uuid, $6, $7::text::uuid, $8, $9::text::numeric, \
                               $10::text::uuid, $11, 'reserved', {}) \
                             RETURNING {REFUND_COLS}",
                            at("$12")
                        ),
                        &[
                            &id,
                            &payment.transfer_id,
                            &sequence,
                            &payment.to_user_id,
                            &from_space_id,
                            &payment.from_user_id,
                            &to_space_id,
                            &payment.asset_id,
                            &format_amount(i.amount),
                            &i.ask_id,
                            &note,
                            &d.now.0,
                        ],
                    )
                    .map_err(|e| pg(&e))?;
                refund_rows(&inserted)?
                    .into_iter()
                    .next()
                    .map(|r| (true, r))
                    .ok_or_else(|| {
                        Refusal::Other("the refund reservation returned no row".to_owned())
                    })
            }
        }
    })?;
    if row.posted() {
        return Ok(row);
    }
    let ledger_tx_id = post(d, &row, fresh)?;
    mark_posted(d, &row, &ledger_tx_id)
}

pub struct NewAsk<'a> {
    pub actor: &'a str,
    pub transfer_id: &'a str,
    pub amount: Option<Amount>,
    pub note: Option<&'a str>,
    pub idempotency_key: &'a str,
}

pub fn ask(d: &Deps<'_>, a: &NewAsk<'_>) -> Result<AskRow, Refusal> {
    let note = requests::plain_note(a.note)?;
    let key = a.idempotency_key.trim();
    let same = |row: &AskRow| {
        row.transfer_id == a.transfer_id
            && a.amount.is_none_or(|x| x == row.amount)
            && row.note == note
    };
    let replay = |row: AskRow| {
        if same(&row) {
            Ok(row)
        } else {
            Err(rules::conflict("This refund ask"))
        }
    };
    if let Some(row) = with(d.store, |c| ask_by_key(c, a.actor, key))? {
        return replay(row);
    }
    let payment = payment_for(d, a.actor, a.transfer_id, Role::Sender)?;
    ledger_path(d, &payment)?;
    settle(d, &payment.transfer_id)?;
    let made = in_tx(d.store, |tx| {
        let payment = lock_payment(tx, &payment.transfer_id)?
            .filter(|p| p.status == "posted" && p.from_user_id == a.actor)
            .ok_or_else(|| transfer_not_found(a.transfer_id))?;
        if let Some(row) = ask_by_key(tx, a.actor, key)? {
            return Ok(Some(row));
        }
        let open = ask_query(
            tx,
            "transfer_id = $1 AND status = 'open'",
            &[&payment.transfer_id],
        )?;
        if !open.is_empty() {
            return Err(rules::ask_open());
        }
        let hold = hold_of(tx, &payment.transfer_id)?;
        let booked: Vec<Booked> = refunds_of(tx, &payment.transfer_id)?
            .iter()
            .map(RefundRow::booked)
            .collect();
        let amount = rules::ask_amount(
            hold,
            rules::received(payment.amount, hold),
            &booked,
            a.amount,
        )?;
        let now = d.now.0;
        let rows = tx
            .query(
                &format!(
                    "INSERT INTO bank.personal_refund_asks ( \
                       idempotency_key, transfer_id, asker_user_id, recipient_user_id, asset_id, amount, note, \
                       status, created_at, updated_at \
                     ) VALUES ($1, $2, $3, $4, $5, $6::text::numeric, $7, 'open', {t}, {t}) \
                     ON CONFLICT DO NOTHING RETURNING {ASK_COLS}",
                    t = at("$8")
                ),
                &[
                    &key,
                    &payment.transfer_id,
                    &payment.from_user_id,
                    &payment.to_user_id,
                    &payment.asset_id,
                    &format_amount(amount),
                    &note,
                    &now,
                ],
            )
            .map_err(|e| pg(&e))?;
        Ok(ask_rows(&rows)?.into_iter().next())
    })?;
    match made {
        Some(row) => replay(row),
        None => match with(d.store, |c| ask_by_key(c, a.actor, key))? {
            Some(row) => replay(row),
            None => Err(rules::ask_open()),
        },
    }
}

pub fn close(
    d: &Deps<'_>,
    actor: &str,
    ask_id: &str,
    decline: bool,
    note: Option<&str>,
) -> Result<AskRow, Refusal> {
    let note = if decline {
        requests::plain_note(note)?
    } else {
        None
    };
    let target = if decline { "declined" } else { "cancelled" };
    let now = d.now.0;
    in_tx(d.store, |tx| {
        let row = ask_for_update(tx, ask_id)?
            .filter(|r| {
                !actor.is_empty()
                    && if decline {
                        r.recipient_user_id == actor
                    } else {
                        r.asker_user_id == actor
                    }
            })
            .ok_or_else(ask_not_found)?;
        if row.status == target {
            return Ok(row);
        }
        if row.status != "open" {
            return Err(rules::ask_closed(&row.status));
        }
        let taken = tx
            .query(
                "SELECT 1 FROM bank.personal_refunds WHERE ask_id = $1::text::uuid",
                &[&ask_id],
            )
            .map_err(|e| pg(&e))?;
        if !taken.is_empty() {
            return Err(rules::ask_closed("being refunded"));
        }
        let rows = tx
            .query(
                &format!(
                    "UPDATE bank.personal_refund_asks SET status = $2, decline_note = $3, decided_at = {t}, \
                     updated_at = {t} WHERE id = $1::text::uuid AND status = 'open' RETURNING {ASK_COLS}",
                    t = at("$4")
                ),
                &[&ask_id, &target, &note, &now],
            )
            .map_err(|e| pg(&e))?;
        ask_rows(&rows)?
            .into_iter()
            .next()
            .ok_or_else(|| Refusal::Other(format!("refund ask {ask_id} changed under its lock")))
    })
}

pub fn for_transfer(d: &Deps<'_>, actor: &str, transfer_id: &str) -> Result<Json, Refusal> {
    let payment = payment_for(d, actor, transfer_id, Role::Either)?;
    let partner = ledger_path(d, &payment).is_err();
    if !partner {
        settle(d, &payment.transfer_id)?;
    }
    let (rows, asks, hold) = with(d.store, |c| {
        Ok((
            refunds_of(c, &payment.transfer_id)?,
            asks_of(c, &payment.transfer_id)?,
            hold_of(c, &payment.transfer_id)?,
        ))
    })?;
    let booked: Vec<Booked> = rows.iter().map(RefundRow::booked).collect();
    let received = rules::received(payment.amount, hold);
    let blocker = if partner {
        Some("bank.partner_path_not_built")
    } else if hold == Hold::Open {
        Some("bank.personal_refund_on_hold")
    } else {
        None
    };
    let refundable = if blocker.is_some() {
        Amount::ZERO
    } else {
        rules::left(received, &booked)
    };
    let posted = rules::posted_total(&booked);
    let state = if hold == Hold::Returned {
        "returned"
    } else {
        rules::state(received, &booked)
    };
    Ok(Json::obj([
        ("transferId", Json::str(payment.transfer_id.clone())),
        (
            "role",
            Json::str(if payment.from_user_id == actor {
                "sender"
            } else {
                "recipient"
            }),
        ),
        ("assetId", Json::str(payment.asset_id.clone())),
        ("amount", Json::str(format_amount(payment.amount))),
        ("received", Json::str(format_amount(received))),
        ("refunded", Json::str(format_amount(posted))),
        (
            "confirming",
            Json::str(format_amount(
                rules::booked_total(&booked).saturating_sub(posted),
            )),
        ),
        ("refundable", Json::str(format_amount(refundable))),
        ("state", Json::str(state)),
        ("nextSequence", Json::int(rules::next_sequence(&booked))),
        ("blocker", blocker.map_or(Json::Null, Json::str)),
        (
            "refunds",
            Json::Array(rows.iter().map(RefundRow::json).collect()),
        ),
        ("asks", Json::Array(asks.iter().map(AskRow::json).collect())),
    ]))
}

fn list_limit(limit: Option<f64>) -> Result<i64, Refusal> {
    match limit.and_then(service_kit::json::whole) {
        Some(n) if (1..=100).contains(&n) => Ok(n),
        _ => Err(refuse(
            "bank.personal_refund_list_limit_unset",
            "personalRefund.list needs a limit from 1 to 100 (bank.personal_refund_list_limit_unset)",
        )),
    }
}

pub fn list(
    d: &Deps<'_>,
    actor: &str,
    incoming: bool,
    status: Option<&str>,
    limit: Option<f64>,
) -> Result<Json, Refusal> {
    let limit = list_limit(limit)?;
    let party = if incoming {
        "recipient_user_id"
    } else {
        "asker_user_id"
    };
    let rows = with(d.store, |c| {
        ask_query(
            c,
            &format!(
                "{party} = $1 AND ($2::text IS NULL OR status = $2) ORDER BY created_at DESC, id LIMIT $3"
            ),
            &[&actor, &status, &limit],
        )
    })?;
    Ok(Json::Array(rows.iter().map(AskRow::json).collect()))
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let path = ctx.call.path.strip_prefix("personalRefund.")?;
    let principal = ctx.principal;
    let user = principal.map(|p| p.user_id.as_str()).unwrap_or_default();
    let input = &ctx.input;
    let text = |k: &str| input.get(k).as_str().unwrap_or_default();
    let maybe = |k: &str| input.get(k).as_str();
    Some(match path {
        "ask" => maybe("amount")
            .map(parse_amount)
            .transpose()
            .map_err(Refusal::Other)
            .and_then(|amount| {
                ask(
                    d,
                    &NewAsk {
                        actor: user,
                        transfer_id: text("transferId"),
                        amount,
                        note: maybe("note"),
                        idempotency_key: text("idempotencyKey"),
                    },
                )
            })
            .map(|r| r.json()),
        "cancel" => close(d, user, text("askId"), false, None).map(|r| r.json()),
        "decline" => close(d, user, text("askId"), true, maybe("note")).map(|r| r.json()),
        "issue" => (|| {
            let Some(p) = principal else {
                return Err(Refusal::Other(
                    "personalRefund.issue has no principal".to_owned(),
                ));
            };
            let amount = parse_amount(text("amount")).map_err(Refusal::Other)?;
            let sequence = input
                .get("sequence")
                .as_number()
                .and_then(service_kit::json::whole)
                .ok_or_else(|| Refusal::Other("sequence is no whole number".to_owned()))?;
            issue(
                d,
                p,
                &Issue {
                    actor: user,
                    transfer_id: text("transferId"),
                    sequence,
                    amount,
                    amount_text: text("amount"),
                    ask_id: maybe("askId"),
                    note: maybe("note"),
                    step_up_approval_id: maybe("stepUpApprovalId"),
                },
            )
            .map(|r| r.json())
        })(),
        "forTransfer" => for_transfer(d, user, text("transferId")),
        "list" => list(
            d,
            user,
            text("direction") == "incoming",
            maybe("status"),
            input.get("limit").as_number(),
        ),
        _ => return None,
    })
}

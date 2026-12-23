use postgres::GenericClient;
use service_kit::money::Amount;
use service_kit::time::Instant;
use service_kit::trpc::TrpcError;

use super::Deps;
use super::ports::RecipientStatus;
use crate::errors::Refusal;
use crate::partner::{Move, MoveRequest, refuse};
use crate::spaces::space::{self, Space, archived, in_tx, lock_end, pg, with};

pub const RECIPIENT_CANNOT_RECEIVE_MESSAGE: &str = "This recipient cannot receive payments";

pub fn bank_transfer_key(key_space: &str, transfer_id: &str, occurrence: i64) -> String {
    format!("bank.transfer.{key_space}:{transfer_id}:{occurrence}")
}

pub fn assert_can_receive(d: &Deps<'_>, user_id: &str) -> Result<(), Refusal> {
    match d.w.recipients.status_of(user_id) {
        Ok(RecipientStatus::Active) => Ok(()),
        Ok(_) => Err(refuse(
            "bank.recipient_cannot_receive",
            RECIPIENT_CANNOT_RECEIVE_MESSAGE,
        )),
        Err(e) if e.unset => Err(refuse("bank.recipient_check_unset", e.message)),
        Err(_) => Err(refuse(
            "bank.recipient_check_unavailable",
            "Could not check whether the recipient can receive payments; nothing was sent. Retry with the same id.",
        )),
    }
}

pub fn assert_can_send(d: &Deps<'_>, user_id: &str) -> Result<(), Refusal> {
    match assert_can_receive(d, user_id) {
        Err(Refusal::Bank(e)) if e.row.code == "bank.recipient_cannot_receive" => Err(refuse(
            "bank.sender_cannot_send",
            "The sending account cannot send money right now; nothing was sent.",
        )),
        other => other,
    }
}

pub fn resolve_for_debit(
    c: &mut impl GenericClient,
    space_id: &str,
    now: Instant,
) -> Result<Space, Refusal> {
    let s = space::get(c, space_id)?;
    if s.archived_at.is_some() {
        return Err(archived(&s.name));
    }
    if let Some(until) = lock_end(s.locked_until, s.unlocks_at, now) {
        return Err(refuse(
            "bank.space_locked",
            format!("Space \"{}\" is locked until {}", s.name, until.iso()),
        ));
    }
    Ok(s)
}

pub fn resolve_for_credit(
    d: &Deps<'_>,
    c: &mut impl GenericClient,
    space_id: &str,
    acting_user: Option<&str>,
    already_booked: Option<&dyn Fn() -> Result<bool, Refusal>>,
) -> Result<Space, Refusal> {
    let s = space::get(c, space_id)?;
    if s.archived_at.is_some() {
        return Err(archived(&s.name));
    }
    if Some(s.user_id.as_str()) == acting_user {
        return Ok(s);
    }
    match assert_can_receive(d, &s.user_id) {
        Ok(()) => Ok(s),
        Err(Refusal::Bank(e)) if e.row.code.starts_with("bank.recipient_") => {
            if let Some(booked) = already_booked
                && booked()?
            {
                return Ok(s);
            }
            Err(Refusal::Bank(e))
        }
        Err(e) => Err(e),
    }
}

pub fn find_primary(
    c: &mut impl GenericClient,
    user_id: &str,
    asset_id: &str,
) -> Result<Option<Space>, Refusal> {
    let id = user_id.trim();
    if id.is_empty() {
        return Ok(None);
    }
    let rows = c
        .query(
            &format!(
                "SELECT {} FROM bank.spaces WHERE user_id = $1 AND asset_id = $2 AND kind = 'primary' AND archived_at IS NULL",
                space::COLS
            ),
            &[&id, &asset_id],
        )
        .map_err(|e| pg(&e))?;
    rows.first().map(Space::from_row).transpose()
}

pub fn primary_for_credit(
    d: &Deps<'_>,
    user_id: &str,
    asset_id: &str,
) -> Result<Option<Space>, Refusal> {
    let id = user_id.trim();
    if id.is_empty() {
        return Ok(None);
    }
    if let Some(known) = with(d.store, |c| find_primary(c, id, asset_id))? {
        return Ok(Some(known));
    }
    assert_can_receive(d, id)?;
    with(d.store, |c| space::ensure_primary(c, id, asset_id)).map(Some)
}

pub struct Message<'a> {
    pub transfer_id: &'a str,
    pub key_space: &'a str,
    pub from_user_id: &'a str,
    pub to_user_id: &'a str,
    pub note: Option<&'a str>,
    pub reference: Option<&'a str>,
}

fn message_conflict(text: &str) -> Refusal {
    refuse("bank.transfer_message_conflict", text)
}

const RETRY_DIFFERENT: &str = "A retry of this transfer used a different note or reference";

pub fn bind_message(
    d: &Deps<'_>,
    m: &Message<'_>,
    booked: &dyn Fn(&str) -> Result<bool, Refusal>,
) -> Result<(), Refusal> {
    if m.note.is_none() && m.reference.is_none() {
        return Ok(());
    }
    let same = |note: Option<String>, reference: Option<String>| {
        note.as_deref() == m.note && reference.as_deref() == m.reference
    };
    let key = bank_transfer_key(m.key_space, m.transfer_id, 0);
    let written = in_tx(d.store, |tx| {
        let rows = tx
            .query(
                "SELECT note, reference FROM bank.transfer_messages WHERE transfer_id = $1 FOR UPDATE",
                &[&m.transfer_id],
            )
            .map_err(|e| pg(&e))?;
        if let Some(r) = rows.first() {
            if !same(r.get(0), r.get(1)) {
                return Err(message_conflict(RETRY_DIFFERENT));
            }
            return Ok(());
        }
        if booked(&key)? {
            return Err(message_conflict(
                "This transfer already completed without this note or reference",
            ));
        }
        tx.execute(
            "INSERT INTO bank.transfer_messages (transfer_id, from_user_id, to_user_id, note, reference) \
             VALUES ($1, $2::text::uuid, $3::text::uuid, $4, $5)",
            &[
                &m.transfer_id,
                &m.from_user_id,
                &m.to_user_id,
                &m.note,
                &m.reference,
            ],
        )
        .map_err(|e| pg(&e))?;
        Ok(())
    });
    match written {
        Err(Refusal::Other(e)) if e.contains("23505") || e.contains("duplicate key") => {
            let rows = with(d.store, |c| {
                c.query(
                    "SELECT note, reference FROM bank.transfer_messages WHERE transfer_id = $1",
                    &[&m.transfer_id],
                )
                .map_err(|e| pg(&e))
            })?;
            match rows.first() {
                Some(r) if same(r.get(0), r.get(1)) => Ok(()),
                _ => Err(message_conflict(RETRY_DIFFERENT)),
            }
        }
        other => other,
    }
}

pub fn attach_message_tx(d: &Deps<'_>, transfer_id: &str, tx_id: &str) -> Result<(), Refusal> {
    with(d.store, |c| {
        c.execute(
            "UPDATE bank.transfer_messages SET ledger_tx_id = $2 WHERE transfer_id = $1 AND ledger_tx_id IS NULL",
            &[&transfer_id, &tx_id],
        )
        .map_err(|e| pg(&e))?;
        Ok(())
    })
}

pub fn booked_conflict(transfer_id: &str) -> Refusal {
    refuse(
        "bank.personal_transfer_conflict",
        format!(
            "Transfer {transfer_id} is already booked as a different movement (bank.personal_transfer_conflict)"
        ),
    )
}

pub fn custody_mismatch() -> Refusal {
    refuse(
        "bank.partner_custody_mismatch",
        "One side of this move is held at the partner bank and the other is not, so it cannot be made as one partner move. Nothing was sent or changed.",
    )
}

pub fn partner_path_not_built() -> Refusal {
    refuse(
        "bank.partner_path_not_built",
        "This payment is not yet made through the partner bank that holds this money, so it was not sent. Nothing was sent or changed.",
    )
}

pub struct MoveAsk<'a> {
    pub transfer_id: &'a str,
    pub from_space_id: &'a str,
    pub to_space_id: &'a str,
    pub amount: Amount,
    pub note: Option<&'a str>,
    pub reference: Option<&'a str>,
    pub key_space: &'a str,
}

/// Only a partner bank moves money between two spaces; without one on both sides the move is refused.
pub fn move_between(d: &Deps<'_>, ask: &MoveAsk<'_>) -> Result<Move, Refusal> {
    let now = d.now;
    if ask.from_space_id == ask.to_space_id {
        return Err(refuse(
            "bank.same_space",
            "A transfer needs two different spaces",
        ));
    }
    let from = with(d.store, |c| resolve_for_debit(c, ask.from_space_id, now))?;
    let key = bank_transfer_key(ask.key_space, ask.transfer_id, 0);
    let partner = d.custody.bank_for(&from.user_id);
    let already = || {
        Ok(partner
            .as_ref()
            .is_some_and(|p| p.move_by_key(&key).is_some()))
    };
    let to = with(d.store, |c| {
        resolve_for_credit(d, c, ask.to_space_id, Some(&from.user_id), Some(&already))
    })?;
    if from.asset_id != to.asset_id {
        return Err(refuse(
            "bank.asset_mismatch",
            format!(
                "Cannot transfer {} into a {} space — convert first",
                from.asset_id, to.asset_id
            ),
        ));
    }
    let p = match (&partner, d.custody.bank_for(&to.user_id)) {
        (Some(p), Some(_)) => p,
        (None, None) => return Err(super::no_partner_bank()),
        _ => return Err(custody_mismatch()),
    };
    bind_message(
        d,
        &Message {
            transfer_id: ask.transfer_id,
            key_space: ask.key_space,
            from_user_id: &from.user_id,
            to_user_id: &to.user_id,
            note: ask.note,
            reference: ask.reference,
        },
        &|k| Ok(p.move_by_key(k).is_some()),
    )?;
    let moved = p.move_(
        &MoveRequest {
            key: key.clone(),
            from: from.partner_account(),
            to: to.partner_account(),
            amount: ask.amount,
            payees: None,
        },
        now,
    )?;
    if ask.note.is_some() || ask.reference.is_some() {
        attach_message_tx(d, ask.transfer_id, &moved.id)?;
    }
    Ok(moved)
}

pub fn transfer_to_user(
    d: &Deps<'_>,
    transfer_id: &str,
    from_space_id: &str,
    to_user_id: &str,
    amount: Amount,
) -> Result<Move, Refusal> {
    let dest_user = to_user_id.trim();
    let from = with(d.store, |c| resolve_for_debit(c, from_space_id, d.now))?;
    let dest = if dest_user.is_empty() {
        None
    } else {
        primary_for_credit(d, dest_user, &from.asset_id)?
    };
    let Some(dest) = dest else {
        return Err(refuse(
            "bank.recipient_cannot_receive",
            RECIPIENT_CANNOT_RECEIVE_MESSAGE,
        ));
    };
    move_between(
        d,
        &MoveAsk {
            transfer_id,
            from_space_id,
            to_space_id: &dest.id,
            amount,
            note: None,
            reference: None,
            key_space: "p2p",
        },
    )
}

pub fn no_such_destination() -> Refusal {
    Refusal::Trpc(TrpcError::plain("NOT_FOUND", "No such space"))
}

pub fn gate_destination(
    d: &Deps<'_>,
    caller: &str,
    from: &Space,
    to_space_id: &str,
) -> Result<bool, Refusal> {
    with(d.store, |c| {
        let to = space::find(c, to_space_id)?;
        match to {
            Some(t) if t.user_id == caller => Ok(true),
            None => Err(no_such_destination()),
            Some(t) if t.archived_at.is_some() || t.asset_id != from.asset_id => {
                Err(no_such_destination())
            }
            Some(t) => {
                crate::spaces::shared::assert_may_add_to(c, caller, &t.id)?;
                Ok(false)
            }
        }
    })
}

pub fn hide_destination_detail(r: Refusal) -> Refusal {
    match &r {
        Refusal::Bank(e)
            if matches!(
                e.row.code,
                "bank.space_not_found" | "bank.asset_mismatch" | "bank.recipient_cannot_receive"
            ) =>
        {
            no_such_destination()
        }
        _ => r,
    }
}

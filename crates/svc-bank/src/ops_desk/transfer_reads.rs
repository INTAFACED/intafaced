use postgres::GenericClient;
use service_kit::json::Json;
use service_kit::money::{format_amount, js_trim, parse_amount};
use service_kit::time::Instant;

use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::pg;
use crate::transfers::moves::RECIPIENT_CANNOT_RECEIVE_MESSAGE;

fn money(amount: &str) -> Result<String, Refusal> {
    parse_amount(js_trim(amount))
        .map(format_amount)
        .map_err(Refusal::Other)
}

fn rejection_reason(code: Option<&str>) -> Option<String> {
    code.map(|c| {
        if c == "bank.recipient_cannot_receive" {
            RECIPIENT_CANNOT_RECEIVE_MESSAGE.to_owned()
        } else {
            c.to_owned()
        }
    })
}

fn is_execution_id(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

pub fn detail_audit(actor: &str, id: &str) -> Result<(), Refusal> {
    use std::io::Write;
    let line = Json::obj([
        ("level", Json::str("info")),
        ("service", Json::str("svc-bank")),
        ("event", Json::str("bank.ops.transfer_detail_read")),
        ("actorUserId", Json::str(actor)),
        ("id", Json::str(id)),
    ]);
    writeln!(std::io::stdout(), "{}", line.compact()).map_err(|e| Refusal::Other(e.to_string()))
}

pub fn detail(c: &mut impl GenericClient, id: &str) -> Result<Json, Refusal> {
    let k = |k: &str, v: Json| (k.to_owned(), v);
    let opt = |v: Option<String>| v.map_or(Json::Null, Json::str);
    if is_execution_id(id) {
        let rows = c
            .query(
                "SELECT e.id::text, e.schedule_id::text, e.occurrence::int8, e.amount::text, s.asset_id, \
                        e.status::text, e.rejection_code, e.ledger_tx_id, \
                        floor(extract(epoch from e.attempted_at) * 1000)::int8, \
                        floor(extract(epoch from e.settled_at) * 1000)::int8, \
                        s.user_id, dest.user_id \
                   FROM bank.transfer_executions e \
                   JOIN bank.scheduled_transfers s ON s.id = e.schedule_id \
                   JOIN bank.spaces dest ON dest.id = s.to_space_id \
                  WHERE e.id = $1::text::uuid",
                &[&id],
            )
            .map_err(|e| pg(&e))?;
        if let Some(r) = rows.first() {
            let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
            let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
            let code = o(6)?;
            let settled: Option<i64> = r.try_get(9).map_err(|e| pg(&e))?;
            return Ok(Json::Object(vec![
                k("id", Json::str(s(0)?)),
                k("kind", Json::str("standing_order")),
                k("senderUserId", Json::str(s(10)?)),
                k("receiverUserId", Json::str(s(11)?)),
                k("amount", Json::str(money(&s(3)?)?)),
                k("assetId", Json::str(s(4)?)),
                k("status", Json::str(s(5)?)),
                k("rejectionCode", opt(code.clone())),
                k("reason", opt(rejection_reason(code.as_deref()))),
                k("ledgerTxId", opt(o(7)?)),
                k("scheduleId", Json::str(s(1)?)),
                k("occurrence", Json::int(r.try_get(2).map_err(|e| pg(&e))?)),
                k(
                    "attemptedAt",
                    Json::str(Instant(r.try_get(8).map_err(|e| pg(&e))?).iso()),
                ),
                k(
                    "settledAt",
                    settled.map_or(Json::Null, |t| Json::str(Instant(t).iso())),
                ),
            ]));
        }
    }
    let rows = c
        .query(
            "SELECT transfer_id, from_user_id, to_user_id, asset_id, amount::text, status::text, ledger_tx_id, \
                    floor(extract(epoch from created_at) * 1000)::int8 \
               FROM bank.personal_transfers WHERE transfer_id = $1",
            &[&id],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Err(refuse(
            "bank.ops_transfer_not_found",
            "No such transfer (bank.ops_transfer_not_found)",
        ));
    };
    let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
    Ok(Json::Object(vec![
        k("id", Json::str(s(0)?)),
        k("kind", Json::str("one_off")),
        k("senderUserId", Json::str(s(1)?)),
        k("receiverUserId", Json::str(s(2)?)),
        k("amount", Json::str(money(&s(4)?)?)),
        k("assetId", Json::str(s(3)?)),
        k("status", Json::str(s(5)?)),
        k("rejectionCode", Json::Null),
        k("reason", Json::Null),
        k(
            "ledgerTxId",
            opt(r.try_get::<_, Option<String>>(6).map_err(|e| pg(&e))?),
        ),
        k("scheduleId", Json::Null),
        k("occurrence", Json::Null),
        k(
            "attemptedAt",
            Json::str(Instant(r.try_get(7).map_err(|e| pg(&e))?).iso()),
        ),
        k("settledAt", Json::Null),
    ]))
}

pub fn customer_transfers_audit(actor: &str, owner: &str) -> Result<(), Refusal> {
    use std::io::Write;
    let line = Json::obj([
        ("level", Json::str("info")),
        ("service", Json::str("svc-bank")),
        ("event", Json::str("bank.ops.customer_transfers_read")),
        ("actorUserId", Json::str(actor)),
        ("ownerUserId", Json::str(owner)),
    ]);
    writeln!(std::io::stdout(), "{}", line.compact()).map_err(|_| {
        refuse(
            "bank.ops_audit_unavailable",
            "The read could not be recorded, so nothing was read",
        )
    })
}

pub fn customer_transfers(
    c: &mut impl GenericClient,
    owner: &str,
    limit: i64,
) -> Result<Json, Refusal> {
    let k = |k: &str, v: Json| (k.to_owned(), v);
    let rows = c
        .query(
            "SELECT transfer_id, from_user_id, to_user_id, asset_id, amount::text, status::text, ledger_tx_id, \
                    floor(extract(epoch from created_at) * 1000)::int8 \
               FROM bank.personal_transfers \
              WHERE from_user_id = $1 OR to_user_id = $1 \
              ORDER BY created_at DESC, transfer_id DESC \
              LIMIT $2",
            &[&owner, &(limit + 1)],
        )
        .map_err(|e| pg(&e))?;
    let truncated = i64::try_from(rows.len()).unwrap_or(i64::MAX) > limit;
    let mut transfers = Vec::new();
    for r in rows.iter().take(usize::try_from(limit).unwrap_or(0)) {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let from = s(1)?;
        let sent = from == owner;
        transfers.push(Json::Object(vec![
            k("id", Json::str(s(0)?)),
            k(
                "direction",
                Json::str(if sent { "sent" } else { "received" }),
            ),
            k(
                "counterpartyUserId",
                Json::str(if sent { s(2)? } else { from }),
            ),
            k("amount", Json::str(money(&s(4)?)?)),
            k("assetId", Json::str(s(3)?)),
            k("status", Json::str(s(5)?)),
            k(
                "ledgerTxId",
                r.try_get::<_, Option<String>>(6)
                    .map_err(|e| pg(&e))?
                    .map_or(Json::Null, Json::str),
            ),
            k(
                "createdAt",
                Json::str(Instant(r.try_get(7).map_err(|e| pg(&e))?).iso()),
            ),
        ]));
    }
    Ok(Json::Object(vec![
        k("userId", Json::str(owner)),
        k("transfers", Json::Array(transfers)),
        k("truncated", Json::Bool(truncated)),
    ]))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
}

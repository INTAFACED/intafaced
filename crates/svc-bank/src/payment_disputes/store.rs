//! The case in `bank.payment_disputes`, its timeline and offers. Every change reads the case under its row lock,
//! asks the machine, and writes the answer with one timeline event in the same transaction.

use postgres::{GenericClient, Row};
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::machine::{self, Action, Case, Outcome, Role, Side, Status, Step};
use super::{REASONS, details, not_found, refusal, terms_unset};
use crate::db::Store;
use crate::errors::Refusal;
use crate::partner::refuse;
use crate::spaces::space::{at, in_tx, pg, with};

/// The most statements one party adds to one case: a bound on what a case can grow to, not a business term.
pub const EVIDENCE_MAX: i64 = 50;

pub struct Deps<'a> {
    pub store: &'a Store,
    pub now: Instant,
}

#[derive(Debug, Clone, Copy)]
pub enum Who<'a> {
    Party(&'a str),
    Review,
}

#[derive(Debug, Default)]
pub struct Extra<'a> {
    pub body: Option<String>,
    pub key: Option<&'a str>,
    pub amount: Option<Amount>,
    pub offer_id: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Terms {
    pub open_window_days: i64,
    pub response_days: i64,
    pub appeal_days: i64,
    pub reasons: Vec<String>,
}

pub fn terms(c: &mut impl GenericClient) -> Result<Option<Terms>, Refusal> {
    let rows = c
        .query(
            "SELECT open_window_days::int8, response_days::int8, appeal_days::int8, array_to_string(reasons, ',') \
             FROM bank.payment_dispute_terms WHERE scope = 'personal'",
            &[],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Ok(None);
    };
    let n = |i: usize| r.try_get::<_, i64>(i).map_err(|e| pg(&e));
    let reasons: String = r.try_get(3).map_err(|e| pg(&e))?;
    Ok(Some(Terms {
        open_window_days: n(0)?,
        response_days: n(1)?,
        appeal_days: n(2)?,
        reasons: reasons.split(',').map(str::to_owned).collect(),
    }))
}

fn transfer_not_found() -> Refusal {
    refuse(
        "bank.payment_dispute_transfer_not_found",
        "No payment you sent has that id (bank.payment_dispute_transfer_not_found)",
    )
}

fn exists() -> Refusal {
    refuse(
        "bank.payment_dispute_exists",
        "This payment already has a case, opened for another reason or in other words (bank.payment_dispute_exists)",
    )
}

pub fn offer_amount_invalid() -> Refusal {
    refuse(
        "bank.payment_dispute_offer_amount_invalid",
        "An offer is more than zero and no more than the payment (bank.payment_dispute_offer_amount_invalid)",
    )
}

struct Transfer {
    from: String,
    to: String,
    from_handle: Option<String>,
    to_handle: Option<String>,
    asset: String,
    amount: Amount,
    posted: bool,
    posted_at: Instant,
}

fn transfer(c: &mut impl GenericClient, id: &str) -> Result<Option<Transfer>, Refusal> {
    let rows = c
        .query(
            "SELECT from_user_id, to_user_id, from_handle, to_handle, asset_id, amount::text, status, \
             floor(extract(epoch from COALESCE(posted_at, created_at)) * 1000)::int8 \
             FROM bank.personal_transfers WHERE transfer_id = $1",
            &[&id],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Ok(None);
    };
    let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
    let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
    Ok(Some(Transfer {
        from: s(0)?,
        to: s(1)?,
        from_handle: o(2)?,
        to_handle: o(3)?,
        asset: s(4)?,
        amount: parse_amount(&s(5)?).map_err(Refusal::Other)?,
        posted: s(6)? == "posted",
        posted_at: Instant(r.try_get::<_, i64>(7).map_err(|e| pg(&e))?),
    }))
}

/// The sender's own payment, or a refusal that tells a recipient it is not theirs and tells anyone else nothing.
fn sent_by(t: Option<Transfer>, user: &str) -> Result<Transfer, Refusal> {
    match t {
        Some(t) if t.from == user => Ok(t),
        Some(t) if t.to == user => Err(refusal(machine::Refused::NotSender)),
        _ => Err(transfer_not_found()),
    }
}

const COLS: &str = "d.id::text, d.transfer_id, d.sender_user_id, d.recipient_user_id, d.sender_handle, \
     d.recipient_handle, d.asset_id, d.amount::text, d.reason, d.details, d.route, d.status, d.outcome, d.decision, \
     d.appealed_by, floor(extract(epoch from d.response_due_at) * 1000)::int8, \
     floor(extract(epoch from d.appeal_due_at) * 1000)::int8, floor(extract(epoch from d.created_at) * 1000)::int8, \
     floor(extract(epoch from d.updated_at) * 1000)::int8, \
     EXISTS (SELECT 1 FROM bank.payment_dispute_offers o WHERE o.dispute_id = d.id AND o.status = 'pending')";

#[derive(Debug, Clone)]
struct CaseRow {
    id: String,
    transfer_id: String,
    sender: String,
    recipient: String,
    sender_handle: Option<String>,
    recipient_handle: Option<String>,
    asset: String,
    amount: Amount,
    reason: String,
    details: String,
    route: String,
    case: Case,
    created_at: Instant,
    updated_at: Instant,
}

fn bad_row(what: &str) -> Refusal {
    Refusal::Other(format!("bank.payment_disputes holds an unknown {what}"))
}

impl CaseRow {
    fn from_row(r: &Row) -> Result<CaseRow, Refusal> {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
        let t = |i: usize| r.try_get::<_, i64>(i).map(Instant).map_err(|e| pg(&e));
        let status = Status::parse(&s(11)?).ok_or_else(|| bad_row("status"))?;
        let outcome = match o(12)? {
            Some(v) => Some(Outcome::parse(&v).ok_or_else(|| bad_row("outcome"))?),
            None => None,
        };
        let decision = match o(13)? {
            Some(v) => Some(Side::parse(&v).ok_or_else(|| bad_row("decision"))?),
            None => None,
        };
        let appealed_by = match o(14)? {
            Some(v) => Some(Role::parse(&v).ok_or_else(|| bad_row("appellant"))?),
            None => None,
        };
        Ok(CaseRow {
            id: s(0)?,
            transfer_id: s(1)?,
            sender: s(2)?,
            recipient: s(3)?,
            sender_handle: o(4)?,
            recipient_handle: o(5)?,
            asset: s(6)?,
            amount: parse_amount(&s(7)?).map_err(Refusal::Other)?,
            reason: s(8)?,
            details: s(9)?,
            route: s(10)?,
            case: Case {
                status,
                outcome,
                decision,
                response_due_at: t(15)?,
                appeal_due_at: r
                    .try_get::<_, Option<i64>>(16)
                    .map_err(|e| pg(&e))?
                    .map(Instant),
                appealed_by,
                offer_pending: r.try_get::<_, bool>(19).map_err(|e| pg(&e))?,
            },
            created_at: t(17)?,
            updated_at: t(18)?,
        })
    }

    fn role_of(&self, who: Who<'_>) -> Option<Role> {
        match who {
            Who::Review => Some(Role::Review),
            Who::Party(u) if !u.is_empty() && u == self.sender => Some(Role::Sender),
            Who::Party(u) if !u.is_empty() && u == self.recipient => Some(Role::Recipient),
            Who::Party(_) => None,
        }
    }
}

fn read(c: &mut impl GenericClient, id: &str, lock: bool) -> Result<Option<CaseRow>, Refusal> {
    if !service_kit::tokens::is_guid(id) {
        return Ok(None);
    }
    let sql = format!(
        "SELECT {COLS} FROM bank.payment_disputes d WHERE d.id = $1::text::uuid{}",
        if lock { " FOR UPDATE OF d" } else { "" }
    );
    let rows = c.query(&sql, &[&id]).map_err(|e| pg(&e))?;
    rows.first().map(CaseRow::from_row).transpose()
}

fn by_transfer(c: &mut impl GenericClient, transfer_id: &str) -> Result<Option<CaseRow>, Refusal> {
    let rows = c
        .query(
            &format!("SELECT {COLS} FROM bank.payment_disputes d WHERE d.transfer_id = $1"),
            &[&transfer_id],
        )
        .map_err(|e| pg(&e))?;
    rows.first().map(CaseRow::from_row).transpose()
}

fn opt(s: Option<&String>) -> Json {
    s.map_or(Json::Null, |v| Json::str(v.clone()))
}

fn when(t: Option<Instant>) -> Json {
    t.map_or(Json::Null, |v| Json::str(v.iso()))
}

fn summary(row: &CaseRow, role: Role, now: Instant) -> Vec<(String, Json)> {
    let c = row.case.effective(now);
    let f = |k: &str, v: Json| (k.to_owned(), v);
    vec![
        f("caseId", Json::str(row.id.clone())),
        f("transferId", Json::str(row.transfer_id.clone())),
        f("role", Json::str(role.name())),
        f("senderHandle", opt(row.sender_handle.as_ref())),
        f("recipientHandle", opt(row.recipient_handle.as_ref())),
        f("assetId", Json::str(row.asset.clone())),
        f("amount", Json::str(format_amount(row.amount))),
        f("reason", Json::str(row.reason.clone())),
        f("details", Json::str(row.details.clone())),
        f("route", Json::str(row.route.clone())),
        f("status", Json::str(c.status.name())),
        f(
            "outcome",
            c.outcome.map_or(Json::Null, |o| Json::str(o.name())),
        ),
        f(
            "decision",
            c.decision.map_or(Json::Null, |s| Json::str(s.name())),
        ),
        f(
            "appealedBy",
            c.appealed_by.map_or(Json::Null, |r| Json::str(r.name())),
        ),
        f("responseDueAt", Json::str(c.response_due_at.iso())),
        f("appealDueAt", when(c.appeal_due_at)),
        f("offerPending", Json::Bool(c.offer_pending)),
        f("createdAt", Json::str(row.created_at.iso())),
        f("updatedAt", Json::str(row.updated_at.iso())),
    ]
}

fn ms(r: &Row, i: usize) -> Result<Option<Instant>, Refusal> {
    Ok(r.try_get::<_, Option<i64>>(i)
        .map_err(|e| pg(&e))?
        .map(Instant))
}

fn full(
    c: &mut impl GenericClient,
    row: &CaseRow,
    role: Role,
    now: Instant,
) -> Result<Json, Refusal> {
    let events = c
        .query(
            "SELECT seq, kind, actor, body, offer_id::text, floor(extract(epoch from created_at) * 1000)::int8 \
             FROM bank.payment_dispute_events WHERE dispute_id = $1::text::uuid ORDER BY seq",
            &[&row.id],
        )
        .map_err(|e| pg(&e))?;
    let mut timeline = Vec::new();
    for r in &events {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
        timeline.push(Json::obj([
            (
                "seq",
                Json::int(i64::from(r.try_get::<_, i32>(0).map_err(|e| pg(&e))?)),
            ),
            ("kind", Json::str(s(1)?)),
            ("by", Json::str(s(2)?)),
            ("body", opt(o(3)?.as_ref())),
            ("offerId", opt(o(4)?.as_ref())),
            ("at", when(ms(r, 5)?)),
        ]));
    }
    let offers = c
        .query(
            "SELECT id::text, amount::text, note, status, floor(extract(epoch from created_at) * 1000)::int8, \
             floor(extract(epoch from answered_at) * 1000)::int8 \
             FROM bank.payment_dispute_offers WHERE dispute_id = $1::text::uuid ORDER BY created_at, id",
            &[&row.id],
        )
        .map_err(|e| pg(&e))?;
    let mut made = Vec::new();
    for r in &offers {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        let amount = parse_amount(&s(1)?).map_err(Refusal::Other)?;
        made.push(Json::obj([
            ("offerId", Json::str(s(0)?)),
            ("amount", Json::str(format_amount(amount))),
            (
                "note",
                opt(r
                    .try_get::<_, Option<String>>(2)
                    .map_err(|e| pg(&e))?
                    .as_ref()),
            ),
            ("status", Json::str(s(3)?)),
            ("createdAt", when(ms(r, 4)?)),
            ("answeredAt", when(ms(r, 5)?)),
        ]));
    }
    let mut out = summary(row, role, now);
    out.push(("timeline".to_owned(), Json::Array(timeline)));
    out.push(("offers".to_owned(), Json::Array(made)));
    Ok(Json::Object(out))
}

/// One line of a case's timeline, numbered after the last under the case's row lock.
#[derive(Clone, Copy)]
struct Event<'a> {
    kind: &'a str,
    actor: Role,
    body: Option<&'a str>,
    offer_id: Option<&'a str>,
    key: Option<&'a str>,
}

fn add_event(
    c: &mut impl GenericClient,
    case_id: &str,
    e: &Event<'_>,
    now: Instant,
) -> Result<(), Refusal> {
    let Event {
        kind,
        actor,
        body,
        offer_id,
        key,
    } = *e;
    c.execute(
        &format!(
            "INSERT INTO bank.payment_dispute_events (dispute_id, seq, kind, actor, body, offer_id, event_key, created_at) \
             SELECT $1::text::uuid, COALESCE(MAX(seq), 0) + 1, $2, $3, $4, $5::text::uuid, $6, {} \
             FROM bank.payment_dispute_events WHERE dispute_id = $1::text::uuid",
            at("$7")
        ),
        &[&case_id, &kind, &actor.name(), &body, &offer_id, &key, &now.0],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

fn is_posted_reason(reason: &str) -> bool {
    REASONS.contains(&reason)
}

fn reason_ineligible(reason: &str) -> Refusal {
    refuse(
        "bank.payment_dispute_reason_ineligible",
        format!(
            "\"{reason}\" is not a reason a payment can be disputed for (bank.payment_dispute_reason_ineligible)"
        ),
    )
}

fn pending() -> Refusal {
    refuse(
        "bank.payment_dispute_transfer_pending",
        "The payment has not completed yet, so it cannot be disputed (bank.payment_dispute_transfer_pending)",
    )
}

fn window_closed(end: Instant) -> Refusal {
    refuse(
        "bank.payment_dispute_window_closed",
        format!(
            "The time to dispute this payment ended at {} (bank.payment_dispute_window_closed)",
            end.iso()
        ),
    )
}

/// Whether the sender may open a case on this payment now, and if not, the code that says why.
pub fn eligibility(d: &Deps<'_>, user: &str, transfer_id: &str) -> Result<Json, Refusal> {
    with(d.store, |c| {
        let t = sent_by(transfer(c, transfer_id)?, user)?;
        let answer = |eligible: bool,
                      blocker: Option<&str>,
                      terms: Option<&Terms>,
                      case: Option<&CaseRow>| {
            Json::obj([
                ("transferId", Json::str(transfer_id)),
                ("eligible", Json::Bool(eligible)),
                ("blocker", blocker.map_or(Json::Null, Json::str)),
                (
                    "reasons",
                    Json::Array(
                        terms
                            .map(|t| t.reasons.iter().map(|r| Json::str(r.clone())).collect())
                            .unwrap_or_default(),
                    ),
                ),
                (
                    "openUntil",
                    when(terms.map(|tm| machine::window_end(t.posted_at, tm.open_window_days))),
                ),
                (
                    "caseId",
                    case.map_or(Json::Null, |r| Json::str(r.id.clone())),
                ),
            ])
        };
        if let Some(prior) = by_transfer(c, transfer_id)? {
            return Ok(answer(
                false,
                Some("bank.payment_dispute_exists"),
                None,
                Some(&prior),
            ));
        }
        let terms = terms(c)?.ok_or_else(terms_unset)?;
        let blocker = if !t.posted {
            Some("bank.payment_dispute_transfer_pending")
        } else if !machine::within_window(t.posted_at, terms.open_window_days, d.now) {
            Some("bank.payment_dispute_window_closed")
        } else {
            None
        };
        Ok(answer(blocker.is_none(), blocker, Some(&terms), None))
    })
}

/// Opens the one case a payment may have. Its business key is the payment: a retry with the same reason and words
/// answers the case already opened; anything else on that payment refuses `bank.payment_dispute_exists`.
pub fn open(
    d: &Deps<'_>,
    user: &str,
    transfer_id: &str,
    reason: &str,
    details_text: &str,
) -> Result<Json, Refusal> {
    let words = details(details_text)?;
    if !is_posted_reason(reason) {
        return Err(reason_ineligible(reason));
    }
    let now = d.now;
    in_tx(d.store, |tx| {
        let t = sent_by(transfer(tx, transfer_id)?, user)?;
        let replay = |row: CaseRow, tx: &mut postgres::Transaction<'_>| {
            if row.sender == user && row.reason == reason && row.details == words {
                return full(tx, &row, Role::Sender, now);
            }
            Err(exists())
        };
        if let Some(prior) = by_transfer(tx, transfer_id)? {
            return replay(prior, tx);
        }
        let terms = terms(tx)?.ok_or_else(terms_unset)?;
        if !t.posted {
            return Err(pending());
        }
        if !machine::within_window(t.posted_at, terms.open_window_days, now) {
            return Err(window_closed(machine::window_end(
                t.posted_at,
                terms.open_window_days,
            )));
        }
        if !terms.reasons.iter().any(|r| r == reason) {
            return Err(reason_ineligible(reason));
        }
        let due = machine::response_due(now, terms.response_days);
        let amount = format_amount(t.amount);
        let inserted = tx
            .query(
                &format!(
                    "INSERT INTO bank.payment_disputes (transfer_id, sender_user_id, recipient_user_id, sender_handle, \
                     recipient_handle, asset_id, amount, reason, details, route, status, response_due_at, created_at, \
                     updated_at) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7::text::numeric, $8, $9, 'recipient', 'awaiting_response', {}, {now}, {now}) \
                     ON CONFLICT (transfer_id) DO NOTHING RETURNING id::text",
                    at("$10"),
                    now = at("$11")
                ),
                &[
                    &transfer_id,
                    &t.from,
                    &t.to,
                    &t.from_handle,
                    &t.to_handle,
                    &t.asset,
                    &amount,
                    &reason,
                    &words,
                    &due.0,
                    &now.0,
                ],
            )
            .map_err(|e| pg(&e))?;
        let Some(first) = inserted.first() else {
            let prior = by_transfer(tx, transfer_id)?.ok_or_else(exists)?;
            return replay(prior, tx);
        };
        let id: String = first.try_get(0).map_err(|e| pg(&e))?;
        add_event(
            tx,
            &id,
            &Event {
                kind: "opened",
                actor: Role::Sender,
                body: Some(&words),
                offer_id: None,
                key: None,
            },
            now,
        )?;
        let row = read(tx, &id, false)?.ok_or_else(not_found)?;
        full(tx, &row, Role::Sender, now)
    })
}

/// The dispute centre: a person's cases as the sender or as the recipient, newest first.
pub fn list(
    d: &Deps<'_>,
    user: &str,
    as_recipient: bool,
    state: Option<&str>,
    limit: Option<i64>,
) -> Result<Json, Refusal> {
    let limit = limit.filter(|l| (1..=100).contains(l)).ok_or_else(|| {
        refuse(
            "bank.payment_dispute_list_limit_invalid",
            "A list of cases takes a limit from 1 to 100 (bank.payment_dispute_list_limit_invalid)",
        )
    })?;
    let party = if as_recipient {
        "d.recipient_user_id"
    } else {
        "d.sender_user_id"
    };
    let role = if as_recipient {
        Role::Recipient
    } else {
        Role::Sender
    };
    let state = state.unwrap_or_default().to_owned();
    let sql = format!(
        "SELECT {COLS} FROM bank.payment_disputes d WHERE {party} = $1 \
         AND ($2::text = '' OR ($2::text = 'closed') = (d.status = 'closed' OR (d.status = 'decided' AND d.appeal_due_at <= {}))) \
         ORDER BY d.created_at DESC, d.id LIMIT $4",
        at("$3")
    );
    let rows = with(d.store, |c| {
        c.query(&sql, &[&user, &state, &d.now.0, &limit])
            .map_err(|e| pg(&e))
    })?;
    let mut cases = Vec::new();
    for r in &rows {
        cases.push(Json::Object(summary(&CaseRow::from_row(r)?, role, d.now)));
    }
    Ok(Json::obj([("cases", Json::Array(cases))]))
}

/// One case with its timeline and offers, for its two parties alone.
pub fn get(d: &Deps<'_>, who: Who<'_>, case_id: &str) -> Result<Json, Refusal> {
    with(d.store, |c| {
        let row = read(c, case_id, false)?.ok_or_else(not_found)?;
        let role = row.role_of(who).ok_or_else(not_found)?;
        full(c, &row, role, d.now)
    })
}

struct Offer {
    id: String,
    key: String,
    amount: Amount,
    note: Option<String>,
    status: String,
}

fn offers(c: &mut impl GenericClient, case_id: &str) -> Result<Vec<Offer>, Refusal> {
    let rows = c
        .query(
            "SELECT id::text, offer_key, amount::text, note, status FROM bank.payment_dispute_offers \
             WHERE dispute_id = $1::text::uuid",
            &[&case_id],
        )
        .map_err(|e| pg(&e))?;
    let mut out = Vec::new();
    for r in &rows {
        let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
        out.push(Offer {
            id: s(0)?,
            key: s(1)?,
            amount: parse_amount(&s(2)?).map_err(Refusal::Other)?,
            note: r.try_get(3).map_err(|e| pg(&e))?,
            status: s(4)?,
        });
    }
    Ok(out)
}

/// A replay of a step already taken under its business key: the evidence's key, the offer's key, or the offer answered.
enum Prior {
    None,
    Same,
}

fn prior(
    c: &mut impl GenericClient,
    row: &CaseRow,
    role: Role,
    action: Action,
    extra: &Extra<'_>,
) -> Result<Prior, Refusal> {
    match action {
        Action::Evidence => {
            let key = evidence_key(role, extra.key);
            let rows = c
                .query(
                    "SELECT body FROM bank.payment_dispute_events WHERE dispute_id = $1::text::uuid AND event_key = $2",
                    &[&row.id, &key],
                )
                .map_err(|e| pg(&e))?;
            let Some(r) = rows.first() else {
                return Ok(Prior::None);
            };
            let body: Option<String> = r.try_get(0).map_err(|e| pg(&e))?;
            if body == extra.body {
                return Ok(Prior::Same);
            }
            Err(refuse(
                "bank.payment_dispute_evidence_conflict",
                "That evidence key was already used for other words (bank.payment_dispute_evidence_conflict)",
            ))
        }
        Action::Offer => {
            let amount = extra.amount.ok_or_else(offer_amount_invalid)?;
            if !amount.is_positive() || amount > row.amount {
                return Err(offer_amount_invalid());
            }
            let key = extra.key.unwrap_or_default();
            let all = offers(c, &row.id)?;
            let Some(o) = all.iter().find(|o| o.key == key) else {
                return Ok(Prior::None);
            };
            if o.amount == amount && o.note == extra.body {
                return Ok(Prior::Same);
            }
            Err(refuse(
                "bank.payment_dispute_offer_conflict",
                "That offer key was already used for another offer (bank.payment_dispute_offer_conflict)",
            ))
        }
        Action::TakeOffer | Action::DeclineOffer => {
            let id = extra.offer_id.unwrap_or_default();
            let all = offers(c, &row.id)?;
            let Some(o) = all.iter().find(|o| o.id == id) else {
                return Err(refusal(machine::Refused::NoOffer));
            };
            let wanted = if action == Action::TakeOffer {
                "accepted"
            } else {
                "declined"
            };
            if o.status == wanted {
                return Ok(Prior::Same);
            }
            if o.status != "pending" {
                return Err(refuse(
                    "bank.payment_dispute_offer_closed",
                    format!(
                        "That offer was {} (bank.payment_dispute_offer_closed)",
                        o.status
                    ),
                ));
            }
            Ok(Prior::None)
        }
        _ => Ok(Prior::None),
    }
}

fn evidence_key(role: Role, key: Option<&str>) -> String {
    format!(
        "evidence:{}:{}",
        role.name(),
        key.unwrap_or_default().trim()
    )
}

fn evidence_count(c: &mut impl GenericClient, case_id: &str, role: Role) -> Result<i64, Refusal> {
    let r = c
        .query_one(
            "SELECT count(*)::int8 FROM bank.payment_dispute_events \
             WHERE dispute_id = $1::text::uuid AND kind = 'evidence' AND actor = $2",
            &[&case_id, &role.name()],
        )
        .map_err(|e| pg(&e))?;
    r.try_get(0).map_err(|e| pg(&e))
}

fn route_after(row: &CaseRow, next: &Case) -> &'static str {
    if row.route == "review"
        || matches!(
            next.status,
            Status::Claim | Status::Decided | Status::Appealed
        )
    {
        "review"
    } else {
        "recipient"
    }
}

fn write(
    c: &mut impl GenericClient,
    row: &CaseRow,
    next: &Case,
    now: Instant,
) -> Result<(), Refusal> {
    let route = route_after(row, next);
    let outcome = next.outcome.map(Outcome::name);
    let decision = next.decision.map(Side::name);
    let appealed_by = next.appealed_by.map(Role::name);
    let due = next.appeal_due_at.map(|t| t.0);
    c.execute(
        &format!(
            "UPDATE bank.payment_disputes SET status = $2, outcome = $3, decision = $4, appealed_by = $5, \
             appeal_due_at = CASE WHEN $6::int8 IS NULL THEN NULL ELSE {} END, route = $7, updated_at = {} \
             WHERE id = $1::text::uuid",
            at("$6"),
            at("$8")
        ),
        &[
            &row.id,
            &next.status.name(),
            &outcome,
            &decision,
            &appealed_by,
            &due,
            &route,
            &now.0,
        ],
    )
    .map_err(|e| pg(&e))?;
    Ok(())
}

fn answer_offers(
    c: &mut impl GenericClient,
    row: &CaseRow,
    action: Action,
    next: &Case,
    extra: &Extra<'_>,
    now: Instant,
) -> Result<Option<String>, Refusal> {
    match action {
        Action::Offer => {
            let amount = format_amount(extra.amount.ok_or_else(offer_amount_invalid)?);
            let r = c
                .query_one(
                    &format!(
                        "INSERT INTO bank.payment_dispute_offers (dispute_id, offer_key, amount, note, status, created_at) \
                         VALUES ($1::text::uuid, $2, $3::text::numeric, $4, 'pending', {}) RETURNING id::text",
                        at("$5")
                    ),
                    &[&row.id, &extra.key.unwrap_or_default(), &amount, &extra.body, &now.0],
                )
                .map_err(|e| pg(&e))?;
            Ok(Some(r.try_get(0).map_err(|e| pg(&e))?))
        }
        Action::TakeOffer | Action::DeclineOffer => {
            let status = if action == Action::TakeOffer {
                "accepted"
            } else {
                "declined"
            };
            let id = extra.offer_id.unwrap_or_default();
            c.execute(
                &format!(
                    "UPDATE bank.payment_dispute_offers SET status = $3, answered_at = {} \
                     WHERE dispute_id = $1::text::uuid AND id = $2::text::uuid AND status = 'pending'",
                    at("$4")
                ),
                &[&row.id, &id, &status, &now.0],
            )
            .map_err(|e| pg(&e))?;
            Ok(Some(id.to_owned()))
        }
        _ => {
            if row.case.offer_pending && !next.offer_pending {
                c.execute(
                    &format!(
                        "UPDATE bank.payment_dispute_offers SET status = 'lapsed', answered_at = {} \
                         WHERE dispute_id = $1::text::uuid AND status = 'pending'",
                        at("$2")
                    ),
                    &[&row.id, &now.0],
                )
                .map_err(|e| pg(&e))?;
            }
            Ok(None)
        }
    }
}

/// One step on a case by one of its parties or by review, under the case's row lock.
pub fn act(
    d: &Deps<'_>,
    who: Who<'_>,
    case_id: &str,
    action: Action,
    extra: &Extra<'_>,
) -> Result<Json, Refusal> {
    if !service_kit::tokens::is_guid(case_id) {
        return Err(not_found());
    }
    let now = d.now;
    in_tx(d.store, |tx| act_in(tx, now, who, case_id, action, extra))
}

/// `act` inside a transaction the caller holds, so a desk can write its own record of the step in the same commit.
pub fn act_in(
    tx: &mut postgres::Transaction<'_>,
    now: Instant,
    who: Who<'_>,
    case_id: &str,
    action: Action,
    extra: &Extra<'_>,
) -> Result<Json, Refusal> {
    if !service_kit::tokens::is_guid(case_id) {
        return Err(not_found());
    }
    let row = read(tx, case_id, true)?.ok_or_else(not_found)?;
    let role = row.role_of(who).ok_or_else(not_found)?;
    if let Prior::Same = prior(tx, &row, role, action, extra)? {
        return full(tx, &row, role, now);
    }
    let appeal_days = match action {
        Action::Decide(_) => terms(tx)?.map(|t| t.appeal_days),
        _ => None,
    };
    let Step::Next { case: next, event } =
        machine::step(&row.case, role, action, now, appeal_days).map_err(refusal)?
    else {
        return full(tx, &row, role, now);
    };
    let mut key = None;
    if action == Action::Evidence {
        if evidence_count(tx, &row.id, role)? >= EVIDENCE_MAX {
            return Err(refuse(
                "bank.payment_dispute_evidence_limit",
                format!(
                    "A party adds at most {EVIDENCE_MAX} statements to one case (bank.payment_dispute_evidence_limit)"
                ),
            ));
        }
        key = Some(evidence_key(role, extra.key));
    }
    write(tx, &row, &next, now)?;
    let offer_id = answer_offers(tx, &row, action, &next, extra, now)?;
    add_event(
        tx,
        &row.id,
        &Event {
            kind: event,
            actor: role,
            body: extra.body.as_deref(),
            offer_id: offer_id.as_deref(),
            key: key.as_deref(),
        },
        now,
    )?;
    let saved = read(tx, case_id, false)?.ok_or_else(not_found)?;
    full(tx, &saved, role, now)
}

//! The desk's reads and writes. A question or a decision reads the case under its row lock, asks `rules`, and writes in
//! the same transaction as the case's own step, so a crash leaves either both or neither.

use postgres::{GenericClient, Row};
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::rules::{self, Ask};
use super::{Refused, refusal, terms_unset};
use crate::db::Store;
use crate::errors::Refusal;
use crate::ops_approval;
use crate::partner::refuse;
use crate::payment_disputes::machine::{Action, Side, Status};
use crate::payment_disputes::not_found;
use crate::payment_disputes::store as cases;
use crate::spaces::space::{at, in_tx, pg, with};
use crate::transfers::Approvals;

pub struct Deps<'a> {
    pub store: &'a Store,
    pub now: Instant,
    pub approvals: &'a dyn Approvals,
}

impl Deps<'_> {
    fn cases(&self) -> cases::Deps<'_> {
        cases::Deps {
            store: self.store,
            now: self.now,
        }
    }
}

/// The owner's published desk terms: the hours the desk has to decide a case that reached it, and the hours a party
/// has to answer a question.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Terms {
    pub queue_sla_hours: i64,
    pub info_reply_hours: i64,
}

pub fn terms(c: &mut impl GenericClient) -> Result<Option<Terms>, Refusal> {
    let rows = c
        .query(
            "SELECT queue_sla_hours::int8, info_reply_hours::int8 \
             FROM bank.payment_dispute_desk_terms WHERE scope = 'personal'",
            &[],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Ok(None);
    };
    Ok(Some(Terms {
        queue_sla_hours: r.try_get(0).map_err(|e| pg(&e))?,
        info_reply_hours: r.try_get(1).map_err(|e| pg(&e))?,
    }))
}

fn published(c: &mut impl GenericClient) -> Result<Terms, Refusal> {
    terms(c)?.ok_or_else(terms_unset)
}

fn solo_max(c: &mut impl GenericClient, asset: &str) -> Result<Option<Amount>, Refusal> {
    let rows = c
        .query(
            "SELECT solo_max::text FROM bank.payment_dispute_decision_limits WHERE asset_id = $1",
            &[&asset],
        )
        .map_err(|e| pg(&e))?;
    rows.first()
        .map(|r| {
            let v: String = r.try_get(0).map_err(|e| pg(&e))?;
            parse_amount(&v).map_err(Refusal::Other)
        })
        .transpose()
}

fn limit_unset(asset: &str) -> Refusal {
    refuse(
        "bank.dispute_decision_limit_unset",
        format!(
            "No limit is published for what one agent decides alone on a {asset} case, so the desk cannot decide it (bank.dispute_decision_limit_unset)"
        ),
    )
}

fn question_invalid() -> Refusal {
    refuse(
        "bank.dispute_desk_question_invalid",
        format!(
            "A question is plain text of 1 to {QUESTION_MAX} characters to the sender or the recipient (bank.dispute_desk_question_invalid)"
        ),
    )
}

const QUESTION_MAX: usize = 1000;

pub fn question(value: &str) -> Result<String, Refusal> {
    let t = value.trim();
    if t.is_empty() || t.chars().count() > QUESTION_MAX || t.chars().any(char::is_control) {
        return Err(question_invalid());
    }
    Ok(t.to_owned())
}

fn ms(r: &Row, i: usize) -> Result<Option<Instant>, Refusal> {
    Ok(r.try_get::<_, Option<i64>>(i)
        .map_err(|e| pg(&e))?
        .map(Instant))
}

fn when(t: Option<Instant>) -> Json {
    t.map_or(Json::Null, |v| Json::str(v.iso()))
}

fn opt(s: Option<String>) -> Json {
    s.map_or(Json::Null, Json::str)
}

/// The facts of one case the desk rules on.
struct Facts {
    id: String,
    sender: String,
    recipient: String,
    asset: String,
    amount: Amount,
    status: Status,
    decision: Option<Side>,
    since: Option<Instant>,
}

/// When the case last reached the desk: its escalation to a claim, or the appeal of its decision.
const SINCE: &str = "(SELECT floor(extract(epoch from max(e.created_at)) * 1000)::int8 \
     FROM bank.payment_dispute_events e WHERE e.dispute_id = d.id AND e.kind IN ('escalated', 'appealed'))";

fn facts(
    c: &mut impl GenericClient,
    id: &str,
    lock: bool,
    now: Instant,
) -> Result<Option<Facts>, Refusal> {
    if !service_kit::tokens::is_guid(id) {
        return Ok(None);
    }
    let sql = format!(
        "SELECT d.id::text, d.sender_user_id, d.recipient_user_id, d.asset_id, d.amount::text, d.status, d.decision, \
         floor(extract(epoch from d.appeal_due_at) * 1000)::int8, {SINCE} \
         FROM bank.payment_disputes d WHERE d.id = $1::text::uuid{}",
        if lock { " FOR UPDATE OF d" } else { "" }
    );
    let rows = c.query(&sql, &[&id]).map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Ok(None);
    };
    let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
    let bad = |what: &str| Refusal::Other(format!("bank.payment_disputes holds an unknown {what}"));
    let stored = Status::parse(&s(5)?).ok_or_else(|| bad("status"))?;
    let decision = match r.try_get::<_, Option<String>>(6).map_err(|e| pg(&e))? {
        Some(v) => Some(Side::parse(&v).ok_or_else(|| bad("decision"))?),
        None => None,
    };
    let appeal_due = ms(r, 7)?;
    // A decided case whose appeal time has passed is closed, as the case's own machine reads it.
    let status = match (stored, appeal_due) {
        (Status::Decided, Some(due)) if now.0 >= due.0 => Status::Closed,
        _ => stored,
    };
    Ok(Some(Facts {
        id: s(0)?,
        sender: s(1)?,
        recipient: s(2)?,
        asset: s(3)?,
        amount: parse_amount(&s(4)?).map_err(Refusal::Other)?,
        status,
        decision,
        since: ms(r, 8)?,
    }))
}

fn worked_by(f: &Facts, agent: &str) -> Result<(), Refusal> {
    rules::may_work(agent, &f.sender, &f.recipient).map_err(refusal)
}

/// A question is answered by the asked party's first statement on the case after it was asked.
const ANSWERED: &str = "EXISTS (SELECT 1 FROM bank.payment_dispute_events v WHERE v.dispute_id = a.dispute_id \
     AND v.kind = 'evidence' AND v.actor = a.party AND v.seq > a.after_seq)";

struct AskRow {
    id: String,
    party: String,
    question: String,
    asked_by: String,
    asked_at: Instant,
    due_at: Instant,
    answered: bool,
}

fn asks(c: &mut impl GenericClient, case_id: &str) -> Result<Vec<AskRow>, Refusal> {
    let rows = c
        .query(
            &format!(
                "SELECT a.id::text, a.party, a.question, a.asked_by, \
                 floor(extract(epoch from a.created_at) * 1000)::int8, floor(extract(epoch from a.due_at) * 1000)::int8, \
                 {ANSWERED} FROM bank.payment_dispute_desk_asks a WHERE a.dispute_id = $1::text::uuid \
                 ORDER BY a.created_at, a.id"
            ),
            &[&case_id],
        )
        .map_err(|e| pg(&e))?;
    rows.iter()
        .map(|r| {
            let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
            let t = |i: usize| r.try_get::<_, i64>(i).map(Instant).map_err(|e| pg(&e));
            Ok(AskRow {
                id: s(0)?,
                party: s(1)?,
                question: s(2)?,
                asked_by: s(3)?,
                asked_at: t(4)?,
                due_at: t(5)?,
                answered: r.try_get(6).map_err(|e| pg(&e))?,
            })
        })
        .collect()
}

fn ask_state(a: &AskRow, f: &Facts, now: Instant) -> Ask {
    rules::ask_state(a.answered, rules::on_desk(f.status), a.due_at, now)
}

fn decisions(c: &mut impl GenericClient, case_id: &str) -> Result<Vec<Json>, Refusal> {
    let rows = c
        .query(
            "SELECT seq, kind, agent_id, approver_id, floor(extract(epoch from created_at) * 1000)::int8 \
             FROM bank.payment_dispute_desk_decisions WHERE dispute_id = $1::text::uuid ORDER BY seq",
            &[&case_id],
        )
        .map_err(|e| pg(&e))?;
    rows.iter()
        .map(|r| {
            let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
            Ok(Json::obj([
                (
                    "seq",
                    Json::int(i64::from(r.try_get::<_, i32>(0).map_err(|e| pg(&e))?)),
                ),
                ("kind", Json::str(s(1)?)),
                ("agentId", Json::str(s(2)?)),
                ("approverId", opt(r.try_get(3).map_err(|e| pg(&e))?)),
                ("at", when(ms(r, 4)?)),
            ]))
        })
        .collect()
}

fn first_decider(c: &mut impl GenericClient, case_id: &str) -> Result<Option<String>, Refusal> {
    let rows = c
        .query(
            "SELECT agent_id FROM bank.payment_dispute_desk_decisions \
             WHERE dispute_id = $1::text::uuid AND kind = 'decided' ORDER BY seq DESC LIMIT 1",
            &[&case_id],
        )
        .map_err(|e| pg(&e))?;
    rows.first()
        .map(|r| r.try_get(0).map_err(|e| pg(&e)))
        .transpose()
}

fn last_event(c: &mut impl GenericClient, case_id: &str) -> Result<(i32, String), Refusal> {
    let rows = c
        .query(
            "SELECT seq, kind FROM bank.payment_dispute_events WHERE dispute_id = $1::text::uuid \
             ORDER BY seq DESC LIMIT 1",
            &[&case_id],
        )
        .map_err(|e| pg(&e))?;
    let Some(r) = rows.first() else {
        return Ok((0, String::new()));
    };
    Ok((
        r.try_get(0).map_err(|e| pg(&e))?,
        r.try_get(1).map_err(|e| pg(&e))?,
    ))
}

/// The agent's queue: the cases the desk owes a decision, oldest arrival first, without the agent's own payments; and
/// how many personal sends are held on their own desk (`ops.heldSends`), which this queue only counts.
pub fn queue(d: &Deps<'_>, agent: &str, limit: Option<i64>) -> Result<Json, Refusal> {
    let limit = limit.filter(|l| (1..=100).contains(l)).ok_or_else(|| {
        refuse(
            "bank.dispute_desk_limit_invalid",
            "The desk's queue takes a limit from 1 to 100 (bank.dispute_desk_limit_invalid)",
        )
    })?;
    if agent.is_empty() {
        return Err(refusal(Refused::PartyAgent));
    }
    with(d.store, |c| {
        let t = published(c)?;
        let rows = c
            .query(
                &format!(
                    "SELECT d.id::text, d.transfer_id, d.sender_handle, d.recipient_handle, d.asset_id, d.amount::text, \
                     d.reason, d.status, d.appealed_by, {SINCE} AS since, \
                     (SELECT count(*)::int8 FROM bank.payment_dispute_desk_asks a WHERE a.dispute_id = d.id \
                       AND a.due_at > {} AND NOT {ANSWERED}) \
                     FROM bank.payment_disputes d \
                     WHERE d.status IN ('claim', 'appealed') AND d.sender_user_id <> $1 AND d.recipient_user_id <> $1 \
                     ORDER BY since ASC NULLS FIRST, d.id LIMIT $3",
                    at("$2")
                ),
                &[&agent, &d.now.0, &limit],
            )
            .map_err(|e| pg(&e))?;
        let mut cases = Vec::new();
        for r in &rows {
            let s = |i: usize| r.try_get::<_, String>(i).map_err(|e| pg(&e));
            let o = |i: usize| r.try_get::<_, Option<String>>(i).map_err(|e| pg(&e));
            let since = ms(r, 9)?;
            let due = since.map(|v| rules::due(v, t.queue_sla_hours));
            let amount = parse_amount(&s(5)?).map_err(Refusal::Other)?;
            cases.push(Json::obj([
                ("caseId", Json::str(s(0)?)),
                ("transferId", Json::str(s(1)?)),
                ("senderHandle", opt(o(2)?)),
                ("recipientHandle", opt(o(3)?)),
                ("assetId", Json::str(s(4)?)),
                ("amount", Json::str(format_amount(amount))),
                ("reason", Json::str(s(6)?)),
                ("status", Json::str(s(7)?)),
                ("appealedBy", opt(o(8)?)),
                ("since", when(since)),
                ("dueAt", when(due)),
                (
                    "overdue",
                    due.map_or(Json::Null, |v| Json::Bool(rules::overdue(v, d.now))),
                ),
                (
                    "openAsks",
                    Json::int(r.try_get::<_, i64>(10).map_err(|e| pg(&e))?),
                ),
            ]));
        }
        let held = c
            .query_one(
                "SELECT count(*)::int8, floor(extract(epoch from min(created_at)) * 1000)::int8 \
                 FROM bank.personal_send_reviews WHERE status IN ('in_review', 'releasing')",
                &[],
            )
            .map_err(|e| pg(&e))?;
        Ok(Json::obj([
            ("slaHours", Json::int(t.queue_sla_hours)),
            ("cases", Json::Array(cases)),
            (
                "heldSends",
                Json::obj([
                    (
                        "count",
                        Json::int(held.try_get::<_, i64>(0).map_err(|e| pg(&e))?),
                    ),
                    ("oldestSince", when(ms(&held, 1)?)),
                ]),
            ),
        ]))
    })
}

/// The case workspace: the case with both sides' statements, evidence, offers and timeline as the review sees it, and
/// the desk's own record of it: when it is due, the questions asked, and which agent made each decision.
pub fn workspace(d: &Deps<'_>, agent: &str, case_id: &str) -> Result<Json, Refusal> {
    let (t, f) = with(d.store, |c| {
        let t = published(c)?;
        let f = facts(c, case_id, false, d.now)?.ok_or_else(not_found)?;
        Ok((t, f))
    })?;
    worked_by(&f, agent)?;
    let case = cases::get(&d.cases(), cases::Who::Review, &f.id)?;
    with(d.store, |c| {
        let on = rules::on_desk(f.status);
        let since = f.since.filter(|_| on);
        let due = since.map(|v| rules::due(v, t.queue_sla_hours));
        let asked = asks(c, &f.id)?
            .iter()
            .map(|a| {
                Json::obj([
                    ("askId", Json::str(a.id.clone())),
                    ("party", Json::str(a.party.clone())),
                    ("question", Json::str(a.question.clone())),
                    ("askedBy", Json::str(a.asked_by.clone())),
                    ("askedAt", Json::str(a.asked_at.iso())),
                    ("dueAt", Json::str(a.due_at.iso())),
                    ("status", Json::str(ask_state(a, &f, d.now).name())),
                ])
            })
            .collect();
        let limit = solo_max(c, &f.asset)?;
        Ok(Json::obj([
            ("case", case),
            (
                "desk",
                Json::obj([
                    ("onDesk", Json::Bool(on)),
                    ("since", when(since)),
                    ("dueAt", when(due)),
                    (
                        "overdue",
                        due.map_or(Json::Null, |v| Json::Bool(rules::overdue(v, d.now))),
                    ),
                    ("slaHours", Json::int(t.queue_sla_hours)),
                    ("infoReplyHours", Json::int(t.info_reply_hours)),
                ]),
            ),
            ("asks", Json::Array(asked)),
            ("decisions", Json::Array(decisions(c, &f.id)?)),
            (
                "decisionLimit",
                Json::obj([
                    (
                        "soloMax",
                        limit.map_or(Json::Null, |v| Json::str(format_amount(v))),
                    ),
                    (
                        "needsSecondPerson",
                        limit.map_or(Json::Null, |v| Json::Bool(rules::needs_second(f.amount, v))),
                    ),
                ]),
            ),
        ]))
    })
}

fn ask_conflict() -> Refusal {
    refuse(
        "bank.dispute_desk_ask_conflict",
        "That ask key was already used for another question (bank.dispute_desk_ask_conflict)",
    )
}

/// The desk asks one party for more information. Its business key is the ask key on the case: a retry with the same
/// party and words answers the question already asked.
pub fn ask(
    d: &Deps<'_>,
    agent: &str,
    case_id: &str,
    party: &str,
    question_text: &str,
    ask_key: &str,
) -> Result<Json, Refusal> {
    let words = question(question_text)?;
    if Side::parse(party).is_none() {
        return Err(question_invalid());
    }
    let key = ask_key.trim();
    let now = d.now;
    let id = in_tx(d.store, |tx| {
        let t = published(tx)?;
        let f = facts(tx, case_id, true, now)?.ok_or_else(not_found)?;
        worked_by(&f, agent)?;
        let prior = tx
            .query(
                "SELECT party, question FROM bank.payment_dispute_desk_asks \
                 WHERE dispute_id = $1::text::uuid AND ask_key = $2",
                &[&f.id, &key],
            )
            .map_err(|e| pg(&e))?;
        if let Some(p) = prior.first() {
            let (was_party, was): (String, String) = (
                p.try_get(0).map_err(|e| pg(&e))?,
                p.try_get(1).map_err(|e| pg(&e))?,
            );
            if was_party == party && was == words {
                return Ok(f.id);
            }
            return Err(ask_conflict());
        }
        let all = asks(tx, &f.id)?;
        let open = all
            .iter()
            .any(|a| a.party == party && ask_state(a, &f, now) == Ask::Open);
        let count = i64::try_from(all.len()).unwrap_or(i64::MAX);
        rules::may_ask(f.status, open, count).map_err(refusal)?;
        let (after, _) = last_event(tx, &f.id)?;
        let due = Instant(
            now.0
                .saturating_add(t.info_reply_hours.saturating_mul(60 * 60 * 1000)),
        );
        tx.execute(
            &format!(
                "INSERT INTO bank.payment_dispute_desk_asks (dispute_id, ask_key, party, question, asked_by, after_seq, \
                 due_at, created_at) VALUES ($1::text::uuid, $2, $3, $4, $5, $6, {}, {})",
                at("$7"),
                at("$8")
            ),
            &[&f.id, &key, &party, &words, &agent, &after, &due.0, &now.0],
        )
        .map_err(|e| pg(&e))?;
        Ok(f.id)
    })?;
    workspace(d, agent, &id)
}

fn seen(f: &Facts) -> rules::Seen {
    rules::Seen {
        status: f.status,
        decision: f.decision,
        amount: f.amount,
    }
}

fn second_person() -> Refusal {
    refusal(Refused::SecondPerson)
}

/// The desk's decision on a claim or an appeal, through the case's own decide step, with the agent who made it (and
/// the second person, above the agent's limit) written in the same transaction.
pub fn decide(
    d: &Deps<'_>,
    agent: &str,
    case_id: &str,
    side: Side,
    reason: Option<String>,
    approval: &service_kit::schema::Value,
) -> Result<Json, Refusal> {
    let now = d.now;
    let (f, max) = with(d.store, |c| {
        published(c)?;
        let f = facts(c, case_id, false, now)?.ok_or_else(not_found)?;
        let max = solo_max(c, &f.asset)?;
        Ok((f, max))
    })?;
    worked_by(&f, agent)?;
    let max = max.ok_or_else(|| limit_unset(&f.asset))?;
    let replay = rules::is_replay(f.status, f.decision, side);
    // Refused before an approval is spent: the desk decides only a case that is waiting for it.
    if !replay && !rules::on_desk(f.status) {
        return Err(refusal(Refused::NotOnDesk(f.status)));
    }
    let approver = if !replay && rules::needs_second(f.amount, max) {
        let fields = [
            ("caseId".to_owned(), f.id.clone()),
            ("outcome".to_owned(), side.name().to_owned()),
        ];
        let a = ops_approval::consume(
            d.approvals,
            approval,
            "bank.ops.paymentDisputeDecide",
            &fields,
        )?;
        rules::second_person(
            agent,
            &a.requester_id,
            &a.approver_id,
            &f.sender,
            &f.recipient,
        )
        .map_err(|_| second_person())?;
        Some(a.approver_id)
    } else {
        None
    };
    in_tx(d.store, |tx| {
        // Every rule above is judged again on the case under its row lock and the limit as it stands now: the read
        // before the approval was unlocked, and the case may have moved since.
        let locked = facts(tx, &f.id, true, now)?.ok_or_else(not_found)?;
        worked_by(&locked, agent)?;
        let max = solo_max(tx, &locked.asset)?.ok_or_else(|| limit_unset(&locked.asset))?;
        rules::judge_locked(seen(&f), seen(&locked), side, max, approver.is_some())
            .map_err(refusal)?;
        let first = first_decider(tx, &f.id)?;
        rules::may_decide(locked.status, first.as_deref(), agent).map_err(refusal)?;
        let (before, _) = last_event(tx, &f.id)?;
        cases::act_in(
            tx,
            now,
            cases::Who::Review,
            &f.id,
            Action::Decide(side),
            &cases::Extra {
                body: reason.clone(),
                ..cases::Extra::default()
            },
        )?;
        let (after, kind) = last_event(tx, &f.id)?;
        if after > before {
            if !matches!(kind.as_str(), "decided" | "final_decision") {
                return Err(Refusal::Other(format!(
                    "a decision on {} wrote a {kind} line",
                    f.id
                )));
            }
            tx.execute(
                &format!(
                    "INSERT INTO bank.payment_dispute_desk_decisions (dispute_id, seq, kind, agent_id, approver_id, created_at) \
                     VALUES ($1::text::uuid, $2, $3, $4, $5, {})",
                    at("$6")
                ),
                &[&f.id, &after, &kind, &agent, &approver, &now.0],
            )
            .map_err(|e| pg(&e))?;
        }
        Ok(())
    })?;
    workspace(d, agent, &f.id)
}

/// The questions the desk asked the caller on a case they are a party to.
pub fn questions(store: &Store, now: Instant, user: &str, case_id: &str) -> Result<Json, Refusal> {
    with(store, |c| {
        let f = facts(c, case_id, false, now)?.ok_or_else(not_found)?;
        let party = if !user.is_empty() && user == f.sender {
            "sender"
        } else if !user.is_empty() && user == f.recipient {
            "recipient"
        } else {
            return Err(not_found());
        };
        let out = asks(c, &f.id)?
            .iter()
            .filter(|a| a.party == party)
            .map(|a| {
                Json::obj([
                    ("askId", Json::str(a.id.clone())),
                    ("question", Json::str(a.question.clone())),
                    ("askedAt", Json::str(a.asked_at.iso())),
                    ("dueAt", Json::str(a.due_at.iso())),
                    ("status", Json::str(ask_state(a, &f, now).name())),
                ])
            })
            .collect();
        Ok(Json::obj([("questions", Json::Array(out))]))
    })
}

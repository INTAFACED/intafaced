#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;
use std::sync::Mutex;

use service_kit::approvals::{ConsumeError, ConsumeInput, Consumed, Facts, PrincipalBinding};
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::s2s_verify::BodyBind;
use service_kit::schema::Value;
use service_kit::server::Request;
use service_kit::time::Instant;
use support::TestDb;
use svc_bank::dispute_desk::rules::ASKS_MAX;
use svc_bank::dispute_desk::store::{self as desk, Deps};
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::payment_disputes::machine::{Action, Side};
use svc_bank::payment_disputes::store::{self as cases, Extra, Who};
use svc_bank::transfers::step_up::payload_hash;
use svc_bank::transfers::{Approvals, NoApprovals};

const ALICE: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const SPACE: &str = "33333333-3333-4333-8333-333333333333";
const AGENT: &str = "55555555-5555-4555-8555-555555555555";
const AGENT_2: &str = "66666666-6666-4666-8666-666666666666";
const AGENT_3: &str = "77777777-7777-4777-8777-777777777777";
const T0: i64 = 1_800_000_000_000;
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;
const DECIDE: &str = "bank.ops.paymentDisputeDecide";
const SECRET: &str = "a-bank-dispute-desk-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-dispute-desk-db-internal-secret-long-enough";

fn db() -> Option<TestDb> {
    TestDb::new_migrated()
}

fn seed(db: &TestDb, id: &str, from: &str, to: &str, amount: &str) {
    seed_at(db, id, from, to, amount, T0);
}

fn seed_at(db: &TestDb, id: &str, from: &str, to: &str, amount: &str, posted: i64) {
    db.client()
        .execute(
            "INSERT INTO bank.personal_transfers (transfer_id, ledger_tx_id, from_user_id, from_space_id, to_user_id, \
             from_handle, to_handle, asset_id, amount, status, created_at, posted_at) \
             VALUES ($1, 'tx-' || $1, $2, $3::text::uuid, $4, 'from', 'to', 'USDT', $5::text::numeric, 'posted', \
             timestamptz 'epoch' + $6::int8 * interval '1 millisecond', \
             timestamptz 'epoch' + $6::int8 * interval '1 millisecond')",
            &[&id, &from, &SPACE, &to, &amount, &posted],
        )
        .unwrap();
}

/// The owner's dispute terms (J-pay-16's), and the desk's own, as TEST values written by the test alone.
fn publish_case_terms(db: &TestDb) {
    db.client()
        .batch_execute(
            "INSERT INTO bank.payment_dispute_terms (scope, open_window_days, response_days, appeal_days, reasons) \
             VALUES ('personal', 30, 7, 14, ARRAY['not_received', 'wrong_amount']) ON CONFLICT (scope) DO NOTHING",
        )
        .unwrap();
}

fn publish_desk(db: &TestDb) {
    db.client()
        .batch_execute(
            "INSERT INTO bank.payment_dispute_desk_terms (scope, queue_sla_hours, info_reply_hours) \
             VALUES ('personal', 48, 24) ON CONFLICT (scope) DO NOTHING",
        )
        .unwrap();
}

fn publish_limit(db: &TestDb, solo_max: &str) {
    db.client()
        .execute(
            "INSERT INTO bank.payment_dispute_decision_limits (asset_id, solo_max) VALUES ('USDT', $1::text::numeric) \
             ON CONFLICT (asset_id) DO UPDATE SET solo_max = EXCLUDED.solo_max",
            &[&solo_max],
        )
        .unwrap();
}

fn code(r: Result<Json, Refusal>) -> String {
    match r {
        Err(Refusal::Bank(e)) => e.row.code.to_owned(),
        Err(Refusal::Trpc(t)) => t.cause.unwrap_or_default(),
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn s(j: &Json, k: &str) -> String {
    match j.get(k) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => String::new(),
        Some(other) => other.compact(),
    }
}

fn list<'j>(j: &'j Json, k: &str) -> &'j [Json] {
    match j.get(k) {
        Some(Json::Array(a)) => a,
        other => panic!("no list {k}: {other:?}"),
    }
}

fn at(j: &Json, path: &[&str]) -> Json {
    let mut here = j.clone();
    for k in path {
        here = here.get(k).cloned().unwrap_or(Json::Null);
    }
    here
}

/// A stand-in for identity's approvals: each approval names who asked and who approved, and is spent once.
#[derive(Default)]
struct Identity(Mutex<BTreeMap<String, Given>>);

struct Given {
    requester: String,
    approver: String,
    hash: String,
    spent: bool,
    founders: bool,
}

impl Identity {
    /// An approval of `side` on `case`, asked by `requester` and given by `approver`; identity attests both are
    /// founders only when `founders` is set, as it does for bank ops.
    fn approve(&self, id: &str, requester: &str, approver: &str, case: &str, side: &str) {
        self.approve_as(id, requester, approver, case, side, true);
    }
    fn approve_as(
        &self,
        id: &str,
        requester: &str,
        approver: &str,
        case: &str,
        side: &str,
        founders: bool,
    ) {
        let hash = payload_hash(
            DECIDE,
            &[
                ("caseId".to_owned(), case.to_owned()),
                ("outcome".to_owned(), side.to_owned()),
            ],
        );
        self.0.lock().unwrap().insert(
            id.to_owned(),
            Given {
                requester: requester.to_owned(),
                approver: approver.to_owned(),
                hash,
                spent: false,
                founders,
            },
        );
    }
}

impl Approvals for Identity {
    fn consume(
        &self,
        input: &ConsumeInput<'_>,
        _principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError> {
        let refused = |c: &str| {
            Err(ConsumeError::Refused(format!(
                "identity refused consume (412) {{\"message\":\"x [action_approval.{c}]\"}}"
            )))
        };
        let mut rows = self.0.lock().unwrap();
        let Some(row) = rows.get_mut(input.approval_id) else {
            return refused("not_found");
        };
        if input.target_id != DECIDE || input.payload_hash != row.hash {
            return refused("payload_mismatch");
        }
        if row.spent {
            return refused("consumed");
        }
        row.spent = true;
        Ok((
            Consumed {
                action_type: DECIDE.to_owned(),
                target_service: "svc-bank".to_owned(),
                target_id: DECIDE.to_owned(),
                status: "CONSUMED".to_owned(),
                requester_id: row.requester.clone(),
                approver_id: Some(row.approver.clone()),
                approver_is_founder: row.founders.then_some(true),
                requester_is_founder: row.founders.then_some(true),
            },
            Facts {
                kind: Some("two_person".to_owned()),
                expires_at: Instant(T0 + 365 * DAY).iso(),
            },
        ))
    }
}

struct Desk<'a> {
    store: &'a svc_bank::db::Store,
    approvals: &'a dyn Approvals,
}

fn no_approval() -> Value {
    Value::from_json(&Json::obj([("caseId", Json::str("x"))]))
}

fn approval(id: &str) -> Value {
    Value::from_json(&Json::obj([
        ("approvalId", Json::str(id)),
        ("operationId", Json::str(format!("op-{id}"))),
    ]))
}

impl Desk<'_> {
    fn d(&self, now: i64) -> Deps<'_> {
        Deps {
            store: self.store,
            now: Instant(now),
            approvals: self.approvals,
        }
    }
    fn parties(&self, now: i64) -> cases::Deps<'_> {
        cases::Deps {
            store: self.store,
            now: Instant(now),
        }
    }
    fn act(
        &self,
        now: i64,
        who: &str,
        case: &str,
        action: Action,
        body: Option<&str>,
    ) -> Result<Json, Refusal> {
        cases::act(
            &self.parties(now),
            Who::Party(who),
            case,
            action,
            &Extra {
                body: body.map(str::to_owned),
                key: Some("evidence-key-1"),
                ..Extra::default()
            },
        )
    }
    fn evidence(&self, now: i64, who: &str, case: &str, key: &str, words: &str) -> Json {
        self.try_evidence(now, who, case, key, words).unwrap()
    }
    fn try_evidence(
        &self,
        now: i64,
        who: &str,
        case: &str,
        key: &str,
        words: &str,
    ) -> Result<Json, Refusal> {
        cases::act(
            &self.parties(now),
            Who::Party(who),
            case,
            Action::Evidence,
            &Extra {
                body: Some(words.to_owned()),
                key: Some(key),
                ..Extra::default()
            },
        )
    }
    /// A case on `transfer` that the sender escalated to a claim at `at`.
    fn claim(&self, transfer: &str, sender: &str, recipient: &str, at: i64) -> String {
        let opened = cases::open(
            &self.parties(at - 2 * HOUR),
            sender,
            transfer,
            "not_received",
            "it never came",
        )
        .unwrap();
        let id = s(&opened, "caseId");
        self.act(
            at - HOUR,
            recipient,
            &id,
            Action::Contest,
            Some("it was delivered"),
        )
        .unwrap();
        self.act(at, sender, &id, Action::Escalate, None).unwrap();
        id
    }
    fn ask(
        &self,
        now: i64,
        agent: &str,
        case: &str,
        party: &str,
        q: &str,
        key: &str,
    ) -> Result<Json, Refusal> {
        desk::ask(&self.d(now), agent, case, party, q, key)
    }
    fn decide(
        &self,
        now: i64,
        agent: &str,
        case: &str,
        side: Side,
        input: &Value,
    ) -> Result<Json, Refusal> {
        desk::decide(
            &self.d(now),
            agent,
            case,
            side,
            Some("the evidence decides it".to_owned()),
            input,
        )
    }
}

fn case_status(db: &TestDb, id: &str) -> String {
    db.client()
        .query_one(
            "SELECT status FROM bank.payment_disputes WHERE id = $1::text::uuid",
            &[&id],
        )
        .unwrap()
        .get(0)
}

// Catches: a desk that opens on an invented queue time or reply time while the owner has published none (floor 8),
// or a question or a decision written before the refusal.
#[test]
fn the_desk_is_closed_while_its_terms_are_unpublished_and_writes_nothing() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_limit(&db, "100");
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    let now = T0 + DAY;
    let id = desk.claim("send-1-abc", ALICE, BOB, now);
    let d = desk.d(now + HOUR);
    for got in [
        desk::queue(&d, AGENT, Some(10)),
        desk::workspace(&d, AGENT, &id),
        desk.ask(
            now + HOUR,
            AGENT,
            &id,
            "sender",
            "what was in it?",
            "ask-key-1",
        ),
        desk.decide(now + HOUR, AGENT, &id, Side::Sender, &no_approval()),
    ] {
        assert_eq!(code(got), "bank.dispute_desk_terms_unset");
    }
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_asks"),
        0
    );
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_decisions"),
        0
    );
    assert_eq!(case_status(&db, &id), "claim");
}

// Catches: the queue showing a case still between its parties, an agent's own payment, a case out of arrival order,
// a due time off by the published hours, an unknown limit read as a default, or the held sends' count missing.
#[test]
fn the_queue_holds_claims_and_appeals_oldest_first_without_the_agents_own_payments() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "100");
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    seed(&db, "send-2-abc", BOB, ALICE, "3");
    seed(&db, "send-3-abc", ALICE, AGENT, "4");
    seed(&db, "send-4-abc", ALICE, BOB, "5");
    let t = T0 + DAY;
    let late = desk.claim("send-1-abc", ALICE, BOB, t + 5 * HOUR);
    let early = desk.claim("send-2-abc", BOB, ALICE, t + 3 * HOUR);
    let own = desk.claim("send-3-abc", ALICE, AGENT, t + HOUR);
    cases::open(
        &desk.parties(t),
        ALICE,
        "send-4-abc",
        "not_received",
        "not yet",
    )
    .unwrap();

    let now = t + 6 * HOUR;
    for bad in [None, Some(0), Some(101)] {
        assert_eq!(
            code(desk::queue(&desk.d(now), AGENT, bad)),
            "bank.dispute_desk_limit_invalid"
        );
    }
    let q = desk::queue(&desk.d(now), AGENT, Some(10)).unwrap();
    let ids: Vec<String> = list(&q, "cases").iter().map(|c| s(c, "caseId")).collect();
    assert_eq!(
        ids,
        vec![early.clone(), late.clone()],
        "oldest first, own case left out"
    );
    assert!(!ids.contains(&own));
    let first = &list(&q, "cases")[0];
    assert_eq!(s(first, "since"), Instant(t + 3 * HOUR).iso());
    assert_eq!(s(first, "dueAt"), Instant(t + 51 * HOUR).iso());
    assert_eq!(first.get("overdue"), Some(&Json::Bool(false)));
    assert_eq!(s(first, "amount"), "3");
    assert_eq!(s(&q, "slaHours"), "48");
    assert_eq!(at(&q, &["heldSends", "count"]), Json::int(0));
    assert_eq!(at(&q, &["heldSends", "oldestSince"]), Json::Null);

    let other = desk::queue(&desk.d(now), AGENT_2, Some(1)).unwrap();
    let ids: Vec<String> = list(&other, "cases")
        .iter()
        .map(|c| s(c, "caseId"))
        .collect();
    assert_eq!(ids, vec![own], "another agent sees it; the limit holds");

    let overdue = desk::queue(&desk.d(t + 51 * HOUR), AGENT, Some(10)).unwrap();
    assert_eq!(
        list(&overdue, "cases")[0].get("overdue"),
        Some(&Json::Bool(true)),
        "at its due instant"
    );

    db.client()
        .execute(
            "INSERT INTO bank.personal_send_reviews (transfer_id, from_user_id, from_space_id, to_user_id, asset_id, \
             amount, reason_class, status, created_at) VALUES \
             ('held-send-1', $1, $2::text::uuid, $3, 'USDT', 900, 'amount_over_review_line', 'in_review', \
              timestamptz 'epoch' + $4::int8 * interval '1 millisecond'), \
             ('held-send-2', $1, $2::text::uuid, $3, 'USDT', 900, 'amount_over_review_line', 'in_review', now())",
            &[&ALICE, &SPACE, &BOB, &T0],
        )
        .unwrap();
    db.client()
        .execute(
            "UPDATE bank.personal_send_reviews SET status = 'rejected', decided_by = 'op', decided_at = now()              WHERE transfer_id = 'held-send-2'",
            &[],
        )
        .unwrap();
    let q = desk::queue(&desk.d(now), AGENT, Some(10)).unwrap();
    assert_eq!(at(&q, &["heldSends", "count"]), Json::int(1));
    assert_eq!(
        at(&q, &["heldSends", "oldestSince"]),
        Json::str(Instant(T0).iso())
    );
}

// Catches: a party reading or working their own case at the desk, or an unknown or malformed case answered as found.
#[test]
fn a_party_works_nothing_at_the_desk_and_an_unknown_case_is_not_found() {
    let Some(db) = db() else { return };
    let store = db.store();
    let identity = Identity::default();
    let desk = Desk {
        store: &store,
        approvals: &identity,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "100");
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    let now = T0 + DAY;
    let id = desk.claim("send-1-abc", ALICE, BOB, now);
    for party in [ALICE, BOB, ""] {
        assert_eq!(
            code(desk::workspace(&desk.d(now), party, &id)),
            "bank.dispute_desk_party_agent",
            "{party}"
        );
        assert_eq!(
            code(desk.ask(now, party, &id, "sender", "what?", "ask-key-1")),
            "bank.dispute_desk_party_agent"
        );
        assert_eq!(
            code(desk.decide(now, party, &id, Side::Recipient, &no_approval())),
            "bank.dispute_desk_party_agent"
        );
    }
    for bad in ["not-a-case", "99999999-9999-4999-8999-999999999999"] {
        assert_eq!(
            code(desk::workspace(&desk.d(now), AGENT, bad)),
            "bank.payment_dispute_not_found"
        );
        assert_eq!(
            code(desk.ask(now, AGENT, bad, "sender", "what?", "ask-key-1")),
            "bank.payment_dispute_not_found"
        );
        assert_eq!(
            code(desk.decide(now, AGENT, bad, Side::Sender, &no_approval())),
            "bank.payment_dispute_not_found"
        );
        assert_eq!(
            code(desk::questions(&store, Instant(now), ALICE, bad)),
            "bank.payment_dispute_not_found"
        );
    }
    assert_eq!(
        code(desk::questions(&store, Instant(now), AGENT, &id)),
        "bank.payment_dispute_not_found",
        "a stranger learns nothing of the case"
    );
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_asks"),
        0
    );
    assert_eq!(case_status(&db, &id), "claim");
}

// Catches: a workspace missing either side's statements, an offer or a timeline line, or a due time shown for a case
// no longer on the desk.
#[test]
fn the_workspace_shows_both_sides_offers_timeline_and_the_desks_record() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    let t = T0 + DAY;
    let opened = cases::open(
        &desk.parties(t),
        ALICE,
        "send-1-abc",
        "not_received",
        "it never came",
    )
    .unwrap();
    let id = s(&opened, "caseId");
    desk.evidence(t + 1, ALICE, &id, "evidence-a-1", "tracking says lost");
    desk.act(t + 2, BOB, &id, Action::Contest, Some("it was delivered"))
        .unwrap();
    desk.evidence(t + 3, BOB, &id, "evidence-b-1", "here is the receipt");
    cases::act(
        &desk.parties(t + 4),
        Who::Party(BOB),
        &id,
        Action::Offer,
        &Extra {
            key: Some("offer-key-1"),
            amount: Some(service_kit::money::parse_amount("5").unwrap()),
            ..Extra::default()
        },
    )
    .unwrap();
    let offer = s(
        &list(
            &cases::get(&desk.parties(t + 4), Who::Party(ALICE), &id).unwrap(),
            "offers",
        )[0],
        "offerId",
    );
    cases::act(
        &desk.parties(t + 5),
        Who::Party(ALICE),
        &id,
        Action::DeclineOffer,
        &Extra {
            offer_id: Some(&offer),
            ..Extra::default()
        },
    )
    .unwrap();

    let before = desk::workspace(&desk.d(t + 6), AGENT, &id).unwrap();
    assert_eq!(at(&before, &["desk", "onDesk"]), Json::Bool(false));
    assert_eq!(
        at(&before, &["desk", "dueAt"]),
        Json::Null,
        "not on the desk, so not due"
    );
    assert_eq!(
        at(&before, &["decisionLimit", "soloMax"]),
        Json::Null,
        "an unpublished limit is unknown, not zero"
    );
    assert_eq!(
        at(&before, &["decisionLimit", "needsSecondPerson"]),
        Json::Null
    );

    desk.act(t + HOUR, ALICE, &id, Action::Escalate, None)
        .unwrap();
    let w = desk::workspace(&desk.d(t + 2 * HOUR), AGENT, &id).unwrap();
    let case = w.get("case").unwrap();
    assert_eq!(s(case, "role"), "review");
    assert_eq!(s(case, "status"), "claim");
    let lines: Vec<(String, String, String)> = list(case, "timeline")
        .iter()
        .map(|e| (s(e, "kind"), s(e, "by"), s(e, "body")))
        .collect();
    for want in [
        ("opened", "sender", "it never came"),
        ("evidence", "sender", "tracking says lost"),
        ("contested", "recipient", "it was delivered"),
        ("evidence", "recipient", "here is the receipt"),
        ("offer_declined", "sender", ""),
        ("escalated", "sender", ""),
    ] {
        assert!(
            lines.contains(&(want.0.to_owned(), want.1.to_owned(), want.2.to_owned())),
            "{want:?} in {lines:?}"
        );
    }
    let offers = list(case, "offers");
    assert_eq!(offers.len(), 1);
    assert_eq!(s(&offers[0], "status"), "declined");
    assert_eq!(at(&w, &["desk", "onDesk"]), Json::Bool(true));
    assert_eq!(
        at(&w, &["desk", "since"]),
        Json::str(Instant(t + HOUR).iso())
    );
    assert_eq!(
        at(&w, &["desk", "dueAt"]),
        Json::str(Instant(t + 49 * HOUR).iso())
    );
    assert_eq!(at(&w, &["desk", "infoReplyHours"]), Json::int(24));
    assert!(list(&w, "asks").is_empty());
    assert!(list(&w, "decisions").is_empty());
}

// Catches: a question to a case not waiting for the desk, invalid words, a key reused for other words, a second open
// question to one party, a question past the bound; and a question the party answered still shown as open.
#[test]
fn the_desk_asks_a_party_once_at_a_time_and_their_next_statement_answers_it() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    seed(&db, "send-2-abc", ALICE, BOB, "1");
    let t = T0 + DAY;
    let waiting = cases::open(
        &desk.parties(t),
        ALICE,
        "send-2-abc",
        "not_received",
        "not yet",
    )
    .unwrap();
    assert_eq!(
        code(desk.ask(
            t,
            AGENT,
            &s(&waiting, "caseId"),
            "sender",
            "what?",
            "ask-key-1"
        )),
        "bank.dispute_desk_not_on_desk"
    );
    let id = desk.claim("send-1-abc", ALICE, BOB, t + 2 * HOUR);
    let now = t + 3 * HOUR;
    for (party, words) in [
        ("sender", ""),
        ("sender", "   "),
        ("sender", "a\u{7}b"),
        ("sender", &"q".repeat(1001)),
        ("review", "what?"),
    ] {
        assert_eq!(
            code(desk.ask(now, AGENT, &id, party, words, "ask-key-1")),
            "bank.dispute_desk_question_invalid",
            "{party} {words:?}"
        );
    }
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_asks"),
        0
    );

    let w = desk
        .ask(
            now,
            AGENT,
            &id,
            "recipient",
            " the courier's receipt? ",
            "ask-key-1",
        )
        .unwrap();
    let asked = list(&w, "asks");
    assert_eq!(asked.len(), 1);
    assert_eq!(s(&asked[0], "question"), "the courier's receipt?");
    assert_eq!(s(&asked[0], "askedBy"), AGENT);
    assert_eq!(s(&asked[0], "status"), "open");
    assert_eq!(s(&asked[0], "dueAt"), Instant(now + 24 * HOUR).iso());
    let replay = desk
        .ask(
            now + 1,
            AGENT_2,
            &id,
            "recipient",
            "the courier's receipt?",
            "ask-key-1",
        )
        .unwrap();
    assert_eq!(list(&replay, "asks").len(), 1, "a retry asks nothing new");
    assert_eq!(
        code(desk.ask(
            now + 1,
            AGENT,
            &id,
            "recipient",
            "something else",
            "ask-key-1"
        )),
        "bank.dispute_desk_ask_conflict"
    );
    assert_eq!(
        code(desk.ask(
            now + 1,
            AGENT,
            &id,
            "sender",
            "the courier's receipt?",
            "ask-key-1"
        )),
        "bank.dispute_desk_ask_conflict"
    );
    assert_eq!(
        code(desk.ask(
            now + 1,
            AGENT,
            &id,
            "recipient",
            "and the photo?",
            "ask-key-2"
        )),
        "bank.dispute_desk_ask_open"
    );
    desk.ask(
        now + 1,
        AGENT,
        &id,
        "sender",
        "when did you expect it?",
        "ask-key-3",
    )
    .unwrap();

    let theirs = desk::questions(&store, Instant(now + 2), BOB, &id).unwrap();
    let qs = list(&theirs, "questions");
    assert_eq!(
        qs.len(),
        1,
        "each party sees only the questions asked of them"
    );
    assert_eq!(s(&qs[0], "question"), "the courier's receipt?");
    assert!(
        qs[0].get("askedBy").is_none(),
        "a party is not told which agent asked"
    );

    desk.evidence(now + 3, BOB, &id, "evidence-b-9", "receipt attached");
    let theirs = desk::questions(&store, Instant(now + 4), BOB, &id).unwrap();
    assert_eq!(s(&list(&theirs, "questions")[0], "status"), "answered");
    let mine = desk::questions(&store, Instant(now + 4), ALICE, &id).unwrap();
    assert_eq!(
        s(&list(&mine, "questions")[0], "status"),
        "open",
        "the other party's statement answers nothing of hers"
    );
    desk.ask(
        now + 5,
        AGENT,
        &id,
        "recipient",
        "and the photo?",
        "ask-key-2",
    )
    .unwrap();

    let lapsed = now + 1 + 24 * HOUR;
    let theirs = desk::questions(&store, Instant(lapsed), ALICE, &id).unwrap();
    assert_eq!(s(&list(&theirs, "questions")[0], "status"), "lapsed");
    desk.ask(lapsed, AGENT, &id, "sender", "anything more?", "ask-key-4")
        .unwrap();

    let used = db.count("SELECT count(*) FROM bank.payment_dispute_desk_asks");
    for n in used..ASKS_MAX {
        let party = if n % 2 == 0 { "sender" } else { "recipient" };
        let later = lapsed + (n + 1) * 25 * HOUR;
        desk.ask(
            later,
            AGENT,
            &id,
            party,
            "one more?",
            &format!("ask-key-n{n}"),
        )
        .unwrap();
    }
    assert_eq!(
        code(desk.ask(
            lapsed + 999 * DAY,
            AGENT,
            &id,
            "sender",
            "one more?",
            "ask-key-over"
        )),
        "bank.dispute_desk_ask_limit"
    );
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_asks"),
        ASKS_MAX
    );
}

// Catches: a decision on a case not waiting for the desk, on an unpublished limit, a replay written twice, a decision
// the other way over one made, the first decider deciding its appeal, or a decision with no agent on record.
#[test]
fn the_desk_decides_a_claim_and_another_agent_decides_its_appeal() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    seed(&db, "send-2-abc", ALICE, BOB, "1");
    let t = T0 + DAY;
    let waiting = cases::open(
        &desk.parties(t),
        ALICE,
        "send-2-abc",
        "not_received",
        "not yet",
    )
    .unwrap();
    let id = desk.claim("send-1-abc", ALICE, BOB, t + 2 * HOUR);
    let now = t + 3 * HOUR;

    assert_eq!(
        code(desk.decide(now, AGENT, &id, Side::Sender, &no_approval())),
        "bank.dispute_decision_limit_unset"
    );
    publish_limit(&db, "100");
    assert_eq!(
        code(desk.decide(
            now,
            AGENT,
            &s(&waiting, "caseId"),
            Side::Sender,
            &no_approval()
        )),
        "bank.dispute_desk_not_on_desk"
    );
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_decisions"),
        0
    );

    let w = desk
        .decide(now, AGENT, &id, Side::Recipient, &no_approval())
        .unwrap();
    assert_eq!(at(&w, &["case", "status"]), Json::str("decided"));
    assert_eq!(at(&w, &["case", "decision"]), Json::str("recipient"));
    let made = list(&w, "decisions");
    assert_eq!(made.len(), 1);
    assert_eq!(s(&made[0], "kind"), "decided");
    assert_eq!(s(&made[0], "agentId"), AGENT);
    assert_eq!(made[0].get("approverId"), Some(&Json::Null));
    let seq = s(&made[0], "seq");
    let line = list(w.get("case").unwrap(), "timeline")
        .iter()
        .find(|e| s(e, "seq") == seq)
        .cloned()
        .unwrap();
    assert_eq!(
        s(&line, "kind"),
        "decided",
        "the desk's record names the case's own decision line"
    );
    assert_eq!(s(&line, "by"), "review");
    assert_eq!(at(&w, &["desk", "onDesk"]), Json::Bool(false));

    let again = desk
        .decide(now + 1, AGENT_2, &id, Side::Recipient, &no_approval())
        .unwrap();
    assert_eq!(
        list(&again, "decisions").len(),
        1,
        "a replay writes nothing"
    );
    assert_eq!(
        code(desk.decide(now + 1, AGENT, &id, Side::Sender, &no_approval())),
        "bank.dispute_desk_not_on_desk"
    );
    assert_eq!(
        code(desk.ask(now + 1, AGENT, &id, "sender", "anything?", "ask-key-1")),
        "bank.dispute_desk_not_on_desk"
    );

    desk.act(
        now + 2,
        ALICE,
        &id,
        Action::Appeal,
        Some("the parcel was empty"),
    )
    .unwrap();
    assert_eq!(
        code(desk.decide(now + 3, AGENT, &id, Side::Sender, &no_approval())),
        "bank.dispute_desk_same_agent"
    );
    assert_eq!(case_status(&db, &id), "appealed");
    let w = desk
        .decide(now + 3, AGENT_2, &id, Side::Sender, &no_approval())
        .unwrap();
    assert_eq!(at(&w, &["case", "status"]), Json::str("closed"));
    assert_eq!(at(&w, &["case", "outcome"]), Json::str("for_sender"));
    let made: Vec<(String, String)> = list(&w, "decisions")
        .iter()
        .map(|d| (s(d, "kind"), s(d, "agentId")))
        .collect();
    assert_eq!(
        made,
        vec![
            ("decided".to_owned(), AGENT.to_owned()),
            ("final_decision".to_owned(), AGENT_2.to_owned())
        ]
    );
    assert_eq!(
        code(desk.decide(now + 4, AGENT_3, &id, Side::Recipient, &no_approval())),
        "bank.dispute_desk_not_on_desk"
    );
    let final_again = desk
        .decide(now + 4, AGENT_3, &id, Side::Sender, &no_approval())
        .unwrap();
    assert_eq!(list(&final_again, "decisions").len(), 2);
}

// Catches: a case above the agent's limit decided alone, on an approval someone else asked for, approved by the agent
// themself or by a party, or on an approval spent twice; and a replay that spends a second approval.
#[test]
fn a_case_above_the_agents_limit_takes_a_second_person_who_is_not_a_party() {
    let Some(db) = db() else { return };
    let store = db.store();
    let identity = Identity::default();
    let desk = Desk {
        store: &store,
        approvals: &identity,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "12.5");
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    seed(&db, "send-2-abc", ALICE, BOB, "12.500000000000000001");
    let t = T0 + DAY;
    let at_limit = desk.claim("send-1-abc", ALICE, BOB, t + 2 * HOUR);
    let over = desk.claim("send-2-abc", ALICE, BOB, t + 2 * HOUR);
    let now = t + 3 * HOUR;

    let w = desk
        .decide(now, AGENT, &at_limit, Side::Sender, &no_approval())
        .unwrap();
    assert_eq!(
        at(&w, &["decisionLimit", "needsSecondPerson"]),
        Json::Bool(false)
    );

    assert_eq!(
        code(desk.decide(now, AGENT, &over, Side::Sender, &no_approval())),
        "action_approval.missing"
    );
    let unwired = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    assert_eq!(
        code(unwired.decide(now, AGENT, &over, Side::Sender, &approval("a-0"))),
        "action_approval.identity_unwired"
    );
    identity.approve("a-1", AGENT_2, AGENT_3, &over, "sender");
    identity.approve("a-2", AGENT, AGENT, &over, "sender");
    identity.approve_as("a-9", AGENT, AGENT_2, &over, "sender", false);
    identity.approve("a-3", AGENT, BOB, &over, "sender");
    identity.approve("a-4", AGENT, AGENT_2, &over, "recipient");
    for (a, want) in [
        ("a-1", "bank.dispute_desk_second_person"),
        ("a-3", "bank.dispute_desk_second_person"),
        ("a-2", "action_approval.not_founders"),
        ("a-9", "action_approval.not_founders"),
    ] {
        assert_eq!(
            code(desk.decide(now, AGENT, &over, Side::Sender, &approval(a))),
            want,
            "{a}"
        );
    }
    assert_eq!(
        code(desk.decide(now, AGENT, &over, Side::Sender, &approval("a-4"))),
        "action_approval.consume_failed",
        "an approval for the other outcome does not fit this one"
    );
    assert_eq!(case_status(&db, &over), "claim");
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_decisions"),
        1
    );

    identity.approve("a-5", AGENT, AGENT_2, &over, "sender");
    let w = desk
        .decide(now, AGENT, &over, Side::Sender, &approval("a-5"))
        .unwrap();
    assert_eq!(
        at(&w, &["decisionLimit", "needsSecondPerson"]),
        Json::Bool(true)
    );
    let made = list(&w, "decisions");
    assert_eq!(s(&made[0], "agentId"), AGENT);
    assert_eq!(s(&made[0], "approverId"), AGENT_2);
    identity.approve("a-6", AGENT, AGENT_2, &over, "sender");
    let again = desk
        .decide(now + 1, AGENT, &over, Side::Sender, &approval("a-6"))
        .unwrap();
    assert_eq!(
        list(&again, "decisions").len(),
        1,
        "a replay writes nothing"
    );
    assert!(
        !identity.0.lock().unwrap()["a-6"].spent,
        "a replay spends no second approval"
    );

    desk.act(now + 2, BOB, &over, Action::Appeal, Some("it arrived"))
        .unwrap();
    identity.approve("a-7", AGENT_3, ALICE, &over, "recipient");
    assert_eq!(
        code(desk.decide(now + 3, AGENT_3, &over, Side::Recipient, &approval("a-7"))),
        "bank.dispute_desk_second_person",
        "the appeal's second person is no party either"
    );
    identity.approve("a-8", AGENT_3, AGENT, &over, "recipient");
    let w = desk
        .decide(now + 3, AGENT_3, &over, Side::Recipient, &approval("a-8"))
        .unwrap();
    assert_eq!(at(&w, &["case", "outcome"]), Json::str("for_recipient"));
    let made: Vec<(String, String, String)> = list(&w, "decisions")
        .iter()
        .map(|d| (s(d, "kind"), s(d, "agentId"), s(d, "approverId")))
        .collect();
    assert_eq!(
        made,
        vec![
            ("decided".to_owned(), AGENT.to_owned(), AGENT_2.to_owned()),
            (
                "final_decision".to_owned(),
                AGENT_3.to_owned(),
                AGENT.to_owned()
            )
        ]
    );
}

/// Holds `hold` (a party's step, uncommitted, with the case's row lock) while `decide` runs on another connection,
/// commits it only once that decision has made its unlocked read and is waiting for the row lock, and answers what
/// the decision returned. The order is forced, not raced: the decision's read sees the case before the step, its
/// write sees the case after it.
fn decide_across<F>(
    db: &TestDb,
    hold: F,
    decide: impl FnOnce() -> Result<Json, Refusal> + Send,
) -> Result<Json, Refusal>
where
    F: FnOnce(&mut postgres::Transaction<'_>),
{
    let mut holder = db.client();
    let mut tx = holder.transaction().unwrap();
    hold(&mut tx);
    std::thread::scope(|sc| {
        let running = sc.spawn(decide);
        let mut watch = db.client();
        let start = std::time::Instant::now();
        loop {
            let waiting: i64 = watch
                .query_one(
                    "SELECT count(*) FROM pg_stat_activity \
                     WHERE datname = current_database() AND wait_event_type = 'Lock'",
                    &[],
                )
                .unwrap()
                .get(0);
            if waiting > 0 {
                break;
            }
            assert!(
                !running.is_finished(),
                "the decision finished without waiting for the case's row lock"
            );
            assert!(
                start.elapsed() < std::time::Duration::from_secs(30),
                "the decision never reached the case's row lock"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        tx.commit().unwrap();
        running.join().unwrap()
    })
}

// Catches: a decision judged on an unlocked read and written on a case that moved before its row lock (CI review,
// item 4): an above-limit case decided and then appealed, where a second agent's no-approval "replay" of the first
// decision lands after the appeal commits and closes the appeal alone, with no second person on record.
#[test]
fn a_case_that_moves_between_the_read_and_the_lock_is_judged_again_on_the_locked_row() {
    let Some(db) = db() else { return };
    let store = db.store();
    let identity = Identity::default();
    let desk = Desk {
        store: &store,
        approvals: &identity,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "10");
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    let t = T0 + DAY;
    let over = desk.claim("send-1-abc", ALICE, BOB, t + 2 * HOUR);
    let now = t + 3 * HOUR;
    identity.approve("a-1", AGENT, AGENT_2, &over, "sender");
    desk.decide(now, AGENT, &over, Side::Sender, &approval("a-1"))
        .unwrap();
    assert_eq!(case_status(&db, &over), "decided");

    let got = decide_across(
        &db,
        |tx| {
            cases::act_in(
                tx,
                Instant(now + 2),
                Who::Party(BOB),
                &over,
                Action::Appeal,
                &Extra {
                    body: Some("it arrived".to_owned()),
                    key: Some("evidence-key-1"),
                    ..Extra::default()
                },
            )
            .unwrap();
        },
        || {
            let alone = Desk {
                store: &store,
                approvals: &NoApprovals,
            };
            alone.decide(now + 3, AGENT_3, &over, Side::Sender, &no_approval())
        },
    );
    assert_eq!(code(got), "bank.dispute_desk_case_moved");
    assert_eq!(
        case_status(&db, &over),
        "appealed",
        "the appeal is still waiting for the desk"
    );
    assert_eq!(
        db.count(
            "SELECT count(*) FROM bank.payment_dispute_desk_decisions WHERE kind = 'final_decision' \
             OR approver_id IS NULL"
        ),
        0,
        "no final decision, and no decision above the limit without its second person"
    );

    // Read again, the appeal is judged as an appeal: above the limit it takes its own second person.
    assert_eq!(
        code(desk.decide(now + 4, AGENT_3, &over, Side::Sender, &no_approval())),
        "action_approval.missing"
    );
    identity.approve("a-2", AGENT_3, AGENT_2, &over, "sender");
    let w = desk
        .decide(now + 4, AGENT_3, &over, Side::Sender, &approval("a-2"))
        .unwrap();
    assert_eq!(at(&w, &["case", "status"]), Json::str("closed"));
    let made: Vec<(String, String, String)> = list(&w, "decisions")
        .iter()
        .map(|d| (s(d, "kind"), s(d, "agentId"), s(d, "approverId")))
        .collect();
    assert_eq!(
        made,
        vec![
            ("decided".to_owned(), AGENT.to_owned(), AGENT_2.to_owned()),
            (
                "final_decision".to_owned(),
                AGENT_3.to_owned(),
                AGENT_2.to_owned()
            )
        ]
    );
}

// Catches: an approval given for the claim's decision spent on the appeal's, when the case moved from the claim to
// its appeal between the desk's read and its row lock.
#[test]
fn an_approval_read_for_one_state_is_not_used_on_the_case_after_it_moved() {
    let Some(db) = db() else { return };
    let store = db.store();
    let identity = Identity::default();
    let desk = Desk {
        store: &store,
        approvals: &identity,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "10");
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    let t = T0 + DAY;
    let over = desk.claim("send-1-abc", ALICE, BOB, t + 2 * HOUR);
    let now = t + 3 * HOUR;

    // AGENT_3 reads the claim and spends an approval of a claim decision for the recipient; before its row lock, AGENT's
    // decision for the sender (with its desk record) and BOB's appeal commit as one move.
    identity.approve("a-3", AGENT_3, AGENT_2, &over, "recipient");
    let got = decide_across(
        &db,
        |tx| {
            cases::act_in(
                tx,
                Instant(now),
                Who::Review,
                &over,
                Action::Decide(Side::Sender),
                &Extra::default(),
            )
            .unwrap();
            tx.execute(
                "INSERT INTO bank.payment_dispute_desk_decisions (dispute_id, seq, kind, agent_id) \
                 SELECT dispute_id, max(seq), 'decided', $2 FROM bank.payment_dispute_events \
                 WHERE dispute_id = $1::text::uuid GROUP BY dispute_id",
                &[&over, &AGENT],
            )
            .unwrap();
            cases::act_in(
                tx,
                Instant(now + 2),
                Who::Party(BOB),
                &over,
                Action::Appeal,
                &Extra {
                    body: Some("it arrived".to_owned()),
                    key: Some("evidence-key-1"),
                    ..Extra::default()
                },
            )
            .unwrap();
        },
        || {
            let racing = Desk {
                store: &store,
                approvals: &identity,
            };
            racing.decide(now + 3, AGENT_3, &over, Side::Recipient, &approval("a-3"))
        },
    );
    assert_eq!(code(got), "bank.dispute_desk_case_moved");
    assert_eq!(case_status(&db, &over), "appealed");
    assert_eq!(
        db.count(
            "SELECT count(*) FROM bank.payment_dispute_desk_decisions WHERE kind = 'final_decision'"
        ),
        0
    );
}

// Catches: a decision whose case moved but whose agent was never recorded (or the reverse) when the desk's write
// fails after the case's step: if this crashes exactly here, the case must still be waiting for the desk.
#[test]
fn a_failure_after_the_cases_step_leaves_neither_the_decision_nor_its_record() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "100");
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    let now = T0 + DAY;
    let id = desk.claim("send-1-abc", ALICE, BOB, now);
    db.client()
        .batch_execute(
            "CREATE FUNCTION bank.test_desk_crash() RETURNS trigger LANGUAGE plpgsql AS \
             $$ BEGIN RAISE EXCEPTION 'crash after the case''s step'; END $$; \
             CREATE TRIGGER test_desk_crash BEFORE INSERT ON bank.payment_dispute_desk_decisions \
             FOR EACH ROW EXECUTE FUNCTION bank.test_desk_crash();",
        )
        .unwrap();
    let events = db.count("SELECT count(*) FROM bank.payment_dispute_events");
    assert!(matches!(
        desk.decide(now + HOUR, AGENT, &id, Side::Sender, &no_approval()),
        Err(Refusal::Other(_))
    ));
    assert_eq!(case_status(&db, &id), "claim");
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_events"),
        events
    );
    db.client()
        .batch_execute("DROP TRIGGER test_desk_crash ON bank.payment_dispute_desk_decisions")
        .unwrap();
    let w = desk
        .decide(now + 2 * HOUR, AGENT, &id, Side::Sender, &no_approval())
        .unwrap();
    assert_eq!(list(&w, "decisions").len(), 1, "the retry decides once");
}

// Catches: a decision that fails on the case's own terms (no appeal time published) leaving a desk record behind.
#[test]
fn a_decision_refused_by_the_case_writes_no_desk_record() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "100");
    seed(&db, "send-1-abc", ALICE, BOB, "12.5");
    let now = T0 + DAY;
    let id = desk.claim("send-1-abc", ALICE, BOB, now);
    db.client()
        .batch_execute("DELETE FROM bank.payment_dispute_terms")
        .unwrap();
    assert_eq!(
        code(desk.decide(now + HOUR, AGENT, &id, Side::Sender, &no_approval())),
        "bank.payment_dispute_terms_unset"
    );
    assert_eq!(case_status(&db, &id), "claim");
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_decisions"),
        0
    );
}

// Catches: any order of questions, answers, decisions, appeals and time that leaves a decision without exactly one
// agent on record, an agent or approver who is a party, an appeal decided by its first decider, two open questions to
// one party, or more questions than the bound.
#[test]
fn a_random_walk_of_the_desk_keeps_its_invariants() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "100");
    let mut ids = Vec::new();
    for n in 0..3 {
        let transfer = format!("send-{n}-walk");
        seed(&db, &transfer, ALICE, BOB, "7");
        ids.push(desk.claim(&transfer, ALICE, BOB, T0 + DAY));
    }
    let actors = [AGENT, AGENT_2, AGENT_3, ALICE, BOB];
    let mut seed: u64 = 0x0d15_9e7e_5eed;
    let mut next = |n: u64| {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        usize::try_from((seed >> 33) % n).unwrap()
    };
    let mut now = T0 + DAY + HOUR;
    for step in 0..240 {
        let id = &ids[next(3)];
        let who = actors[next(5)];
        let party = ["sender", "recipient"][next(2)];
        let side = [Side::Sender, Side::Recipient][next(2)];
        now += [1, HOUR, 13 * HOUR][next(3)];
        let _ = match next(5) {
            0 | 1 => desk.ask(
                now,
                who,
                id,
                party,
                "tell us more",
                &format!("ask-key-{step}"),
            ),
            2 => desk.decide(now, who, id, side, &no_approval()),
            3 => desk.try_evidence(
                now,
                [ALICE, BOB][next(2)],
                id,
                &format!("evidence-{step}"),
                "more",
            ),
            _ => desk.act(
                now,
                [ALICE, BOB][next(2)],
                id,
                Action::Appeal,
                Some("i disagree"),
            ),
        };
        let mut c = db.client();
        let bad = c
            .query(
                "SELECT d.dispute_id::text FROM bank.payment_dispute_desk_decisions d \
                 JOIN bank.payment_disputes p ON p.id = d.dispute_id \
                 WHERE d.agent_id IN (p.sender_user_id, p.recipient_user_id) \
                    OR d.approver_id IN (p.sender_user_id, p.recipient_user_id) \
                    OR (SELECT e.kind FROM bank.payment_dispute_events e WHERE e.dispute_id = d.dispute_id AND e.seq = d.seq) <> d.kind \
                    OR (d.kind = 'final_decision' AND d.agent_id = (SELECT f.agent_id FROM bank.payment_dispute_desk_decisions f \
                        WHERE f.dispute_id = d.dispute_id AND f.kind = 'decided' AND f.seq < d.seq ORDER BY f.seq DESC LIMIT 1))",
                &[],
            )
            .unwrap();
        assert!(
            bad.is_empty(),
            "step {step}: a desk record breaks its rules"
        );
        let unrecorded = c
            .query(
                "SELECT e.dispute_id::text FROM bank.payment_dispute_events e WHERE e.kind IN ('decided', 'final_decision') \
                 AND NOT EXISTS (SELECT 1 FROM bank.payment_dispute_desk_decisions d WHERE d.dispute_id = e.dispute_id AND d.seq = e.seq)",
                &[],
            )
            .unwrap();
        assert!(
            unrecorded.is_empty(),
            "step {step}: a decision with no agent on record"
        );
        let open = c
            .query(
                "SELECT a.dispute_id, a.party FROM bank.payment_dispute_desk_asks a \
                 JOIN bank.payment_disputes p ON p.id = a.dispute_id \
                 WHERE p.status IN ('claim', 'appealed') \
                   AND a.due_at > timestamptz 'epoch' + $1::int8 * interval '1 millisecond' \
                   AND NOT EXISTS (SELECT 1 FROM bank.payment_dispute_events v WHERE v.dispute_id = a.dispute_id \
                     AND v.kind = 'evidence' AND v.actor = a.party AND v.seq > a.after_seq) \
                 GROUP BY a.dispute_id, a.party HAVING count(*) > 1",
                &[&now],
            )
            .unwrap();
        assert!(
            open.is_empty(),
            "step {step}: two open questions to one party"
        );
        let most: i64 = c
            .query_one(
                "SELECT COALESCE(max(n), 0) FROM (SELECT count(*)::int8 AS n FROM bank.payment_dispute_desk_asks GROUP BY dispute_id) x",
                &[],
            )
            .unwrap()
            .get(0);
        assert!(
            most <= ASKS_MAX,
            "step {step}: {most} questions on one case"
        );
    }
    assert!(
        db.count("SELECT count(*) FROM bank.payment_dispute_desk_decisions") > 0,
        "the walk decided something"
    );
}

fn person(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(scopes.iter().map(|v| Json::str(*v)).collect()),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str("99999999-9999-4999-8999-999999999999")),
        ("userId", Json::str(user)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

fn bank(db: &TestDb) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
}

fn call(
    door: &BankDoor,
    query: bool,
    path: &str,
    body: &str,
    mut h: Vec<(String, String)>,
) -> (u16, Json) {
    let url = if query {
        let enc: String = body
            .bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() || b"-_.".contains(&b) {
                    char::from(b).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect();
        format!("/trpc/{path}?input={enc}")
    } else {
        h.push(("content-type".to_owned(), "application/json".to_owned()));
        format!("/trpc/{path}")
    };
    let res = door.handle_as(
        &Request {
            method: if query { "GET" } else { "POST" },
            url: &url,
            headers: &h,
            body: if query { "" } else { body },
        },
        "test-request",
    );
    (res.status, json::parse(&res.body).unwrap())
}

fn cause(j: &Json) -> String {
    match j
        .get("error")
        .and_then(|e| e.get("data"))
        .and_then(|d| d.get("cause"))
        .and_then(|c| c.get("code"))
    {
        Some(Json::String(c)) => c.clone(),
        _ => String::new(),
    }
}

fn data(j: &Json) -> Json {
    at(j, &["result", "data"])
}

// Catches: the door handing a desk call to the wrong slice, a desk call open to a scope it does not name, the agent
// taken from anywhere but the signed-in principal, or the party's read of their questions unserved.
#[test]
fn the_door_serves_the_desk_to_agents_with_its_scopes_and_the_questions_to_the_party() {
    let Some(db) = db() else { return };
    let store = db.store();
    let desk = Desk {
        store: &store,
        approvals: &NoApprovals,
    };
    publish_case_terms(&db);
    publish_desk(&db);
    publish_limit(&db, "100");
    let now = door::system_now().0;
    seed_at(&db, "send-door-1", ALICE, BOB, "12.5", now - DAY);
    let id = desk.claim("send-door-1", ALICE, BOB, now - 10_000);
    let door = bank(&db);
    let agent = |user: &str| person(user, &["admin:read", "support:ops"]);

    let (st, q) = call(
        &door,
        true,
        "ops.paymentDisputeDesk",
        r#"{"limit":10}"#,
        agent(AGENT),
    );
    assert_eq!(st, 200, "{}", q.compact());
    assert_eq!(s(&list(&data(&q), "cases")[0], "caseId"), id);
    let (st, refused) = call(
        &door,
        true,
        "ops.paymentDisputeDesk",
        r#"{"limit":10}"#,
        person(AGENT, &["support:ops"]),
    );
    assert_eq!(st, 403, "{}", refused.compact());

    let ask = format!(
        r#"{{"caseId":"{id}","party":"recipient","question":"the receipt?","askKey":"ask-door-1"}}"#
    );
    let (st, refused) = call(
        &door,
        false,
        "ops.paymentDisputeAsk",
        &ask,
        person(AGENT, &["admin:read"]),
    );
    assert_eq!(st, 403, "{}", refused.compact());
    let (st, refused) = call(&door, false, "ops.paymentDisputeAsk", &ask, agent(BOB));
    assert_eq!(
        (st, cause(&refused)),
        (403, "bank.dispute_desk_party_agent".to_owned())
    );
    let (st, asked) = call(&door, false, "ops.paymentDisputeAsk", &ask, agent(AGENT));
    assert_eq!(st, 200, "{}", asked.compact());
    assert_eq!(s(&list(&data(&asked), "asks")[0], "askedBy"), AGENT);

    let one = format!(r#"{{"caseId":"{id}"}}"#);
    let (st, theirs) = call(
        &door,
        true,
        "paymentDisputes.questions",
        &one,
        person(BOB, &["bank:read"]),
    );
    assert_eq!(st, 200, "{}", theirs.compact());
    assert_eq!(list(&data(&theirs), "questions").len(), 1);
    let (st, ws) = call(&door, true, "ops.paymentDisputeCase", &one, agent(AGENT_2));
    assert_eq!(st, 200, "{}", ws.compact());
    assert_eq!(at(&data(&ws), &["case", "status"]), Json::str("claim"));

    let decide = format!(
        r#"{{"caseId":"{id}","outcome":"sender","reason":"the evidence shows it never arrived"}}"#
    );
    let (st, refused) = call(
        &door,
        false,
        "ops.paymentDisputeDecide",
        &decide,
        agent(ALICE),
    );
    assert_eq!(
        (st, cause(&refused)),
        (403, "bank.dispute_desk_party_agent".to_owned())
    );
    let (st, refused) = call(
        &door,
        false,
        "ops.paymentDisputeDecide",
        &format!(r#"{{"caseId":"{id}","outcome":"sender","reason":"  "}}"#),
        agent(AGENT),
    );
    assert_eq!(
        (st, cause(&refused)),
        (400, "bank.payment_dispute_statement_invalid".to_owned())
    );
    let (st, decided) = call(
        &door,
        false,
        "ops.paymentDisputeDecide",
        &decide,
        agent(AGENT),
    );
    assert_eq!(st, 200, "{}", decided.compact());
    let out = data(&decided);
    assert_eq!(s(&list(&out, "decisions")[0], "agentId"), AGENT);
    assert_eq!(
        at(&data(&decided), &["case", "decision"]),
        Json::str("sender")
    );
}

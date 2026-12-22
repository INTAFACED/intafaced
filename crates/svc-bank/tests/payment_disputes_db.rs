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

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use support::TestDb;
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::payment_disputes::machine::{Action, Side};
use svc_bank::payment_disputes::store::{self, Deps, Extra, Who};

const SECRET: &str = "a-bank-payment-disputes-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-payment-disputes-db-internal-secret-long-enough";
const ALICE: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const CAROL: &str = "44444444-4444-4444-8444-444444444444";
const SPACE: &str = "33333333-3333-4333-8333-333333333333";
const T0: i64 = 1_800_000_000_000;
const DAY: i64 = 86_400_000;

fn db() -> Option<TestDb> {
    TestDb::new_migrated()
}

fn seed(db: &TestDb, id: &str, status: &str, posted_at: i64) {
    let tx: Option<String> = (status == "posted").then(|| format!("tx-{id}"));
    db.client()
        .execute(
            "INSERT INTO bank.personal_transfers (transfer_id, ledger_tx_id, from_user_id, from_space_id, to_user_id, \
             from_handle, to_handle, asset_id, amount, status, created_at, posted_at) \
             VALUES ($1, $2, $3, $4::text::uuid, $5, 'alice', 'bob', 'USDT', 12.5, $6, \
             timestamptz 'epoch' + $7::int8 * interval '1 millisecond', \
             CASE WHEN $6 = 'posted' THEN timestamptz 'epoch' + $7::int8 * interval '1 millisecond' END)",
            &[&id, &tx, &ALICE, &SPACE, &BOB, &status, &posted_at],
        )
        .unwrap();
}

fn publish(db: &TestDb) {
    db.client()
        .batch_execute(
            "INSERT INTO bank.payment_dispute_terms (scope, open_window_days, response_days, appeal_days, reasons) \
             VALUES ('personal', 30, 7, 14, ARRAY['not_received', 'wrong_amount']) \
             ON CONFLICT (scope) DO NOTHING",
        )
        .unwrap();
}

fn unpublish(db: &TestDb) {
    db.client()
        .batch_execute("DELETE FROM bank.payment_dispute_terms")
        .unwrap();
}

fn code(r: Result<Json, Refusal>) -> String {
    match r {
        Err(Refusal::Bank(e)) => e.row.code.to_owned(),
        other => panic!("expected a bank refusal, got {other:?}"),
    }
}

fn s(j: &Json, k: &str) -> String {
    match j.get(k) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => String::new(),
        Some(other) => other.compact(),
    }
}

fn kinds(j: &Json) -> Vec<String> {
    let Some(Json::Array(t)) = j.get("timeline") else {
        panic!("no timeline")
    };
    t.iter().map(|e| s(e, "kind")).collect()
}

struct At<'a> {
    store: &'a svc_bank::db::Store,
}

impl At<'_> {
    fn d(&self, now: i64) -> Deps<'_> {
        Deps {
            store: self.store,
            now: Instant(now),
        }
    }
    fn open(
        &self,
        now: i64,
        user: &str,
        transfer: &str,
        reason: &str,
        details: &str,
    ) -> Result<Json, Refusal> {
        store::open(&self.d(now), user, transfer, reason, details)
    }
    fn act(
        &self,
        now: i64,
        user: &str,
        case: &str,
        action: Action,
        extra: Extra<'_>,
    ) -> Result<Json, Refusal> {
        store::act(&self.d(now), Who::Party(user), case, action, &extra)
    }
    fn decide(&self, now: i64, case: &str, side: Side) -> Result<Json, Refusal> {
        store::act(
            &self.d(now),
            Who::Review,
            case,
            Action::Decide(side),
            &Extra {
                body: Some("the evidence decides it".to_owned()),
                ..Extra::default()
            },
        )
    }
}

fn said(text: &str) -> Extra<'static> {
    Extra {
        body: Some(text.to_owned()),
        ..Extra::default()
    }
}

// Catches: a case opened on an invented window or reason while the owner's terms are blank (floor 8), or a
// half-written case left behind by the refusal.
#[test]
fn no_case_opens_while_the_owner_has_published_no_terms_and_nothing_is_written() {
    let Some(db) = db() else { return };
    let store = db.store();
    let at = At { store: &store };
    seed(&db, "send-1-abc", "posted", T0);
    assert_eq!(
        code(at.open(
            T0 + DAY,
            ALICE,
            "send-1-abc",
            "not_received",
            "it never came"
        )),
        "bank.payment_dispute_terms_unset"
    );
    assert_eq!(
        code(store::eligibility(&at.d(T0 + DAY), ALICE, "send-1-abc")),
        "bank.payment_dispute_terms_unset"
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.payment_disputes"), 0);
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_events"),
        0
    );
}

// Catches: the recipient or a stranger opening a case on someone else's payment, a case on a send still in flight,
// past the window or for an unpublished reason; who sent the payment is only in its row.
#[test]
fn only_the_sender_opens_a_case_on_a_completed_payment_within_the_window_for_a_published_reason() {
    let Some(db) = db() else { return };
    let store = db.store();
    let at = At { store: &store };
    publish(&db);
    seed(&db, "send-1-abc", "posted", T0);
    seed(&db, "send-2-held", "reserved", T0);
    seed(&db, "send-3-old", "posted", T0 - 40 * DAY);
    let now = T0 + DAY;
    let cases = [
        (
            BOB,
            "send-1-abc",
            "not_received",
            "it never came",
            "bank.payment_dispute_not_sender",
        ),
        (
            CAROL,
            "send-1-abc",
            "not_received",
            "it never came",
            "bank.payment_dispute_transfer_not_found",
        ),
        (
            ALICE,
            "send-9-none",
            "not_received",
            "it never came",
            "bank.payment_dispute_transfer_not_found",
        ),
        (
            ALICE,
            "send-2-held",
            "not_received",
            "it never came",
            "bank.payment_dispute_transfer_pending",
        ),
        (
            ALICE,
            "send-3-old",
            "not_received",
            "it never came",
            "bank.payment_dispute_window_closed",
        ),
        (
            ALICE,
            "send-1-abc",
            "duplicate",
            "it never came",
            "bank.payment_dispute_reason_ineligible",
        ),
        (
            ALICE,
            "send-1-abc",
            "changed_my_mind",
            "it never came",
            "bank.payment_dispute_reason_ineligible",
        ),
        (
            ALICE,
            "send-1-abc",
            "not_received",
            "  ",
            "bank.payment_dispute_details_invalid",
        ),
        (
            ALICE,
            "send-1-abc",
            "not_received",
            "a\u{7}b",
            "bank.payment_dispute_details_invalid",
        ),
    ];
    for (who, transfer, reason, words, want) in cases {
        assert_eq!(
            code(at.open(now, who, transfer, reason, words)),
            want,
            "{who} {transfer} {reason}"
        );
    }
    assert_eq!(db.count("SELECT count(*) FROM bank.payment_disputes"), 0);

    let e = store::eligibility(&at.d(now), ALICE, "send-1-abc").unwrap();
    assert_eq!(e.get("eligible"), Some(&Json::Bool(true)));
    assert_eq!(s(&e, "openUntil"), Instant(T0 + 30 * DAY).iso());
    assert_eq!(
        e.get("reasons").unwrap().compact(),
        r#"["not_received","wrong_amount"]"#
    );
    let old = store::eligibility(&at.d(now), ALICE, "send-3-old").unwrap();
    assert_eq!(
        (old.get("eligible"), s(&old, "blocker")),
        (
            Some(&Json::Bool(false)),
            "bank.payment_dispute_window_closed".to_owned()
        )
    );
    let held = store::eligibility(&at.d(now), ALICE, "send-2-held").unwrap();
    assert_eq!(s(&held, "blocker"), "bank.payment_dispute_transfer_pending");
    assert_eq!(
        code(store::eligibility(&at.d(now), BOB, "send-1-abc")),
        "bank.payment_dispute_not_sender"
    );

    let c = at
        .open(now, ALICE, "send-1-abc", "not_received", "  it never came ")
        .unwrap();
    assert_eq!(
        (
            s(&c, "status"),
            s(&c, "route"),
            s(&c, "role"),
            s(&c, "amount"),
            s(&c, "details")
        ),
        (
            "awaiting_response".to_owned(),
            "recipient".to_owned(),
            "sender".to_owned(),
            "12.5".to_owned(),
            "it never came".to_owned()
        )
    );
    assert_eq!(s(&c, "responseDueAt"), Instant(now + 7 * DAY).iso());
    assert_eq!(
        (s(&c, "senderHandle"), s(&c, "recipientHandle")),
        ("alice".to_owned(), "bob".to_owned())
    );
    assert_eq!(kinds(&c), ["opened"]);
}

// Catches: a retried open making a second case or refusing the first, or a second case on the same payment under
// other words (floor 3: the payment is the business key).
#[test]
fn a_payment_has_one_case_a_retry_answers_it_and_other_words_refuse() {
    let Some(db) = db() else { return };
    let store = db.store();
    let at = At { store: &store };
    publish(&db);
    seed(&db, "send-1-abc", "posted", T0);
    let now = T0 + DAY;
    let first = at
        .open(now, ALICE, "send-1-abc", "not_received", "it never came")
        .unwrap();
    let again = at
        .open(
            now + 5,
            ALICE,
            "send-1-abc",
            "not_received",
            "it never came",
        )
        .unwrap();
    assert_eq!(s(&first, "caseId"), s(&again, "caseId"));
    unpublish(&db);
    let after_unpublish = at
        .open(
            now + 9,
            ALICE,
            "send-1-abc",
            "not_received",
            "it never came",
        )
        .unwrap();
    assert_eq!(
        s(&after_unpublish, "caseId"),
        s(&first, "caseId"),
        "a replay needs no terms"
    );
    assert_eq!(
        code(at.open(now, ALICE, "send-1-abc", "wrong_amount", "it never came")),
        "bank.payment_dispute_exists"
    );
    assert_eq!(
        code(at.open(now, ALICE, "send-1-abc", "not_received", "other words")),
        "bank.payment_dispute_exists"
    );
    let e = store::eligibility(&at.d(now), ALICE, "send-1-abc").unwrap();
    assert_eq!(
        (e.get("eligible"), s(&e, "blocker"), s(&e, "caseId")),
        (
            Some(&Json::Bool(false)),
            "bank.payment_dispute_exists".to_owned(),
            s(&first, "caseId")
        )
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.payment_disputes"), 1);
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_events"),
        1
    );
}

// Catches: two concurrent opens of the same payment both writing a case and an opening event; only the database's
// unique key and conflict path hold it.
#[test]
fn two_opens_at_once_make_one_case() {
    let Some(db) = db() else { return };
    publish(&db);
    seed(&db, "send-1-abc", "posted", T0);
    let ids: Vec<String> = std::thread::scope(|scope| {
        let runs: Vec<_> = (0..4)
            .map(|_| {
                let url = db.url.clone();
                scope.spawn(move || {
                    let store = svc_bank::db::open(&url, "svc-bank", 2, false).unwrap();
                    let at = At { store: &store };
                    s(
                        &at.open(
                            T0 + DAY,
                            ALICE,
                            "send-1-abc",
                            "not_received",
                            "it never came",
                        )
                        .unwrap(),
                        "caseId",
                    )
                })
            })
            .collect();
        runs.into_iter().map(|r| r.join().unwrap()).collect()
    });
    assert!(ids.windows(2).all(|w| w[0] == w[1]), "{ids:?}");
    assert_eq!(db.count("SELECT count(*) FROM bank.payment_disputes"), 1);
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_dispute_events"),
        1
    );
}

// Catches: a stranger reading or acting on a case, an evidence or offer key reused for other words, an offer above
// the payment, or an answered offer taken again.
#[test]
fn the_parties_add_evidence_and_the_recipient_offers_or_contests_and_no_one_else_reads_the_case() {
    let Some(db) = db() else { return };
    let store = db.store();
    let at = At { store: &store };
    publish(&db);
    seed(&db, "send-1-abc", "posted", T0);
    let now = T0 + DAY;
    let id = s(
        &at.open(now, ALICE, "send-1-abc", "not_received", "it never came")
            .unwrap(),
        "caseId",
    );

    assert_eq!(
        code(store::get(&at.d(now), Who::Party(CAROL), &id)),
        "bank.payment_dispute_not_found"
    );
    assert_eq!(
        code(store::get(&at.d(now), Who::Party(ALICE), "not-a-case")),
        "bank.payment_dispute_not_found"
    );
    assert_eq!(
        s(
            &store::get(&at.d(now), Who::Party(BOB), &id).unwrap(),
            "role"
        ),
        "recipient"
    );
    assert_eq!(
        code(at.act(
            now,
            CAROL,
            &id,
            Action::Evidence,
            Extra {
                body: Some("x".to_owned()),
                key: Some("evidence-1"),
                ..Extra::default()
            }
        )),
        "bank.payment_dispute_not_found"
    );

    let ev = |who: &str, key: &'static str, text: &str| {
        at.act(
            now,
            who,
            &id,
            Action::Evidence,
            Extra {
                body: Some(text.to_owned()),
                key: Some(key),
                ..Extra::default()
            },
        )
    };
    ev(ALICE, "evidence-1", "tracking says lost").unwrap();
    ev(BOB, "evidence-1", "tracking says delivered").unwrap();
    let replay = ev(ALICE, "evidence-1", "tracking says lost").unwrap();
    assert_eq!(
        kinds(&replay),
        ["opened", "evidence", "evidence"],
        "a replay adds nothing"
    );
    assert_eq!(
        code(ev(ALICE, "evidence-1", "other words")),
        "bank.payment_dispute_evidence_conflict"
    );

    assert_eq!(
        code(at.act(now, ALICE, &id, Action::Contest, said("no"))),
        "bank.payment_dispute_not_recipient"
    );
    let offer = |who: &str, key: &'static str, amount: &str| {
        at.act(
            now,
            who,
            &id,
            Action::Offer,
            Extra {
                key: Some(key),
                amount: Some(service_kit::money::parse_amount(amount).unwrap()),
                ..Extra::default()
            },
        )
    };
    assert_eq!(
        code(offer(BOB, "offer-key-1", "12.6")),
        "bank.payment_dispute_offer_amount_invalid"
    );
    assert_eq!(
        code(offer(BOB, "offer-key-1", "0")),
        "bank.payment_dispute_offer_amount_invalid"
    );
    assert_eq!(
        code(offer(ALICE, "offer-key-1", "5")),
        "bank.payment_dispute_not_recipient"
    );
    let made = offer(BOB, "offer-key-1", "5").unwrap();
    assert_eq!(made.get("offerPending"), Some(&Json::Bool(true)));
    assert_eq!(
        s(&offer(BOB, "offer-key-1", "5").unwrap(), "updatedAt"),
        s(&made, "updatedAt"),
        "a replay is the same offer"
    );
    assert_eq!(
        code(offer(BOB, "offer-key-1", "6")),
        "bank.payment_dispute_offer_conflict"
    );
    assert_eq!(
        code(offer(BOB, "offer-key-2", "6")),
        "bank.payment_dispute_offer_pending"
    );
    let Some(Json::Array(offers)) = made.get("offers") else {
        panic!()
    };
    let first = s(&offers[0], "offerId");

    let answer = |who: &str, action: Action, offer_id: &str| {
        at.act(
            now,
            who,
            &id,
            action,
            Extra {
                offer_id: Some(offer_id),
                ..Extra::default()
            },
        )
    };
    assert_eq!(
        code(answer(BOB, Action::DeclineOffer, &first)),
        "bank.payment_dispute_not_sender"
    );
    assert_eq!(
        code(answer(
            ALICE,
            Action::TakeOffer,
            "55555555-5555-4555-8555-555555555555"
        )),
        "bank.payment_dispute_offer_not_found"
    );
    let declined = answer(ALICE, Action::DeclineOffer, &first).unwrap();
    assert_eq!(declined.get("offerPending"), Some(&Json::Bool(false)));
    answer(ALICE, Action::DeclineOffer, &first).unwrap();
    assert_eq!(
        code(answer(ALICE, Action::TakeOffer, &first)),
        "bank.payment_dispute_offer_closed"
    );

    let contested = at
        .act(now, BOB, &id, Action::Contest, said("it was delivered"))
        .unwrap();
    assert_eq!(s(&contested, "status"), "contested");
    let second = offer(BOB, "offer-key-2", "6.25").unwrap();
    let Some(Json::Array(offers)) = second.get("offers") else {
        panic!()
    };
    let second_id = offers
        .iter()
        .find(|o| s(o, "status") == "pending")
        .map(|o| s(o, "offerId"))
        .unwrap();
    let settled = answer(ALICE, Action::TakeOffer, &second_id).unwrap();
    assert_eq!(
        (s(&settled, "status"), s(&settled, "outcome")),
        ("closed".to_owned(), "settled".to_owned())
    );
    assert_eq!(
        kinds(&settled),
        [
            "opened",
            "evidence",
            "evidence",
            "offer_made",
            "offer_declined",
            "contested",
            "offer_made",
            "offer_accepted"
        ]
    );
    assert_eq!(
        code(at.act(now, ALICE, &id, Action::Withdraw, Extra::default())),
        "bank.payment_dispute_closed"
    );
    assert_eq!(
        code(ev(BOB, "evidence-2", "late words")),
        "bank.payment_dispute_closed"
    );
}

// Catches: a party reaching the review-only decision through the store, a decision taken while the owner's appeal
// time is unpublished, or a final decision that leaves the case open.
#[test]
fn a_claim_goes_to_review_whose_decision_the_losing_party_may_appeal_once() {
    let Some(db) = db() else { return };
    let store = db.store();
    let at = At { store: &store };
    publish(&db);
    seed(&db, "send-1-abc", "posted", T0);
    let now = T0 + DAY;
    let id = s(
        &at.open(now, ALICE, "send-1-abc", "not_received", "it never came")
            .unwrap(),
        "caseId",
    );

    let early = code(at.act(now + DAY, ALICE, &id, Action::Escalate, Extra::default()));
    assert_eq!(early, "bank.payment_dispute_not_escalatable");
    assert_eq!(
        code(at.act(now + 8 * DAY, BOB, &id, Action::Contest, Extra::default())),
        "bank.payment_dispute_response_late"
    );
    let claim = at
        .act(
            now + 8 * DAY,
            ALICE,
            &id,
            Action::Escalate,
            said("no answer"),
        )
        .unwrap();
    assert_eq!(
        (s(&claim, "status"), s(&claim, "route")),
        ("claim".to_owned(), "review".to_owned())
    );

    let t = now + 9 * DAY;
    assert_eq!(
        code(store::act(
            &at.d(t),
            Who::Party(ALICE),
            &id,
            Action::Decide(Side::Sender),
            &said("mine")
        )),
        "bank.payment_dispute_review_only"
    );
    unpublish(&db);
    assert_eq!(
        code(at.decide(t, &id, Side::Recipient)),
        "bank.payment_dispute_terms_unset"
    );
    publish(&db);
    let decided = at.decide(t, &id, Side::Recipient).unwrap();
    assert_eq!(
        (
            s(&decided, "status"),
            s(&decided, "decision"),
            s(&decided, "appealDueAt"),
            s(&decided, "role")
        ),
        (
            "decided".to_owned(),
            "recipient".to_owned(),
            Instant(t + 14 * DAY).iso(),
            "review".to_owned()
        )
    );
    assert_eq!(
        s(&at.decide(t, &id, Side::Recipient).unwrap(), "updatedAt"),
        s(&decided, "updatedAt")
    );
    assert_eq!(
        code(at.decide(t, &id, Side::Sender)),
        "bank.payment_dispute_decision_conflict"
    );

    assert_eq!(
        code(at.act(t, BOB, &id, Action::Appeal, said("i won"))),
        "bank.payment_dispute_not_appellant"
    );
    assert_eq!(
        code(at.act(t, ALICE, &id, Action::Withdraw, Extra::default())),
        "bank.payment_dispute_wrong_state"
    );
    let appealed = at
        .act(
            t + DAY,
            ALICE,
            &id,
            Action::Appeal,
            said("the parcel was empty"),
        )
        .unwrap();
    assert_eq!(
        (s(&appealed, "status"), s(&appealed, "appealedBy")),
        ("appealed".to_owned(), "sender".to_owned())
    );
    at.act(
        t + DAY,
        BOB,
        &id,
        Action::Evidence,
        Extra {
            body: Some("photo of the label".to_owned()),
            key: Some("evidence-9"),
            ..Extra::default()
        },
    )
    .unwrap();
    let last = at.decide(t + 2 * DAY, &id, Side::Sender).unwrap();
    assert_eq!(
        (
            s(&last, "status"),
            s(&last, "outcome"),
            s(&last, "decision")
        ),
        (
            "closed".to_owned(),
            "for_sender".to_owned(),
            "sender".to_owned()
        )
    );
    assert_eq!(
        code(at.act(t + 2 * DAY, BOB, &id, Action::Appeal, said("again"))),
        "bank.payment_dispute_closed"
    );
    assert_eq!(
        kinds(&last),
        [
            "opened",
            "escalated",
            "decided",
            "appealed",
            "evidence",
            "final_decision"
        ]
    );
}

// Catches: the dispute centre's SQL filter disagreeing with the machine about a decision whose appeal time has
// passed, or one party seeing the other's list.
#[test]
fn a_decision_nobody_appeals_closes_by_itself_and_the_centre_files_it_under_closed() {
    let Some(db) = db() else { return };
    let store = db.store();
    let at = At { store: &store };
    publish(&db);
    seed(&db, "send-1-abc", "posted", T0);
    seed(&db, "send-2-abc", "posted", T0);
    let now = T0 + DAY;
    let id = s(
        &at.open(now, ALICE, "send-1-abc", "not_received", "it never came")
            .unwrap(),
        "caseId",
    );
    let other = s(
        &at.open(now + 1, ALICE, "send-2-abc", "wrong_amount", "too much")
            .unwrap(),
        "caseId",
    );
    at.act(now, BOB, &id, Action::Contest, Extra::default())
        .unwrap();
    at.act(now, ALICE, &id, Action::Escalate, Extra::default())
        .unwrap();
    at.decide(now, &id, Side::Recipient).unwrap();

    let ids = |t: i64, who: &str, recipient: bool, state: Option<&str>| -> Vec<String> {
        let l = store::list(&at.d(t), who, recipient, state, Some(10)).unwrap();
        let Some(Json::Array(cases)) = l.get("cases") else {
            panic!()
        };
        cases.iter().map(|c| s(c, "caseId")).collect()
    };
    assert_eq!(ids(now, ALICE, false, None), [other.clone(), id.clone()]);
    assert_eq!(
        ids(now, ALICE, false, Some("active")),
        [other.clone(), id.clone()]
    );
    assert_eq!(
        ids(now, BOB, true, Some("active")),
        [other.clone(), id.clone()]
    );
    assert!(ids(now, BOB, false, None).is_empty());
    assert!(ids(now, CAROL, true, None).is_empty());
    let late = now + 14 * DAY;
    assert_eq!(
        ids(late, ALICE, false, Some("closed")),
        std::slice::from_ref(&id)
    );
    assert_eq!(ids(late, ALICE, false, Some("active")), [other]);
    let seen = store::get(&at.d(late), Who::Party(ALICE), &id).unwrap();
    assert_eq!(
        (s(&seen, "status"), s(&seen, "outcome")),
        ("closed".to_owned(), "for_recipient".to_owned())
    );
    assert_eq!(
        code(at.act(late, ALICE, &id, Action::Appeal, said("too late"))),
        "bank.payment_dispute_appeal_closed"
    );
    for bad in [Some(0), Some(101), None] {
        assert_eq!(
            code(store::list(&at.d(now), ALICE, false, None, bad)),
            "bank.payment_dispute_list_limit_invalid"
        );
    }
}

// Catches: an offer left pending on a closed case, which the sender could still take, or the winner closing the
// loser's appeal.
#[test]
fn a_withdrawn_case_lapses_its_pending_offer_and_accepting_a_decision_closes_it_early() {
    let Some(db) = db() else { return };
    let store = db.store();
    let at = At { store: &store };
    publish(&db);
    seed(&db, "send-1-abc", "posted", T0);
    seed(&db, "send-2-abc", "posted", T0);
    let now = T0 + DAY;
    let id = s(
        &at.open(now, ALICE, "send-1-abc", "not_received", "it never came")
            .unwrap(),
        "caseId",
    );
    at.act(
        now,
        BOB,
        &id,
        Action::Offer,
        Extra {
            key: Some("offer-key-1"),
            amount: Some(service_kit::money::parse_amount("2").unwrap()),
            ..Extra::default()
        },
    )
    .unwrap();
    let gone = at
        .act(now, ALICE, &id, Action::Withdraw, Extra::default())
        .unwrap();
    assert_eq!(
        (s(&gone, "status"), s(&gone, "outcome")),
        ("closed".to_owned(), "withdrawn".to_owned())
    );
    let Some(Json::Array(offers)) = gone.get("offers") else {
        panic!()
    };
    assert_eq!(s(&offers[0], "status"), "lapsed");
    assert_eq!(
        s(
            &at.act(now, ALICE, &id, Action::Withdraw, Extra::default())
                .unwrap(),
            "updatedAt"
        ),
        s(&gone, "updatedAt")
    );

    let id2 = s(
        &at.open(now, ALICE, "send-2-abc", "not_received", "it never came")
            .unwrap(),
        "caseId",
    );
    at.act(now, BOB, &id2, Action::Contest, Extra::default())
        .unwrap();
    at.act(now, ALICE, &id2, Action::Escalate, Extra::default())
        .unwrap();
    at.decide(now, &id2, Side::Sender).unwrap();
    assert_eq!(
        code(at.act(now, ALICE, &id2, Action::AcceptDecision, Extra::default())),
        "bank.payment_dispute_not_appellant"
    );
    let done = at
        .act(now, BOB, &id2, Action::AcceptDecision, Extra::default())
        .unwrap();
    assert_eq!(
        (s(&done, "status"), s(&done, "outcome")),
        ("closed".to_owned(), "for_sender".to_owned())
    );
    assert_eq!(
        code(at.act(now, BOB, &id2, Action::Appeal, said("changed my mind"))),
        "bank.payment_dispute_appeal_closed"
    );
}

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % u64::try_from(n).unwrap()).unwrap()
    }
}

// Catches: a sequence of steps that writes a row the table's checks refuse (an untyped 500), leaves two pending
// offers, or a gap in the timeline; the invariant test of the case path.
#[test]
fn whatever_the_parties_and_review_do_the_stored_case_keeps_its_invariants() {
    let Some(db) = db() else { return };
    let store = db.store();
    let at = At { store: &store };
    publish(&db);
    let mut rng = Rng(0x2545_f491_4f6c_dd1d);
    for run in 0..12 {
        let transfer = format!("send-walk-{run:03}");
        seed(&db, &transfer, "posted", T0);
        let mut now = T0 + DAY;
        let id = s(
            &at.open(now, ALICE, &transfer, "not_received", "it never came")
                .unwrap(),
            "caseId",
        );
        for step in 0..25 {
            now += i64::try_from(rng.below(3)).unwrap() * DAY + 1;
            let who = [ALICE, BOB][rng.below(2)];
            let key = format!("k-{run:03}-{step:03}");
            let pending = db.client()
                .query(
                    "SELECT id::text FROM bank.payment_dispute_offers WHERE dispute_id = $1::text::uuid AND status = 'pending'",
                    &[&id],
                )
                .unwrap()
                .first()
                .map(|r| r.get::<_, String>(0))
                .unwrap_or_else(|| "55555555-5555-4555-8555-555555555555".to_owned());
            let out = match rng.below(11) {
                0 => at.act(
                    now,
                    who,
                    &id,
                    Action::Evidence,
                    Extra {
                        body: Some("words".to_owned()),
                        key: Some(&key),
                        ..Extra::default()
                    },
                ),
                1 => at.act(now, who, &id, Action::Accept, Extra::default()),
                2 => at.act(now, who, &id, Action::Contest, Extra::default()),
                3 => at.act(
                    now,
                    who,
                    &id,
                    Action::Offer,
                    Extra {
                        key: Some(&key),
                        amount: Some(service_kit::money::parse_amount("3").unwrap()),
                        ..Extra::default()
                    },
                ),
                4 => at.act(
                    now,
                    who,
                    &id,
                    Action::TakeOffer,
                    Extra {
                        offer_id: Some(&pending),
                        ..Extra::default()
                    },
                ),
                5 => at.act(
                    now,
                    who,
                    &id,
                    Action::DeclineOffer,
                    Extra {
                        offer_id: Some(&pending),
                        ..Extra::default()
                    },
                ),
                6 => at.act(now, who, &id, Action::Escalate, Extra::default()),
                7 => at.act(now, who, &id, Action::Withdraw, Extra::default()),
                8 => at.act(now, who, &id, Action::AcceptDecision, Extra::default()),
                9 => at.act(now, who, &id, Action::Appeal, said("appeal")),
                _ => at.decide(now, &id, [Side::Sender, Side::Recipient][rng.below(2)]),
            };
            if let Err(e) = &out {
                assert!(
                    matches!(e, Refusal::Bank(_)),
                    "a step failed outside its refusals: {e:?}"
                );
            }
            let r = db
                .client()
                .query_one(
                    "SELECT status, outcome IS NOT NULL, \
                       (SELECT count(*) FROM bank.payment_dispute_offers o WHERE o.dispute_id = d.id AND o.status = 'pending'), \
                       (SELECT count(*) FROM bank.payment_dispute_events e WHERE e.dispute_id = d.id), \
                       (SELECT COALESCE(max(seq), 0)::int8 FROM bank.payment_dispute_events e WHERE e.dispute_id = d.id) \
                     FROM bank.payment_disputes d WHERE d.id = $1::text::uuid",
                    &[&id],
                )
                .unwrap();
            let status: String = r.get(0);
            let has_outcome: bool = r.get(1);
            let pending_offers: i64 = r.get(2);
            let events: i64 = r.get(3);
            let last_seq: i64 = r.get(4);
            assert_eq!(status == "closed", has_outcome, "run {run} step {step}");
            assert!(pending_offers <= 1, "run {run} step {step}");
            assert!(
                pending_offers == 0
                    || ["awaiting_response", "contested", "claim"].contains(&status.as_str())
            );
            assert_eq!(
                events, last_seq,
                "the timeline has no gap, run {run} step {step}"
            );
        }
    }
    assert_eq!(
        db.count("SELECT count(*) FROM bank.payment_disputes"),
        12,
        "a case is a record: nothing else is written"
    );
}

fn person(user: &str) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(vec![Json::str("bank:read"), Json::str("bank:write")]),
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

fn post(door: &BankDoor, path: &str, body: &str, mut h: Vec<(String, String)>) -> (u16, Json) {
    h.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = door.handle_as(
        &Request {
            method: "POST",
            url: &format!("/trpc/{path}"),
            headers: &h,
            body,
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
    j.get("result")
        .and_then(|r| r.get("data"))
        .cloned()
        .unwrap_or(Json::Null)
}

// Catches: a person or a service other than svc-support deciding a claim, or a stranger reading a case through the
// door.
#[test]
fn the_door_serves_the_calls_to_the_parties_and_lets_only_svc_support_decide() {
    let Some(db) = db() else { return };
    publish(&db);
    let now = door::system_now().0;
    seed(&db, "send-door-1", "posted", now - DAY);
    let door = bank(&db);
    let open = r#"{"transferId":"send-door-1","reason":"not_received","details":"it never came"}"#;
    let (st, opened) = post(&door, "paymentDisputes.open", open, person(ALICE));
    assert_eq!(st, 200, "{}", opened.compact());
    let id = s(&data(&opened), "caseId");
    let (st, by_bob) = post(&door, "paymentDisputes.open", open, person(BOB));
    assert_eq!(
        (st, cause(&by_bob)),
        (403, "bank.payment_dispute_not_sender".to_owned())
    );

    let get = format!(r#"{{"caseId":"{id}"}}"#);
    let h = person(CAROL);
    let res = door.handle_as(
        &Request {
            method: "GET",
            url: &format!(
                "/trpc/paymentDisputes.get?input={}",
                get.replace('"', "%22")
                    .replace('{', "%7B")
                    .replace('}', "%7D")
                    .replace(':', "%3A")
            ),
            headers: &h,
            body: "",
        },
        "test-request",
    );
    let stranger = json::parse(&res.body).unwrap();
    assert_eq!(
        (res.status, cause(&stranger)),
        (404, "bank.payment_dispute_not_found".to_owned())
    );

    let (st, contested) = post(
        &door,
        "paymentDisputes.respond",
        &format!(r#"{{"caseId":"{id}","answer":"contest"}}"#),
        person(BOB),
    );
    assert_eq!(
        (st, s(&data(&contested), "status")),
        (200, "contested".to_owned())
    );
    let (st, _) = post(&door, "paymentDisputes.escalate", &get, person(ALICE));
    assert_eq!(st, 200);

    let decide = format!(
        r#"{{"caseId":"{id}","outcome":"sender","reason":"the evidence shows it never arrived"}}"#
    );
    let (st, refused) = post(&door, "paymentDisputes.decide", &decide, person(ALICE));
    assert_eq!(st, 401, "{}", refused.compact());
    let as_pay = s2s::legacy_headers("svc-pay", INTERNAL, &decide, system_seconds()).unwrap();
    let (st, _) = post(&door, "paymentDisputes.decide", &decide, as_pay);
    assert_eq!(st, 403);
    let as_support =
        s2s::legacy_headers("svc-support", INTERNAL, &decide, system_seconds()).unwrap();
    let (st, decided) = post(&door, "paymentDisputes.decide", &decide, as_support);
    assert_eq!(st, 200, "{}", decided.compact());
    assert_eq!(
        (
            s(&data(&decided), "status"),
            s(&data(&decided), "decision"),
            s(&data(&decided), "role")
        ),
        (
            "decided".to_owned(),
            "sender".to_owned(),
            "review".to_owned()
        )
    );
}

//! Disputes on personal payments (journey J-pay-16): the sender opens a case on a payment they made, the recipient
//! answers it with evidence, an offer or a contest, the sender may escalate it to a claim that INTAFACED's review
//! decides, and the party a decision went against may appeal it once. A case is a record of claims and decisions:
//! it moves no money (a refund or a temporary credit is another slice's), so it posts nothing to the ledger.
//!
//! The owner's dispute window, response time, appeal time and eligible reasons are one row in
//! `bank.payment_dispute_terms`, empty until published; a call that needs one refuses `bank.payment_dispute_terms_unset`.
//! The machine (`machine`) says what each party may do in each state; `store` reads and writes the case under its
//! row lock.

pub mod machine;
pub mod store;

use service_kit::json::Json;
use service_kit::money::parse_amount;
use service_kit::schema::Value;
use service_kit::trpc::TrpcError;

use crate::db::Store;
use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};
use crate::partner::refuse;
use machine::{Action, Refused, Side};

pub const REASONS: [&str; 5] = [
    "not_received",
    "not_as_described",
    "wrong_amount",
    "duplicate",
    "other",
];

pub const TERMS_UNSET: &str = "bank.payment_dispute_terms_unset";

pub fn terms_unset() -> Refusal {
    refuse(
        TERMS_UNSET,
        "No dispute window, response time, appeal time or eligible reason is published, so no case can be opened or decided (bank.payment_dispute_terms_unset)",
    )
}

pub fn not_found() -> Refusal {
    refuse(
        "bank.payment_dispute_not_found",
        "No such dispute case (bank.payment_dispute_not_found)",
    )
}

pub fn refusal(r: Refused) -> Refusal {
    match r {
        Refused::NotSender => refuse(
            "bank.payment_dispute_not_sender",
            "Only the person who sent the payment can do this (bank.payment_dispute_not_sender)",
        ),
        Refused::NotRecipient => refuse(
            "bank.payment_dispute_not_recipient",
            "Only the person who received the payment can do this (bank.payment_dispute_not_recipient)",
        ),
        Refused::NotAppellant => refuse(
            "bank.payment_dispute_not_appellant",
            "Only the person the decision went against can accept or appeal it (bank.payment_dispute_not_appellant)",
        ),
        Refused::ReviewOnly => refuse(
            "bank.payment_dispute_review_only",
            "Only INTAFACED's review decides a claim (bank.payment_dispute_review_only)",
        ),
        Refused::Closed => refuse(
            "bank.payment_dispute_closed",
            "The case is closed (bank.payment_dispute_closed)",
        ),
        Refused::WrongState(s) => refuse(
            "bank.payment_dispute_wrong_state",
            format!(
                "The case is {}, so this cannot be done now (bank.payment_dispute_wrong_state)",
                s.name()
            ),
        ),
        Refused::ResponseLate => refuse(
            "bank.payment_dispute_response_late",
            "The time to respond to this case has ended (bank.payment_dispute_response_late)",
        ),
        Refused::NotEscalatable(due) => refuse(
            "bank.payment_dispute_not_escalatable",
            format!(
                "The recipient has until {} to respond before the case can become a claim (bank.payment_dispute_not_escalatable)",
                due.iso()
            ),
        ),
        Refused::OfferPending => refuse(
            "bank.payment_dispute_offer_pending",
            "An offer on this case is waiting for an answer (bank.payment_dispute_offer_pending)",
        ),
        Refused::NoOffer => refuse(
            "bank.payment_dispute_offer_not_found",
            "No offer on this case is waiting for an answer (bank.payment_dispute_offer_not_found)",
        ),
        Refused::AppealWindowClosed => refuse(
            "bank.payment_dispute_appeal_closed",
            "The time to appeal this decision has ended (bank.payment_dispute_appeal_closed)",
        ),
        Refused::DecisionConflict => refuse(
            "bank.payment_dispute_decision_conflict",
            "The case was already decided the other way (bank.payment_dispute_decision_conflict)",
        ),
        Refused::TermsUnset => terms_unset(),
    }
}

const DETAILS_MAX: usize = 1000;
const STATEMENT_MAX: usize = 2000;
const NOTE_MAX: usize = 500;

fn plain(value: &str, max: usize) -> Option<String> {
    let t = value.trim();
    if t.is_empty() || t.chars().count() > max || t.chars().any(char::is_control) {
        return None;
    }
    Some(t.to_owned())
}

pub fn details(value: &str) -> Result<String, Refusal> {
    plain(value, DETAILS_MAX).ok_or_else(|| {
        refuse(
            "bank.payment_dispute_details_invalid",
            format!(
                "What went wrong is plain text of 1 to {DETAILS_MAX} characters (bank.payment_dispute_details_invalid)"
            ),
        )
    })
}

pub fn statement(value: Option<&str>, required: bool) -> Result<Option<String>, Refusal> {
    let bad = || {
        refuse(
            "bank.payment_dispute_statement_invalid",
            format!(
                "A statement is plain text of 1 to {STATEMENT_MAX} characters (bank.payment_dispute_statement_invalid)"
            ),
        )
    };
    match value {
        None if required => Err(bad()),
        None => Ok(None),
        Some(v) => plain(v, STATEMENT_MAX).map(Some).ok_or_else(bad),
    }
}

pub fn note(value: Option<&str>) -> Result<Option<String>, Refusal> {
    match value {
        None => Ok(None),
        Some(v) if v.trim().is_empty() => Ok(None),
        Some(v) => plain(v, NOTE_MAX).map(Some).ok_or_else(|| {
            refuse(
                "bank.payment_dispute_statement_invalid",
                format!(
                    "An offer's note is plain text of up to {NOTE_MAX} characters (bank.payment_dispute_statement_invalid)"
                ),
            )
        }),
    }
}

fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

fn handle(store: &Store, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let path = ctx.call.path.strip_prefix("paymentDisputes.")?;
    let d = store::Deps {
        store,
        now: ctx.now,
    };
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    let case_id = text(input, "caseId");
    let who = store::Who::Party(user);
    let act =
        |action: Action, extra: store::Extra<'_>| store::act(&d, who, case_id, action, &extra);
    let said = |required: bool| statement(input.get("statement").as_str(), required);
    Some(match path {
        "eligibility" => store::eligibility(&d, user, text(input, "transferId")),
        "open" => store::open(
            &d,
            user,
            text(input, "transferId"),
            text(input, "reason"),
            text(input, "details"),
        ),
        "list" => store::list(
            &d,
            user,
            text(input, "role") == "recipient",
            input.get("state").as_str(),
            input.get("limit").as_whole(),
        ),
        "get" => store::get(&d, who, case_id),
        "addEvidence" => said(true).and_then(|body| {
            act(
                Action::Evidence,
                store::Extra {
                    body,
                    key: Some(text(input, "evidenceKey")),
                    ..store::Extra::default()
                },
            )
        }),
        "respond" => said(false).and_then(|body| {
            let action = if text(input, "answer") == "accept" {
                Action::Accept
            } else {
                Action::Contest
            };
            act(
                action,
                store::Extra {
                    body,
                    ..store::Extra::default()
                },
            )
        }),
        "offer" => parse_amount(text(input, "amount"))
            .map_err(|_| store::offer_amount_invalid())
            .and_then(|amount| {
                let note = note(input.get("note").as_str())?;
                act(
                    Action::Offer,
                    store::Extra {
                        body: note,
                        key: Some(text(input, "offerKey")),
                        amount: Some(amount),
                        ..store::Extra::default()
                    },
                )
            }),
        "answerOffer" => {
            let action = if text(input, "answer") == "accept" {
                Action::TakeOffer
            } else {
                Action::DeclineOffer
            };
            act(
                action,
                store::Extra {
                    offer_id: Some(text(input, "offerId")),
                    ..store::Extra::default()
                },
            )
        }
        "escalate" => said(false).and_then(|body| {
            act(
                Action::Escalate,
                store::Extra {
                    body,
                    ..store::Extra::default()
                },
            )
        }),
        "withdraw" => act(Action::Withdraw, store::Extra::default()),
        "acceptDecision" => act(Action::AcceptDecision, store::Extra::default()),
        "appeal" => said(true).and_then(|body| {
            act(
                Action::Appeal,
                store::Extra {
                    body,
                    ..store::Extra::default()
                },
            )
        }),
        "decide" => statement(input.get("reason").as_str(), true).and_then(|body| {
            let side = if text(input, "outcome") == "sender" {
                Side::Sender
            } else {
                Side::Recipient
            };
            store::act(
                &d,
                store::Who::Review,
                case_id,
                Action::Decide(side),
                &store::Extra {
                    body,
                    ..store::Extra::default()
                },
            )
        }),
        _ => return None,
    })
}

pub fn answer(store: &Store, ctx: &Ctx<'_>) -> Option<Result<Option<Json>, TrpcError>> {
    let out = handle(store, ctx)?;
    Some(out.map(Some).map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    fn code(r: &Refusal) -> &str {
        match r {
            Refusal::Bank(e) => e.row.code,
            _ => "",
        }
    }

    #[test]
    fn every_refusal_of_the_machine_is_a_declared_bank_code_that_names_itself() {
        use machine::Status;
        let all = [
            Refused::NotSender,
            Refused::NotRecipient,
            Refused::NotAppellant,
            Refused::ReviewOnly,
            Refused::Closed,
            Refused::WrongState(Status::Claim),
            Refused::ResponseLate,
            Refused::NotEscalatable(service_kit::time::Instant(0)),
            Refused::OfferPending,
            Refused::NoOffer,
            Refused::AppealWindowClosed,
            Refused::DecisionConflict,
            Refused::TermsUnset,
        ];
        let mut codes = std::collections::BTreeSet::new();
        for r in all {
            let made = refusal(r);
            let c = code(&made).to_owned();
            assert!(
                c.starts_with("bank.payment_dispute_"),
                "{r:?} is no bank code: {made:?}"
            );
            let Refusal::Bank(e) = &made else {
                unreachable!()
            };
            assert!(e.wire_message().contains(&c), "{c} names itself");
            codes.insert(c);
        }
        assert_eq!(codes.len(), 13, "each refusal has its own code");
        for c in [
            "bank.payment_dispute_not_found",
            "bank.payment_dispute_transfer_not_found",
            "bank.payment_dispute_transfer_pending",
            "bank.payment_dispute_window_closed",
            "bank.payment_dispute_reason_ineligible",
            "bank.payment_dispute_exists",
            "bank.payment_dispute_details_invalid",
            "bank.payment_dispute_statement_invalid",
            "bank.payment_dispute_evidence_conflict",
            "bank.payment_dispute_evidence_limit",
            "bank.payment_dispute_offer_conflict",
            "bank.payment_dispute_offer_closed",
            "bank.payment_dispute_offer_amount_invalid",
            "bank.payment_dispute_list_limit_invalid",
        ] {
            assert!(
                crate::errors::BankError::new(c, "m").is_some(),
                "{c} is declared"
            );
        }
    }

    #[test]
    fn statements_details_and_notes_are_plain_text_within_their_length() {
        assert_eq!(details("  it never came  ").unwrap(), "it never came");
        assert_eq!(
            code(&details("   ").unwrap_err()),
            "bank.payment_dispute_details_invalid"
        );
        assert_eq!(
            code(&details("a\u{7}b").unwrap_err()),
            "bank.payment_dispute_details_invalid"
        );
        assert!(details(&"é".repeat(1000)).is_ok());
        assert!(details(&"é".repeat(1001)).is_err());
        assert_eq!(statement(None, false).unwrap(), None);
        assert_eq!(
            code(&statement(None, true).unwrap_err()),
            "bank.payment_dispute_statement_invalid"
        );
        assert_eq!(
            code(&statement(Some(""), false).unwrap_err()),
            "bank.payment_dispute_statement_invalid"
        );
        assert!(statement(Some(&"x".repeat(2001)), true).is_err());
        assert_eq!(note(Some("  ")).unwrap(), None);
        assert!(note(Some(&"x".repeat(501))).is_err());
        assert_eq!(
            note(Some(" half back ")).unwrap().as_deref(),
            Some("half back")
        );
    }
}
